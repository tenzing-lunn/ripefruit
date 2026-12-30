// Phone to note, through a running copy of the site: SITE=http://localhost:3377 PASSWORD=... node tests/phone.mjs [folder for pictures]
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { _electron } from "playwright-core";
const { SITE, PASSWORD } = process.env;
assert.match(SITE ?? "", /^http:\/\/localhost:\d+$/, "only against a local copy");
const shots = process.argv[2] ?? os.tmpdir();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ripefruit-phone-"));
const NOTES = path.join(dir, "notes");
const launch = async () => {
  const app = await _electron.launch({ args: [".", "--use-mock-keychain"], env: { ...process.env, RIPEFRUIT_TEST: "1", RIPEFRUIT_NOTES: NOTES, RIPEFRUIT_DATA: path.join(dir, "data"), RIPEFRUIT_SITE: SITE } });
  const page = await app.firstWindow();
  await page.waitForSelector(".tiles");
  return { app, page };
};
const files = () => fs.readdirSync(NOTES).filter((n) => n.endsWith(".md"));
const until = async (f, what, ms = 40000) => { for (const t = Date.now(); !f(); ) { if (Date.now() - t > ms) throw new Error(`waited for ${what}; have ${files()}`); await new Promise((r) => setTimeout(r, 200)); } };
let { app, page } = await launch();
try {
  const opened = app.waitForEvent("window");
  await app.evaluate(({ BrowserWindow }, url) => { const w = new BrowserWindow({ width: 390, height: 780, show: false }); void w.loadURL(url); }, `${SITE}/notes/camera`);
  const phone = await opened;
  await phone.fill("input[type=password]", PASSWORD);
  await phone.keyboard.press("Enter");
  await phone.waitForSelector(".camera-jot textarea", { timeout: 30000 });
  const send = async (t) => { await phone.fill(".camera-jot textarea", t); await phone.click(".camera-jot button"); await phone.waitForFunction(() => document.querySelector(".camera-jot span").textContent === "sent", null, { timeout: 30000 }); };
  await send("sent before signing in");

  await page.click("text=phone");
  await page.fill(".phone input", "wrong");
  await page.click("text=sign in");
  await page.waitForSelector("text=That is not the password.");
  await page.fill(".phone input", PASSWORD);
  await page.click("text=sign in");
  await page.waitForSelector("text=Signed in.");
  await page.screenshot({ path: path.join(shots, "phone-app.png") });
  console.log("ok   sign in, and a wrong password is refused");

  await phone.fill(".camera-jot textarea", "half a thought");
  await phone.reload();
  await phone.waitForFunction(() => document.querySelector(".camera-jot textarea")?.value === "half a thought", null, { timeout: 15000 });
  console.log("ok   unsent words survive a reload");
  await send("Bayes: update beliefs\nwith evidence é ✓");
  const jpeg = await phone.evaluate(() => { const c = document.createElement("canvas"); c.width = 900; c.height = 1200; const p = c.getContext("2d"); p.fillStyle = "#6b5a48"; p.fillRect(0, 0, 900, 1200); p.fillStyle = "#f4f1ea"; p.fillRect(110, 130, 680, 930); p.fillStyle = "#223"; p.font = "52px Georgia"; p.fillText("KL divergence", 180, 280); return c.toDataURL("image/jpeg").split(",")[1]; });
  await phone.setInputFiles("input[type=file][multiple]", { name: "a.jpg", mimeType: "image/jpeg", buffer: Buffer.from(jpeg, "base64") });
  await phone.waitForSelector("text=in your notes", { timeout: 30000 });
  await phone.screenshot({ path: path.join(shots, "phone.png") });
  await until(() => files().length === 2, "two notes");
  const text = files().find((n) => n.startsWith("Bayes"));
  assert.equal(fs.readFileSync(path.join(NOTES, text), "utf8"), "Bayes: update beliefs\nwith evidence é ✓");
  const photo = files().find((n) => n !== text);
  assert.match(fs.readFileSync(path.join(NOTES, photo), "utf8"), /^!\[\[photos\/\d{13}-[0-9a-f]{8}\.jpg\]\]\n\n$/);
  console.log("ok   a text and a photo became notes:", files().join(", "), "- and what was sent before did not");
  await page.click("text=close");
  await page.dblclick(`[data-path="${photo}"]`);
  await page.waitForFunction(() => document.querySelector(".photo img")?.naturalWidth > 0);
  await page.screenshot({ path: path.join(shots, "photo-note.png") });
  await app.evaluate(({ app }) => app.quit()).catch(() => {});
  await new Promise((r) => setTimeout(r, 700));
  ({ app, page } = await launch());
  await page.click("text=phone");
  await page.waitForSelector("text=Signed in.");
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal(files().length, 2);
  console.log("ok   still signed in after a restart, and nothing comes twice");
} finally {
  await app.evaluate(({ app }) => app.quit()).catch(() => {});
  await new Promise((r) => setTimeout(r, 500));
  fs.rmSync(dir, { recursive: true, force: true });
}
