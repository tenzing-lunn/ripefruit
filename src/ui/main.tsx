import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { noteIndex, resolveLink } from "../core/links.ts";
import { linksTo, nameOf, safeName, type Note } from "../core/note.ts";
import { Grid } from "./grid.tsx";
import { Learn, dropLessons, moveLessons } from "./learn.tsx";
import { NoteMap } from "./map.tsx";
import { Page, type PageHandle } from "./page.tsx";
import { Phone } from "./phone.tsx";
import "./style.css";

type Place = { at: "grid" } | { at: "map" } | { at: "page"; key: number; note: Note | null; name?: string; first?: string; heading: string | null; also: string[]; learn: boolean };

function App() {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [place, setPlace] = useState<Place>({ at: "grid" });
  const [path, setPath] = useState<string | null>(null);
  const [learning, setLearning] = useState(false);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [phone, setPhone] = useState(false);
  const [sure, setSure] = useState(false);
  const [said, setSaid] = useState("");
  const [unsaved, setUnsaved] = useState("");
  const page = useRef<PageHandle>(null);
  const find = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const scrolled = useRef(0);
  const key = useRef(0);
  /** The open note as chats are kept under: its path, or a stand-in until it has one. */
  const open = useRef("");
  const moving = useRef<Promise<unknown>>(Promise.resolve());

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const say = useCallback((text: string) => {
    setSaid(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaid(""), 6000);
  }, []);

  useEffect(() => {
    window.fruit.list().then(setNotes, (e: Error) => setSaid(`your notes could not be read: ${e.message}`));
    return window.fruit.onNotes(setNotes);
  }, []);

  /** Saves the open page, then goes to `next`. If it cannot be saved, it stays open. */
  const go = useCallback(
    (next: () => Promise<Place> | Place) => {
      const step = async () => {
        try {
          await page.current?.leave();
          const to = await next();
          if (open.current.startsWith("new ")) dropLessons(open.current);
          open.current = to.at === "page" ? (to.note?.path ?? `new ${to.key}`) : "";
          setPlace(to);
          setPath(to.at === "page" ? (to.note?.path ?? null) : null);
          setLearning(to.at === "page" && to.learn);
          setSure(false);
          setPicked([]);
        } catch (e) {
          say((e as Error).message);
        }
      };
      moving.current = moving.current.then(step);
      return moving.current;
    },
    [say],
  );

  const onPath = useCallback((to: string) => {
    if (open.current !== to) moveLessons(open.current, to);
    open.current = to;
    setPath(to);
  }, []);

  const openNote = useCallback(
    (p: string, heading: string | null = null, also: string[] = [], learn = false) =>
      go(async () => ({ at: "page", key: ++key.current, note: await window.fruit.open(p), heading, also, learn })),
    [go],
  );
  const newNote = useCallback((o: { first?: string; name?: string } = {}) => go(() => ({ at: "page", key: ++key.current, note: null, heading: null, also: [], learn: false, ...o })), [go]);
  const home = useCallback(() => go(() => ({ at: "grid" })), [go]);

  useEffect(() => window.fruit.onQuick(() => void newNote()), [newNote]);
  useEffect(() => window.fruit.onQuit(async () => void (await page.current?.leave())), []);

  const follow = useCallback(
    (target: string, heading: string | null) => {
      const to = resolveLink(target, path ?? "", noteIndex((notes ?? []).map((n) => n.path)));
      if (to) void openNote(to, heading);
      else void newNote({ name: safeName(target.slice(target.lastIndexOf("/") + 1)) });
    },
    [newNote, notes, openNote, path],
  );

  const pickTile = useCallback(
    (p: string, shift: boolean) => {
      if (shift) setPicked((was) => (was.includes(p) ? was.filter((o) => o !== p) : [...was, p]));
      else void openNote(p);
    },
    [openNote],
  );

  // Coming back to the grid finds it where it was.
  useLayoutEffect(() => {
    if (place.at === "grid" && grid.current) grid.current.scrollTop = scrolled.current;
  }, [place.at]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const el = e.target as HTMLElement;
      const typing = el.isContentEditable || el.tagName === "INPUT" || el.tagName === "TEXTAREA";
      const letter = e.key.toLowerCase();
      if (e.metaKey && !e.altKey && !e.ctrlKey) {
        if (letter === "n") void newNote();
        else if (letter === "f" && place.at === "page") page.current?.find();
        else if (letter === "f") void (place.at === "grid" ? find.current?.select() : home().then(() => setTimeout(() => find.current?.select())));
        else if (letter === "l" && place.at === "page") setLearning((on) => !on);
        else return;
        e.preventDefault();
        return;
      }
      if (e.key === "Escape") {
        if (el.closest(".learn")) page.current?.focus();
        else if (phone) setPhone(false);
        else if (place.at === "map") void home();
        else if (place.at === "grid") {
          setPicked([]);
          setQuery("");
          el.blur();
        }
        return;
      }
      // Typing on the grid starts a note with what was typed.
      if (place.at !== "grid" || typing || phone || e.metaKey || e.ctrlKey || e.altKey || e.key.length !== 1 || e.key === " ") return;
      e.preventDefault();
      if (e.key === "/") find.current?.select();
      else void newNote({ first: e.key });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [home, newNote, phone, place.at]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !notes) return notes ?? [];
    return notes.filter((n) => nameOf(n.path).toLowerCase().includes(q) || n.body.toLowerCase().includes(q) || n.items.some((i) => i.text?.toLowerCase().includes(q)));
  }, [notes, query]);

  const around = useMemo(() => {
    if (!notes || !path) return { to: [], from: [] };
    const index = noteIndex(notes.map((n) => n.path));
    const me = notes.find((n) => n.path === path);
    return { to: me ? linksTo(me.body, path, index) : [], from: notes.filter((n) => n.path !== path && linksTo(n.body, n.path, index).includes(path)).map((n) => n.path) };
  }, [notes, path]);

  if (!notes) return <div className="wait">{said}</div>;

  if (place.at === "page")
    return (
      <div className={`app${learning ? " learning" : ""}`}>
        <Page
          key={place.key}
          note={place.note}
          name={place.name}
          first={place.first}
          heading={place.heading}
          notes={notes}
          handle={page}
          onFollow={follow}
          onPath={onPath}
          onUnsaved={setUnsaved}
          onSay={say}
          onDone={home}
          bar={
            <>
              <button onClick={home} title="esc">grid</button>
              <span className="end">
                {unsaved ? <span className="unsaved" title={unsaved}>not saved: {unsaved}</span> : said ? <span className="dim" title={said}>{said}</span> : null}
                <button
                  onBlur={() => setSure(false)}
                  title="moves this note to the Trash"
                  onClick={() => {
                    if (!sure) return setSure(true);
                    void go(async () => {
                      const p = await page.current?.flush();
                      if (p) {
                        await window.fruit.trash(p);
                        dropLessons(p);
                      }
                      return { at: "grid" };
                    });
                  }}
                >
                  {sure ? "move to trash?" : "delete"}
                </button>
                <button className={learning ? "on" : undefined} title="cmd+L" onMouseDown={(e) => e.preventDefault()} onClick={() => setLearning((on) => !on)}>
                  chat
                </button>
              </span>
            </>
          }
          below={
            around.from.length ? (
              <div className="from">
                <span className="dim">linked from</span>
                {around.from.map((f) => (
                  <button key={f} onPointerDown={(e) => e.stopPropagation()} onClick={() => void openNote(f)}>{nameOf(f)}</button>
                ))}
              </div>
            ) : null
          }
        />
        {learning ? (
          <Learn
            id={[path ?? `new ${place.key}`, ...place.also].join("\n")}
            now={() => page.current!.now()}
            notes={notes}
            also={place.also}
            onFollow={(inside) => {
              const [target, heading] = inside.split("|")[0]!.split("#");
              follow(target!.trim(), heading?.trim() || null);
            }}
            onClose={() => setLearning(false)}
            onKeep={async (text) => {
              const from = await page.current!.flush();
              await window.fruit.create(from ? `${nameOf(from)}, kept` : "Kept", `${text.trim()}\n${from ? `\nFrom [[${nameOf(from)}]]\n` : ""}`, []);
            }}
          />
        ) : null}
      </div>
    );

  return (
    <div className="app">
      <div className="home">
        <div className="bar">
          <button className={place.at === "grid" ? "on" : undefined} onClick={home}>notes</button>
          <button className={place.at === "map" ? "on" : undefined} onClick={() => void go(() => ({ at: "map" }))}>map</button>
          <span className="end">
            {said ? <span className="dim" title={said}>{said}</span> : null}
            {picked.length ? <button onClick={() => void openNote(picked[0]!, null, picked.slice(1), true)}>chat about {picked.length === 1 ? "this" : "these"}</button> : null}
            {place.at === "grid" ? (
              <input
                ref={find}
                className="find"
                value={query}
                placeholder="find"
                spellCheck={false}
                aria-label="find in your notes"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && query.trim() && shown[0]) void openNote(shown[0].path);
                }}
              />
            ) : null}
            <button onClick={() => setPhone((on) => !on)}>phone</button>
          </span>
        </div>
        {phone ? <Phone onClose={() => setPhone(false)} /> : null}
        {place.at === "map" ? (
          <NoteMap notes={notes} onOpen={(p) => void openNote(p)} />
        ) : (
          <div className="scroll" ref={grid} onScroll={(e) => (scrolled.current = e.currentTarget.scrollTop)}>
            <Grid searching={Boolean(query.trim())} notes={shown} picked={picked} onOpen={pickTile} onNew={() => void newNote()} />
          </div>
        )}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
