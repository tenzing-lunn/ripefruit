import DOMPurify from "dompurify";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { TutorPart } from "../core/api.ts";
import { nameOf, type Note } from "../core/note.ts";
import { pictures } from "./picture.ts";

type Turn = { who: "you" | "tutor"; text: string };

const md = new Marked({ gfm: true, breaks: true }, markedKatex({ throwOnError: false, nonStandard: true }));
const html = (text: string) => DOMPurify.sanitize(md.parse(text, { async: false }));

/** A note as the tutor gets it: its words, the words in its boxes, and a picture if anything is drawn or photographed. */
async function parts(note: Note): Promise<TutorPart[]> {
  const boxes = note.items.flatMap((i) => (i.text?.trim() ? [`- ${i.text.trim()} (beside the line: "${i.lineText.trim()}")`] : []));
  const seen = await pictures(note);
  const text = [
    `<note name=${JSON.stringify(nameOf(note.path))}>`,
    note.body.trim() || "(no typed text)",
    boxes.length ? `\nWritten in circles and boxes on the page:\n${boxes.join("\n")}` : "",
    seen.length ? `\nThe picture${seen.length > 1 ? "s" : ""} after this note show${seen.length > 1 ? "" : "s"} the page, with drawings (pen in red) and photos.` : "",
    "</note>",
  ];
  return [{ type: "text", text: text.filter(Boolean).join("\n") }, ...seen.map((data): TutorPart => ({ type: "image", mime: "image/jpeg", data }))];
}

type Lesson = {
  chat: string;
  /** Whether a tutor that remembers the lesson is running. If not, the next message brings the notes and what was said. */
  live: boolean;
  turns: Turn[];
  busy: boolean;
  problem: string;
  reading: string[];
  waiting: string[];
  kept: number[];
  words: string;
};

/** Lessons by the note they are about (and any learnt with it), until ripefruit quits. The last one used is at the end. */
const lessons = new Map<string, Lesson>();
const RUNNING = 3;
let version = 0;
const watchers = new Set<() => void>();
const watch = (f: () => void) => {
  watchers.add(f);
  return () => void watchers.delete(f);
};
function put(l: Lesson, patch: Partial<Lesson>) {
  Object.assign(l, patch);
  version++;
  for (const f of watchers) f();
}
const about = (id: string, note: string) => id === note || id.startsWith(`${note}\n`);

function end(l: Lesson) {
  l.live = false;
  void window.fruit.tutorEnd(l.chat);
}
export function dropLessons(note: string) {
  for (const [id, l] of lessons) {
    if (!about(id, note)) continue;
    end(l);
    lessons.delete(id);
  }
}
export function moveLessons(from: string, to: string) {
  for (const [id, l] of [...lessons]) {
    if (!about(id, from)) continue;
    l.reading = l.reading.map((p) => (p === from ? to : p));
    lessons.delete(id);
    lessons.set(to + id.slice(from.length), l);
  }
}

window.fruit.onTutor((e) => {
  const l = [...lessons.values()].find((o) => o.chat === e.chat);
  if (!l) return;
  const last = l.turns[l.turns.length - 1];
  if (e.type === "text") put(l, { turns: [...l.turns.slice(0, -1), { who: "tutor", text: (last?.text ?? "") + e.text }] });
  else if (e.type === "done") put(l, { busy: false });
  else failed(l, e.message);
});

/** What got no answer goes back in the box, to be sent again. */
function failed(l: Lesson, problem: string) {
  end(l);
  let { turns, words } = l;
  if (turns.length && !turns[turns.length - 1]!.text) {
    turns = turns.slice(0, -1);
    const mine = turns[turns.length - 1];
    if (mine?.who === "you") {
      turns = turns.slice(0, -1);
      words ||= mine.text;
    }
  }
  put(l, { busy: false, problem, turns, words });
}

async function say(id: string, l: Lesson, text: string, shown: string, notes: Note[], all: Note[]) {
  const before = l.turns;
  put(l, { busy: true, problem: "", words: shown ? "" : l.words, waiting: [], turns: [...before, ...(shown ? [{ who: "you" as const, text: shown }] : []), { who: "tutor", text: "" }] });
  try {
    const again = l.live ? [] : all.filter((n) => l.reading.includes(n.path) && !notes.some((o) => o.path === n.path));
    const said = l.live || !before.length ? "" : `This lesson is already under way. So far:\n\n${before.map((t) => `${t.who === "you" ? "Me" : "You"}: ${t.text}`).join("\n\n")}\n\nGo on from there. My next message:\n\n`;
    const sent = (await Promise.all([...again, ...notes].map(parts))).flat();
    l.live = true;
    lessons.delete(id);
    lessons.set(id, l);
    await window.fruit.tutorSay(l.chat, [...sent, { type: "text", text: said + text }]);
    put(l, { reading: [...new Set([...l.reading, ...notes.map((n) => n.path)])] });
    for (const old of [...lessons.values()].filter((o) => o.live && !o.busy).slice(0, -RUNNING)) end(old);
  } catch (e) {
    failed(l, (e as Error).message);
  }
}

/** The tutor beside a page. A lesson starts the first time it is opened there, and is still there when it is opened again. */
export function Learn(p: { id: string; now: () => { note: Note; selected: string }; notes: Note[]; linked: string[]; also: string[]; onKeep: (text: string) => Promise<void>; onClose: () => void }) {
  useSyncExternalStore(watch, () => version);
  const list = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const latest = useRef(p);
  useEffect(() => {
    latest.current = p;
  });

  const begin = useCallback((id: string) => {
    const { now, also, notes } = latest.current;
    const { note, selected } = now();
    const l: Lesson = { chat: crypto.randomUUID(), live: false, turns: [], busy: true, problem: "", reading: [], waiting: [], kept: [], words: "" };
    lessons.set(id, l);
    void say(
      id,
      l,
      selected.trim() ? `Teach me from my notes. Start with this part, which I selected in "${nameOf(note.path)}":\n\n${selected}` : `Teach me from my notes.`,
      "",
      [note, ...notes.filter((n) => also.includes(n.path))],
      notes,
    );
  }, []);
  useEffect(() => {
    if (!lessons.has(p.id)) begin(p.id);
  }, [begin, p.id]);

  const lesson = lessons.get(p.id);
  const { turns = [], busy = true, problem = "", reading = [], waiting = [], kept = [], words = "" } = lesson ?? {};

  // Follows the answer down, unless you have scrolled up to read.
  useEffect(() => {
    const el = list.current!;
    if (following.current) el.scrollTop = el.scrollHeight;
  }, [turns, problem, busy]);

  const offers = p.linked.filter((l) => !reading.includes(l));

  const send = () => {
    const text = words.trim();
    if (!text || busy || !lesson) return;
    following.current = true;
    void say(p.id, lesson, text, text, p.notes.filter((n) => waiting.includes(n.path)), p.notes);
  };

  return (
    <aside className="learn">
      <div className="learn-top">
        <span className="dim">reading: {reading.map(nameOf).join(", ") || "…"}</span>
        <button
          title="ends this lesson and begins a new one from the note as it is now"
          onClick={() => {
            if (lesson) end(lesson);
            begin(p.id);
          }}
        >
          start over
        </button>
        <button title="the lesson stays here until you quit" onClick={p.onClose}>close</button>
      </div>
      {offers.length ? (
        <div className="learn-add">
          <span className="dim">add:</span>
          {offers.map((l) => (
            <button key={l} className={waiting.includes(l) ? "on" : undefined} title="sent with your next message" onClick={() => lesson && put(lesson, { waiting: waiting.includes(l) ? waiting.filter((o) => o !== l) : [...waiting, l] })}>
              {nameOf(l)}
            </button>
          ))}
        </div>
      ) : null}
      <div
        className="turns"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {turns.map((t, i) =>
          t.who === "you" ? (
            <div key={i} className="you">{t.text}</div>
          ) : (
            <div key={i} className="tutor">
              {t.text ? <div dangerouslySetInnerHTML={{ __html: html(t.text) }} /> : busy && i === turns.length - 1 ? <span className="dim">reading…</span> : null}
              {t.text && !(busy && i === turns.length - 1) ? (
                <button
                  className="keep"
                  disabled={kept.includes(i)}
                  title="makes a new note from this, linked to this one"
                  onClick={() => lesson && p.onKeep(t.text).then(() => put(lesson, { kept: [...lesson.kept, i] }), (e: Error) => put(lesson, { problem: e.message }))}
                >
                  {kept.includes(i) ? "kept as a note" : "keep"}
                </button>
              ) : null}
            </div>
          ),
        )}
        {problem ? <div className="problem">{problem}</div> : null}
      </div>
      <textarea
        value={words}
        placeholder="ask or answer"
        rows={3}
        spellCheck
        onChange={(e) => lesson && put(lesson, { words: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
      />
    </aside>
  );
}
