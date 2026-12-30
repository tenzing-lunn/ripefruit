/** What the window can ask of the app behind it (src/main/preload.ts). */
import type { Note, SavedItem } from "./note.ts";

export type TutorPart = { type: "text"; text: string } | { type: "image"; mime: "image/jpeg" | "image/png"; data: string };
export type TutorEvent = { chat: string; type: "text"; text: string } | { chat: string; type: "done" } | { chat: string; type: "error"; message: string };
export type PhoneState = { on: boolean; problem: string | null };

export type Api = {
  list(): Promise<Note[]>;
  open(path: string): Promise<Note>;
  create(name: string, body: string, items: SavedItem[]): Promise<string>;
  save(path: string, base: string, body: string, items: SavedItem[]): Promise<{ path: string; conflict: boolean }>;
  rename(path: string, name: string): Promise<{ path: string; failed: string[] }>;
  trash(path: string): Promise<void>;
  /** Keeps a pasted picture; returns where, for ![[ ]]. */
  addPicture(data: Uint8Array, ext: string): Promise<string>;
  onNotes(f: (notes: Note[]) => void): () => void;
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
