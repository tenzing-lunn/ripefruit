import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { linkTarget, noteIndex, resolveLink } from "../src/core/links.ts";
import { findLine, findLinks, nameFromText, relink, safeName, splitHead, withDrawingId, type SavedItem } from "../src/core/note.ts";
import { openVault } from "../src/main/vault.ts";

function make() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ripefruit-"));
  const root = path.join(dir, "notes");
  const vault = openVault(root, path.join(dir, "backups"));
  return {
    vault,
    root,
    dir,
    get: (p: string) => fs.readFileSync(path.join(root, p), "utf8"),
    put: (p: string, t: string) => {
      fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
      fs.writeFileSync(path.join(root, p), t);
    },
  };
}
const item = (text = "hi"): SavedItem => ({ id: "a", kind: "box", x: 1, w: 80, h: 26, dy: 3, text, line: 1, lineText: "two" });

test("a note and its drawing come back as they were saved", () => {
  const { vault, get } = make();
  const p = vault.create("Entropy", "one\ntwo", [item()]);
  assert.equal(p, "Entropy.md");
  assert.match(get(p), /^---\nripefruit: [\w-]+\n---\none\ntwo$/);
  assert.deepEqual(vault.open(p).items, [item()]);
  assert.equal(vault.open(p).body, "one\ntwo");
});

test("a note with no drawing has no header", () => {
  const { vault, get } = make();
  assert.equal(get(vault.create("Plain", "words")), "words");
});

test("saving keeps the date made, other header lines and windows line ends", () => {
  const { vault, root, get, put } = make();
  put("A.md", "---\r\ntags: x\r\n---\r\nold\r\nline");
  const file = path.join(root, "A.md");
  fs.utimesSync(file, new Date(), new Date("2020-01-02"));
  fs.utimesSync(file, new Date(), new Date());
  vault.save("A.md", "old\nline", "new\nline", [item()]);
  assert.match(get("A.md"), /^---\r\nripefruit: [\w-]+\r\ntags: x\r\n---\r\nnew\r\nline$/);
  if (process.platform === "darwin") assert.equal(new Date(fs.statSync(file).birthtimeMs).getUTCFullYear(), 2020);
});

test("a note changed elsewhere is not overwritten", () => {
  const { vault, get, put } = make();
  const p = vault.create("A", "one", [item("mine")]);
  const theirs = get(p).replace("one", "theirs");
  put(p, theirs);
  const saved = vault.save(p, "one", "mine", [item("changed")]);
  assert.deepEqual(saved, { path: "A (my version).md", conflict: true });
  assert.equal(get(p), theirs);
  assert.equal(vault.open(p).items[0]!.text, "mine");
  assert.equal(vault.open(saved.path).items[0]!.text, "changed");
});

test("a note deleted elsewhere is written again", () => {
  const { vault, root } = make();
  const p = vault.create("A", "one");
  fs.rmSync(path.join(root, p));
  assert.deepEqual(vault.save(p, "one", "two", []), { path: "A.md", conflict: true });
});

test("a copy made in Obsidian gets its own drawing", () => {
  const { vault, get, put } = make();
  const p = vault.create("A", "one", [item("first")]);
  put("A 1.md", get(p));
  vault.save("A 1.md", "one", "one", [item("second")]);
  assert.equal(vault.open(p).items[0]!.text, "first");
  assert.equal(vault.open("A 1.md").items[0]!.text, "second");
});

test("the first save of a session is backed up", () => {
  const { vault, put, dir } = make();
  put("A.md", "before");
  vault.save("A.md", "before", "after", []);
  vault.save("A.md", "after", "again", []);
  const files = fs.readdirSync(path.join(dir, "backups"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".md"));
  assert.equal(files.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, "backups", files[0]!), "utf8"), "before");
});

test("renaming changes the links to a note, and nothing in code", () => {
  const { vault, get, put } = make();
  put("Old.md", "me [[Old#Top]]");
  put("sub/B.md", "see [[old|that]] and ![[Old]] and `[[Old]]`\n```\n[[Old]]\n```\n[[Other]]");
  assert.deepEqual(vault.rename("Old.md", "New: name"), { moved: [["Old.md", "New name.md"]], failed: [] });
  assert.equal(get("New name.md"), "me [[New name#Top]]");
  assert.equal(get("sub/B.md"), "see [[New name|that]] and ![[New name]] and `[[Old]]`\n```\n[[Old]]\n```\n[[Other]]");
});

test("renaming to a taken name adds a number; changing only capitals works", () => {
  const { vault } = make();
  vault.create("A", "1");
  vault.create("B", "2");
  assert.equal(vault.rename("B.md", "a").moved[0]![1], "a 2.md");
  assert.equal(vault.rename("A.md", "a").moved[0]![1], "a.md");
});

test("a rename that takes over a shared name keeps other links pointing where they did", () => {
  const before = noteIndex(["x/N.md", "M.md", "S.md"]);
  const after = noteIndex(["x/N.md", "N.md", "S.md"]);
  assert.equal(relink("[[N]] [[M]]", "S.md", before, after, new Map([["M.md", "N.md"]])), "[[x/N]] [[N]]");
});

test("names", () => {
  assert.equal(nameFromText("\n![[photos/1.jpg]]\n## **Entropy** of [[X]]: a/b"), "Entropy of X a b");
  assert.equal(nameFromText("  \n"), "");
  assert.equal(safeName("..hidden"), "hidden");
  assert.ok(safeName("word ".repeat(40)).length <= 60);
});

test("headers", () => {
  assert.deepEqual(splitHead("---\na: 1\n---\nx"), { head: "---\na: 1\n---\n", body: "x" });
  assert.deepEqual(splitHead("text\n---\n"), { head: "", body: "text\n---\n" });
  assert.equal(withDrawingId("---\nripefruit: old\n---\n", "new"), "---\nripefruit: new\n---\n");
});

test("a drawing finds its line again", () => {
  assert.equal(findLine({ line: 1, lineText: "two" }, ["zero", "one", "two"]), 2);
  assert.equal(findLine({ line: 9, lineText: "gone" }, ["a", "b"]), 1);
});

test("links", () => assert.deepEqual(findLinks("a [[b]] ![[c]]").map((l) => l.inside), ["b", "c"]));

test("a path cannot leave the folder", () => {
  const { vault } = make();
  assert.throws(() => vault.open("../x.md"));
});

test("moving a note or a folder keeps every link meaning the same note", () => {
  const { vault, get, put, root } = make();
  put("A.md", "[[B]] [[ml/B|two]] [[C#Part]] `[[ml/B]]`");
  put("B.md", "top");
  put("ml/B.md", "deep, see [[C]] and [[A]]");
  put("ml/C.md", "[[B]]");
  put("other/ml/x.md", "");
  // What each link points at, by the words of the note it reaches.
  const means = (p: string) => findLinks(get(p)).map((l) => get(resolveLink(linkTarget(l.inside), p, noteIndex(vault.list().map((n) => n.path)))!).slice(0, 4));
  const [a, b, c] = [means("A.md"), means("ml/B.md"), means("ml/C.md")];
  assert.deepEqual(vault.move("ml", "other").moved.sort(), [["ml/B.md", "other/ml 2/B.md"], ["ml/C.md", "other/ml 2/C.md"]]);
  assert.deepEqual([means("A.md"), means("other/ml 2/B.md"), means("other/ml 2/C.md")].map((x) => x.length), [3, 2, 1]);
  assert.equal(means("A.md")[1], a[1]);
  assert.deepEqual(vault.renameFolder("other/ml 2", "Deep").failed, []);
  assert.deepEqual(vault.move("other/Deep/B.md", "").moved, [["other/Deep/B.md", "B 2.md"]]);
  assert.deepEqual(means("A.md").slice(0, 2), a.slice(0, 2));
  assert.equal(means("B 2.md")[1], "[[B]]".slice(0, 4));
  assert.equal(means("other/Deep/C.md")[0], c[0]);
  assert.match(get("A.md"), /`\[\[ml\/B\]\]`$/);
  assert.equal(b.length, 2);
  assert.ok(!fs.existsSync(path.join(root, "ml")));
});
test("folders: made, listed, and not put where they cannot go", () => {
  const { vault, put, root } = make();
  assert.equal(vault.makeFolder("", "new folder"), "new folder");
  assert.equal(vault.makeFolder("", "new folder"), "new folder 2");
  assert.equal(vault.makeFolder("new folder", "in/side"), "new folder/in side");
  fs.mkdirSync(path.join(root, "photos"));
  fs.mkdirSync(path.join(root, ".hidden"));
  assert.deepEqual(vault.folders().sort(), ["new folder", "new folder 2", "new folder/in side"]);
  assert.throws(() => vault.move("new folder", "new folder/in side"), /inside itself/);
  assert.throws(() => vault.move("photos", "new folder"), /photos/);
  assert.throws(() => vault.move("new folder", "../x"), /outside/);
  assert.throws(() => vault.makeFolder("..", "x"));
  assert.equal(vault.renameFolder("new folder 2", "New Folder 2").failed.length, 0);
  assert.ok(fs.readdirSync(root).includes("New Folder 2"));
  put("new folder/n.md", "x");
  assert.deepEqual(vault.notesAt("new folder"), ["new folder/n.md"]);
  assert.equal(vault.create("n", "y", [], "new folder"), "new folder/n 2.md");
});
