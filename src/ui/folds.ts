/** Headings that close over what is under them, with an arrow beside each. */
import { codeFolding, ensureSyntaxTree, foldEffect, foldKeymap, foldable, foldedRanges, syntaxTree, unfoldEffect } from "@codemirror/language";
import { RangeSetBuilder, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, type DecorationSet, type ViewUpdate } from "@codemirror/view";

const KEY = "folds";
/** The closed headings of each note, by their words. */
const kept = (): Record<string, string[]> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    return {};
  }
};
export function moveFolds(from: string, to: string) {
  const { [from]: was, ...rest } = kept();
  if (was) localStorage.setItem(KEY, JSON.stringify({ ...rest, [to]: was }));
}

const HEADING = /^#{1,6}\s/;

/** The closed part of the page that hides `pos`, if any. */
export function foldOver(state: EditorState, pos: number): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null;
  foldedRanges(state).between(pos, pos, (from, to) => {
    if (pos > from && pos <= to) found = { from, to };
  });
  return found;
}
export function openFolds(view: EditorView, pos: number) {
  for (let f = foldOver(view.state, pos); f; f = foldOver(view.state, pos)) view.dispatch({ effects: unfoldEffect.of(f) });
}
/** The closed part that starts at the end of this line. */
function closedAt(state: EditorState, end: number) {
  let found: { from: number; to: number } | null = null;
  foldedRanges(state).between(end, end, (from, to) => {
    if (from === end) found = { from, to };
  });
  return found;
}

/** Closes what was closed when this note was last open. */
export function refold(view: EditorView, path: string | null) {
  const names = path && kept()[path];
  if (!names?.length) return;
  const { state } = view;
  ensureSyntaxTree(state, state.doc.length, 200);
  const effects = [];
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n);
    const range = HEADING.test(line.text) && names.includes(line.text) && foldable(state, line.from, line.to);
    if (range) effects.push(foldEffect.of(range));
  }
  if (effects.length) view.dispatch({ effects });
}

class Arrow extends WidgetType {
  readonly closed: boolean;
  constructor(closed: boolean) {
    super();
    this.closed = closed;
  }
  eq(o: Arrow) {
    return o.closed === this.closed;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = `cm-arrow${this.closed ? " closed" : ""}`;
    el.title = this.closed ? "open this part" : "close this part";
    el.setAttribute("role", "button");
    el.onmousedown = (e) => {
      e.preventDefault();
      const line = view.state.doc.lineAt(view.posAtDOM(el));
      const closed = closedAt(view.state, line.to);
      const range = closed ?? foldable(view.state, line.from, line.to);
      if (range) view.dispatch({ effects: (closed ? unfoldEffect : foldEffect).of(range) });
    };
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

function arrows(view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges)
    for (let at = from; at <= to; ) {
      const line = view.state.doc.lineAt(at);
      if (HEADING.test(line.text)) {
        const closed = closedAt(view.state, line.to) !== null;
        if (closed || foldable(view.state, line.from, line.to)) b.add(line.from, line.from, Decoration.widget({ widget: new Arrow(closed), side: -1 }));
      }
      at = line.to + 1;
    }
  return b.finish();
}

export function folds(path: () => string): Extension {
  return [
    codeFolding({ placeholderText: "…" }),
    keymap.of(foldKeymap),
    ViewPlugin.fromClass(
      class {
        marks: DecorationSet;
        constructor(view: EditorView) {
          this.marks = arrows(view);
        }
        update(u: ViewUpdate) {
          const turned = foldedRanges(u.startState) !== foldedRanges(u.state);
          if (u.docChanged || u.viewportChanged || turned || syntaxTree(u.startState) !== syntaxTree(u.state)) this.marks = arrows(u.view);
          if (!turned || !path()) return;
          const names: string[] = [];
          foldedRanges(u.state).between(0, u.state.doc.length, (from) => void names.push(u.state.doc.lineAt(from).text));
          const { [path()]: _was, ...rest } = kept();
          localStorage.setItem(KEY, JSON.stringify(names.length ? { ...rest, [path()]: names } : rest));
        }
      },
      { decorations: (p) => p.marks },
    ),
  ];
}
