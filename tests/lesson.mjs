// A real lesson, on the Claude plan: node tests/lesson.mjs [folder for pictures]
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { _electron } from "playwright-core";
const shots = process.argv[2] ?? os.tmpdir();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ripefruit-lesson-"));
const NOTES = path.join(dir, "notes");
fs.mkdirSync(path.join(NOTES, ".ripefruit"), { recursive: true });
fs.writeFileSync(path.join(NOTES, "Softmax.md"), "Turns scores into chances that add up to one.");
fs.writeFileSync(path.join(NOTES, "Entropy.md"), "---\nripefruit: d1\n---\nEntropy is surprise, averaged.\nA fair coin has entropy 2 bits.\nSee [[Softmax]].\n\n\n\n\n\n\n");
const tri = [[0, 100], [60, 0], [120, 100], [0, 100]];
const items = [
  { id: "a", kind: "stroke", x: 40, w: 120, h: 100, dy: 0, pts: tri, line: 4, lineText: "" },
  { id: "b", kind: "box", x: 330, w: 250, h: 26, dy: 0, text: "why the minus sign in the formula?", line: 4, lineText: "" },
];
fs.writeFileSync(path.join(NOTES, ".ripefruit", "d1.json"), JSON.stringify({ version: 1, items }));
const app = await _electron.launch({ ...(process.env.APP ? { executablePath: process.env.APP, args: [] } : { args: ["."] }), env: { ...process.env, RIPEFRUIT_TEST: "1", RIPEFRUIT_NOTES: NOTES, RIPEFRUIT_DATA: path.join(dir, "data"), RIPEFRUIT_SITE: "http://127.0.0.1:9" } });
const page = await app.firstWindow();
page.on("console", (m) => m.type() === "error" && console.log("CONSOLE", m.text()));
const done = (n) => page.waitForFunction((n) => document.querySelectorAll(".keep").length >= n || document.querySelector(".problem"), n, { timeout: 60000 });
const last = () => page.locator(".tutor").last().innerText();
await page.click('[data-path="Entropy.md"]');
await page.waitForSelector(".cm-content");
await page.keyboard.press("Meta+l");
let t = Date.now();
await page.waitForFunction(() => document.querySelector(".tutor div")?.innerText.length > 0 || document.querySelector(".problem"), null, { timeout: 40000 }).catch(async (e) => {
  console.log("NO ANSWER. panel:", await page.locator(".learn").innerText().catch(() => "not open"), "| page:", await page.locator(".bar").innerText());
  await app.evaluate(({ app }) => app.quit()).catch(() => {});
  throw e;
});
console.log("first words after", Date.now() - t, "ms");
await done(1);
console.log("--- 1\n" + (await page.locator(".turns").innerText()));
await page.click(".learn-add button");
await page.fill(".learn textarea", "What shape did I draw in red, and what does my Softmax note say?");
await page.keyboard.press("Enter");
await done(2);
console.log("--- 2\n" + (await last()), "\nreading:", await page.locator(".learn-top").innerText());
await page.screenshot({ path: path.join(shots, "lesson.png") });
await page.locator(".keep").first().click();
await page.waitForSelector("text=kept as a note");
console.log("--- files", fs.readdirSync(NOTES));
await app.evaluate(({ app }) => app.quit()).catch(() => {});
await new Promise((r) => setTimeout(r, 500));
fs.rmSync(dir, { recursive: true, force: true });
