/** Words made bigger or smaller, kept in the note as <span style="font-size:24px">words</span>, which Obsidian shows too. */
export const TAG = /<span style="font-size: ?\d+px;?">|<\/span>/g;
const SIZED = /(<span style="font-size: ?(\d+)px;?">)((?:(?!<\/?span)[^\n])*)<\/span>/g;
const CLOSE = "</span>";

/** `text` without the signs for size. */
export const unsized = (text: string) => (text.includes(CLOSE) ? text.replace(SIZED, "$3") : text);

/** Every sized part of a line. The words are between `open` and `close`. */
export const sizedIn = (line: string): { from: number; open: number; close: number; to: number; size: number }[] =>
  line.includes(CLOSE)
    ? [...line.matchAll(SIZED)].map((m) => ({ from: m.index, open: m.index + m[1]!.length, close: m.index + m[0].length - CLOSE.length, to: m.index + m[0].length, size: Number(m[2]) }))
    : [];

const STEPS = [12, 14, 16, 20, 24, 30, 38, 48, 60];
const HEADINGS = [16, 24, 20, 17, 17, 17, 17];
/** The signs a line starts with, which stay outside the sized part. */
const START = /^\s*(?:(?:>|#{1,6}|[-*+]|\d+[.)])\s+(?:\[.\]\s+)?)*/;
/** Links and code are not cut in two. */
const WHOLE = /!?\[\[[^\]\n]*\]\]|\[[^\]\n]*\]\([^)\n]*\)|`[^`\n]*`|https?:\/\/[^\s<>]+/g;

/** `line` with the words from `from` to `to` one step bigger (1) or smaller (-1), and where they are then. Null if nothing changes. `whole` are more parts not to cut. */
export function resizeLine(line: string, from: number, to: number, by: 1 | -1, whole: { from: number; to: number }[] = []): { line: string; from: number; to: number } | null {
  const sized = sizedIn(line);
  const start = START.exec(line)![0].length;
  let [a, b] = [Math.max(from, start), Math.min(to, line.length)];
  for (const w of [...whole, ...[...line.matchAll(WHOLE)].map((m) => ({ from: m.index, to: m.index + m[0].length }))])
    if (a < w.to && b > w.from) [a, b] = [Math.min(a, w.from), Math.max(b, w.to)];
  const base = HEADINGS[/^\s*(#{1,6})\s/.exec(line)?.[1]?.length ?? 0]!;
  const chars: { c: string; size: number; on: boolean }[] = [];
  for (let i = 0; i < line.length; i++) {
    const s = sized.find((o) => i >= o.from && i < o.to);
    if (s && (i < s.open || i >= s.close)) continue;
    chars.push({ c: line[i]!, size: s?.size ?? base, on: i >= a && i < b });
  }
  const first = chars.findIndex((o) => o.on && o.c.trim());
  if (first < 0) return null;
  const last = chars.findLastIndex((o) => o.on && o.c.trim());
  const was = chars[first]!.size;
  let size = (by > 0 ? STEPS.find((s) => s > was) : STEPS.findLast((s) => s < was)) ?? was;
  // Passing the size the line has anyway stops there.
  if ((was - base) * (size - base) < 0) size = base;
  if (chars.slice(first, last + 1).every((o) => o.size === size)) return null;
  for (let i = first; i <= last; i++) chars[i]!.size = size;
  let out = "";
  let [x, y] = [0, 0];
  chars.forEach((o, i) => {
    const opens = o.size !== base && chars[i - 1]?.size !== o.size;
    if (i === first) x = out.length;
    if (opens) out += `<span style="font-size:${o.size}px">`;
    // Joined to what is before it: the words start inside that part.
    if (i === first && !opens) x = out.length;
    out += o.c;
    if (i === last) y = out.length;
    if (o.size !== base && chars[i + 1]?.size !== o.size) {
      out += CLOSE;
      if (i === last) y = out.length;
    }
  });
  return { line: out, from: x, to: y };
}
