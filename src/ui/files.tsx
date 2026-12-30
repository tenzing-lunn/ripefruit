import { useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from "react";
import { baseOf, folderOf, nameOf, type Note } from "../core/note.ts";

const KEY = "closed folders";
const MOVED = "application/x-ripefruit";
const savedClosed = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
};
const byName = (a: string, b: string) => baseOf(a).localeCompare(baseOf(b), undefined, { numeric: true });

type Row = { path: string; folder: boolean; depth: number };
type Menu = { x: number; y: number; path: string; folder: boolean; sure: boolean };

/** The notes as they are in the folder, beside the page. */
export function Files(p: {
  notes: Note[];
  folders: string[];
  /** The open note. */
  open: string | null;
  onOpen: (path: string) => void;
  onNew: (folder: string) => void;
  /** Makes a folder and says where it is; null if it could not. */
  onFolder: (into: string) => Promise<string | null>;
  onRename: (path: string, name: string, folder: boolean) => void;
  onMove: (path: string, into: string) => void;
  onTrash: (path: string) => void;
  onClose: () => void;
}) {
  const [closed, setClosed] = useState(savedClosed);
  const [naming, setNaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  /** The folder something is held over; "" is the top. */
  const [over, setOver] = useState<string | null>(null);
  const held = useRef<{ path: string; folder: boolean } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(closed)), [closed]);

  const rows = useMemo(() => {
    const out: Row[] = [];
    const list = (folder: string, depth: number) => {
      for (const f of p.folders.filter((o) => folderOf(o) === folder).sort(byName)) {
        out.push({ path: f, folder: true, depth });
        if (!closed.includes(f)) list(f, depth + 1);
      }
      for (const n of p.notes.map((o) => o.path).filter((o) => folderOf(o) === folder).sort(byName)) out.push({ path: n, folder: false, depth });
    };
    list("", 0);
    return out;
  }, [closed, p.folders, p.notes]);

  useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => (e.target as HTMLElement).closest(".menu") || setMenu(null);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setMenu(null);
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", esc, true);
    };
  }, [menu]);

  const openUp = (folder: string) => setClosed((was) => was.filter((o) => o !== folder));
  const makeFolder = async (into: string) => {
    openUp(into);
    setNaming(await p.onFolder(into));
  };
  const showMenu = (e: MouseEvent, path: string, folder: boolean) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: Math.min(e.clientX, 200), y: Math.min(e.clientY, window.innerHeight - 150), path, folder, sure: false });
  };

  /** Where something dropped on this row goes, or null if it cannot. */
  const into = (row: Row | null) => {
    const h = held.current;
    const to = !row ? "" : row.folder ? row.path : folderOf(row.path);
    if (!h || folderOf(h.path) === to || (h.folder && (to === h.path || to.startsWith(`${h.path}/`)))) return null;
    return to;
  };
  const drops = (row: Row | null) => ({
    onDragOver: (e: DragEvent) => {
      if (!held.current) return;
      e.stopPropagation();
      const to = into(row);
      setOver(to);
      if (to !== null) e.preventDefault();
    },
    onDrop: (e: DragEvent) => {
      const to = into(row);
      setOver(null);
      if (to === null) return;
      e.preventDefault();
      e.stopPropagation();
      openUp(to);
      p.onMove(held.current!.path, to);
    },
  });

  const item = (text: string, does: () => void) => (
    <button onClick={() => { setMenu(null); does(); }}>{text}</button>
  );
  return (
    <div className="files" ref={box}>
      <div className="files-top">
        <button className="on" title="cmd+\" onClick={p.onClose}>files</button>
        <button className="end" onClick={() => void makeFolder("")}>new folder</button>
      </div>
      <div className={`rows${over === "" ? " over" : ""}`} {...drops(null)} onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node) || setOver(null)} onContextMenu={(e) => showMenu(e, "", true)}>
        {rows.map((r) => {
          const pad = { paddingLeft: 16 + r.depth * 16 };
          const name = r.folder ? baseOf(r.path) : nameOf(r.path);
          if (naming === r.path)
            return (
              <input
                key={r.path}
                className="row"
                style={{ ...pad, paddingLeft: pad.paddingLeft + 16 }}
                defaultValue={name}
                autoFocus
                spellCheck={false}
                aria-label="new name"
                onFocus={(e) => e.currentTarget.select()}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== "Escape") return;
                  e.preventDefault();
                  if (e.key === "Escape") e.currentTarget.value = name;
                  e.currentTarget.blur();
                }}
                onBlur={(e) => {
                  setNaming(null);
                  const to = e.currentTarget.value.trim();
                  if (to && to !== name) p.onRename(r.path, to, r.folder);
                }}
              />
            );
          return (
            <button
              key={r.path}
              className={`row${r.folder ? " folder" : ""}${r.path === p.open ? " on" : ""}${r.folder && over === r.path ? " over" : ""}`}
              style={pad}
              data-row={r.path}
              title={r.path}
              aria-expanded={r.folder ? !closed.includes(r.path) : undefined}
              draggable
              onDragStart={(e) => {
                held.current = { path: r.path, folder: r.folder };
                e.dataTransfer.setData(MOVED, r.path);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragEnd={() => {
                held.current = null;
                setOver(null);
              }}
              {...drops(r)}
              onContextMenu={(e) => showMenu(e, r.path, r.folder)}
              onClick={() => {
                if (!r.folder) p.onOpen(r.path);
                else setClosed((was) => (was.includes(r.path) ? was.filter((o) => o !== r.path) : [...was, r.path]));
              }}
            >
              <i>{r.folder ? (closed.includes(r.path) ? "▸" : "▾") : ""}</i>
              {name}
              {r.folder ? null : <span className="ext">.md</span>}
            </button>
          );
        })}
      </div>
      {menu ? (
        <div className="menu" style={{ left: menu.x, top: menu.y }}>
          {menu.folder ? item("new note", () => { openUp(menu.path); p.onNew(menu.path); }) : null}
          {menu.folder ? item("new folder", () => void makeFolder(menu.path)) : null}
          {menu.path ? item("rename", () => setNaming(menu.path)) : null}
          {!menu.path ? null : menu.sure ? item("move to trash?", () => p.onTrash(menu.path)) : <button onClick={() => setMenu({ ...menu, sure: true })}>delete{menu.folder ? " with its notes" : ""}</button>}
        </div>
      ) : null}
    </div>
  );
}
