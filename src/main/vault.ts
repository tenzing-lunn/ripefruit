/**
 * The notes on disk. A note is a markdown file; its drawing is `.ripefruit/<id>.json`,
 * found by the `ripefruit: <id>` line in the note's header.
 *
 * Nothing here overwrites something it has not read: a save is given the text the
 * note had when it was opened, and if the file no longer says that, the save goes
 * into a second note. The first save of a note each session copies it to `backups` first.
 */
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { noteIndex } from "../core/links.ts";
import { baseOf, drawingId, folderOf, freePath, nameOf, relink, safeName, splitHead, withDrawingId, type Note, type SavedItem } from "../core/note.ts";

type Read = { head: string; body: string; crlf: boolean; created: number };

/** Where each note went, and the notes whose links could not be changed. */
export type Moved = { moved: [string, string][]; failed: string[] };
/** Where photos are kept. */
const PHOTOS = "photos";

export type Saved = { path: string; conflict: boolean };

export function openVault(root: string, backups: string) {
  const drawings = path.join(root, ".ripefruit");
  const full = (p: string) => {
    const f = path.resolve(root, p);
    if (!f.startsWith(path.resolve(root) + path.sep)) throw new Error("That note is outside the notes folder.");
    return f;
  };
  fs.mkdirSync(root, { recursive: true });
  const cache = new Map<string, { key: string; read: Read }>();
  const backedUp = new Set<string>();

  function read(p: string): Read {
    const file = full(p);
    const stat = fs.statSync(file);
    const key = `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
    const had = cache.get(p);
    if (had?.key === key) return had.read;
    const raw = fs.readFileSync(file, "utf8");
    const crlf = raw.includes("\r\n");
    const now = { ...splitHead(raw.replace(/\r\n?/g, "\n")), crlf, created: stat.birthtimeMs };
    cache.set(p, { key, read: now });
    return now;
  }

  function paths(folder = ""): string[] {
    return fs.readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap((e) => {
      if (e.name.startsWith(".")) return [];
      const p = folder ? `${folder}/${e.name}` : e.name;
      if (e.isDirectory()) return paths(p);
      return e.isFile() && /\.md$/i.test(e.name) ? [p] : [];
    });
  }

  const taken = () => new Set(paths().map((p) => p.toLowerCase()));

  /** Writes beside the file, then swaps it in. A new file would count as made today, so the old date is put back. */
  function write(file: string, text: string, created?: number) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = path.join(path.dirname(file), `.${randomUUID()}.tmp`);
    try {
      const fd = fs.openSync(tmp, "w");
      fs.writeFileSync(fd, text);
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      if (created) {
        // On a Mac, a changed-date earlier than the made-date pulls the made-date back with it.
        fs.utimesSync(tmp, new Date(), new Date(created));
        fs.utimesSync(tmp, new Date(), new Date());
      }
      fs.renameSync(tmp, file);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  function backUp(p: string) {
    if (backedUp.has(p)) return;
    const d = new Date();
    const two = (n: number) => String(n).padStart(2, "0");
    const dir = path.join(backups, `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`);
    fs.mkdirSync(dir, { recursive: true });
    const stamp = `${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())} ${randomUUID().slice(0, 4)} ${p.replaceAll("/", " - ")}`;
    fs.copyFileSync(full(p), path.join(dir, stamp));
    const id = drawingId(read(p).head);
    const drawing = id && path.join(drawings, `${id}.json`);
    if (drawing && fs.existsSync(drawing)) fs.copyFileSync(drawing, path.join(dir, `${stamp}.drawing.json`));
    backedUp.add(p);
  }

  function itemsOf(head: string): SavedItem[] {
    const id = drawingId(head);
    if (!id) return [];
    let text: string;
    try {
      text = fs.readFileSync(path.join(drawings, `${id}.json`), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
    return (JSON.parse(text) as { items: SavedItem[] }).items;
  }

  function put(p: string, was: Read | null, body: string, items: SavedItem[]) {
    let head = was?.head ?? "";
    let id = drawingId(head);
    if (items.length || id) {
      // Two notes with one drawing (a copy made in Obsidian): the one being saved gets its own.
      if (!id || paths().some((o) => o !== p && drawingId(read(o).head) === id)) {
        id = randomUUID();
        head = withDrawingId(head, id);
      }
      const file = path.join(drawings, `${id}.json`);
      const text = JSON.stringify({ version: 1, items }, null, 1);
      // The drawing goes first: a note never points at a drawing that is not there yet.
      if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) write(file, text);
    }
    if (was && was.head === head && was.body === body) return;
    const text = head + body;
    write(full(p), was?.crlf ? text.replaceAll("\n", "\r\n") : text, was?.created);
  }

  const isFolder = (p: string) => fs.statSync(full(p), { throwIfNoEntry: false })?.isDirectory() ?? false;

  /** `name` in `into`, or "name 2"… when something there has it. `self` is the folder being renamed. */
  function freeFolder(into: string, name: string, self?: string): string {
    const there = new Set(fs.readdirSync(path.join(root, into)).map((n) => n.toLowerCase()));
    if (self) there.delete(baseOf(self).toLowerCase());
    let n = name;
    for (let i = 2; there.has(n.toLowerCase()); i++) n = `${name} ${i}`;
    return into ? `${into}/${n}` : n;
  }

  /** Moves a note or a folder, then changes every link that would now mean something else. */
  function relocate(from: string, to: string): Moved {
    if (from === PHOTOS) throw new Error("ripefruit keeps your photos in that folder, so it has to stay.");
    const all = paths();
    const at = (o: string) => (o === from ? to : o.startsWith(`${from}/`) ? to + o.slice(from.length) : o);
    const moved = new Map(all.filter((o) => at(o) !== o).map((o) => [o, at(o)]));
    const before = noteIndex(all);
    const after = noteIndex(all.map(at));
    for (const o of moved.keys()) backUp(o);
    fs.renameSync(full(from), full(to));
    for (const o of moved.values()) backedUp.add(o);
    const failed: string[] = [];
    for (const o of all) {
      try {
        const was = read(at(o));
        const body = relink(was.body, o, before, after, moved);
        if (body === was.body) continue;
        backUp(at(o));
        const text = was.head + body;
        write(full(at(o)), was.crlf ? text.replaceAll("\n", "\r\n") : text, was.created);
      } catch {
        failed.push(at(o));
      }
    }
    return { moved: [...moved], failed };
  }

  return {
    root,

    list(): Note[] {
      return paths()
        .flatMap((p) => {
          try {
            const { head, body, created } = read(p);
            let items: SavedItem[] = [];
            try {
              items = itemsOf(head);
            } catch {
              // Shown without its drawing in the grid; opening it says what is wrong.
            }
            return [{ path: p, body, created, items }];
          } catch {
            return []; // gone since the folder was listed
          }
        })
        .sort((a, b) => b.created - a.created || a.path.localeCompare(b.path));
    },

    open(p: string): Note {
      const { head, body, created } = read(p);
      return { path: p, body, created, items: itemsOf(head) };
    },

    create(name: string, body: string, items: SavedItem[] = [], folder = ""): string {
      const p = freePath(folder, safeName(name) || "Untitled", taken());
      put(p, null, body, items);
      backedUp.add(p);
      return p;
    },

    /** `base` is the text the note had when it was opened or last saved. */
    save(p: string, base: string, body: string, items: SavedItem[]): Saved {
      let was: Read | null = null;
      try {
        was = read(p);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
      if (was && (was.body === base || was.body === body)) {
        backUp(p);
        put(p, was, body, items);
        return { path: p, conflict: false };
      }
      // Changed or gone since it was opened: this version becomes its own note, with its own drawing.
      const mine = freePath(folderOf(p), was ? `${nameOf(p)} (my version)` : nameOf(p), taken());
      put(mine, null, body, items);
      return { path: mine, conflict: true };
    },

    /** Renames the note and changes links to it. */
    rename(p: string, name: string): Moved {
      const clean = safeName(name);
      if (!clean || clean === nameOf(p)) return { moved: [], failed: [] };
      const others = new Set(paths().filter((o) => o !== p).map((o) => o.toLowerCase()));
      const to = freePath(folderOf(p), clean, others);
      return to === p ? { moved: [], failed: [] } : relocate(p, to);
    },

    /** Puts a note or a folder into another folder ("" is the top), and changes links to match. */
    move(p: string, into: string): Moved {
      if (folderOf(p) === into) return { moved: [], failed: [] };
      if (into && !isFolder(into)) throw new Error("That folder is gone.");
      if (!isFolder(p)) return relocate(p, freePath(into, nameOf(p), taken()));
      if (into === p || into.startsWith(`${p}/`)) throw new Error("A folder cannot go inside itself.");
      return relocate(p, freeFolder(into, baseOf(p)));
    },

    renameFolder(p: string, name: string): Moved {
      const clean = safeName(name);
      if (!clean || clean === baseOf(p)) return { moved: [], failed: [] };
      return relocate(p, freeFolder(folderOf(p), clean, p));
    },

    makeFolder(into: string, name: string): string {
      const p = freeFolder(into, safeName(name) || "new folder");
      fs.mkdirSync(full(p), { recursive: true });
      return p;
    },

    /** Every folder, also empty ones. The one that only holds photos is left out. */
    folders(folder = ""): string[] {
      return fs.readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap((e) => {
        const p = folder ? `${folder}/${e.name}` : e.name;
        return !e.isDirectory() || e.name.startsWith(".") || (p === PHOTOS && !paths(p).length) ? [] : [p, ...this.folders(p)];
      });
    },

    /** The notes in a folder, or just the note. */
    notesAt: (p: string) => (isFolder(p) ? paths(p) : [p]),

    /** Copies the note to the backups, so the Trash is not the only copy. */
    backUp,
    fullPath: full,

    addPhoto(id: string, data: Uint8Array, ext = "jpg"): string {
      const p = `photos/${id}.${ext}`;
      fs.mkdirSync(path.join(root, "photos"), { recursive: true });
      const tmp = path.join(root, "photos", `.${randomUUID()}.tmp`);
      fs.writeFileSync(tmp, data);
      fs.renameSync(tmp, full(p));
      return p;
    },

    /** Calls back soon after anything in the folder changes. */
    watch(changed: () => void): () => void {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const w = fs.watch(root, { recursive: true }, (_e, file) => {
        if (file && /(^|\/)\.[^/]*\.tmp$|^\.obsidian/.test(file)) return;
        clearTimeout(timer);
        timer = setTimeout(changed, 200);
      });
      return () => {
        clearTimeout(timer);
        w.close();
      };
    },
  };
}

export type Vault = ReturnType<typeof openVault>;
