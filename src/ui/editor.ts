/** The text of a page: markdown styled as you type, [[links]] and photos. From Cogito's note editor. */
import { autocompletion, closeCompletion, completionStatus, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { indentWithTab, insertNewlineAndIndent } from "@codemirror/commands";
import { insertNewlineContinueMarkup, markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorState, Prec, RangeSetBuilder, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, MatchDecorator, keymap, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { minimalSetup } from "codemirror";
import katex from "katex";
import "katex/dist/katex.min.css";
import { findHeading, linkAt, linkTarget, linkTextFor, noteHeadings, resolveLink, type NoteIndex } from "../core/links.ts";
import { TAG } from "../core/sizes.ts";
import { embeds, stops } from "./embeds.ts";
import { folds } from "./folds.ts";
import { sizes } from "./sizes.ts";
import { findMath, findTopics, folderOf, nameOf, topicOf } from "../core/note.ts";

const STYLE = HighlightStyle.define([
  { tag: t.heading1, fontSize: "24px", fontWeight: "600", color: "var(--red)" },
  { tag: t.heading2, fontSize: "20px", fontWeight: "600", color: "var(--blue)" },
  { tag: [t.heading3, t.heading4, t.heading5, t.heading6], fontSize: "17px", fontWeight: "600", color: "var(--yellow)" },
  { tag: t.strong, fontWeight: "600" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.monospace, fontFamily: "ui-monospace, Menlo, monospace", fontSize: "14px" },
  { tag: [t.quote, t.processingInstruction, t.meta, t.url], color: "var(--dim)" },
]);

const THEME = EditorView.theme({
  "&": { fontSize: "16px", color: "var(--fg)", backgroundColor: "transparent" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "26px", overflow: "visible" },
  ".cm-content": { padding: "0", caretColor: "var(--fg)" },
  ".cm-line": { padding: "0", position: "relative" },
  ".cm-cursor": { borderLeftColor: "var(--fg)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { backgroundColor: "#333 !important" },
  ".cm-wikilink": { textDecoration: "underline", textDecorationColor: "var(--ul)", textUnderlineOffset: "3px" },
  ".cm-bracket, .cm-bracket *": { color: "var(--ul) !important" },
  ".cm-wikilink-missing": { textDecorationStyle: "dotted" },
  ".cm-url, .cm-url *": { color: "var(--fg) !important", textDecoration: "underline", textDecorationColor: "var(--ul)", textUnderlineOffset: "3px" },
  ".cm-found": { backgroundColor: "#4a4a4a" },
  ".cm-found-now": { backgroundColor: "var(--fg)", color: "var(--bg)" },
  ".cm-found-now *": { color: "var(--bg) !important" },
  ".cm-topic, .cm-topic *": { color: "var(--blue) !important" },
  ".cm-arrow": { position: "absolute", left: "-26px", top: "0", width: "26px", height: "26px", cursor: "pointer", color: "var(--ul)", fontSize: "12px", fontWeight: "400", textAlign: "center", userSelect: "none" },
  ".cm-arrow::before": { content: '"▾"' },
  ".cm-arrow.closed::before": { content: '"▸"' },
  ".cm-arrow:hover": { color: "var(--fg)" },
  ".cm-foldPlaceholder": { margin: "0 0 0 8px", padding: "0 6px", border: "0", backgroundColor: "var(--line)", color: "var(--dim)", fontSize: "14px", fontWeight: "400" },
  "&.following .cm-topic": { cursor: "pointer", textDecoration: "underline", textDecorationColor: "var(--fg)", textUnderlineOffset: "3px" },
  "&.following .cm-wikilink": { cursor: "pointer", textDecorationColor: "var(--fg)" },
  ".cm-tooltip": { border: "1px solid var(--line)", backgroundColor: "var(--bg)", color: "var(--fg)" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: "inherit", fontSize: "14px", maxHeight: "16em" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": { padding: "4px 10px" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "var(--line)", color: "var(--fg)" },
  ".cm-completionDetail": { fontStyle: "normal", color: "var(--dim)" },
}, { dark: true });

export const notesChanged = StateEffect.define<null>();

function linkMarks(path: () => string, index: () => NoteIndex): Extension {
  const on = Decoration.mark({ class: "cm-wikilink", attributes: { title: "cmd+click to open" } });
  const missing = Decoration.mark({ class: "cm-wikilink cm-wikilink-missing", attributes: { title: "cmd+click to start this note" } });
  const bracket = Decoration.mark({ class: "cm-bracket" });
  const links = new MatchDecorator({
    regexp: /!?\[\[([^[\]\n]+)\]\]/g,
    decorate(add, from, to, m) {
      const target = linkTarget(m[1]!);
      if (m[0][0] === "!") from++;
      add(from, from + 2, bracket);
      add(from + 2, to - 2, target === "" || resolveLink(target, path(), index()) ? on : missing);
      add(to - 2, to, bracket);
    },
  });
  return ViewPlugin.fromClass(
    class {
      marks: DecorationSet;
      constructor(view: EditorView) {
        this.marks = links.createDeco(view);
      }
      update(u: ViewUpdate) {
        const relisted = u.transactions.some((tr) => tr.effects.some((e) => e.is(notesChanged)));
        this.marks = relisted ? links.createDeco(u.view) : links.updateDeco(u, this.marks);
      }
    },
    { decorations: (p) => p.marks },
  );
}

const markTopics = (state: EditorState) =>
  Decoration.set(
    findTopics(state.doc.toString()).map(({ name, at }) =>
      Decoration.mark({ class: "cm-topic", attributes: { title: "cmd+click for every note on this" } }).range(at, at + 1 + name.length),
    ),
  );
const topicMarks = StateField.define<DecorationSet>({
  create: markTopics,
  update: (d, tr) => (tr.docChanged ? markTopics(tr.state) : d),
  provide: (f) => EditorView.decorations.from(f),
});

/** What "#" and a letter lists: topics already used. What was typed comes first, so enter still just ends the line. */
function completeTopic(names: () => string[]) {
  return (context: CompletionContext): CompletionResult | null => {
    const typed = context.matchBefore(/(?<=^|\s)#[\p{L}\p{N}_-]+$/u);
    if (!typed || !findTopics(context.state.doc.toString()).some((t) => t.at === typed.from)) return null;
    const word = typed.text.slice(1);
    const like = names().filter((n) => n.toLowerCase().startsWith(word.toLowerCase()) && n.length > word.length);
    if (!like.length) return null;
    const asTyped = (view: EditorView) => {
      closeCompletion(view);
      insertNewlineContinueMarkup(view) || insertNewlineAndIndent(view);
    };
    return { from: typed.from + 1, filter: false, options: [{ label: word, apply: asTyped }, ...like.slice(0, 7).map((label) => ({ label }))] };
  };
}

/** A new one each time: a pattern in use remembers where it is. */
const WEB = () => /https?:\/\/[^\s<>[\]"`]+/g;
/** Web addresses in a line. A full stop after one, or the bracket around it, is not part of it. */
function webLinks(line: string): { from: number; to: number; url: string }[] {
  return [...line.matchAll(WEB())].map((m) => {
    let url = m[0].replace(/[.,;:!?'*]+$/, "");
    while (url.endsWith(")") && url.split(")").length > url.split("(").length) url = url.slice(0, -1).replace(/[.,;:!?'*]+$/, "");
    return { from: m.index, to: m.index + url.length, url };
  });
}
const web = new MatchDecorator({
  regexp: WEB(),
  decorate(add, from, _to, m) {
    add(from, from + webLinks(m[0])[0]!.to, Decoration.mark({ class: "cm-url", attributes: { title: "cmd+click to open" } }));
  },
});
const webMarks = ViewPlugin.fromClass(
  class {
    marks: DecorationSet;
    constructor(view: EditorView) {
      this.marks = web.createDeco(view);
    }
    update(u: ViewUpdate) {
      this.marks = web.updateDeco(u, this.marks);
    }
  },
  { decorations: (p) => p.marks },
);
/** The address at `at`: written out, or behind the words of a [link](address). */
function webAt(line: string, at: number): string | null {
  const bare = webLinks(line).find((l) => at >= l.from && at <= l.to);
  if (bare) return bare.url;
  for (const m of line.matchAll(/\[[^[\]\n]*\]\((https?:[^()\s]+)\)/g)) if (at >= m.index && at <= m.index + m[0].length) return m[1]!;
  return null;
}

/** A formula, drawn unless the cursor is in it. */
class MathWidget extends WidgetType {
  readonly tex: string;
  readonly display: boolean;
  constructor(tex: string, display: boolean) {
    super();
    this.tex = tex;
    this.display = display;
  }
  eq(o: MathWidget) {
    return o.tex === this.tex && o.display === this.display;
  }
  toDOM(view: EditorView) {
    const el = document.createElement(this.display ? "div" : "span");
    el.className = `math${this.display ? " display" : ""}`;
    katex.render(this.tex, el, { throwOnError: false, displayMode: this.display });
    void document.fonts.ready.then(() => view.requestMeasure());
    return el;
  }
  ignoreEvent() {
    return false;
  }
}
type Sums = { found: ReturnType<typeof findMath>; marks: DecorationSet };
function drawMath(state: EditorState, found: Sums["found"]): Sums {
  const b = new RangeSetBuilder<Decoration>();
  for (const m of found) {
    if (!state.readOnly && state.selection.ranges.some((r) => r.from <= m.to && r.to >= m.from)) continue;
    // On lines of its own it is a block; among words it stays in the row.
    const block = m.display && !state.sliceDoc(state.doc.lineAt(m.from).from, m.from).trim() && !state.sliceDoc(m.to, state.doc.lineAt(m.to).to).trim();
    if (block) b.add(state.doc.lineAt(m.from).from, state.doc.lineAt(m.to).to, Decoration.replace({ widget: new MathWidget(m.tex, true), block: true }));
    else if (state.doc.lineAt(m.from).to >= m.to) b.add(m.from, m.to, Decoration.replace({ widget: new MathWidget(m.tex, false) }));
  }
  return { found, marks: b.finish() };
}
const maths = StateField.define<Sums>({
  create: (state) => drawMath(state, findMath(state.doc.toString())),
  update: (s, tr) => (tr.docChanged ? drawMath(tr.state, findMath(tr.state.doc.toString())) : tr.selection ? drawMath(tr.state, s.found) : s),
  provide: (f) => EditorView.decorations.from(f, (s) => s.marks),
});

/** What is looked for in this note, and where the one shown starts. */
export const lookFor = StateEffect.define<{ words: string; now: number }>();
export function wordsAt(text: string, words: string): number[] {
  const at: number[] = [];
  const [all, one] = [text.toLowerCase(), words.toLowerCase()];
  const signs = [...text.matchAll(TAG)].map((t) => [t.index, t.index + t[0].length] as const);
  if (one) for (let i = all.indexOf(one); i >= 0; i = all.indexOf(one, i + one.length)) if (!signs.some(([a, b]) => i < b && i + one.length > a)) at.push(i);
  return at;
}
const looked = StateField.define<{ words: string; now: number; marks: DecorationSet }>({
  create: () => ({ words: "", now: -1, marks: Decoration.none }),
  update(was, tr) {
    let next = was;
    for (const e of tr.effects) if (e.is(lookFor)) next = { ...e.value, marks: was.marks };
    if (next === was && !(tr.docChanged && was.words)) return was;
    const { words, now } = next;
    return { words, now, marks: Decoration.set(wordsAt(tr.state.doc.toString(), words).map((i) => Decoration.mark({ class: i === now ? "cm-found-now" : "cm-found" }).range(i, i + words.length))) };
  },
  provide: (f) => EditorView.decorations.from(f, (s) => s.marks),
});

/** Pasted or dropped pictures are kept beside the photos, each on a line of its own. */
async function addPictures(view: EditorView, files: File[], at: number | null, say: (text: string) => void) {
  for (const file of files) {
    const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" }[file.type];
    try {
      if (!ext) throw new Error("that kind of picture cannot be shown; try a screenshot of it");
      const p = await window.fruit.addPicture(new Uint8Array(await file.arrayBuffer()), ext);
      if (!view.dom.isConnected) return;
      const line = view.state.doc.lineAt(Math.min(at ?? view.state.selection.main.head, view.state.doc.length));
      const insert = `${line.text.trim() ? "\n" : ""}![[${p}]]\n`;
      const from = line.text.trim() ? line.to : line.from;
      view.dispatch({ changes: { from, to: line.to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true });
      at = null;
    } catch (e) {
      say(`picture not added: ${(e as Error).message}`);
    }
  }
}
const picturesIn = (data: DataTransfer | null) => [...(data?.files ?? [])].filter((f) => f.type.startsWith("image/"));

/** What "[[" lists: your notes, then after "#" the headings of the one named. */
function complete(path: () => string, index: () => NoteIndex, bodyOf: (path: string) => string) {
  return (context: CompletionContext): CompletionResult | null => {
    const open = context.matchBefore(/\[\[[^[\]|\n]*$/);
    if (!open) return null;
    const write = (text: string) => (view: EditorView, _c: unknown, from: number, to: number) => {
      const closed = view.state.sliceDoc(to, to + 2) === "]]";
      view.dispatch({ changes: { from, to, insert: closed ? text : `${text}]]` }, selection: { anchor: from + text.length + 2 } });
    };
    const hash = open.text.indexOf("#");
    if (hash >= 0) {
      const target = open.text.slice(2, hash).trim();
      const note = target ? resolveLink(target, path(), index()) : path();
      if (note === null) return null;
      const body = note === path() ? context.state.doc.toString() : bodyOf(note);
      const all = [...new Set(noteHeadings(body).map((h) => h.text))].filter((h) => !/[[\]|#]/.test(h));
      return { from: open.from + hash + 1, validFor: /^[^[\]|#\n]*$/, options: all.map((label, i) => ({ label, boost: Math.max(-99, -i), apply: write(label) })) };
    }
    return {
      from: open.from + 2,
      validFor: /^[^[\]|#\n]*$/,
      options: [...index().paths]
        .filter((p) => p !== path() && !/[[\]|#]/.test(p))
        .sort()
        .map((p) => ({ label: nameOf(p), detail: folderOf(p) || undefined, apply: write(linkTextFor(p, path(), index())) })),
    };
  };
}

export const PHOTO = /^\s*!\[\[(photos\/[^[\]|\n]+?\.(?:jpe?g|png|webp|gif))\]\]\s*$/i;
export const isPasted = (p: string) => p.startsWith("photos/pasted-");
export const photoUrl = (p: string) => `/${p.split("/").map(encodeURIComponent).join("/")}`;

/** A photo on a line of its own. Notebook pages are white, so they are shown inverted until clicked. */
class PhotoWidget extends WidgetType {
  readonly src: string;
  constructor(src: string) {
    super();
    this.src = src;
  }
  eq(o: PhotoWidget) {
    return o.src === this.src;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("div");
    box.className = "photo";
    const img = document.createElement("img");
    img.src = photoUrl(this.src);
    // Pasted pictures are shown as they are; only pages from the phone start as black paper.
    if (isPasted(this.src)) img.className = "pasted original";
    img.alt = isPasted(this.src) ? "pasted picture" : "photo from your phone";
    img.title = "click to switch between white and black paper";
    img.onload = () => view.requestMeasure();
    img.onerror = () => {
      box.textContent = `${this.src} is missing`;
      view.requestMeasure();
    };
    img.onclick = () => img.classList.toggle("original");
    box.append(img);
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

function photoLines(state: EditorState): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n);
    const m = PHOTO.exec(line.text);
    if (m) b.add(line.from, line.to, Decoration.replace({ widget: new PhotoWidget(m[1]!), block: true }));
  }
  return b.finish();
}
const photos = StateField.define<DecorationSet>({
  create: photoLines,
  update: (d, tr) => (tr.docChanged ? photoLines(tr.state) : d),
  provide: (f) => [EditorView.decorations.from(f), EditorView.atomicRanges.of((v) => v.state.field(f))],
});

export function jumpTo(view: EditorView, heading: string) {
  const at = findHeading(view.state.doc.toString(), heading);
  if (at === null) return;
  view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "start", yMargin: 60 }) });
  view.focus();
}

/** What a note's text needs to know of the notes around it. */
export type Around = { path: () => string; index: () => NoteIndex; bodyOf: (path: string) => string; follow: (target: string, heading: string | null) => void; openTopic: (name: string) => void };

/** Cmd+click on an address, a topic or a link goes there. */
const goes = (o: Around) =>
  EditorView.domEventHandlers({
    mousedown(e, view) {
      if (!e.metaKey) return false;
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
      if (pos === null) return false;
      const line = view.state.doc.lineAt(pos);
      const url = webAt(line.text, pos - line.from);
      if (url) {
        e.preventDefault();
        window.open(url);
        return true;
      }
      const topic = findTopics(view.state.doc.toString()).find((t) => pos >= t.at && pos <= t.at + 1 + t.name.length);
      if (topic) {
        e.preventDefault();
        o.openTopic(topicOf(topic.name));
        return true;
      }
      const link = linkAt(line.text, pos - line.from);
      if (!link || PHOTO.test(line.text)) return false;
      e.preventDefault();
      if (link.target || view.state.readOnly) o.follow(link.target, link.heading);
      else if (link.heading) jumpTo(view, link.heading);
      return true;
    },
  });

/** How a note looks, on its own page and shown in another. */
const reading = (o: Around, within: string[] = []): Extension => [
  markdown({ extensions: { remove: ["IndentedCode"] } }),
  syntaxHighlighting(STYLE),
  linkMarks(o.path, o.index),
  topicMarks,
  sizes,
  photos,
  embeds(o, within, reading),
  maths,
  webMarks,
  goes(o),
  EditorView.lineWrapping,
  THEME,
];

export function editorSetup(o: Around & { topics: () => string[]; done: () => void; say: (text: string) => void }): Extension {
  return [
    // Esc goes back, even with text selected. An open list of notes takes it first.
    Prec.highest(keymap.of([{ key: "Escape", run: (v) => completionStatus(v.state) !== "active" && (o.done(), true) }])),
    keymap.of([indentWithTab]),
    minimalSetup,
    reading(o),
    stops,
    folds(o.path),
    looked,
    autocompletion({ override: [complete(o.path, o.index, o.bodyOf), completeTopic(o.topics)], icons: false }),
    EditorView.contentAttributes.of({ spellcheck: "true", autocorrect: "on", "aria-label": "note" }),
    EditorView.domEventHandlers({
      paste(e, view) {
        const files = picturesIn(e.clipboardData);
        if (!files.length || e.clipboardData!.getData("text/plain")) return false;
        void addPictures(view, files, null, o.say);
        return true;
      },
      drop(e, view) {
        const files = picturesIn(e.dataTransfer);
        if (!files.length) return false;
        e.preventDefault();
        void addPictures(view, files, view.posAtCoords({ x: e.clientX, y: e.clientY }), o.say);
        return true;
      },
    }),
  ];
}
