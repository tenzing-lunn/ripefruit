import DOMPurify from "dompurify";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { TutorPart } from "../core/api.ts";
import { nameOf, type Note } from "../core/note.ts";
import { unsized } from "../core/sizes.ts";
import { pictures } from "./picture.ts";

type Turn = { who: "you" | "tutor"; text: string };

const md = new Marked({ gfm: true, breaks: true }, markedKatex({ throwOnError: false, nonStandard: true }));
const safe = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
md.use({
  extensions: [
    {
      name: "note",
      level: "inline",
      start: (src) => src.indexOf("[["),
      tokenizer: (src) => {
        const m = /^\[\[([^[\]\n]+)\]\]/.exec(src);
        return m ? { type: "note", raw: m[0], to: m[1]! } : undefined;
      },
      renderer: (t) => `<a data-note="${safe(t.to as string)}">${safe((t.to as string).split("|").pop()!)}</a>`,
    },
  ],
});
const html = (text: string) => DOMPurify.sanitize(md.parse(text, { async: false }));

/** A note as the chat gets it: its words, the words in its boxes, and a picture if anything is drawn or photographed. */
async function parts(note: Note): Promise<TutorPart[]> {
  const boxes = note.items.flatMap((i) => (i.text?.trim() ? [`- ${i.text.trim()} (beside the line: "${i.lineText.trim()}")`] : []));
  const seen = await pictures(note);
  const text = [
    `<note name=${JSON.stringify(nameOf(note.path))}>`,
    unsized(note.body).trim() || "(no typed text)",
    boxes.length ? `\nWritten in circles and boxes on the page:\n${boxes.join("\n")}` : "",
    seen.length ? `\nThe picture${seen.length > 1 ? "s" : ""} after this note show${seen.length > 1 ? "" : "s"} the page, with drawings (pen in red) and photos.` : "",
    "</note>",
  ];
  return [{ type: "text", text: text.filter(Boolean).join("\n") }, ...seen.map((data): TutorPart => ({ type: "image", mime: "image/jpeg", data }))];
}

type Lesson = {
  chat: string;
  /** Whether a process that remembers the chat is running. If not, the next message brings the note and what was said. */
  live: boolean;
  turns: Turn[];
  busy: boolean;
  problem: string;
  /** Notes it has been given, as they were then. */
  given: Map<string, string>;
  kept: number[];
  words: string;
};

/** Chats by the note they were started on (and any picked with it), until ripefruit quits. The last one used is at the end. */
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
  l.given.clear();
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

async function say(l: Lesson, text: string, selected: string, notes: Note[]) {
  const before = l.turns;
  put(l, { busy: true, problem: "", words: "", turns: [...before, { who: "you", text }, { who: "tutor", text: "" }] });
  try {
    const said = l.live || !before.length ? "" : `We were already talking. So far:\n\n${before.map((t) => `${t.who === "you" ? "Me" : "You"}: ${t.text}`).join("\n\n")}\n\nMy next message:\n\n`;
    const as = (n: Note) => JSON.stringify([nameOf(n.path), n.body, n.items]);
    const fresh = notes.filter((n) => l.given.get(n.path) !== as(n));
    const sent = (await Promise.all(fresh.map(parts))).flat();
    l.live = true;
    for (const n of fresh) l.given.set(n.path, as(n));
    const about = selected.trim() ? `(I have this selected in the open note: "${selected.trim()}")\n\n` : "";
    await window.fruit.tutorSay(l.chat, [...sent, { type: "text", text: said + about + text }]);
    for (const old of [...lessons.values()].filter((o) => o.live && !o.busy).slice(0, -RUNNING)) end(old);
  } catch (e) {
    failed(l, (e as Error).message);
  }
}

const blank = (): Lesson => ({ chat: crypto.randomUUID(), live: false, turns: [], busy: false, problem: "", given: new Map(), kept: [], words: "" });

/** The chat beside a page. It says nothing until spoken to, and is still there when it is opened again. */
export function Learn(p: { id: string; now: () => { note: Note; selected: string }; notes: Note[]; also: string[]; onFollow: (inside: string) => void; onKeep: (text: string) => Promise<void>; onClose: () => void }) {
  useSyncExternalStore(watch, () => version);
  const list = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  useEffect(() => {
    if (!lessons.has(p.id)) {
      lessons.set(p.id, blank());
      put(lessons.get(p.id)!, {});
    }
  }, [p.id]);

  const lesson = lessons.get(p.id);
  const { turns = [], busy = false, problem = "", kept = [], words = "" } = lesson ?? {};

  // Follows the answer down, unless you have scrolled up to read.
  useEffect(() => {
    const el = list.current!;
    if (following.current) el.scrollTop = el.scrollHeight;
  }, [turns, problem, busy]);

  const send = () => {
    const text = words.trim();
    if (!text || busy || !lesson) return;
    following.current = true;
    lessons.delete(p.id);
    lessons.set(p.id, lesson);
    const { note, selected } = p.now();
    void say(lesson, text, selected, [note, ...p.notes.filter((n) => p.also.includes(n.path))]);
  };

  return (
    <aside className="learn">
      <div className="learn-top">
        <span className="dim">{p.also.length ? `chat: ${p.id.split("\n").map(nameOf).join(", ")}` : "chat"}</span>
        <button
          title="clears this chat"
          onClick={() => {
            if (lesson) end(lesson);
            lessons.set(p.id, blank());
            put(lessons.get(p.id)!, {});
          }}
        >
          new chat
        </button>
        <button title="the chat stays here until you quit" onClick={p.onClose}>close</button>
      </div>
      <div
        className="turns"
        ref={list}
        onClick={(e) => {
          const to = (e.target as HTMLElement).closest<HTMLElement>("[data-note]")?.dataset.note;
          if (to) p.onFollow(to);
        }}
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
        placeholder="ask about your notes"
        autoFocus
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
