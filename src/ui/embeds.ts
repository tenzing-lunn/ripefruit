/** ![[Note]] and ![[Note#Heading]] on a line of their own: that note, shown in this one. It is changed in its own page. */
import { EditorState, Prec, StateField, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, keymap, type DecorationSet } from "@codemirror/view";
import { linkHeading, linkTarget, linkTextFor, newNoteIdFor, resolveLink, sectionOf, type NoteIndex } from "../core/links.ts";
import { findEmbeds, findLinks, nameOf } from "../core/note.ts";
import { notesChanged, type Around } from "./editor.ts";

const DEEP = 4;

/** What a box shows. `also` is everything else its look depends on: where its links lead, and the notes shown inside it. */
type Shown = { target: string; heading: string | null; path: string | null; text: string; why: string; also: string };

function look(inside: string, from: string, within: string[], index: NoteIndex, bodyOf: (path: string) => string): Shown {
  const target = linkTarget(inside);
  const heading = linkHeading(inside);
  const path = target ? resolveLink(target, from, index) : from || null;
  const shown = { target, heading, path, text: "", why: "", also: "" };
  if (!path) return { ...shown, why: "no note has this name yet" };
  if (within.includes(keyOf(path, heading)) || within.length > DEEP) return { ...shown, why: "not shown again inside itself" };
  const text = heading ? sectionOf(bodyOf(path), heading) : bodyOf(path);
  if (text === null) return { ...shown, why: `no heading called ${heading}` };
  if (!text.trim()) return { ...shown, why: "nothing typed in it" };
  const links = findLinks(text).map((l) => resolveLink(linkTarget(l.inside), path, index));
  const inner = findEmbeds(text).map((e) => look(e.inside, path, [...within, keyOf(path, heading)], index, bodyOf));
  return { ...shown, text: text.replace(/^(?:[ \t]*\n)+|\s+$/g, ""), also: JSON.stringify([links, inner]) };
}
const keyOf = (path: string, heading: string | null) => (heading ? `${path}#${heading.toLowerCase()}` : path);

class NoteWidget extends WidgetType {
  readonly shown: Shown;
  readonly from: string;
  readonly within: string[];
  readonly o: Around;
  readonly read: (o: Around, within: string[]) => Extension;
  constructor(shown: Shown, from: string, within: string[], o: Around, read: NoteWidget["read"]) {
    super();
    this.shown = shown;
    this.from = from;
    this.within = within;
    this.o = o;
    this.read = read;
  }
  eq(w: NoteWidget) {
    return JSON.stringify(w.shown) === JSON.stringify(this.shown) && w.from === this.from;
  }
  toDOM(view: EditorView) {
    const { path, heading, target, text, why } = this.shown;
    const { o, from } = this;
    const el = document.createElement("div");
    el.className = "shown";
    const box = el.appendChild(document.createElement("div"));
    const name = box.appendChild(document.createElement("div"));
    name.className = "shown-name";
    name.textContent = path ? nameOf(path) : target;
    name.title = path ? "cmd+click to open" : "cmd+click to start this note";
    if (path && text) {
      // Its links mean what they mean in that note, so they are said again from the open one.
      const inner: Around = {
        ...o,
        path: () => path,
        follow: (to, h) => {
          const there = to ? resolveLink(to, path, o.index()) : path;
          o.follow(there ? linkTextFor(there, from, o.index()) : newNoteIdFor(to, path), h);
        },
      };
      const v = new EditorView({
        parent: box,
        state: EditorState.create({
          doc: text,
          extensions: [
            this.read(inner, [...this.within, keyOf(path, heading)]),
            EditorState.readOnly.of(true),
            EditorView.editable.of(false),
            EditorView.contentAttributes.of({ "aria-label": nameOf(path) }),
            EditorView.updateListener.of((u) => void (u.geometryChanged && view.requestMeasure())),
          ],
        }),
      });
      views.set(el, v);
    } else {
      const p = box.appendChild(document.createElement("div"));
      p.className = "dim";
      p.textContent = why;
    }
    const onDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      if (e.metaKey && name.contains(e.target as Node)) {
        e.preventDefault();
        e.stopPropagation();
        o.follow(path ? linkTextFor(path, from, o.index()) : target, heading);
      } else if (!e.metaKey && !view.state.readOnly) {
        // A click shows what was typed, to change or delete it.
        e.preventDefault();
        e.stopPropagation();
        view.dispatch({ selection: { anchor: view.state.doc.lineAt(view.posAtDOM(el)).to } });
        view.focus();
      }
    };
    // Before the text inside takes it for a click of its own.
    el.addEventListener("mousedown", onDown, true);
    return el;
  }
  destroy(el: HTMLElement) {
    views.get(el)?.destroy();
  }
  ignoreEvent() {
    return true;
  }
}
const views = new WeakMap<HTMLElement, EditorView>();

/** The arrow keys stop at a box on the way instead of stepping over it. */
const step = (by: 1 | -1) => (view: EditorView) => {
  const { main } = view.state.selection;
  if (!main.empty) return false;
  const { doc } = view.state;
  const here = doc.lineAt(main.head).number;
  const to = doc.lineAt(view.moveVertically(main, by > 0).head).number;
  const met = findEmbeds(doc.toString()).map((e) => doc.lineAt(e.from)).filter((l) => (l.number - here) * by > 0 && (to - l.number) * by >= 0);
  const line = by > 0 ? met[0] : met.at(-1);
  if (!line) return false;
  view.dispatch({ selection: { anchor: line.to }, scrollIntoView: true });
  return true;
};
export const stops = Prec.high(keymap.of([{ key: "ArrowDown", run: step(1) }, { key: "ArrowUp", run: step(-1) }]));

export function embeds(o: Around, within: string[], read: NoteWidget["read"]): Extension {
  const draw = (state: EditorState): DecorationSet => {
    const from = o.path();
    const chain = within.length ? within : [from];
    const out: Range<Decoration>[] = [];
    for (const e of findEmbeds(state.doc.toString())) {
      const widget = new NoteWidget(look(e.inside, from, chain, o.index(), o.bodyOf), from, chain, o, read);
      // With the cursor on its line, what was typed is there too.
      const typing = !state.readOnly && state.selection.ranges.some((r) => r.from <= e.to && r.to >= e.from);
      out.push(typing ? Decoration.widget({ widget, block: true, side: 1 }).range(e.to) : Decoration.replace({ widget, block: true }).range(e.from, e.to));
    }
    return Decoration.set(out);
  };
  return StateField.define<DecorationSet>({
    create: draw,
    update: (was, tr) => (tr.docChanged || tr.effects.some((e) => e.is(notesChanged)) || (tr.selection && was.size) ? draw(tr.state) : was),
    provide: (f) => EditorView.decorations.from(f),
  });
}
