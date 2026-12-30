import assert from "node:assert/strict";
import { test } from "node:test";
import { findMath, plain, unmarked } from "../src/core/note.ts";

const tex = (s: string) => findMath(s).map((m) => (m.display ? `D:${m.tex}` : m.tex));

test("formulas are found, money and code are not", () => {
  assert.deepEqual(tex("forward $q(x_t|x_{t-1})$ and $x$."), ["q(x_t|x_{t-1})", "x"]);
  assert.deepEqual(tex("it cost $5 and then $6 more"), []);
  assert.deepEqual(tex("`$x$` but $y$"), ["y"]);
  assert.deepEqual(tex("```\n$x$\n```\n$z$"), ["z"]);
  assert.deepEqual(tex("$$\nH = -\\sum p\n$$"), ["D:H = -\\sum p"]);
  assert.deepEqual(tex("\\$x$ $a\\$b$"), ["a\\$b"]);
  const body = "a $x$ b";
  assert.equal(body.slice(findMath(body)[0]!.from, findMath(body)[0]!.to), "$x$");
});
test("tiles lose the markdown signs, not the words", () => {
  assert.equal(unmarked("## See [[ml/Entropy|entropy]] and [[Softmax]]"), "See entropy and Softmax");
  assert.equal(unmarked("- [ ] **read** the *paper* at [arxiv](https://a.b)"), "- read the paper at arxiv");
  assert.equal(unmarked("2 * 3 * 4 and snake_case"), "2 * 3 * 4 and snake_case");
});
test("errors are said in words", () => {
  assert.match(plain("EACCES: permission denied, open '/x/.y.tmp'"), /not letting ripefruit write/);
  assert.match(plain("fetch failed"), /could not be reached/);
  assert.equal(plain("That is not the password."), "That is not the password.");
});
