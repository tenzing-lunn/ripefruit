/**
 * Which note a [[link]] means (docs/polymath-notes-plan.md, "Links").
 *
 * The same rule as the indexer's `resolve` (indexer/indexer/graph.py), kept
 * here too because the editor needs the answer on every keystroke. The two
 * share their test cases: tests/note-links.test.ts mirrors
 * indexer/tests/test_graph.py.
 */

import { unsized } from "./sizes.ts";

/** Every note id, plus a lookup from lowercased name to the notes with it. */
export interface NoteIndex {
	paths: ReadonlySet<string>;
	byName: ReadonlyMap<string, string[]>;
}

const dirname = (id: string) => (id.includes("/") ? id.slice(0, id.lastIndexOf("/")) : "");
/** "math/Gradient descent.md" -> "Gradient descent". */
const stem = (id: string) => id.slice(id.lastIndexOf("/") + 1).replace(/\.md$/i, "");

export function noteIndex(ids: Iterable<string>): NoteIndex {
	const paths = new Set(ids);
	const byName = new Map<string, string[]>();
	for (const id of paths) {
		const name = stem(id).toLowerCase();
		byName.set(name, [...(byName.get(name) ?? []), id]);
	}
	return { paths, byName };
}

/** "math/../Softmax" -> "Softmax"; null when it climbs out of the folder. */
function normalize(path: string): string | null {
	const out: string[] = [];
	for (const piece of path.split("/")) {
		if (piece === "" || piece === ".") continue;
		if (piece === "..") {
			if (out.length === 0) return null;
			out.pop();
		} else out.push(piece);
	}
	return out.join("/");
}

/** A whole [[link]]; group 1 is what's between the brackets. */
export const WIKILINK = /\[\[([^\[\]\n]+)\]\]/g;

/** The [[link]] that covers `offset` in `line`, if any: its target and its
 *  "#heading" (null when it has none). */
export function linkAt(line: string, offset: number): { target: string; heading: string | null } | null {
	for (const m of line.matchAll(WIKILINK)) {
		if (offset >= m.index && offset <= m.index + m[0].length) return { target: linkTarget(m[1]!), heading: linkHeading(m[1]!) };
	}
	return null;
}

/** The link's target: "Softmax#Temperature|temp" -> "Softmax". */
export function linkTarget(inside: string): string {
	return inside.split(/[#|]/)[0]!.trim().replace(/\\$/, "").trim();
}

/** The link's heading: "Softmax#Temperature|temp" -> "Temperature"; null
 *  when there's no "#" or nothing after it. */
export function linkHeading(inside: string): string | null {
	const beforeAlias = inside.split("|")[0]!;
	const hash = beforeAlias.indexOf("#");
	if (hash < 0) return null;
	return beforeAlias.slice(hash + 1).trim().replace(/\\$/, "").trim() || null;
}

/** A fence line: spaces, tabs or ">" first, 3 or more ` or ~ (group 1),
 *  then the rest of the line (group 2). The same as the indexer's
 *  FENCE_LINE_RE (indexer/indexer/parse.py). */
const FENCE_LINE = /^[ \t>]*(`{3,}|~{3,})(.*)$/;

/**
 * A note's headings in order, each with where its line starts in `body`.
 * A heading is a line of 1-6 "#", a space, then text ("## Proof"); a
 * closing run of "#" ("## Proof ##") isn't part of the text.
 *
 * Lines inside a code block don't count. The rules are the usual Markdown
 * ones, as in the indexer's `fence_spans`: a block opens on ``` or ~~~ (not
 * a ``` line with another ` after it), closes only on a line of the same
 * character, at least as many, with nothing after; never closed, it runs to
 * the end.
 */
export function noteHeadings(body: string): { text: string; offset: number }[] {
	const out: { text: string; offset: number }[] = [];
	let offset = 0;
	let fence: string | null = null; // the fence that opened the code block we're in
	for (const line of body.split("\n")) {
		const m = FENCE_LINE.exec(line);
		if (fence === null) {
			if (m && !(m[1]![0] === "`" && m[2]!.includes("`"))) fence = m[1]!;
			else {
				const text = /^ {0,3}#{1,6}[ \t]+(.*)$/.exec(unsized(line))?.[1]?.replace(/(^|[ \t]+)#+[ \t]*$/, "").trim();
				if (text) out.push({ text, offset });
			}
		} else if (m && m[1]![0] === fence[0] && m[1]!.length >= fence.length && m[2]!.trim() === "") fence = null;
		offset += line.length + 1;
	}
	return out;
}

/** What is under the heading called `heading`, with the heading: down to the next one as big or bigger. Null if there is none. */
export function sectionOf(body: string, heading: string): string | null {
	const at = findHeading(body, heading);
	if (at === null) return null;
	const size = (offset: number) => /#+/.exec(body.slice(offset))![0].length;
	const next = noteHeadings(body).find((h) => h.offset > at && size(h.offset) <= size(at));
	return body.slice(at, next?.offset);
}

/** Where the heading called `heading` starts in `body`; null if there is
 *  none. Capitals and spaces at the ends don't matter; the first one wins. */
export function findHeading(body: string, heading: string): number | null {
	const want = heading.trim().toLowerCase();
	return noteHeadings(body).find((h) => h.text.toLowerCase() === want)?.offset ?? null;
}

/**
 * The note that `target`, written inside the note `source`, means; null if
 * there is none. Tried in order: a path (from the note's folder, then from
 * the top); then the file name, ignoring case; among notes sharing that
 * name, the one in `source`'s folder, then the shortest path, then A-Z.
 */
export function resolveLink(target: string, source: string, index: NoteIndex): string | null {
	let t = target.trim();
	if (t.toLowerCase().endsWith(".md")) t = t.slice(0, -3);
	if (!t) return null;
	const folder = dirname(source);
	if (t.includes("/")) {
		for (const base of [folder, ""]) {
			const path = normalize(base ? `${base}/${t}` : t);
			if (path !== null && index.paths.has(`${path}.md`)) return `${path}.md`;
		}
		t = t.slice(t.lastIndexOf("/") + 1); // stale path: keep only the name
	}
	const candidates = index.byName.get(t.toLowerCase()) ?? [];
	if (candidates.length === 0) return null;
	const depth = (id: string) => id.split("/").length;
	return [...candidates].sort(
		(a, b) => Number(dirname(a) !== folder) - Number(dirname(b) !== folder) || depth(a) - depth(b) || (a < b ? -1 : a > b ? 1 : 0),
	)[0]!;
}

/** What to write inside [[ ]] so it means the note `id` from `source`: its
 *  name when that's enough, else its whole path, else its path from
 *  `source`'s folder. The last is for three notes of one name: from
 *  "a/n.md", "b/x" means "a/b/x.md" (a path is tried from the note's own
 *  folder first), so "b/x.md" is written "../b/x". The same as the
 *  indexer's `link_text` (indexer/indexer/relink.py). */
export function linkTextFor(id: string, source: string, index: NoteIndex): string {
	const name = stem(id);
	if (resolveLink(name, source, index) === id) return name;
	const full = id.replace(/\.md$/i, "");
	if (resolveLink(full, source, index) === id) return full;
	const from = dirname(source) ? dirname(source).split("/") : [];
	const to = full.split("/");
	let same = 0;
	while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++;
	return [...from.slice(same).map(() => ".."), ...to.slice(same)].join("/");
}

/** The id a new note gets when a link to a missing note is followed: the
 *  target's name, in `source`'s folder (a target with a path keeps it). */
export function newNoteIdFor(target: string, source: string): string {
	const t = target.trim().replace(/\.md$/i, "");
	const folder = dirname(source);
	return t.includes("/") || !folder ? t : `${folder}/${t}`;
}
