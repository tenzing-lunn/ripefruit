import { redo, undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode, type Ref } from "react";
import { flushSync } from "react-dom";
import type { Moved } from "../core/api.ts";
import { noteIndex, type NoteIndex } from "../core/links.ts";
import { nameFromText, nameOf, type Item, type Note, type Pt } from "../core/note.ts";
import { Box } from "./box.tsx";
import { COLUMN, LINE, drawing, itemsOf, place, putItems, toSaved, topOf, type Placed } from "./drawing.ts";
import { foldOver, openFolds, refold } from "./folds.ts";
import { resize } from "./sizes.ts";
import { unsized } from "../core/sizes.ts";
import { tooThin } from "./shape.ts";
import { editorSetup, jumpTo, lookFor, notesChanged, wordsAt } from "./editor.ts";

export type Tool = "select" | "type" | "shape" | "pen";
const TOOLS: Tool[] = ["select", "type", "shape", "pen"];

/** Where you were in a note: the cursor, and which words were at the top of the window, `off` pixels above it. */
export type Spot = { anchor: number; head: number; top: number; off: number };

export type PageHandle = {
  spot(): Spot;
  /** Saves, then lets `f` move notes about, this one maybe among them. */
  around(f: () => Promise<Moved>): Promise<Moved>;
  /** Saves, gives an unnamed note its name, and returns where it is; null if there was nothing to keep. Throws if it could not be saved. */
  leave(): Promise<string | null>;
  flush(): Promise<string | null>;
  /** The note as it is now, saved or not, and the words selected in it. */
  now(): { note: Note; selected: string };
  /** Opens the box that looks for words in this note. */
  find(): void;
  focus(): void;
};

type Drag =
  | { kind: "draw"; pen: boolean; pts: Pt[] }
  | { kind: "move" | "size"; id: string; sx: number; sy: number; dx: number; dy: number };

export const shortDate = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function Page(p: {
  /** null: a new note, not in the folder until something is in it. */
  note: Note | null;
  name?: string;
  /** Where a new note goes. */
  folder?: string;
  first?: string;
  heading: string | null;
  /** Coming back to a note: where you were in it. */
  spot?: Spot;
  notes: Note[];
  bar: ReactNode;
  below: ReactNode;
  handle: Ref<PageHandle>;
  onFollow: (target: string, heading: string | null) => void;
  /** Topics used in any note, for finishing one being typed. */
  topics: string[];
  onTopic: (name: string) => void;
  onPath: (path: string) => void;
  onSay: (text: string) => void;
  /** Why the note is not saved; "" once it is. */
  onUnsaved: (why: string) => void;
  onDone: () => void;
}) {
  const props = useRef(p);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const draft = useRef<SVGPolylineElement>(null);
  const [, redraw] = useState(0);
  /** Line heights are guesses until the first measure, so nothing drawn is shown before it. */
  const [ready, setReady] = useState(false);
  const [tool, setTool] = useState<Tool>("type");
  const [selected, setSelected] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragging = useRef<Drag | null>(null);
  const [title, setTitle] = useState(p.note ? nameOf(p.note.path) : (p.name ?? ""));
  const titleNow = useRef(title);
  const [finding, setFinding] = useState<{ words: string; n: number } | null>(null);
  const finder = useRef<HTMLInputElement>(null);
  const index = useRef<NoteIndex>(noteIndex(p.notes.map((n) => n.path)));
  /** When words were last typed in a box: typing on within a moment is one step to undo. */
  const burst = useRef({ id: "", at: 0 });

  /** The file behind the page. `base` is the text it had when last read or written. */
  const file = useRef({
    path: p.note?.path ?? null,
    base: p.note?.body ?? "",
    named: Boolean(p.note || p.name),
    edits: 0,
    saved: 0,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
    queue: Promise.resolve() as Promise<unknown>,
  });

  useLayoutEffect(() => {
    props.current = p;
  });

  /** One thing at a time happens to the file, in order. */
  const inTurn = useCallback(<T,>(f: () => Promise<T>): Promise<T> => {
    const next = file.current.queue.then(f, f);
    file.current.queue = next.catch(() => {});
    return next;
  }, []);

  const saveNow = useCallback(async () => {
    const f = file.current;
    clearTimeout(f.timer);
    const v = view.current;
    if (!v || f.edits === f.saved) return;
    const edits = f.edits;
    const body = v.state.doc.toString();
    const items = toSaved(v.state);
    if (!f.path) {
      if (!body.trim() && !items.length) {
        f.saved = edits;
        return;
      }
      f.path = await window.fruit.create(titleNow.current || "Untitled", body, items, props.current.folder);
      f.base = body;
    } else {
      const done = await window.fruit.save(f.path, f.base, body, items);
      f.base = body;
      if (done.conflict) {
        const same = done.path === f.path;
        f.path = done.path;
        titleNow.current = nameOf(done.path);
        setTitle(titleNow.current);
        props.current.onSay(same ? "this note was deleted somewhere else; it is back" : `changed somewhere else too; yours is kept as ${nameOf(done.path)}`);
      }
    }
    f.saved = edits;
    if (f.path) props.current.onPath(f.path);
  }, []);

  const flush = useCallback(async () => {
    try {
      await inTurn(saveNow);
    } catch (e) {
      // Said until it works, and tried again by itself.
      props.current.onUnsaved((e as Error).message);
      clearTimeout(file.current.timer);
      if (view.current) file.current.timer = setTimeout(() => void flushed.current().catch(() => {}), 3000);
      throw e;
    }
    props.current.onUnsaved("");
    return file.current.path;
  }, [inTurn, saveNow]);
  const flushed = useRef(flush);

  const edited = useCallback(() => {
    const f = file.current;
    f.edits++;
    clearTimeout(f.timer);
    f.timer = setTimeout(() => flush().catch(() => {}), 500);
  }, [flush]);

  /** Brings in what the file says if it changed somewhere else and nothing here is unsaved. */
  const reread = useCallback(async () => {
    const f = file.current;
    const v = view.current;
    if (!f.path || !v || f.edits !== f.saved) return;
    const note = await window.fruit.open(f.path).catch(() => null);
    if (!note || note.body === f.base || f.edits !== f.saved || view.current !== v) return;
    const old = v.state.doc.toString();
    const now = note.body;
    let a = 0;
    while (a < old.length && a < now.length && old[a] === now[a]) a++;
    let b = 0;
    while (b < old.length - a && b < now.length - a && old[old.length - 1 - b] === now[now.length - 1 - b]) b++;
    f.base = now;
    v.dispatch({ changes: { from: a, to: old.length - b, insert: now.slice(a, now.length - b) } });
    f.saved = f.edits; // what came in is already in the file
    clearTimeout(f.timer);
  }, []);

  const rename = useCallback(
    (name: string) =>
      inTurn(async () => {
        await saveNow();
        const f = file.current;
        f.named = true;
        if (!f.path) return;
        const done = await window.fruit.rename(f.path, name);
        f.path = done.moved[0]?.[1] ?? f.path;
        titleNow.current = nameOf(f.path);
        setTitle(titleNow.current);
        props.current.onPath(f.path);
        if (done.failed.length) props.current.onSay(`links not changed in ${done.failed.map(nameOf).join(", ")}`);
        await reread();
      }),
    [inTurn, reread, saveNow],
  );

  useImperativeHandle(
    p.handle,
    () => ({
      spot() {
        const v = view.current!;
        const { anchor, head } = v.state.selection.main;
        const edge = host.current!.closest(".scroll")!.getBoundingClientRect().top;
        const above = edge - v.documentTop;
        // Above the text is the name: the top of the page.
        if (above <= 0) return { anchor, head, top: -1, off: 0 };
        const line = v.lineBlockAtHeight(above);
        return { anchor, head, top: line.from, off: edge - (v.coordsAtPos(line.from)?.top ?? v.documentTop + line.top) };
      },
      around: (f) =>
        inTurn(async () => {
          await saveNow();
          const done = await f();
          const mine = file.current;
          const to = done.moved.find(([from]) => from === mine.path)?.[1];
          if (to) {
            mine.named ||= nameOf(to) !== nameOf(mine.path!);
            mine.path = to;
            titleNow.current = nameOf(to);
            setTitle(titleNow.current);
          }
          await reread();
          return done;
        }),
      flush,
      async leave() {
        await flush();
        const f = file.current;
        const v = view.current;
        if (f.path && !f.named && v) {
          const boxes = itemsOf(v.state).map((i) => i.text ?? "").join("\n");
          await rename(nameFromText(v.state.doc.toString()) || nameFromText(boxes) || shortDate(Date.now()));
        }
        return f.path;
      },
      now() {
        const { state } = view.current!;
        const range = state.selection.main;
        const path = file.current.path ?? `${titleNow.current || "Untitled"}.md`;
        return { note: { path, body: state.doc.toString(), created: 0, items: toSaved(state) }, selected: unsized(state.sliceDoc(range.from, range.to)) };
      },
      find() {
        // At once, or the first letters typed would go into the note.
        flushSync(() => setFinding((f) => f ?? { words: "", n: 0 }));
        finder.current?.select();
      },
      focus: () => view.current?.focus(),
    }),
    [flush, inTurn, rename, reread, saveNow],
  );

  useEffect(() => {
    const { note, first = "", heading, spot } = props.current;
    const body = note?.body ?? first;
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: body,
        selection: { anchor: note ? 0 : body.length },
        extensions: [
          drawing(note?.items ?? []),
          editorSetup({
            path: () => file.current.path ?? "",
            index: () => index.current,
            bodyOf: (path) => props.current.notes.find((n) => n.path === path)?.body ?? "",
            follow: (target, h) => props.current.onFollow(target, h),
            topics: () => props.current.topics,
            openTopic: (name) => props.current.onTopic(name),
            done: () => props.current.onDone(),
            say: (text) => props.current.onSay(text),
          }),
          EditorView.updateListener.of((u) => {
            const moved = itemsOf(u.startState) !== itemsOf(u.state);
            if (u.docChanged || moved) edited();
            if (u.docChanged || moved || u.geometryChanged || u.startState.selection.main.empty !== u.state.selection.main.empty) redraw((n) => n + 1);
          }),
        ],
      }),
    });
    view.current = v;
    refold(v, file.current.path);
    if (first) edited();
    v.requestMeasure({ read: () => {}, write: () => setReady(true) });
    if (heading) jumpTo(v, heading);
    else v.focus();
    if (spot) {
      const end = v.state.doc.length;
      v.dispatch({
        selection: { anchor: Math.min(spot.anchor, end), head: Math.min(spot.head, end) },
        effects: spot.top < 0 ? [] : EditorView.scrollIntoView(Math.min(spot.top, end), { y: "start", yMargin: -spot.off }),
      });
    }
    const f = file.current;
    return () => {
      clearTimeout(f.timer);
      view.current = null;
      v.destroy();
    };
  }, [edited]);

  useEffect(() => {
    index.current = noteIndex(p.notes.map((n) => n.path));
    view.current?.dispatch({ effects: notesChanged.of(null) });
    void inTurn(reread);
  }, [p.notes, inTurn, reread]);

  const pick = useCallback((next: Tool) => {
    (document.activeElement as HTMLElement | null)?.blur();
    setTool(next);
    setSelected(null);
    setFocused(null);
    if (next === "type") view.current?.focus();
  }, []);

  useEffect(() => {
    const onBlur = () => void flush().catch(() => {});
    const onKey = (e: KeyboardEvent) => {
      const v = view.current;
      if (e.defaultPrevented || !v) return;
      const digit = e.altKey && !e.metaKey && !e.ctrlKey ? TOOLS[["Digit1", "Digit2", "Digit3", "Digit4"].indexOf(e.code)] : undefined;
      if (digit) {
        e.preventDefault();
        pick(digit);
        return;
      }
      const el = e.target as HTMLElement;
      const typing = el.isContentEditable || el.tagName === "INPUT" || el.tagName === "TEXTAREA";
      if (e.key === "Escape" && !el.closest(".learn")) {
        e.preventDefault();
        if (selected) setSelected(null);
        else if (tool !== "type") pick("type");
        else props.current.onDone();
      } else if (typing) return;
      else if (e.metaKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        (e.shiftKey ? redo : undo)(v);
      } else if ((e.key === "Backspace" || e.key === "Delete") && selected) {
        e.preventDefault();
        putItems(v, itemsOf(v.state).filter((i) => i.id !== selected));
        setSelected(null);
      }
    };
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onKey);
    };
  }, [flush, pick, selected, tool]);

  const v = view.current;
  const items = v && ready ? itemsOf(v.state) : [];
  /** Without those under a closed heading. */
  const seen = v ? items.filter((i) => !foldOver(v.state, i.pos)) : [];

  // What is looked for, in the text and in the boxes, from the top of the page down.
  const words = finding?.words ?? "";
  const found = v && words
    ? [
        ...wordsAt(v.state.doc.toString(), words).map((from) => ({ from, id: "", top: v.lineBlockAt(from).top })),
        ...items.filter((i) => wordsAt(i.text ?? "", words).length).map((i) => ({ from: -1, id: i.id, top: topOf(v, i) })),
      ].sort((a, b) => a.top - b.top || a.from - b.from)
    : [];
  const shown = finding && found.length ? found[((finding.n % found.length) + found.length) % found.length]! : null;
  const [from, id] = [shown?.from ?? -1, shown?.id ?? ""];
  useEffect(() => {
    const under = id ? itemsOf(view.current!.state).find((i) => i.id === id)?.pos : from;
    if (under !== undefined && under >= 0) openFolds(view.current!, under);
    view.current?.dispatch({ effects: [lookFor.of({ words, now: from }), ...(from >= 0 ? [EditorView.scrollIntoView(from, { y: "center" })] : [])] });
    if (id) host.current?.parentElement?.querySelector(`.box[data-item="${id}"]`)?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [words, from, id]);
  const endFind = () => {
    setFinding(null);
    if (from >= 0) v?.dispatch({ selection: { anchor: from, head: from + words.length } });
    v?.focus();
  };

  const at = (e: PointerEvent): Pt => {
    const r = host.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  const start = (d: Drag, e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragging.current = d;
    setDrag(d);
  };

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !v || tool === "type") return;
    const target = e.target as HTMLElement;
    const id = target.closest<HTMLElement>("[data-item]")?.dataset.item;
    if (tool === "select") {
      setSelected(id ?? null);
      if (id) start({ kind: target.closest("[data-grip]") ? "size" : "move", id, sx: e.clientX, sy: e.clientY, dx: 0, dy: 0 }, e);
      return;
    }
    if (tool === "shape" && target.closest(".box-text")) return; // the click goes into its words
    (document.activeElement as HTMLElement | null)?.blur();
    setFocused(null);
    start({ kind: "draw", pen: tool === "pen", pts: [at(e)] }, e);
  };

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = dragging.current;
    if (!d || !(e.buttons & 1)) return; // a move without the button held is not part of the drawing
    if (d.kind === "draw") {
      for (const c of e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]) {
        const q = at({ clientX: c.clientX, clientY: c.clientY } as PointerEvent);
        const last = d.pts[d.pts.length - 1]!;
        if (Math.hypot(q[0] - last[0], q[1] - last[1]) >= 2.5) d.pts.push(q);
      }
      draft.current?.setAttribute("points", d.pts.map((q) => q.join(",")).join(" "));
    } else {
      dragging.current = { ...d, dx: e.clientX - d.sx, dy: e.clientY - d.sy };
      setDrag(dragging.current);
    }
  };

  const sized = (i: Placed, d: Drag | null): Placed =>
    d?.kind === "size" && d.id === i.id ? { ...i, w: Math.max(60, i.w + d.dx), h: i.kind === "box" ? i.h : Math.max(2 * LINE, i.h + d.dy) } : i;

  const onUp = () => {
    const d = dragging.current;
    dragging.current = null;
    setDrag(null);
    if (!d || !v) return;
    if (d.kind !== "draw") {
      const item = items.find((i) => i.id === d.id);
      if (!item || (!d.dx && !d.dy)) return;
      if (d.kind === "move") place(v, { ...item, x: item.x + d.dx }, topOf(v, item) + d.dy);
      else putItems(v, items.map((i) => sized(i, d)));
      return;
    }
    draft.current?.setAttribute("points", "");
    const xs = d.pts.map((q) => q[0]);
    const ys = d.pts.map((q) => q[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    const w = Math.max(...xs) - x;
    const h = Math.max(...ys) - y;
    const id = crypto.randomUUID();
    if (d.pen) {
      const pts = d.pts.map((q): Pt => [Math.round((q[0] - x) * 10) / 10, Math.round((q[1] - y) * 10) / 10]);
      place(v, { id, kind: "stroke", x, w, h, dy: 0, pts: pts.length > 1 ? pts : [pts[0]!, pts[0]!] }, y);
      return;
    }
    // Barely moved: a click, so a plain box from there to the edge of the text. Otherwise the drawn shape.
    let item: Item;
    let top = y;
    if (Math.max(w, h) < 8) {
      item = { id, kind: "box", x, w: Math.max(COLUMN - x, 120), h: LINE, dy: 0, text: "" };
      top = y - LINE / 2;
    } else if (tooThin(d.pts)) {
      p.onSay("too thin to write in; for lines, use the pen");
      return;
    } else {
      // Too small to write in: made bigger around its middle.
      const bw = Math.max(w, 80);
      const bh = Math.max(h, 2 * LINE);
      item = { id, kind: "shape", x: x - (bw - w) / 2, w: bw, h: bh, dy: 0, text: "", pts: d.pts.map((q): Pt => [(q[0] - x) / Math.max(w, 1), (q[1] - y) / Math.max(h, 1)]) };
      top = Math.max(0, y - (bh - h) / 2);
    }
    place(v, item, top);
    setFocused(id);
  };

  const change = (id: string, patch: Partial<Placed>, quiet: boolean) => {
    if (v) putItems(v, itemsOf(v.state).map((i) => (i.id === id ? { ...i, ...patch } : i)), quiet);
  };

  return (
    <div className={`page tool-${tool}`}>
      <div className="bar">
        {p.bar}
        <span className="tools">
          {TOOLS.map((t, i) => (
            <button key={t} className={tool === t ? "on" : undefined} title={`option+${i + 1}`} onClick={() => pick(t)}>
              {t}
            </button>
          ))}
        </span>
        {tool === "type" && v && !v.state.selection.main.empty ? (
          <span className="tools">
            {([["smaller", "cmd+-", -1], ["bigger", "cmd++", 1]] as const).map(([word, keys, by]) => (
              <button key={word} title={keys} onMouseDown={(e) => e.preventDefault()} onClick={() => resize(v, by)}>{word}</button>
            ))}
          </span>
        ) : null}
        {finding ? (
          <span className="finding">
            <input
              ref={finder}
              className="find"
              value={finding.words}
              placeholder="find in this note"
              aria-label="find in this note"
              spellCheck={false}
              onChange={(e) => setFinding({ words: e.target.value, n: 0 })}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== "Escape") return;
                e.preventDefault();
                if (e.key === "Escape") endFind();
                else setFinding({ words, n: finding.n + (e.shiftKey ? -1 : 1) });
              }}
            />
            <span className="dim">{!words ? "" : shown ? `${found.indexOf(shown) + 1} of ${found.length}` : "none"}</span>
          </span>
        ) : null}
      </div>
      <div className="scroll">
        <div className="sheet" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <input
            className="title"
            value={title}
            placeholder="name"
            aria-label="name of the note"
            spellCheck={false}
            onPointerDown={(e) => e.stopPropagation()}
            onChange={(e) => {
              titleNow.current = e.target.value;
              setTitle(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              v?.focus();
            }}
            onBlur={() => {
              const path = file.current.path;
              const name = titleNow.current.trim();
              if (path && !name && file.current.named) {
                titleNow.current = nameOf(path);
                setTitle(titleNow.current);
              } else if (name && (!path || name !== nameOf(path))) rename(name).catch((e: Error) => p.onSay(`not renamed: ${e.message}`));
            }}
          />
          <div className="paper">
            <div ref={host} />
            <div className="layer">
              <svg className="ink" aria-hidden>
                {v
                  ? seen.map((i) => {
                      if (i.kind !== "stroke") return null;
                      const d = drag?.kind === "move" && drag.id === i.id ? drag : null;
                      const points = i.pts!.map((q) => q.join(",")).join(" ");
                      return (
                        <g key={i.id} data-item={i.id} className={selected === i.id ? "selected" : undefined} transform={`translate(${i.x + (d?.dx ?? 0)} ${topOf(v, i) + (d?.dy ?? 0)})`}>
                          <polyline points={points} />
                          <polyline className="hit" points={points} />
                        </g>
                      );
                    })
                  : null}
              </svg>
              {v
                ? seen.map((i) => {
                    if (i.kind === "stroke") return null;
                    const d = drag?.kind === "move" && drag.id === i.id ? drag : null;
                    const s = sized(i, drag);
                    return (
                      <Box
                        key={i.id}
                        item={d ? { ...s, x: s.x + d.dx } : s}
                        top={topOf(v, i) + (d?.dy ?? 0)}
                        editable={tool === "type" || tool === "shape"}
                        selected={selected === i.id}
                        focus={focused === i.id}
                        onText={(text) => {
                          const b = burst.current;
                          const on = b.id === i.id && Date.now() - b.at < 1500;
                          burst.current = { id: i.id, at: Date.now() };
                          change(i.id, { text }, on);
                        }}
                        found={i.id === id ? "now" : words && wordsAt(i.text ?? "", words).length ? "some" : ""}
                        onGrow={(to) => change(i.id, to, true)}
                        onEmpty={() => putItems(v, itemsOf(v.state).filter((o) => o.id !== i.id), true)}
                        onUndo={(again) => {
                          burst.current = { id: "", at: 0 };
                          (again ? redo : undo)(v);
                        }}
                      />
                    );
                  })
                : null}
              <svg className={`ink draft ${tool}`} aria-hidden>
                <polyline ref={draft} />
              </svg>
            </div>
          </div>
          {p.below}
        </div>
      </div>
    </div>
  );
}
