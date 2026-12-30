import { memo, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { nameOf, unmarked, type Note } from "../core/note.ts";
import { PHOTO } from "./editor.ts";
import { COLUMN } from "./drawing.ts";
import { DARK, layOut } from "./picture.ts";

const W = 240;
const H = 180;
const PAD = 14;

/** The top of the page, small. Drawn once the tile is near the screen. */
function Picture({ note }: { note: Note }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = ref.current!;
    let on = true;
    const watch = new IntersectionObserver(
      ([e]) => {
        if (!e?.isIntersecting) return;
        watch.disconnect();
        void layOut(note, 1200, true).then((page) => {
          if (!on) return;
          // The column always fills the tile; what is drawn far beside it runs off the edge.
          const z = (W - 2 * PAD) / COLUMN;
          const dpr = window.devicePixelRatio;
          el.width = W * dpr;
          el.height = H * dpr;
          const pen = el.getContext("2d")!;
          pen.scale(dpr, dpr);
          pen.translate(PAD, PAD);
          pen.scale(z, z);
          page.draw(pen, 0, (H - PAD) / z, DARK);
        });
      },
      { rootMargin: "300px" },
    );
    watch.observe(el);
    return () => {
      on = false;
      watch.disconnect();
    };
  }, [note]);
  return <canvas ref={ref} aria-hidden />;
}

const Tile = memo(
  function Tile({ note, picked, onPick, onOpen }: { note: Note; picked: boolean; onPick: (path: string, more: boolean) => void; onOpen: (path: string) => void }) {
    const drawn = note.items.length > 0 || note.body.split("\n").some((l) => PHOTO.test(l));
    return (
      <button className={`tile${picked ? " picked" : ""}`} data-path={note.path} onClick={(e) => onPick(note.path, e.shiftKey || e.metaKey)} onDoubleClick={(e) => e.shiftKey || e.metaKey || onOpen(note.path)}>
        <span className="name">{nameOf(note.path)}</span>
        <span className="face">{drawn ? <Picture note={note} /> : <span className="words">{note.body.trim().slice(0, 500).split("\n").map(unmarked).join("\n")}</span>}</span>
      </button>
    );
  },
  (a, b) => a.picked === b.picked && a.onPick === b.onPick && a.onOpen === b.onOpen && a.note.path === b.note.path && a.note.body === b.note.body && JSON.stringify(a.note.items) === JSON.stringify(b.note.items),
);

type Held = { path: string; with: string[]; dx: number; dy: number; x: number; y: number; order: string[] };

export function Grid(p: {
  /** What to say when there are none. */
  none: string;
  notes: Note[];
  picked: string[];
  onPick: (path: string, more: boolean) => void;
  onOpen: (path: string) => void;
  onNew?: () => void;
  /** Tiles can be dragged about; told the new order. */
  onOrder?: (paths: string[]) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<Held | null>(null);
  const drop = useRef<(() => void) | null>(null);
  useEffect(() => () => drop.current?.(), []);

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    const tile = (e.target as HTMLElement).closest<HTMLElement>("[data-path]");
    if (!p.onOrder || e.button !== 0 || !tile) return;
    const path = tile.dataset.path!;
    const r = tile.getBoundingClientRect();
    const [sx, sy] = [e.clientX, e.clientY];
    const together = p.picked.includes(path) ? p.picked : [path];
    const rest = p.notes.map((n) => n.path).filter((o) => !together.includes(o));
    const group = p.notes.map((n) => n.path).filter((o) => together.includes(o));
    const scroller = box.current!.closest(".scroll")!;
    let now: Held | null = null;
    let [x, y] = [sx, sy];
    let frame = 0;

    const place = () => {
      // Every tile is the same size, so where the pointer is says which place it is over.
      const cells = [...box.current!.querySelectorAll<HTMLElement>(".tile")];
      const first = cells[0]!;
      const across = cells.filter((c) => c.offsetTop === first.offsetTop).length;
      const wide = across > 1 ? cells[1]!.offsetLeft - first.offsetLeft : first.offsetWidth;
      const tall = (cells[across]?.offsetTop ?? first.offsetTop + first.offsetHeight) - first.offsetTop;
      const o = box.current!.getBoundingClientRect();
      const col = Math.max(0, Math.min(across - 1, Math.floor((x - o.left - first.offsetLeft + box.current!.offsetLeft) / wide)));
      const row = Math.max(0, Math.floor((y - o.top - first.offsetTop + box.current!.offsetTop) / tall));
      const at = Math.max(0, Math.min(rest.length, row * across + col - (p.onNew ? 1 : 0)));
      now = { path, with: group, dx: sx - r.left, dy: sy - r.top, x, y, order: [...rest.slice(0, at), ...group, ...rest.slice(at)] };
      setHeld(now);
    };
    /** Held near the top or bottom, the grid scrolls. */
    const roll = () => {
      const s = scroller.getBoundingClientRect();
      const by = y < s.top + 50 ? -12 : y > s.bottom - 50 ? 12 : 0;
      const was = scroller.scrollTop;
      if (by) scroller.scrollTop += by;
      if (scroller.scrollTop !== was) place();
      frame = requestAnimationFrame(roll);
    };
    const move = (m: globalThis.PointerEvent) => {
      if (!(m.buttons & 1)) return end();
      [x, y] = [m.clientX, m.clientY];
      if (!now && Math.hypot(x - sx, y - sy) < 6) return;
      if (!now) frame = requestAnimationFrame(roll);
      place();
    };
    const end = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("keydown", key, true);
      drop.current = null;
      setHeld(null);
    };
    const up = () => {
      const done = now;
      end();
      if (!done) return;
      // The click that ends a drag is not a click on the tile.
      const stop = (c: MouseEvent) => c.stopPropagation();
      window.addEventListener("click", stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", stop, true));
      p.onOrder!(done.order);
    };
    const key = (k: KeyboardEvent) => {
      if (k.key !== "Escape" || !now) return;
      k.preventDefault();
      k.stopPropagation();
      end();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
    window.addEventListener("keydown", key, true);
    drop.current = end;
  };

  // The one held stays under the pointer, wherever its place in the grid is now.
  useLayoutEffect(() => {
    if (!held) return;
    const el = box.current!.querySelector<HTMLElement>(`[data-path="${CSS.escape(held.path)}"]`);
    if (!el) return;
    el.style.transform = "";
    const r = el.getBoundingClientRect();
    el.style.transform = `translate(${held.x - held.dx - r.left}px, ${held.y - held.dy - r.top}px)`;
    el.classList.add("held");
    return () => {
      el.style.transform = "";
      el.classList.remove("held");
    };
  }, [held]);

  const by = new Map(p.notes.map((n) => [n.path, n]));
  const notes = held ? held.order.flatMap((o) => by.get(o) ?? []) : p.notes;
  return (
    <div className="tiles" ref={box} onPointerDown={onDown}>
      {p.onNew ? (
        <button className="tile new" onClick={p.onNew} aria-label="new note">
          <span className="name" />
          <span className="face">+</span>
        </button>
      ) : null}
      {notes.map((n) => (
        <Tile key={n.path} note={n} picked={p.picked.includes(n.path)} onPick={p.onPick} onOpen={p.onOpen} />
      ))}
      {p.none && !p.notes.length ? <p className="none dim">{p.none}</p> : null}
    </div>
  );
}
