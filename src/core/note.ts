/** What a note file is made of, and how links and names in it are read and changed. */
import { TAG, unsized } from "./sizes.ts";
import { linkTarget, linkTextFor, resolveLink, type NoteIndex } from "./links.ts";

export type Pt = [number, number];

/** Something drawn on a page. x and w are in page pixels, x from the left edge of the text column. */
export type Item = {
  id: string;
  kind: "shape" | "box" | "stroke";
  x: number;
  w: number;
  h: number;
  /** How far below the top of its line it starts. */
  dy: number;
  /** shape: the outline, as fractions of w and h. stroke: the line, in pixels from its top left. */
  pts?: Pt[];
  text?: string;
};

/** An item as it is kept in the drawing file: tied to a line of the text by number and by words. */
export type SavedItem = Item & { line: number; lineText: string };

export type Note = {
  /** "Entropy.md" or "ml/Entropy.md" */
  path: string;
  body: string;
  created: number;
  items: SavedItem[];
};

/** What went wrong, in words for reading. */
export function plain(message: string): string {
  if (/fetch failed|aborted due to timeout|ENOTFOUND|ECONNREFUSED/.test(message)) return "your website could not be reached. Are you online?";
  if (/^E(ACCES|PERM|ROFS)\b/.test(message)) return "this Mac is not letting ripefruit write in your notes folder";
  if (/^ENOSPC\b/.test(message)) return "the disk is full";
  if (/^ENOENT\b/.test(message)) return "the note, or your notes folder, is no longer there";
  return message;
}

/** A line of a note without its markdown signs, for a grid tile. */
export const unmarked = (line: string) =>
  unsized(line)
    .replace(/^\s*#{1,6}\s+/, "")
    .replace(/^(\s*)>\s?/, "$1")
    .replace(/^(\s*[-*+]\s+)\[ \]\s+/, "$1")
    .replace(/!?\[\[(?:[^[\]\n|]*\|)?([^[\]\n|]+)\]\]/g, "$1")
    .replace(/!?\[([^[\]\n]*)\]\([^()\s]*\)/g, "$1")
    .replace(/\*\*|__|~~|`/g, "")
    .replace(/(^|[\s(])\*(?=\S)([^*\n]+)\*/g, "$1$2");

/** Formulas between $ or $$, outside code. "$5 and $6" is money. */
export function findMath(body: string): { from: number; to: number; tex: string; display: boolean }[] {
  if (!body.includes("$")) return [];
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  const text = body.replace(/^[ \t>]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t>]*\1[^\n]*$|(?![\s\S]))/gm, blank).replace(/(`+)(?!`)[^\n]*?[^`]\1(?!`)/g, blank);
  return [...text.matchAll(/(?<!\\)\$\$((?:(?!\n[ \t]*\n)[^$])+)\$\$|(?<![\\$\w])\$(?![\s$])((?:\\.|[^$\\\n])*?(?:\\.|[^$\\\s]))\$(?![\w$])/g)].flatMap((m) => {
    const tex = (m[1] ?? m[2]!).trim();
    return tex ? [{ from: m.index, to: m.index + m[0].length, tex, display: m[1] !== undefined }] : [];
  });
}

/** Splits off the header Obsidian calls properties. `head` is kept exactly as it was. */
export function splitHead(text: string): { head: string; body: string } {
  const m = /^---\n(?:[\s\S]*?\n)?---(?:\n|$)/.exec(text);
  return m ? { head: m[0], body: text.slice(m[0].length) } : { head: "", body: text };
}

export const drawingId = (head: string): string | null => /^ripefruit: *([\w-]+) *$/m.exec(head)?.[1] ?? null;

export function withDrawingId(head: string, id: string): string {
  if (!head) return `---\nripefruit: ${id}\n---\n`;
  if (drawingId(head)) return head.replace(/^ripefruit: *[\w-]+ *$/m, `ripefruit: ${id}`);
  return head.replace(/^---\n/, `---\nripefruit: ${id}\n`);
}

/** Where each saved item goes in `lines`: its old line if the words still match, else the nearest line with those words, else the old number. */
export function findLine(item: { line: number; lineText: string }, lines: string[]): number {
  const last = lines.length - 1;
  if (lines[item.line] === item.lineText || !item.lineText.trim()) return Math.min(item.line, last);
  let best = -1;
  lines.forEach((text, i) => {
    if (text === item.lineText && (best < 0 || Math.abs(i - item.line) < Math.abs(best - item.line))) best = i;
  });
  return best < 0 ? Math.min(item.line, last) : best;
}

/** A name that works as a file and inside [[ ]]. Empty when nothing usable is left. */
export function safeName(name: string): string {
  let s = name.replace(/[\\/:#^|[\]\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").trim();
  if (s.length > 60) {
    const cut = s.slice(0, 61);
    s = (cut.lastIndexOf(" ") > 20 ? cut.slice(0, cut.lastIndexOf(" ")) : s.slice(0, 60)).trim();
  }
  return s.replace(/\.md$/i, "");
}

export function nameFromText(body: string): string {
  for (const line of body.split("\n")) {
    if (/^\s*!\[\[/.test(line)) continue;
    const name = safeName(unsized(line).replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+(?:\[.\]\s+)?|\d+[.)]\s+)/, "").replace(/\*\*|__|`|~~/g, ""));
    if (name) return name;
  }
  return "";
}

/** `name`, or "name 2", "name 3"… when it is taken. `taken` holds lowercased paths. */
export function freePath(folder: string, name: string, taken: ReadonlySet<string>): string {
  const at = (n: string) => (folder ? `${folder}/${n}.md` : `${n}.md`);
  let path = at(name);
  for (let i = 2; taken.has(path.toLowerCase()); i++) path = at(`${name} ${i}`);
  return path;
}

export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
export const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** The lines outside code blocks, where each starts, and whether a place in one is in `code`. */
export function proseLines(body: string): { line: string; at: number; inCode: (i: number) => boolean }[] {
  const out: ReturnType<typeof proseLines> = [];
  let at = 0;
  let fence: string | null = null;
  for (const line of body.split("\n")) {
    const m = /^[ \t>]*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence !== null) {
      if (m && m[1]![0] === fence[0] && m[1]!.length >= fence.length && !m[2]!.trim()) fence = null;
    } else if (m && !(m[1]![0] === "`" && m[2]!.includes("`"))) fence = m[1]!;
    else {
      const code = [...line.matchAll(/(`+)(?!`)[^\n]*?[^`]\1(?!`)/g)].map((c) => [c.index, c.index + c[0].length] as const);
      out.push({ line, at, inCode: (i) => code.some(([a, b]) => i >= a && i < b) });
    }
    at += line.length + 1;
  }
  return out;
}

/** "ml/deep" -> "deep". */
export const baseOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Every [[link]] outside code, with where the words between the brackets start. A note shown with ![[ ]] is linked to as well. */
export function findLinks(body: string): { inside: string; at: number }[] {
  const out: { inside: string; at: number }[] = [];
  for (const { line, at, inCode } of proseLines(body))
    for (const l of line.matchAll(/\[\[([^[\]\n]+)\]\]/g)) if (!inCode(l.index)) out.push({ inside: l[1]!, at: at + l.index + 2 });
  return out;
}

const FILE = /\.(?:png|jpe?g|webp|gif|heic|svg|bmp|avif|pdf|mp4|mov|webm|m4a|mp3|wav|canvas|base)$/i;
/** Every ![[note]] on a line of its own, outside code. Pictures and other files are not notes. */
export function findEmbeds(body: string): { inside: string; from: number; to: number }[] {
  if (!body.includes("![[")) return [];
  return proseLines(body).flatMap(({ line, at }) => {
    const inside = /^\s*!\[\[([^[\]\n]+)\]\]\s*$/.exec(line)?.[1];
    return inside && !FILE.test(linkTarget(inside)) ? [{ inside, from: at, to: at + line.length }] : [];
  });
}

/** Every #topic outside code, formulas and links, by Obsidian's rules: after a space, and not only digits. `at` is where the # is. */
export function findTopics(body: string): { name: string; at: number }[] {
  const out: { name: string; at: number }[] = [];
  if (!body.includes("#")) return out;
  const sums = findMath(body);
  for (const { line: raw, at, inCode } of proseLines(body)) {
    const line = raw.replace(TAG, (t) => " ".repeat(t.length));
    const links = [...line.matchAll(/\[\[[^[\]\n]*\]\]/g)].map((l) => [l.index, l.index + l[0].length] as const);
    for (const t of line.matchAll(/(?<=^|\s)#([\p{L}\p{M}\p{N}\p{Extended_Pictographic}_/-]+)/gu)) {
      const i = at + t.index;
      if (/^[\d/]+$/.test(t[1]!) || inCode(t.index) || links.some(([a, b]) => t.index >= a && t.index < b) || sums.some((m) => i >= m.from && i < m.to)) continue;
      out.push({ name: t[1]!, at: i });
    }
  }
  return out;
}

/** #ml/diffusion is about ml. */
export const topicOf = (name: string) => name.split("/").find(Boolean) ?? name;

export type Topic = { name: string; notes: Note[] };
/** Every topic with its notes, the ones with most notes first. Words in circles count too. Capitals do not make another topic. */
export function topicsOf(notes: Note[]): { topics: Topic[]; without: Note[] } {
  const by = new Map<string, Topic>();
  const without: Note[] = [];
  for (const n of notes) {
    const names = [n.body, ...n.items.map((i) => i.text ?? "")].flatMap(findTopics).map((t) => topicOf(t.name));
    if (!names.length) without.push(n);
    for (const name of names) {
      const t = by.get(name.toLowerCase()) ?? { name, notes: [] };
      by.set(name.toLowerCase(), t);
      if (t.notes.at(-1) !== n) t.notes.push(n);
    }
  }
  return { topics: [...by.values()].sort((a, b) => b.notes.length - a.notes.length || a.name.localeCompare(b.name)), without };
}

/** The notes `body` links to. */
export function linksTo(body: string, path: string, index: NoteIndex): string[] {
  return [...new Set(findLinks(body).map((l) => resolveLink(linkTarget(l.inside), path, index)))].filter((p): p is string => p !== null && p !== path);
}

/** `body` with its links changed so each still means the same note after the notes in `moved` went from one path to another. */
export function relink(body: string, path: string, before: NoteIndex, after: NoteIndex, moved: ReadonlyMap<string, string>): string {
  const here = moved.get(path) ?? path;
  let out = body;
  for (const { inside, at } of findLinks(body).reverse()) {
    const target = linkTarget(inside);
    const old = target ? resolveLink(target, path, before) : null;
    if (!old) continue;
    const want = moved.get(old) ?? old;
    if (resolveLink(target, here, after) === want) continue;
    const start = at + inside.indexOf(target);
    out = out.slice(0, start) + linkTextFor(want, here, after) + out.slice(start + target.length);
  }
  return out;
}
