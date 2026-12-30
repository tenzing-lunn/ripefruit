import type { Topic } from "../core/note.ts";
import { nameOf } from "../core/note.ts";

const LINES = 8;

/** A tile for each topic, listing its notes. */
export function Topics({ topics, none, picked, onPick, onOpen }: { topics: Topic[]; /** What to say when there are none. */ none: string; picked: string[]; onPick: (name: string) => void; onOpen: (name: string) => void }) {
  return (
    <div className="tiles">
      {topics.map((t) => {
        const some = t.notes.length > LINES ? t.notes.slice(0, LINES - 1) : t.notes;
        return (
          <button key={t.name} className={`tile topic${picked.includes(t.name) ? " picked" : ""}`} data-topic={t.name} onClick={() => onPick(t.name)} onDoubleClick={() => onOpen(t.name)}>
            <span className="name">{t.name || <span className="dim">no topic</span>} <span className="dim">{t.notes.length}</span></span>
            <span className="face">
              {some.map((n) => <span key={n.path}>{nameOf(n.path)}</span>)}
              {some.length < t.notes.length ? <span className="dim">+{t.notes.length - some.length} more</span> : null}
            </span>
          </button>
        );
      })}
      {topics.length ? null : <p className="none dim">{none}</p>}
    </div>
  );
}
