/**
 * A picture of a page, drawn from the note itself: for a grid tile, and for the
 * tutor. Text is wrapped here at the page's own width and size, so the drawing
 * lands beside the words it was made beside.
 */
import { findLine, unmarked, type Note } from "../core/note.ts";
import { unsized } from "../core/sizes.ts";
import { COLUMN, LINE } from "./drawing.ts";
import { PHOTO, isPasted, photoUrl } from "./editor.ts";
import { rowsInside } from "./shape.ts";

export type Colours = { bg: string; fg: string; line: string; pen: string; invert: boolean };
export const DARK: Colours = { bg: "#0a0a0a", fg: "#ededed", line: "#5f5f5f", pen: "#ef5046", invert: true };
export const LIGHT: Colours = { bg: "#ffffff", fg: "#111111", line: "#777777", pen: "#d01810", invert: false };
const FONT = "16px Arimo, Arial, sans-serif";

const load = (src: string) =>
  new Promise<HTMLImageElement | null>((done) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = src;
  });

/** Splits `text` into rows; `width(row)` is the room each row has. */
function wrap(pen: CanvasRenderingContext2D, text: string, width: (row: number) => number): string[] {
  const rows: string[] = [];
  for (const para of text.split("\n")) {
    let row = "";
    for (const word of para.split(/(?<=\s)/)) {
      if (row && pen.measureText((row + word).trimEnd()).width > width(rows.length)) {
        rows.push(row);
        row = "";
      }
      // In an outline, a word too wide for a narrow row waits for a wider one.
      while (!row && pen.measureText(word.trimEnd()).width > width(rows.length) && width(rows.length) < width(rows.length + 1)) rows.push("");
      row += word;
    }
    rows.push(row);
  }
  return rows;
}

type Laid = { height: number; left: number; right: number; draw: (pen: CanvasRenderingContext2D, from: number, to: number, c: Colours) => void };

export async function layOut(note: Note, limit = Infinity, clean = false): Promise<Laid> {
  await document.fonts.load(FONT);
  const pen = document.createElement("canvas").getContext("2d")!;
  pen.font = FONT;
  const lines = note.body.split("\n");
  const tops: number[] = [];
  const texts: { top: number; row: string }[] = [];
  const images: { top: number; w: number; h: number; img: HTMLImageElement; asIs: boolean }[] = [];
  let y = 0;
  for (const line of lines) {
    tops.push(y);
    if (y > limit) continue; // below what will be drawn
    const photo = PHOTO.exec(line);
    const img = photo ? await load(photoUrl(photo[1]!)) : null;
    if (img) {
      const asIs = isPasted(photo![1]!);
      const w = asIs ? Math.min(COLUMN, img.naturalWidth) : COLUMN;
      const h = (img.naturalHeight / img.naturalWidth) * w;
      images.push({ top: y, w, h, img, asIs });
      y += h;
    } else
      for (const row of wrap(pen, clean ? unmarked(line) : unsized(line), () => COLUMN)) {
        texts.push({ top: y, row });
        y += LINE;
      }
  }
  const items = note.items.map((i) => ({ ...i, top: tops[findLine(i, lines)]! + i.dy }));
  const left = Math.min(0, ...items.map((i) => i.x - 8));
  const right = Math.max(COLUMN, ...items.map((i) => i.x + i.w + 8));
  return {
    height: Math.max(y, ...items.map((i) => i.top + i.h + 8)),
    left,
    right,
    draw(ctx, from, to, c) {
      const seen = (top: number, h: number) => top + h >= from && top <= to;
      ctx.font = FONT;
      ctx.textBaseline = "middle";
      ctx.fillStyle = c.bg;
      ctx.fillRect(left - 40, from - 40, right - left + 80, to - from + 80);
      ctx.lineJoin = ctx.lineCap = "round";
      for (const { top, w, h, img, asIs } of images) {
        if (!seen(top, h)) continue;
        ctx.filter = c.invert && !asIs ? "invert(1)" : "none";
        ctx.globalCompositeOperation = c.invert && !asIs ? "lighten" : "source-over";
        ctx.drawImage(img, 0, top, w, h);
        ctx.globalCompositeOperation = "source-over";
        ctx.filter = "none";
      }
      ctx.fillStyle = c.fg;
      for (const { top, row } of texts) if (seen(top, LINE) && !(clean && top + LINE > to)) ctx.fillText(row, 0, top + LINE / 2);
      for (const i of items) {
        if (!seen(i.top, i.h)) continue;
        if (i.pts) {
          const k = i.kind === "shape" ? [i.w, i.h] : [1, 1];
          ctx.beginPath();
          for (const [x, py] of i.pts) ctx.lineTo(i.x + x * k[0]!, i.top + py * k[1]!);
          if (i.kind === "shape") ctx.closePath();
          ctx.strokeStyle = i.kind === "shape" ? c.line : c.pen;
          ctx.lineWidth = i.kind === "shape" ? 1 : 2;
          ctx.stroke();
        }
        if (!i.text) continue;
        const spans = i.kind === "shape" ? rowsInside(i.pts!, i.w, i.h, LINE).flatMap((s, r) => (s ? [{ r, x: s[0], w: s[1] - s[0] }] : [])) : null;
        wrap(ctx, i.text, (n) => (spans ? (spans[n]?.w ?? i.w) : i.w)).forEach((row, n) => {
          const s = spans ? (spans[n] ?? { r: (spans.at(-1)?.r ?? 0) + n, x: 0 }) : { r: n, x: 0 };
          ctx.fillText(row, i.x + s.x, i.top + s.r * LINE + LINE / 2);
        });
      }
    },
  };
}

/** The page as JPEGs, base64, top to bottom. At most four, starting where the drawings and photos start. */
export async function pictures(note: Note): Promise<string[]> {
  const lines = note.body.split("\n");
  if (!note.items.length && !lines.some((l) => PHOTO.test(l))) return [];
  const page = await layOut(note);
  const TALL = 1300;
  const PAD = 24;
  const out: string[] = [];
  for (let from = 0; from < page.height && out.length < 4; from += TALL) {
    const to = Math.min(page.height, from + TALL);
    const canvas = document.createElement("canvas");
    canvas.width = page.right - page.left + 2 * PAD;
    canvas.height = to - from + 2 * PAD;
    const pen = canvas.getContext("2d")!;
    pen.fillStyle = LIGHT.bg;
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.translate(PAD - page.left, PAD - from);
    page.draw(pen, from, to, LIGHT);
    out.push(canvas.toDataURL("image/jpeg", 0.85).split(",")[1]!);
  }
  return out;
}
