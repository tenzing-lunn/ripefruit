// A real chat, on the Claude plan: node tests/lesson.mjs [folder for pictures]
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { _electron } from "playwright-core";
const shots = process.argv[2] ?? os.tmpdir();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ripefruit-lesson-"));
const NOTES = path.join(dir, "notes");
fs.mkdirSync(path.join(NOTES, ".ripefruit"), { recursive: true });
fs.writeFileSync(path.join(NOTES, "Softmax.md"), "Turns scores into chances that add up to one.");
fs.writeFileSync(path.join(NOTES, "Trip.md"), "---\nripefruit: d2\n---\nThings to pack.");
fs.writeFileSync(path.join(NOTES, "Entropy.md"), "---\nripefruit: d1\n---\nEntropy is surprise, averaged.\nA fair coin has entropy 2 bits.\nSee [[Softmax]].\n\n\n\n\n\n\n");
const tri = [[0, 100], [60, 0], [120, 100], [0, 100]];
const items = [
  { id: "a", kind: "stroke", x: 40, w: 120, h: 100, dy: 0, pts: tri, line: 4, lineText: "" },
  { id: "b", kind: "box", x: 330, w: 250, h: 26, dy: 0, text: "why the minus sign in the formula?", line: 4, lineText: "" },
];
fs.writeFileSync(path.join(NOTES, ".ripefruit", "d1.json"), JSON.stringify({ version: 1, items }));
fs.writeFileSync(path.join(NOTES, ".ripefruit", "d2.json"), JSON.stringify({ version: 1, items: [{ ...items[1], id: "c", text: "yellow raincoat", line: 1 }] }));
const app = await _electron.launch({ ...(process.env.APP ? { executablePath: process.env.APP, args: [] } : { args: ["."] }), env: { ...process.env, RIPEFRUIT_TEST: "1", RIPEFRUIT_NOTES: NOTES, RIPEFRUIT_DATA: path.join(dir, "data"), RIPEFRUIT_SITE: "http://127.0.0.1:9" } });
const page = await app.firstWindow();
page.on("console", (m) => m.type() === "error" && console.log("CONSOLE", m.text()));
const done = (n) => page.waitForFunction((n) => document.querySelectorAll(".keep").length >= n || document.querySelector(".problem"), n, { timeout: 60000 });
const last = () => page.locator(".tutor").last().innerText();
await page.dblclick('[data-path="Entropy.md"]');
await page.waitForSelector(".cm-content");
await page.keyboard.press("Meta+l");
await page.waitForSelector(".learn textarea");
const ask = async (n, text) => {
  await page.fill(".learn textarea", text);
  await page.keyboard.press("Enter");
  const t = Date.now();
  await page.waitForFunction((n) => document.querySelectorAll(".tutor")[n - 1]?.querySelector("div")?.innerText || document.querySelector(".problem"), n, { timeout: 60000 });
  const first = Date.now() - t;
  await done(n);
  console.log(`--- ${text}\n(first words after ${first} ms)\n${(await page.locator(".problem").count()) ? await page.locator(".problem").innerText() : await last()}`);
};
await ask(1, "Is what I wrote here right? And what did I draw in red?");
await ask(2, "What do my other notes say about chances, and what did I circle in my trip note?");
await page.screenshot({ path: path.join(shots, "lesson.png") });
await page.locator(".keep").first().click();
await page.waitForSelector("text=kept as a note");
console.log("--- files", fs.readdirSync(NOTES));
await app.evaluate(({ app }) => app.quit()).catch(() => {});
await new Promise((r) => setTimeout(r, 500));
fs.rmSync(dir, { recursive: true, force: true });
