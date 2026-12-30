import { memo, useEffect, useRef } from "react";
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
  function Tile({ note, picked, onOpen }: { note: Note; picked: boolean; onOpen: (path: string, shift: boolean) => void }) {
    const drawn = note.items.length > 0 || note.body.split("\n").some((l) => PHOTO.test(l));
    return (
      <button className={`tile${picked ? " picked" : ""}`} data-path={note.path} onClick={(e) => onOpen(note.path, e.shiftKey)}>
        <span className="face">{drawn ? <Picture note={note} /> : <span className="words">{note.body.trim().slice(0, 500).split("\n").map(unmarked).join("\n")}</span>}</span>
        <span className="name">{nameOf(note.path)}</span>
      </button>
    );
  },
  (a, b) => a.picked === b.picked && a.onOpen === b.onOpen && a.note.path === b.note.path && a.note.body === b.note.body && JSON.stringify(a.note.items) === JSON.stringify(b.note.items),
);

export function Grid(p: { searching: boolean; notes: Note[]; picked: string[]; onOpen: (path: string, shift: boolean) => void; onNew: () => void }) {
  return (
    <div className="tiles">
      <button className="tile new" onClick={p.onNew} aria-label="new note">
        <span className="face">+</span>
        <span className="name" />
      </button>
      {p.notes.map((n) => (
        <Tile key={n.path} note={n} picked={p.picked.includes(n.path)} onOpen={p.onOpen} />
      ))}
      {p.searching && !p.notes.length ? <p className="none dim">nothing found</p> : null}
    </div>
  );
}
