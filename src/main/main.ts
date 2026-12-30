import { BrowserWindow, Menu, app, dialog, globalShortcut, ipcMain, net, protocol, safeStorage, shell } from "electron";
import { randomUUID } from "node:crypto";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import type { Api } from "../core/api.ts";
import { openTutor } from "./claude.ts";
import { openPhone } from "./phone.ts";
import { openVault } from "./vault.ts";

const NOTES = process.env.RIPEFRUIT_NOTES ?? path.join(os.homedir(), "Desktop", "tenzingsvaluablenotes");
if (process.env.RIPEFRUIT_DATA) app.setPath("userData", process.env.RIPEFRUIT_DATA);
const SITE = process.env.RIPEFRUIT_SITE ?? "https://tenzinglunn.vercel.app";
const QUICK = "Alt+J";
/** tests/app.mjs drives the window itself: it stays behind, and the real mouse and shortcut are left alone. */
const TEST = Boolean(process.env.RIPEFRUIT_TEST);

protocol.registerSchemesAsPrivileged([{ scheme: "fruit", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let win: BrowserWindow | null = null;
let quitting = false;
const tell = (name: string, value?: unknown) => {
  if (win && !win.isDestroyed()) win.webContents.send(name, value);
};

function start() {
  const vault = openVault(NOTES, path.join(app.getPath("userData"), "backups"));

  // The window's own files and the photos come from one address, so a page can be drawn to a picture.
  protocol.handle("fruit", (request) => {
    const at = decodeURIComponent(new URL(request.url).pathname);
    const base = at.startsWith("/photos/") ? NOTES : path.join(__dirname, "ui");
    const file = path.resolve(base, `.${at === "/" ? "/index.html" : at}`);
    if (!file.startsWith(path.resolve(base) + path.sep)) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(file).href).catch(() => new Response(null, { status: 404 }));
  });

  const handle = <K extends keyof Api>(name: K, f: (...args: Parameters<Api[K]>) => unknown) =>
    ipcMain.handle(name, (_e, ...args) => f(...(args as Parameters<Api[K]>)));
  const listing = () => ({ notes: vault.list(), folders: vault.folders() });
  const send = () => tell("notes", listing());
  const then = <T>(value: T): T => {
    send();
    return value;
  };
  handle("list", listing);
  handle("open", (p) => vault.open(p));
  handle("create", (name, body, items, folder) => then(vault.create(name, body, items, folder)));
  handle("save", (p, base, body, items) => then(vault.save(p, base, body, items)));
  handle("rename", (p, name) => then(vault.rename(p, name)));
  handle("move", (p, into) => then(vault.move(p, into)));
  handle("renameFolder", (p, name) => then(vault.renameFolder(p, name)));
  handle("makeFolder", (into, name) => then(vault.makeFolder(into, name)));
  handle("trash", async (p) => {
    for (const n of vault.notesAt(p)) vault.backUp(n);
    await shell.trashItem(vault.fullPath(p));
    send();
  });
  handle("addPicture", (data, ext) => {
    if (!/^(png|jpg|webp|gif)$/.test(ext)) throw new Error("That kind of picture cannot be shown.");
    return vault.addPhoto(`pasted-${Date.now()}-${randomUUID().slice(0, 8)}`, data, ext);
  });
  vault.watch(send);

  const tutor = openTutor(NOTES, (e) => tell("tutor", e));
  handle("tutorSay", (chat, parts) => tutor.say(chat, parts));
  handle("tutorEnd", (chat) => tutor.end(chat));
  app.on("will-quit", tutor.endAll);

  const phone = openPhone({
    site: SITE,
    file: path.join(app.getPath("userData"), "phone"),
    lock: { encrypt: (t) => safeStorage.encryptString(t), decrypt: (d) => safeStorage.decryptString(d) },
    vault,
    tell: (s) => tell("phone", s),
    added: send,
  });
  handle("phone", () => phone.state());
  handle("phoneSignIn", (password) => phone.signIn(password));
  handle("phoneSignOut", () => phone.signOut());

  const open = () => {
    win = new BrowserWindow({
      width: 1180,
      height: 820,
      minWidth: 760,
      minHeight: 480,
      show: false,
      backgroundColor: "#0a0a0a",
      titleBarStyle: "hiddenInset",
      trafficLightPosition: { x: 16, y: 17 },
      webPreferences: { preload: path.join(__dirname, "preload.cjs"), sandbox: true },
    });
    if (TEST) win.setIgnoreMouseEvents(true);
    win.once("ready-to-show", () => (TEST ? win?.showInactive() : win?.show()));
    // The window is only hidden, so the quick note opens at once.
    win.on("close", (e) => {
      if (quitting) return;
      e.preventDefault();
      win?.hide();
    });
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/.test(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    win.webContents.on("will-navigate", (e) => {
      e.preventDefault();
      if (/^https?:/.test(e.url)) void shell.openExternal(e.url);
    });
    void win.loadURL("fruit://app/");
  };
  open();

  const show = () => {
    app.show();
    win?.show();
    win?.focus();
  };
  app.on("activate", show);
  app.on("second-instance", show);
  if (!TEST && !globalShortcut.register(QUICK, () => { show(); tell("quick"); })) console.error(`${QUICK} is taken by another app`);

  // What is unsaved is saved before quitting. If that fails, quitting is asked about.
  app.on("before-quit", (e) => {
    if (quitting) return;
    e.preventDefault();
    const finish = (problem?: string) => {
      clearTimeout(timer);
      ipcMain.removeAllListeners("quit-ok");
      if (problem) {
        show();
        const pick = dialog.showMessageBoxSync({ message: "The open note is not saved.", detail: problem, buttons: ["Go back", "Quit anyway"], cancelId: 0 });
        if (pick === 0) return;
      }
      quitting = true;
      app.quit();
    };
    const timer = setTimeout(() => finish("The window did not answer."), 5000);
    ipcMain.once("quit-ok", (_e, problem?: string) => finish(problem));
    tell("quit");
  });
}

Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]));

if (!app.requestSingleInstanceLock()) app.exit();
else app.whenReady().then(start, (e) => { dialog.showErrorBox("ripefruit could not start", String(e)); app.exit(1); });
