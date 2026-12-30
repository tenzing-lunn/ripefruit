/** What the window can ask of the app behind it (src/main/preload.ts). */
import type { Note, SavedItem } from "./note.ts";

export type TutorPart = { type: "text"; text: string } | { type: "image"; mime: "image/jpeg" | "image/png"; data: string };
export type TutorEvent = { chat: string; type: "text"; text: string } | { chat: string; type: "done" } | { chat: string; type: "error"; message: string };
export type PhoneState = { on: boolean; problem: string | null };

export type Listing = { notes: Note[]; folders: string[] };
/** Where each note went, and the notes whose links could not be changed. */
export type Moved = { moved: [string, string][]; failed: string[] };

export type Api = {
  list(): Promise<Listing>;
  open(path: string): Promise<Note>;
  create(name: string, body: string, items: SavedItem[], folder?: string): Promise<string>;
  save(path: string, base: string, body: string, items: SavedItem[]): Promise<{ path: string; conflict: boolean }>;
  rename(path: string, name: string): Promise<Moved>;
  /** Puts a note or a folder into a folder; "" is the top. */
  move(path: string, into: string): Promise<Moved>;
  renameFolder(path: string, name: string): Promise<Moved>;
  makeFolder(into: string, name: string): Promise<string>;
  /** A note, or a folder with everything in it. */
  trash(path: string): Promise<void>;
  /** Keeps a pasted picture; returns where, for ![[ ]]. */
  addPicture(data: Uint8Array, ext: string): Promise<string>;
  onNotes(f: (now: Listing) => void): () => void;
  onQuick(f: () => void): () => void;
  /** The app is about to quit: `f` saves, and what it throws is shown before quitting. */
  onQuit(f: () => Promise<void>): () => void;
  tutorSay(chat: string, parts: TutorPart[]): Promise<void>;
  tutorEnd(chat: string): Promise<void>;
  onTutor(f: (e: TutorEvent) => void): () => void;
  phone(): Promise<PhoneState>;
  phoneSignIn(password: string): Promise<PhoneState>;
  phoneSignOut(): Promise<PhoneState>;
  onPhone(f: (s: PhoneState) => void): () => void;
};
