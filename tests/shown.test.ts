import assert from "node:assert/strict";
import test from "node:test";
import { sectionOf } from "../src/core/links.ts";
import { findEmbeds, findTopics, unmarked } from "../src/core/note.ts";
import { resizeLine, unsized } from "../src/core/sizes.ts";

const big = (n: number, t: string) => `<span style="font-size:${n}px">${t}</span>`;
const at = (line: string, words: string, by: 1 | -1) => resizeLine(line, line.indexOf(words), line.indexOf(words) + words.length, by);

test("notes shown in a note", () => {
  const found = (b: string) => findEmbeds(b).map((e) => e.inside);
  assert.deepEqual(found("![[Taste]]\nwords ![[No]]\n ![[a/B#Part|x]] \n![[photos/1.jpg]]\n![[x.PDF]]\n```\n![[Code]]\n```"), ["Taste", "a/B#Part|x"]);
  const b = "# A\none\n## B\ntwo\n### C\nthree\n## D\nfour";
  assert.equal(sectionOf(b, "b"), "## B\ntwo\n### C\nthree\n");
  assert.equal(sectionOf(b, "D"), "## D\nfour");
  assert.equal(sectionOf(b, "A"), b);
  assert.equal(sectionOf(b, "none"), null);
});
test("words made bigger and smaller", () => {
  const one = at("some big words", "big", 1)!;
  assert.equal(one.line, `some ${big(20, "big")} words`);
  assert.equal(one.line.slice(one.from, one.to), big(20, "big"));
  const two = resizeLine(one.line, one.from, one.to, 1)!;
  assert.equal(two.line, `some ${big(24, "big")} words`);
  const less = resizeLine(two.line, two.from, two.to, -1)!;
  assert.equal(resizeLine(less.line, less.from, less.to, -1)!.line, "some big words");
  assert.equal(at("small", "small", -1)!.line, big(14, "small"));
});
test("only the words, and never half a link", () => {
  assert.equal(resizeLine("- [ ] milk ", 0, 11, 1)!.line, `- [ ] ${big(20, "milk")} `);
  assert.equal(resizeLine("## Part", 0, 7, 1)!.line, `## ${big(24, "Part")}`);
  assert.equal(at("see [[Taste]] now", "Tas", 1)!.line, `see ${big(20, "[[Taste]]")} now`);
  assert.equal(resizeLine("   ", 0, 3, 1), null);
  assert.equal(resizeLine(big(60, "x"), 0, 99, 1), null);
});
test("part of what is already bigger", () => {
  const line = big(20, "one two three");
  assert.equal(at(line, "two", 1)!.line, `${big(20, "one ")}${big(24, "two")}${big(20, " three")}`);
  assert.equal(at(line, "two", -1)!.line, `${big(20, "one ")}two${big(20, " three")}`);
  const joined = at(`${big(20, "one")} two`, "two", 1)!;
  assert.equal(joined.line, `${big(20, "one")} ${big(20, "two")}`);
});
test("the signs for size are read past", () => {
  assert.equal(unsized(`a ${big(20, "b")} c`), "a b c");
  assert.equal(unmarked(`## ${big(20, "b")}`), "b");
  assert.deepEqual(findTopics(big(20, "#taste")).map((t) => t.name), ["taste"]);
  assert.equal(sectionOf(`## ${big(30, "Part")}\nx`, "part")?.endsWith("x"), true);
});
