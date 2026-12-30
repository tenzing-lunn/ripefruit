import { contextBridge, ipcRenderer } from "electron";
import type { Api } from "../core/api.ts";
import { plain } from "../core/note.ts";

// An error crosses over as "Error invoking remote method 'x': Error: words"; only the words are for reading.
const ask = (name: string) => (...args: unknown[]) =>
  ipcRenderer.invoke(name, ...args).catch((e: Error) => {
    throw new Error(plain(e.message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, "")));
  });
const on = (name: string) => (f: (value: unknown) => void) => {
  const g = (_e: unknown, value: unknown) => f(value);
  ipcRenderer.on(name, g);
  return () => void ipcRenderer.off(name, g);
};

const api = {
  ...Object.fromEntries(["list", "open", "create", "save", "rename", "move", "renameFolder", "makeFolder", "trash", "addPicture", "tutorSay", "tutorEnd", "phone", "phoneSignIn", "phoneSignOut"].map((n) => [n, ask(n)])),
  onNotes: on("notes"),
  onQuick: on("quick"),
  onTutor: on("tutor"),
  onPhone: on("phone"),
  onQuit: (f: () => Promise<void>) => on("quit")(() => void f().then(() => ipcRenderer.send("quit-ok"), (e: Error) => ipcRenderer.send("quit-ok", e.message))),
} as unknown as Api;

contextBridge.exposeInMainWorld("fruit", api);
