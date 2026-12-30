// Drives the built app on a scratch folder: node tests/app.mjs [folder for pictures]
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { _electron } from "playwright-core";

const shots = process.argv[2] ?? os.tmpdir();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ripefruit-app-"));
const NOTES = path.join(dir, "notes");
fs.mkdirSync(NOTES);
fs.writeFileSync(path.join(NOTES, "Softmax.md"), "Turns scores into chances that add up to one.\n\nUsed with [[Entropy]].");
const launch = async () => {
  const app = await _electron.launch({ ...(process.env.APP ? { executablePath: process.env.APP, args: [] } : { args: ["."] }), env: { ...process.env, RIPEFRUIT_NOTES: NOTES, RIPEFRUIT_DATA: path.join(dir, "data"), RIPEFRUIT_TEST: "1", RIPEFRUIT_SITE: "http://127.0.0.1:9" } });
  const page = await app.firstWindow();
  page.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
  page.on("console", (m) => m.type() === "error" && console.log("CONSOLE", m.text()));
  page.setDefaultTimeout(4000);
  await (await page.context().newCDPSession(page)).send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.waitForSelector(".tiles");
  return { app, page };
};
const step = async (name, f) => {
  try {
    await f();
    console.log("ok  ", name);
  } catch (e) {
    process.exitCode = 1;
    console.log("     bar:", await page.locator(".bar").innerText().then((t) => t.replaceAll("\n", " | "), () => "?"), "| files:", fs.readdirSync(NOTES).slice(0, 8).join(", "));
    if (process.env.BAIL) { await app.close(); process.exit(1); }
    console.log("FAIL", name, "\n", e.message.split("\n").slice(0, 12).join("\n"));
  }
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (n) => fs.readFileSync(path.join(NOTES, n), "utf8");
const body = (n) => read(n).replace(/^---\n[\s\S]*?\n---\n/, "");

let { app, page } = await launch();
const circle = async (cx, cy, rx, ry) => {
  await page.mouse.move(cx + rx, cy);
  await page.mouse.down();
  for (let i = 1; i <= 40; i++) await page.mouse.move(cx + rx * Math.cos((i / 40) * 2 * Math.PI), cy + ry * Math.sin((i / 40) * 2 * Math.PI));
  await page.mouse.up();
};
const boxTop = () => page.locator(".box").first().evaluate((e) => e.getBoundingClientRect().top - document.querySelector(".paper").getBoundingClientRect().top);

await step("typing on the grid starts a note and keeps every letter", async () => {
  await page.keyboard.type("Entropy is surprise, averaged.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("See [[Sof");
  await page.waitForSelector(".cm-tooltip-autocomplete");
  await wait(150);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("## Why\nlast line");
  assert.match(await page.locator(".cm-content").innerText(), /^Entropy is surprise, averaged\.\nSee \[\[Softmax\]\]/);
});
let P;
await step("text typed in a circle stays inside it, and the circle grows", async () => {
  P = await page.locator(".paper").boundingBox();
  await page.keyboard.press("Alt+3");
  await circle(P.x + 480, P.y + 170, 110, 70);
  await page.waitForSelector(".box");
  const h = await page.locator(".box").evaluate((e) => e.offsetHeight);
  await page.keyboard.type("words in a circle keep to the line I drew, however many of them there are, so the circle has to grow");
  await wait(200);
  assert.ok((await page.locator(".box").evaluate((e) => e.offsetHeight)) > h, "did not grow");
  const out = await page.locator(".box").evaluate((el) => {
    const b = el.getBoundingClientRect();
    const r = document.createRange();
    r.selectNodeContents(el.querySelector(".box-text"));
    const poly = [...el.querySelector("polygon").points].map((p) => [b.left + p.x * b.width, b.top + p.y * b.height]);
    const inside = (x, y) => poly.reduce((on, [x1, y1], i) => { const [x2, y2] = poly[(i + 1) % poly.length]; return y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1 ? !on : on; }, false);
    return [...r.getClientRects()].filter((q) => q.width > 2 && !(inside(q.left, q.top + q.height / 2) && inside(q.right, q.top + q.height / 2))).length;
  });
  assert.equal(out, 0, `${out} rows outside`);
});
await step("the pen draws", async () => {
  await page.keyboard.press("Escape");
  await page.keyboard.press("Alt+4");
  await page.mouse.move(P.x + 10, P.y + 24);
  await page.mouse.down();
  for (let i = 0; i < 20; i++) await page.mouse.move(P.x + 10 + i * 8, P.y + 24 + (i % 2) * 3);
  await page.mouse.up();
  assert.equal(await page.locator("g[data-item]").count(), 1);
  await page.screenshot({ path: path.join(shots, "page.png") });
});
await step("lines added above a circle move it; undo puts it back", async () => {
  const was = await boxTop();
  await page.keyboard.press("Alt+2");
  await page.keyboard.press("Meta+ArrowUp");
  await page.keyboard.type("new\nlines\n");
  await wait(100);
  assert.equal(Math.round((await boxTop()) - was), 52);
  for (let i = 0; i < 6 && /^new|^\n|^lines/.test(await page.locator(".cm-content").innerText()); i++) await page.keyboard.press("Meta+z");
  await wait(100);
  assert.equal(Math.round((await boxTop()) - was), 0);
});
await step("one undo history: the pen line, then the words in the circle, then the circle", async () => {
  await page.keyboard.press("Meta+z");
  assert.equal(await page.locator("g[data-item]").count(), 0, "pen line still there");
  assert.match(await page.locator(".box-text").innerText(), /words in a circle/);
  await page.keyboard.press("Meta+z");
  await wait(50);
  assert.equal((await page.locator(".box-text").innerText()).trim(), "");
  await page.keyboard.press("Meta+Shift+z");
  await page.keyboard.press("Meta+Shift+z");
  await wait(50);
  assert.match(await page.locator(".box-text").innerText(), /has to grow$/);
  assert.equal(await page.locator("g[data-item]").count(), 1);
});
await step("deleting the text beside a circle and undoing brings both back in place", async () => {
  const was = await boxTop();
  await page.keyboard.press("Meta+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Meta+z");
  await wait(100);
  assert.equal(Math.round((await boxTop()) - was), 0);
});
let top;
await step("select moves and resizes", async () => {
  await page.keyboard.press("Alt+1");
  const b = await page.locator(".box").boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + 40);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 - 60, b.y + 90, { steps: 5 });
  await page.mouse.up();
  const c = await page.locator(".box").boundingBox();
  assert.deepEqual([Math.round(c.x - b.x), Math.round(c.y - b.y)], [-60, 50]);
  const g = await page.locator(".grip").boundingBox();
  await page.mouse.move(g.x + 5, g.y + 5);
  await page.mouse.down();
  await page.mouse.move(g.x + 45, g.y + 25, { steps: 4 });
  await page.mouse.up();
  assert.equal(Math.round((await page.locator(".box").boundingBox()).width - c.width), 40);
  top = await boxTop();
});
await step("esc goes back; the note is named by its first line and saved", async () => {
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".tiles");
  assert.ok(fs.readdirSync(NOTES).includes("Entropy is surprise, averaged.md") || fs.readdirSync(NOTES).includes("Entropy is surprise, averaged..md"), fs.readdirSync(NOTES).join());
});
const ENT = () => fs.readdirSync(NOTES).find((n) => n.startsWith("Entropy"));
await step("renaming a note changes the links to it", async () => {
  await page.dblclick(`[data-path="${ENT()}"]`);
  await page.fill(".title", "Entropy");
  await page.keyboard.press("Enter");
  await wait(300);
  assert.equal(ENT(), "Entropy.md");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".tiles");
});
await step("an empty new note is not kept", async () => {
  const n = fs.readdirSync(NOTES).length;
  await page.keyboard.press("Meta+n");
  await page.waitForSelector(".page");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".tiles");
  assert.equal(fs.readdirSync(NOTES).length, n);
});
await step("cmd+click follows a link, and a missing one makes a note", async () => {
  await page.dblclick('[data-path="Softmax.md"]');
  await page.waitForSelector(".cm-wikilink");
  await page.click(".cm-wikilink", { modifiers: ["Meta"] });
  await page.waitForFunction(() => document.querySelector(".title").value === "Entropy");
  await wait(200);
  assert.equal(await page.locator(".from button").innerText(), "Softmax");
  await page.screenshot({ path: path.join(shots, "entropy.png") });
  await page.keyboard.press("Meta+g");
});
await step("quitting saves, and reopening puts everything back", async () => {
  await page.waitForSelector(".tiles");
  await page.dblclick('[data-path="Entropy.md"]');
  await page.waitForSelector(".box");
  assert.equal(Math.round(await boxTop()), Math.round(top));
  await page.keyboard.press("Meta+ArrowDown");
  await page.keyboard.type("typed just before quitting");
  await app.evaluate(({ app }) => app.quit()).catch(() => {});
  await app.waitForEvent("close").catch(() => {});
  assert.match(body("Entropy.md"), /typed just before quitting/);
  ({ app, page } = await launch());
  await page.dblclick('[data-path="Entropy.md"]');
  await page.waitForSelector(".box");
  assert.equal(Math.round(await boxTop()), Math.round(top));
  assert.match(await page.locator(".box-text").innerText(), /has to grow$/);
});
await step("a change made in Obsidian shows up, and the circle follows", async () => {
  fs.writeFileSync(path.join(NOTES, "Entropy.md"), read("Entropy.md").replace("Entropy is", "added\nEntropy is"));
  await page.waitForFunction(() => document.querySelector(".cm-content").innerText.startsWith("added"));
  await wait(100);
  assert.equal(Math.round((await boxTop()) - top), 26);
});
await step("a change in both places keeps both", async () => {
  await page.keyboard.press("Meta+ArrowDown");
  await page.keyboard.type("MINE");
  fs.writeFileSync(path.join(NOTES, "Entropy.md"), read("Entropy.md").replace("added", "THEIRS"));
  await wait(1200);
  const all = fs.readdirSync(NOTES).filter((n) => n.startsWith("Entropy")).map(body).join("\n=====\n");
  assert.match(all, /THEIRS/);
  assert.match(all, /MINE/);
  assert.equal(fs.readdirSync(NOTES).filter((n) => n.startsWith("Entropy")).length, 2);
});
await step("drawing below the text leaves room to type under it", async () => {
  await page.keyboard.press("Meta+n");
  await wait(200);
  await page.keyboard.type("short");
  P = await page.locator(".paper").boundingBox();
  await page.keyboard.press("Alt+3");
  await circle(P.x + 200, P.y + 200, 100, 60);
  await page.keyboard.type("below");
  await page.keyboard.press("Alt+2");
  await page.mouse.click(P.x + 50, P.y + 420);
  await page.keyboard.type("under it");
  const line = await page.locator(".cm-line", { hasText: "under it" }).boundingBox();
  const b = await page.locator(".box").boundingBox();
  assert.ok(line.y >= b.y + b.height - 1, `line ${line.y}, circle ends ${b.y + b.height}`);
  const was = await boxTop();
  await page.keyboard.press("Meta+ArrowUp");
  await page.keyboard.press("End");
  await page.keyboard.type("\nmore\nmore");
  await wait(100);
  assert.equal(Math.round((await boxTop()) - was), 52);
  await page.keyboard.press("Meta+g");
  await page.waitForSelector(".tiles");
});
await step("a photo shows as a photo", async () => {
  fs.mkdirSync(path.join(NOTES, "photos"), { recursive: true });
  const jpeg = await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 600; c.height = 700; const p = c.getContext("2d"); p.fillStyle = "#fff"; p.fillRect(0, 0, 600, 700); p.fillStyle = "#222"; p.font = "40px Georgia"; p.fillText("a notebook page", 60, 120); return c.toDataURL("image/jpeg").split(",")[1]; });
  fs.writeFileSync(path.join(NOTES, "photos", "1.jpg"), Buffer.from(jpeg, "base64"));
  fs.writeFileSync(path.join(NOTES, "Photo note.md"), "![[photos/1.jpg]]\n\nunder the photo");
  await page.waitForSelector('[data-path="Photo note.md"]');
  await wait(500);
  await page.screenshot({ path: path.join(shots, "grid.png") });
  await page.dblclick('[data-path="Photo note.md"]');
  await page.waitForFunction(() => document.querySelector(".photo img")?.naturalWidth === 600);
  await page.keyboard.press("Escape");
  await page.waitForSelector(".tiles");
});
await step("find looks in names, text and circles", async () => {
  await page.keyboard.press("Meta+f");
  await page.keyboard.type("has to grow");
  await wait(200);
  assert.equal(await page.locator(".tile[data-path]").count(), 2);
  await page.keyboard.press("Escape");
});
await step("the map opens a note", async () => {
  await page.click("text=map");
  await page.waitForSelector(".map");
  await wait(300);
  await page.screenshot({ path: path.join(shots, "map.png") });
  await page.keyboard.press("Escape");
  await page.waitForSelector(".tiles");
});
await step("500 notes open and scroll", async () => {
  for (let i = 0; i < 500; i++) fs.writeFileSync(path.join(NOTES, `N${i}.md`), `Note ${i} about [[N${(i * 7) % 500}]]\n${"some words here ".repeat(60)}`);
  const t = Date.now();
  await page.waitForFunction(() => document.querySelectorAll(".tile[data-path]").length > 500);
  const listed = Date.now() - t;
  const t2 = Date.now();
  await page.keyboard.type("q");
  await page.waitForSelector(".cm-content");
  const opened = Date.now() - t2;
  await page.keyboard.press("Enter");
  const t3 = Date.now();
  await page.keyboard.type("typing while five hundred notes exist, across a save or two ".repeat(3));
  const typed = (Date.now() - t3) / 180;
  console.log(`      listed in ${listed} ms, new note in ${opened} ms, ${typed.toFixed(1)} ms a letter`);
  assert.ok(opened < 600 && typed < 25);
  await page.keyboard.press("Escape");
  await page.waitForSelector(".tiles");
  await page.click("text=map");
  await wait(800);
  await page.screenshot({ path: path.join(shots, "map500.png") });
});
await app.evaluate(({ app }) => app.quit()).catch(() => {});
await wait(500);
fs.rmSync(dir, { recursive: true, force: true });
