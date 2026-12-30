/** Fetches what the phone sent to the notes page of his website, and makes each a note. */
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { PhoneState } from "../core/api.ts";
import { nameFromText } from "../core/note.ts";
import type { Vault } from "./vault.ts";

type Keep = { token: string; done: string[] };
type Lock = { encrypt(text: string): Buffer; decrypt(data: Buffer): string };

const WRONG = "That is not the password.";
const isId = (id: unknown): id is string => typeof id === "string" && /^\d{13}-[0-9a-f]{8}$/.test(id);

export function openPhone(o: { site: string; file: string; lock: Lock; vault: Vault; tell: (s: PhoneState) => void; added: () => void; every?: number }) {
  let keep: Keep | null = null;
  let problem: string | null = null;
  let running: Promise<void> | null = null;
  try {
    keep = JSON.parse(o.lock.decrypt(fs.readFileSync(o.file))) as Keep;
  } catch {}

  const state = (): PhoneState => ({ on: Boolean(keep), problem });
  const save = () => {
    const tmp = `${o.file}.tmp`;
    fs.writeFileSync(tmp, o.lock.encrypt(JSON.stringify(keep)), { mode: 0o600 });
    fs.renameSync(tmp, o.file);
  };
  const get = async (at: string, token: string) => {
    const r = await fetch(`${o.site}/notes/${at}`, { headers: { Cookie: `notes=${token}` }, redirect: "error", signal: AbortSignal.timeout(30_000) });
    if (r.status === 401) throw new Error(WRONG);
    return r;
  };
  /** Ids of one kind, oldest first. A site without that kind yet has none. */
  const ids = async (kind: "photos" | "texts", token: string): Promise<string[]> => {
    const r = await get(kind, token);
    if (r.status === 404 && kind === "texts") return [];
    if (!r.ok) throw new Error(`Your website answered ${r.status}.`);
    return ((await r.json()) as unknown[]).filter(isId);
  };
  const named = (id: string) =>
    new Date(Number(id.slice(0, 13))).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", "").replace(":", ".");

  async function bring(kind: "photos" | "texts") {
    const k = keep!;
    for (const id of await ids(kind, k.token)) {
      if (k.done.includes(id) || keep !== k) continue;
      const r = await get(`${kind}/${id}`, k.token);
      if (r.status === 404) continue;
      if (!r.ok) throw new Error(`Your website answered ${r.status}.`);
      if (kind === "photos") {
        const line = `![[photos/${id}.jpg]]`;
        // Already here if ripefruit was closed between writing the note and noting it down.
        if (!o.vault.list().some((n) => n.body.includes(line))) {
          o.vault.addPhoto(id, new Uint8Array(await r.arrayBuffer()));
          o.vault.create(named(id), `${line}\n\n`);
        }
      } else {
        const text = (await r.text()).replace(/\r\n?/g, "\n");
        if (text.trim()) o.vault.create(nameFromText(text) || named(id), text);
      }
      k.done.push(id);
      save();
      o.added();
    }
  }

  const check = () =>
    (running ??= (async () => {
      if (!keep) return;
      const was = problem;
      try {
        await bring("photos");
        await bring("texts");
        problem = null;
      } catch (e) {
        const m = (e as Error).message;
        problem = m === WRONG ? "Your website no longer takes this password. Sign out and in again." : /^Your website/.test(m) ? m : "Your website could not be reached. Trying again.";
      }
      if (problem !== was) o.tell(state());
    })().finally(() => (running = null)));

  const timer = setInterval(() => void check(), o.every ?? 30_000);
  void check();

  return {
    state,
    check,
    async signIn(password: string): Promise<PhoneState> {
      const token = createHash("sha256").update(`notes:${password}`).digest("hex");
      // What is on the website already stays there; only what is sent from now on comes in.
      const done = [...(await ids("photos", token)), ...(await ids("texts", token))];
      fs.mkdirSync(path.dirname(o.file), { recursive: true });
      keep = { token, done };
      problem = null;
      save();
      return state();
    },
    signOut(): PhoneState {
      keep = null;
      problem = null;
      fs.rmSync(o.file, { force: true });
      return state();
    },
    stop: () => clearInterval(timer),
  };
}
