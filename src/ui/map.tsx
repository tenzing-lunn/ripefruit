import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from "d3-force";
import { select } from "d3-selection";
import { zoom, zoomIdentity, type ZoomTransform } from "d3-zoom";
import { useEffect, useRef, type RefObject } from "react";
import { noteIndex } from "../core/links.ts";
import { linksTo, nameOf, type Note } from "../core/note.ts";

type Dot = SimulationNodeDatum & { path: string; links: number };

/** Every note as a dot, joined where one links to another. */
export function NoteMap({ notes, onOpen, view }: { notes: Note[]; onOpen: (path: string) => void; /** How far in it was, for coming back. */ view: RefObject<ZoomTransform | null> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const open = useRef(onOpen);
  useEffect(() => {
    open.current = onOpen;
  });
  useEffect(() => {
    const el = ref.current!;
    const pen = el.getContext("2d")!;
    const index = noteIndex(notes.map((n) => n.path));
    const dots: Dot[] = notes.map((n) => ({ path: n.path, links: 0 }));
    const by = new Map(dots.map((d) => [d.path, d]));
    const lines = notes.flatMap((n) => linksTo(n.body, n.path, index).map((to) => ({ source: by.get(n.path)!, target: by.get(to)! })));
    for (const l of lines) {
      l.source.links++;
      l.target.links++;
    }
    const size = (d: Dot) => 3.5 + Math.min(6, Math.sqrt(d.links) * 1.5);
    /** Closer in, the dots spread out but do not swell. */
    const seen = (d: Dot) => size(d) / Math.max(1, t.k);
    const label = (d: Dot) => {
      const name = nameOf(d.path);
      return d === over || name.length <= 28 ? name : `${name.slice(0, 27).trimEnd()}…`;
    };
    let t: ZoomTransform = zoomIdentity;
    let over: Dot | undefined;

    const draw = () => {
      const { clientWidth: w, clientHeight: h } = el;
      const dpr = window.devicePixelRatio;
      if (el.width !== w * dpr || el.height !== h * dpr) [el.width, el.height] = [w * dpr, h * dpr];
      pen.setTransform(dpr, 0, 0, dpr, 0, 0);
      pen.clearRect(0, 0, w, h);
      pen.translate(w / 2 + t.x, h / 2 + t.y);
      pen.scale(t.k, t.k);
      pen.lineWidth = 1 / t.k;
      for (const { source: a, target: b } of lines) {
        pen.strokeStyle = over && (a === over || b === over) ? "#ededed" : "#3a3a3a";
        pen.beginPath();
        pen.moveTo(a.x!, a.y!);
        pen.lineTo(b.x!, b.y!);
        pen.stroke();
      }
      pen.font = `${13 / t.k}px Arimo, Arial, sans-serif`;
      pen.textAlign = "center";
      pen.lineJoin = "round";
      pen.strokeStyle = "#0a0a0a";
      for (const d of dots) {
        pen.fillStyle = d === over ? "#ededed" : "#949494";
        pen.beginPath();
        pen.arc(d.x!, d.y!, seen(d), 0, 7);
        pen.fill();
        // Far out, only the most linked notes keep their names.
        if (d !== over && t.k <= 0.8 && d.links <= 4) continue;
        // A dark edge keeps the lines from running through the words.
        pen.lineWidth = 5 / t.k;
        pen.strokeText(label(d), d.x!, d.y! + seen(d) + 15 / t.k);
        pen.fillText(label(d), d.x!, d.y! + seen(d) + 15 / t.k);
      }
    };

    const sim = forceSimulation(dots)
      .force("link", forceLink(lines).distance(80))
      .force("apart", forceManyBody().strength(-160))
      .force("x", forceX().strength(0.06))
      .force("y", forceY().strength(0.06))
      .force("room", forceCollide<Dot>((d) => size(d) + 14))
      .stop();
    sim.tick(250);
    draw();

    const find = (e: MouseEvent) => {
      const r = el.getBoundingClientRect();
      const x = (e.clientX - r.left - el.clientWidth / 2 - t.x) / t.k;
      const y = (e.clientY - r.top - el.clientHeight / 2 - t.y) / t.k;
      return dots.find((d) => Math.hypot(d.x! - x, d.y! - y) < seen(d) + 8 / t.k);
    };
    const onMove = (e: MouseEvent) => {
      const now = find(e);
      if (now === over) return;
      over = now;
      el.style.cursor = over ? "pointer" : "grab";
      draw();
    };
    const onClick = (e: MouseEvent) => {
      const d = find(e);
      if (d) open.current(d.path);
    };
    const z = zoom<HTMLCanvasElement, unknown>().scaleExtent([0.1, 4]).on("zoom", (e) => {
      // d3 zooms about the top left corner; the map is drawn from the middle.
      const s = (view.current = e.transform as ZoomTransform);
      t = zoomIdentity.translate(s.x + (el.clientWidth / 2) * (s.k - 1), s.y + (el.clientHeight / 2) * (s.k - 1)).scale(s.k);
      draw();
    });
    select(el).call(z);
    // Opens with every note in sight, or as it was left.
    const far = Math.max(1 / 2.4, ...dots.map((d) => Math.max(Math.abs(d.x!) / (el.clientWidth / 2 - 110), Math.abs(d.y!) / (el.clientHeight / 2 - 60))));
    const k = 1 / far;
    select(el).call(z.transform, view.current ?? zoomIdentity.translate((el.clientWidth / 2) * (1 - k), (el.clientHeight / 2) * (1 - k)).scale(k));
    el.addEventListener("mousemove", onMove);
    el.addEventListener("click", onClick);
    window.addEventListener("resize", draw);
    return () => {
      select(el).on(".zoom", null);
      el.removeEventListener("mousemove", onMove);
      el.removeEventListener("click", onClick);
      window.removeEventListener("resize", draw);
    };
  }, [notes, view]);
  return <canvas ref={ref} className="map" aria-label="map of your notes" />;
}
