import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { ZoomTransform } from "d3-zoom";
import { noteIndex, resolveLink } from "../core/links.ts";
import type { Listing, Moved } from "../core/api.ts";
import { folderOf, linksTo, nameOf, safeName, topicsOf, type Note } from "../core/note.ts";
import { unsized } from "../core/sizes.ts";
import { Files } from "./files.tsx";
import { moveFolds } from "./folds.ts";
import { Grid } from "./grid.tsx";
import { Learn, dropLessons, moveLessons } from "./learn.tsx";
import { NoteMap } from "./map.tsx";
import { Page, type PageHandle, type Spot } from "./page.tsx";
import { Phone } from "./phone.tsx";
import { Topics } from "./topics.tsx";
import "./style.css";

/** A list of tiles and how far down it was. The topic "" is the notes that have none. */
type Tiles = { at: "topics"; scroll: number } | { at: "topic"; name: string; scroll: number };
type Place = { at: "grid" } | { at: "map" } | Tiles | { at: "page"; key: number; note: Note | null; name?: string; folder?: string; first?: string; heading: string | null; also: string[]; learn: boolean; spot?: Spot };
/** Somewhere to go back to. The grid is where every way back ends, so it is not kept. */
type Stop = { at: "map" } | Tiles | { at: "page"; path: string; also: string[]; learn: boolean; spot: Spot };

/** The order the tiles were dragged into. Notes made since then come first, newest first. */
const ORDER = "order";
const savedOrder = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(ORDER) ?? "[]");
  } catch {
    return [];
  }
};

function App() {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [folders, setFolders] = useState<string[]>([]);
  const [side, setSide] = useState(() => localStorage.getItem("side") === "on");
  useEffect(() => localStorage.setItem("side", side ? "on" : "off"), [side]);
  const [place, setPlace] = useState<Place>({ at: "grid" });
  const [path, setPath] = useState<string | null>(null);
  const [learning, setLearning] = useState(false);
  const [query, setQuery] = useState("");
  const [topicQuery, setTopicQuery] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [order, setOrder] = useState(savedOrder);
  useEffect(() => localStorage.setItem(ORDER, JSON.stringify(order)), [order]);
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
  /** The way here, and the way back there again after going back. */
  const trail = useRef<Stop[]>([]);
  const ahead = useRef<Stop[]>([]);
  const mapView = useRef<ZoomTransform | null>(null);
  const now = useRef({ place, learning });
  useLayoutEffect(() => {
    now.current = { place, learning };
  });

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const say = useCallback((text: string) => {
    setSaid(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaid(""), 6000);
  }, []);

  useEffect(() => {
    const show = (now: Listing) => {
      setNotes(now.notes);
      setFolders(now.folders);
    };
    window.fruit.list().then(show, (e: Error) => setSaid(`your notes could not be read: ${e.message}`));
    return window.fruit.onNotes(show);
  }, []);

  /** Saves the open page, then goes to `next`, which is told where that was. If it cannot be saved, it stays open. */
  const go = useCallback(
    (next: (here: Stop | null) => Promise<Place | null> | Place | null) => {
      const step = async () => {
        try {
          const spot = page.current?.spot();
          const left = await page.current?.leave();
          const { place: was, learning: learn } = now.current;
          const to = await next(was.at === "map" ? was : was.at === "topics" || was.at === "topic" ? { ...was, scroll: grid.current?.scrollTop ?? 0 } : was.at === "page" && left && spot ? { at: "page", path: left, also: was.also, learn, spot } : null);
          if (!to) return;
          if (open.current.startsWith("new ")) dropLessons(open.current);
          open.current = to.at === "page" ? (to.note?.path ?? `new ${to.key}`) : "";
          // Drawn at once, so that the next step finds this page and not the last.
          flushSync(() => {
            setPlace(to);
            setPath(to.at === "page" ? (to.note?.path ?? null) : null);
            setLearning(to.at === "page" && to.learn);
            setSure(false);
            setPicked([]);
          });
          if (to.at === "page" && to.spot) page.current?.focus();
        } catch (e) {
          say((e as Error).message);
        }
      };
      moving.current = moving.current.then(step);
      return moving.current;
    },
    [say],
  );

  /** Everything kept under a note's path goes with the note. */
  const follows = useCallback((moved: [string, string][]) => {
    const to = new Map(moved.filter(([a, b]) => a !== b));
    if (!to.size) return;
    for (const [a, b] of to) {
      moveLessons(a, b);
      moveFolds(a, b);
    }
    for (const s of [...trail.current, ...ahead.current]) if (s.at === "page") s.path = to.get(s.path) ?? s.path;
    setOrder((was) => (was.some((o) => to.has(o)) ? was.map((o) => to.get(o) ?? o) : was));
    const mine = to.get(open.current);
    if (!mine) return;
    open.current = mine;
    setPath(mine);
  }, []);
  const onPath = useCallback((to: string) => {
    follows([[open.current, to]]);
    setPath(to);
  }, [follows]);

  const openNote = useCallback(
    (p: string, heading: string | null = null, also: string[] = [], learn = false) =>
      go(async (here) => {
        const note = await window.fruit.open(p);
        if (here) trail.current.push(here);
        ahead.current = [];
        return { at: "page", key: ++key.current, note, heading, also, learn };
      }),
    [go],
  );
  const newNote = useCallback((o: { first?: string; name?: string; folder?: string } = {}) => go((here) => {
    // In the folder of the note it was made from.
    const { place: was } = now.current;
    const folder = here?.at === "page" ? folderOf(here.path) : was.at === "page" ? was.folder : "";
    if (here) trail.current.push(here);
    ahead.current = [];
    return { at: "page", key: ++key.current, note: null, heading: null, also: [], learn: false, folder, ...o };
  }), [go]);
  const openTopic = useCallback((name: string) => go((here) => {
    if (here) trail.current.push(here);
    ahead.current = [];
    return { at: "topic", name, scroll: 0 };
  }), [go]);
  const top = useCallback((at: "grid" | "map" | "topics") => go(() => {
    trail.current = [];
    ahead.current = [];
    mapView.current = null;
    setTopicQuery("");
    return at === "topics" ? { at, scroll: 0 } : { at };
  }), [go]);
  const home = useCallback(() => top("grid"), [top]);
  /** The last place in `from` that is still there. */
  const last = useCallback(async (from: Stop[]): Promise<Place | null> => {
    for (let s = from.pop(); s; s = from.pop()) {
      if (s.at !== "page") return s;
      const note = await window.fruit.open(s.path).catch(() => null);
      if (note) return { ...s, key: ++key.current, note, heading: null };
    }
    return null;
  }, []);
  const back = useCallback(() => go(async (here) => {
    if (now.current.place.at === "grid") return null;
    const to = (await last(trail.current)) ?? { at: "grid" };
    if (here) ahead.current.push(here);
    return to;
  }), [go, last]);
  const forward = useCallback(() => go(async (here) => {
    const to = await last(ahead.current);
    if (to && here) trail.current.push(here);
    return to;
  }), [go, last]);

  useEffect(() => window.fruit.onQuick(() => void newNote({ folder: "" })), [newNote]);
  useEffect(() => window.fruit.onQuit(async () => void (await page.current?.leave())), []);

  const move = useCallback(
    async (f: () => Promise<Moved>) => {
      try {
        const done = await (page.current ? page.current.around(f) : f());
        follows(done.moved);
        // Typing goes on in the page. The row that had the keys may be gone from where it was.
        if (document.activeElement === document.body || document.activeElement?.closest(".files")) page.current?.focus();
        if (done.failed.length) say(`links not changed in ${done.failed.map(nameOf).join(", ")}`);
      } catch (e) {
        say((e as Error).message);
      }
    },
    [follows, say],
  );
  /** A note, or a folder with everything in it. If the open note goes, so does its page. */
  const trash = useCallback(
    async (p: string) => {
      const gone = (o: string) => o === p || o.startsWith(`${p}/`);
      const drop = async () => {
        await window.fruit.trash(p);
        for (const n of notes ?? []) if (gone(n.path)) dropLessons(n.path);
        const others = (s: Stop) => s.at !== "page" || !gone(s.path);
        trail.current = trail.current.filter(others);
        ahead.current = ahead.current.filter(others);
      };
      if (gone(open.current)) return void go(async () => (await drop(), (await last(trail.current)) ?? { at: "grid" }));
      await drop().catch((e: Error) => say(e.message));
    },
    [go, last, notes, say],
  );

  const follow = useCallback(
    (target: string, heading: string | null) => {
      const to = resolveLink(target, path ?? "", noteIndex((notes ?? []).map((n) => n.path)));
      if (to) void openNote(to, heading);
      else {
        const parts = target.split("/").map(safeName).filter(Boolean);
        void newNote({ name: parts.at(-1) ?? "", ...(parts.length > 1 ? { folder: parts.slice(0, -1).join("/") } : {}) });
      }
    },
    [newNote, notes, openNote, path],
  );

  const pickTile = useCallback(
    (p: string, more: boolean) => setPicked((was) => (!more ? [p] : was.includes(p) ? was.filter((o) => o !== p) : [...was, p])),
    [],
  );
  const openTile = useCallback((p: string) => void openNote(p), [openNote]);

  // Coming back to the grid finds it where it was.
  useLayoutEffect(() => {
    if (!grid.current) return;
    if (place.at === "grid") grid.current.scrollTop = scrolled.current;
    else if (place.at === "topics" || place.at === "topic") grid.current.scrollTop = place.scroll;
  }, [place]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const el = e.target as HTMLElement;
      const typing = el.isContentEditable || el.tagName === "INPUT" || el.tagName === "TEXTAREA";
      const letter = e.key.toLowerCase();
      if (e.metaKey && !e.altKey && !e.ctrlKey) {
        if (letter === "n") void newNote();
        else if (letter === "f" && place.at === "page") page.current?.find();
        else if (letter === "f") void (place.at === "grid" || place.at === "topics" ? find.current?.select() : home().then(() => find.current?.select()));
        else if (letter === "l" && place.at === "page") setLearning((on) => !on);
        else if (letter === "g") void home();
        else if (letter === "\\") setSide((on) => !on);
        else return;
        e.preventDefault();
        return;
      }
      const tiles = [...document.querySelectorAll<HTMLElement>(".tile:not(.new)")];
      if (!typing && !phone && tiles.length && !e.metaKey && !e.ctrlKey && !e.altKey && !el.closest(".files")) {
        const idOf = (t: HTMLElement) => t.dataset.path ?? t.dataset.topic!;
        const at = tiles.findIndex((t) => idOf(t) === picked.at(-1));
        const row = [...new Set(tiles.map((t) => t.offsetLeft))].length;
        const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -row, ArrowDown: row }[e.key];
        if (by !== undefined) {
          e.preventDefault();
          const to = tiles[at < 0 ? 0 : at + by];
          if (!to) return;
          to.focus();
          setPicked([idOf(to)]);
          return;
        }
        if (e.key === "Enter" && picked.length === 1 && !el.closest(".bar, .new")) {
          e.preventDefault();
          if (place.at === "topics") void openTopic(picked[0]!);
          else void openNote(picked[0]!);
          return;
        }
      }
      if (e.key === "Escape") {
        if (el.closest(".learn")) page.current?.focus();
        else if (phone) setPhone(false);
        else if (place.at === "topics" && topicQuery) setTopicQuery("");
        else if (place.at !== "grid" && place.at !== "page") void back();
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
    // Taken before the text gets them, where they would indent a line. Tab does that.
    const onBracket = (e: KeyboardEvent) => {
      if (!e.metaKey || e.altKey || e.ctrlKey || e.shiftKey || (e.key !== "[" && e.key !== "]")) return;
      e.preventDefault();
      void (e.key === "[" ? back() : forward());
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keydown", onBracket, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keydown", onBracket, true);
    };
  }, [back, forward, home, newNote, openNote, openTopic, phone, picked, place.at, topicQuery]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const where = new Map(order.map((o, i) => [o, i]));
    const all = [...(notes ?? [])].sort((a, b) => (where.get(a.path) ?? -1) - (where.get(b.path) ?? -1));
    if (!q) return all;
    return all.filter((n) => nameOf(n.path).toLowerCase().includes(q) || unsized(n.body).toLowerCase().includes(q) || n.items.some((i) => i.text?.toLowerCase().includes(q)));
  }, [notes, order, query]);

  const { topics, without } = useMemo(() => topicsOf(notes ?? []), [notes]);
  const topicNames = useMemo(() => topics.map((t) => t.name), [topics]);
  const topicTiles = useMemo(() => {
    const q = topicQuery.trim().toLowerCase().replace(/^#/, "");
    if (q) return topics.filter((t) => t.name.toLowerCase().includes(q));
    return topics.length && without.length ? [...topics, { name: "", notes: without }] : topics;
  }, [topicQuery, topics, without]);

  const around = useMemo(() => {
    if (!notes || !path) return { to: [], from: [] };
    const index = noteIndex(notes.map((n) => n.path));
    const me = notes.find((n) => n.path === path);
    return { to: me ? linksTo(me.body, path, index) : [], from: notes.filter((n) => n.path !== path && linksTo(n.body, n.path, index).includes(path)).map((n) => n.path) };
  }, [notes, path]);

  if (!notes) return <div className="wait">{said}</div>;

  const before = trail.current.at(-1);
  const toBefore = before ? (
    <button className="back" onClick={back} title="esc">‹ {before.at === "page" ? nameOf(before.path) : before.at === "topic" ? (before.name ? `#${before.name}` : "no topic") : before.at}</button>
  ) : null;
  const files = side ? (
    <Files
      notes={notes}
      folders={folders}
      open={path}
      onOpen={openTile}
      onNew={(folder) => void newNote({ folder })}
      onFolder={(into) => window.fruit.makeFolder(into, "new folder").catch((e: Error) => (say(e.message), null))}
      onRename={(p, name, folder) => void move(() => (folder ? window.fruit.renameFolder(p, name) : window.fruit.rename(p, name)))}
      onMove={(p, into) => void move(() => window.fruit.move(p, into))}
      onTrash={(p) => void trash(p)}
      onClose={() => setSide(false)}
    />
  ) : null;
  const showFiles = side ? null : <button title="cmd+\" onClick={() => setSide(true)}>files</button>;

  if (place.at === "page")
    return (
      <div className="app">
        {files}
        <div className="main"><div className={`pair${learning ? " learning" : ""}`}>
        <Page
          key={place.key}
          note={place.note}
          name={place.name}
          folder={place.folder}
          first={place.first}
          heading={place.heading}
          spot={place.spot}
          notes={notes}
          handle={page}
          onFollow={follow}
          topics={topicNames}
          onTopic={openTopic}
          onPath={onPath}
          onUnsaved={setUnsaved}
          onSay={say}
          onDone={back}
          bar={
            <>
              {showFiles}
              <button onClick={home} title={before ? "cmd+G" : "esc"}>grid</button>
              {toBefore}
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
                        const others = (s: Stop) => s.at !== "page" || s.path !== p;
                        trail.current = trail.current.filter(others);
                        ahead.current = ahead.current.filter(others);
                      }
                      return (await last(trail.current)) ?? { at: "grid" };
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
              await window.fruit.create(from ? `${nameOf(from)}, kept` : "Kept", `${text.trim()}\n${from ? `\nFrom [[${nameOf(from)}]]\n` : ""}`, [], from ? folderOf(from) : "");
            }}
          />
        ) : null}
        </div></div>
      </div>
    );

  return (
    <div className="app">
      {files}
      <div className="main"><div className="home">
        <div className="bar">
          {showFiles}
          <button className={place.at === "grid" ? "on" : undefined} onClick={home}>notes</button>
          <button className={place.at === "topics" ? "on" : undefined} onClick={() => void top("topics")}>topics</button>
          <button className={place.at === "map" ? "on" : undefined} onClick={() => void top("map")}>map</button>
          {place.at === "topic" ? <>{toBefore}<span className="here">{place.name ? `#${place.name}` : "no topic"}</span></> : null}
          <span className="end">
            {said ? <span className="dim" title={said}>{said}</span> : null}
            {picked.length && place.at !== "topics" ? <button onClick={() => void openNote(picked[0]!, null, picked.slice(1), true)}>chat about {picked.length === 1 ? "this" : "these"}</button> : null}
            {place.at === "grid" || place.at === "topics" ? (
              <input
                ref={find}
                className="find"
                value={place.at === "grid" ? query : topicQuery}
                placeholder="find"
                spellCheck={false}
                aria-label={place.at === "grid" ? "find in your notes" : "find a topic"}
                onChange={(e) => (place.at === "grid" ? setQuery : setTopicQuery)(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  if (place.at === "topics") void (topicQuery.trim() && topicTiles[0] && openTopic(topicTiles[0].name));
                  else if (query.trim() && shown[0]) void openNote(shown[0].path);
                }}
              />
            ) : null}
            <button onClick={() => setPhone((on) => !on)}>phone</button>
          </span>
        </div>
        {phone ? <Phone onClose={() => setPhone(false)} /> : null}
        {place.at === "map" ? (
          <NoteMap notes={notes} view={mapView} onOpen={(p) => void openNote(p)} />
        ) : (
          <div className="scroll" key={place.at} ref={grid} onClick={(e) => void ((e.target as HTMLElement).closest(".tile") || setPicked([]))} onScroll={(e) => void (place.at === "grid" && (scrolled.current = e.currentTarget.scrollTop))}>
            {place.at === "topics" ? (
              <Topics topics={topicTiles} none={topics.length ? "nothing found" : "type #topic in a note, and it shows up here"} picked={picked} onPick={(name) => setPicked([name])} onOpen={openTopic} />
            ) : place.at === "topic" ? (
              <Grid none="no notes on this now" notes={place.name ? (topics.find((t) => t.name.toLowerCase() === place.name.toLowerCase())?.notes ?? []) : without} picked={picked} onPick={pickTile} onOpen={openTile} />
            ) : (
              <Grid none={query.trim() ? "nothing found" : ""} notes={shown} picked={picked} onPick={pickTile} onOpen={openTile} onNew={() => void newNote()} onOrder={query.trim() ? undefined : setOrder} />
            )}
          </div>
        )}
      </div></div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
