/**
 * What is drawn on a page, kept inside the text editor's own state: each item
 * holds the start of its line, which moves as the text above it changes, and
 * one undo history covers both the words and the drawing.
 */
import { invertedEffects } from "@codemirror/commands";
import { StateEffect, StateField, Transaction, type EditorState, type Extension, type Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { findLine, type Item, type SavedItem } from "../core/note.ts";

export type Placed = Item & { pos: number };

export const LINE = 26;
export const COLUMN = 640;

const setItems = StateEffect.define<readonly Placed[]>({
  map: (items, changes) => items.map((i) => ({ ...i, pos: changes.mapPos(i.pos, 1) })),
});

const atLineStart = (items: readonly Placed[], doc: Text) =>
  items.map((i) => {
    const pos = doc.lineAt(Math.min(i.pos, doc.length)).from;
    return pos === i.pos ? i : { ...i, pos };
  });

const field = StateField.define<readonly Placed[]>({
  create: () => [],
  update(items, tr) {
    let next = items;
    if (tr.docChanged && items.length) next = items.map((i) => ({ ...i, pos: tr.changes.mapPos(i.pos, 1) }));
    for (const e of tr.effects) if (e.is(setItems)) next = e.value;
    return next === items ? items : atLineStart(next, tr.state.doc);
  },
});

export const itemsOf = (state: EditorState) => state.field(field);

export function drawing(saved: SavedItem[]): Extension {
  return [
    field.init((state) => {
      const lines = state.doc.toString().split("\n");
      return saved.map(({ line, lineText, ...item }) => ({ ...item, pos: state.doc.line(findLine({ line, lineText }, lines) + 1).from }));
    }),
    // Undoing a change puts the items back exactly where they were before it.
    invertedEffects.of((tr) => {
      const was = tr.startState.field(field);
      return was !== tr.state.field(field) ? [setItems.of(was)] : [];
    }),
  ];
}

export function toSaved(state: EditorState): SavedItem[] {
  return itemsOf(state).map(({ pos, ...item }) => {
    const line = state.doc.lineAt(pos);
    return { ...item, line: line.number - 1, lineText: line.text };
  });
}

/** `quiet` changes are part of the change before them, and are undone with it. */
export function putItems(view: EditorView, items: readonly Placed[], quiet = false) {
  view.dispatch({ effects: setItems.of(items), annotations: quiet ? Transaction.addToHistory.of(false) : [] });
}

export const topOf = (view: EditorView, item: Placed) => view.lineBlockAt(item.pos).top + item.dy;

/**
 * Puts an item at `y` down the page, tied to the line there. Below the last
 * line, blank lines are added beside it, so there is text to tie it to and to
 * type in after it.
 */
export function place(view: EditorView, item: Item, y: number) {
  const { doc } = view.state;
  const others = itemsOf(view.state).filter((i) => i.id !== item.id);
  const bottom = view.lineBlockAt(doc.length).bottom;
  const missing = Math.max(0, Math.ceil((y + item.h - bottom) / LINE) + 1);
  const pad = y + item.h > bottom ? missing : 0;
  let pos: number;
  let dy: number;
  if (y >= bottom) {
    const row = Math.floor((y - bottom) / LINE);
    pos = doc.length + 1 + row;
    dy = y - bottom - row * LINE;
  } else {
    const block = view.lineBlockAtHeight(Math.max(0, y));
    pos = block.from;
    dy = y - block.top;
  }
  view.dispatch({ changes: pad ? { from: doc.length, insert: "\n".repeat(pad) } : undefined, effects: setItems.of([...others, { ...item, pos, dy }]) });
}
