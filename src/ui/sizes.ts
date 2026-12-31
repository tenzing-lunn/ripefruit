/** Highlighted words made bigger or smaller. The signs that say so are kept out of sight. */
import { EditorState, Prec, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, keymap, type DecorationSet } from "@codemirror/view";
import { findMath, proseLines } from "../core/note.ts";
import { resizeLine, sizedIn, unsized } from "../core/sizes.ts";

type Part = { from: number; open: number; close: number; to: number; size: number };
type Parts = { parts: Part[]; words: DecorationSet; signs: DecorationSet };

function find(state: EditorState): Parts {
  const body = state.doc.toString();
  const parts = body.includes("</span>")
    ? proseLines(body).flatMap(({ line, at, inCode }) => sizedIn(line).filter((s) => !inCode(s.from)).map((s) => ({ from: at + s.from, open: at + s.open, close: at + s.close, to: at + s.to, size: s.size })))
    : [];
  const hide = Decoration.replace({});
  return {
    parts,
    words: Decoration.set(parts.filter((s) => s.close > s.open).map((s) => Decoration.mark({ attributes: { style: `font-size:${s.size}px;line-height:1.3` } }).range(s.open, s.close))),
    signs: Decoration.set(parts.flatMap((s) => [hide.range(s.from, s.open), hide.range(s.close, s.to)])),
  };
}

const field = StateField.define<Parts>({
  create: find,
  update: (was, tr) => (tr.docChanged ? find(tr.state) : was),
  provide: (f) => [
    // Inside the marks of a heading, whose own size would win.
    Prec.highest(EditorView.decorations.from(f, (s) => s.words)),
    EditorView.decorations.from(f, (s) => s.signs),
    EditorView.atomicRanges.of((v) => v.state.field(f).signs),
  ],
});

/** When one sign is deleted, or every word between the two, the rest of them goes too. */
const tidy = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !(tr.isUserEvent("delete") || tr.isUserEvent("input") || tr.isUserEvent("move"))) return tr;
  const changes: { from: number; to: number }[] = [];
  const gone = (from: number, to: number) => tr.changes.mapPos(to, -1) - tr.changes.mapPos(from, 1) < to - from;
  for (const s of tr.startState.field(field).parts) {
    const [open, close] = [gone(s.from, s.open), gone(s.close, s.to)];
    if (open && close) continue;
    const empty = !open && !close && tr.changes.mapPos(s.open, -1) >= tr.changes.mapPos(s.close, 1);
    if (!open && !close && !empty) continue;
    if (!open) changes.push({ from: tr.changes.mapPos(s.from, 1), to: tr.changes.mapPos(s.open, -1) });
    if (!close) changes.push({ from: tr.changes.mapPos(s.close, 1), to: tr.changes.mapPos(s.to, -1) });
  }
  return changes.length ? [tr, { changes, sequential: true }] : tr;
});

/** Deleting beside a hidden sign deletes the letter past it. */
const past = (by: -1 | 1) => (view: EditorView) => {
  const { main } = view.state.selection;
  if (!main.empty) return false;
  const signs = view.state.field(field).parts.flatMap((s) => [[s.from, s.open], [s.close, s.to]] as const);
  let at = main.head;
  for (let s; (s = signs.find(([a, b]) => (by < 0 ? b : a) === at)); ) at = by < 0 ? s[0] : s[1];
  if (at !== main.head) view.dispatch({ selection: { anchor: at } });
  return false;
};

/** Makes what is highlighted one step bigger (1) or smaller (-1). */
export function resize(view: EditorView, by: 1 | -1): boolean {
  const { state } = view;
  const { main } = state.selection;
  if (main.empty) return false;
  const body = state.doc.toString();
  const sums = findMath(body);
  const changes: { from: number; to: number; insert: string }[] = [];
  let [from, to, moved] = [-1, -1, 0];
  for (const { line, at } of proseLines(body)) {
    const end = at + line.length;
    if (end <= main.from || at >= main.to || /^\s*!\[\[/.test(line)) continue;
    const done = resizeLine(line, main.from - at, main.to - at, by, sums.filter((m) => m.from >= at && m.to <= end).map((m) => ({ from: m.from - at, to: m.to - at })));
    if (!done) continue;
    changes.push({ from: at, to: end, insert: done.line });
    if (from < 0) from = at + done.from;
    to = at + moved + done.to;
    moved += done.line.length - line.length;
  }
  if (!changes.length) return true;
  const back = main.anchor > main.head;
  view.dispatch({ changes, selection: { anchor: back ? to : from, head: back ? from : to }, userEvent: "size" });
  return true;
}

export const sizes: Extension = [
  field,
  tidy,
  EditorView.clipboardOutputFilter.of(unsized),
  Prec.high(
    keymap.of([
      { key: "Backspace", run: past(-1) },
      { key: "Delete", run: past(1) },
      { key: "Mod-=", run: (v) => resize(v, 1) },
      { key: "Mod-+", run: (v) => resize(v, 1) },
      { key: "Mod--", run: (v) => resize(v, -1) },
    ]),
  ),
];
