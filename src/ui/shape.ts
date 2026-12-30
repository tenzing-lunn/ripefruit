import type { Pt } from "../core/note.ts";

/**
 * How text is kept inside a drawn outline (from the notes page of tenzing-site).
 * Each row of text may use the part of the row that is inside the outline at its
 * top, middle and bottom. Two floats, one down each side of the box and meeting at
 * `split`, carry those edges as CSS shapes, and the text flows between them.
 */
export function rowsInside(shape: Pt[], w: number, h: number, row: number): (Pt | null)[] {
  const inset = 8;
  const spans: (Pt | null)[] = [];
  for (let r = 0; r < Math.floor(h / row); r++) {
    let lo = 0;
    let hi = w;
    for (const f of [0.1, 0.5, 0.9]) {
      const y = ((r + f) * row) / h;
      const xs: number[] = [];
      shape.forEach(([x1, y1], i) => {
        const [x2, y2] = shape[(i + 1) % shape.length]!;
        if (y1 <= y !== y2 <= y) xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
      });
      if (xs.length < 2) {
        hi = 0;
        break;
      }
      lo = Math.max(lo, Math.min(...xs) * w);
      hi = Math.min(hi, Math.max(...xs) * w);
    }
    spans.push(hi - lo > 2 * inset + 20 ? [lo + inset, hi - inset] : null);
  }
  return spans;
}

let ruler: CanvasRenderingContext2D | null = null;
/** Whether a word is wider than the widest row, and so has to be broken. */
export function tooWide(text: string, spans: (Pt | null)[]): boolean {
  ruler ??= document.createElement("canvas").getContext("2d")!;
  ruler.font = "16px Arimo, Arial, sans-serif";
  const room = Math.max(0, ...spans.map((s) => (s ? s[1] - s[0] : 0)));
  return text.split(/\s+/).some((word) => ruler!.measureText(word).width > room - 2);
}

export function fitShape(shape: Pt[], w: number, h: number, row: number) {
  const spans = rowsInside(shape, w, h, row);
  // The floats meet at the x that lies inside the most rows.
  const inside = (x: number, s: Pt | null): s is Pt => s !== null && s[0] <= x && x <= s[1];
  let split = w / 2;
  let most = -1;
  for (const s of spans) {
    if (!s) continue;
    const mid = (s[0] + s[1]) / 2;
    const count = spans.filter((o) => inside(mid, o)).length;
    if (count > most) [most, split] = [count, mid];
  }
  const gap = 0.5; // keeps the two floats from adding up to more than the box
  const rightWidth = w - split - gap;
  const left = ["0px 0px"];
  const right = [`${rightWidth}px 0px`];
  let bottom = 0;
  spans.forEach((s, r) => {
    const ok = inside(split, s);
    const lo = ok ? s[0] : split;
    const hi = ok ? Math.max(0, s[1] - split - gap) : 0;
    if (ok) bottom = (r + 1) * row;
    left.push(`${lo}px ${r * row}px`, `${lo}px ${(r + 1) * row}px`);
    right.push(`${hi}px ${r * row}px`, `${hi}px ${(r + 1) * row}px`);
  });
  const height = spans.length * row;
  left.push(`0px ${height}px`);
  right.push(`${rightWidth}px ${height}px`);
  return { spans, split, rightWidth, height, bottom, left: `polygon(${left.join(",")})`, right: `polygon(${right.join(",")})` };
}

/** A line, or as good as one: its ends join up around no room for words. A circle scores 0.08, a box ten times as long as wide 0.02. */
export function tooThin(pts: Pt[]): boolean {
  let area = 0;
  let around = 0;
  pts.forEach(([x, y], i) => {
    const [a, b] = pts[(i + 1) % pts.length]!;
    area += (x * b - a * y) / 2;
    around += Math.hypot(a - x, b - y);
  });
  return Math.abs(area) < 0.015 * around * around;
}
