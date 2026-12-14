import { assert, test } from "vitest";
import { splitMath, wrapBareMath, textParts, splitParagraphs } from "./text";

test("dollar maths, display maths and \\( \\) are recognised", () => {
  assert.deepEqual(splitMath("Area $\\pi r^2$ m"), [{ math: false, text: "Area " }, { math: true, tex: "\\pi r^2", display: false }, { math: false, text: " m" }]);
  assert.deepEqual(splitMath("$$x=1$$").map((p) => (p.math ? p.display : null)), [true]);
  assert.deepEqual(splitMath("\\(a+b\\)")[0], { math: true, tex: "a+b", display: false });
  assert.deepEqual(splitMath("costs \\$5"), [{ math: false, text: "costs $5" }]);
});

test("an unmatched $ stays as text", () => {
  assert.deepEqual(splitMath("price $5 only"), [{ math: false, text: "price $5 only" }]);
});

test("bare LaTeX is wrapped; prose, snake_case and pictures are not", () => {
  assert.equal(wrapBareMath("expansion of (5^{1/2} + 7^{1/8}) is"), "expansion of $(5^{1/2} + 7^{1/8})$ is");
  assert.equal(wrapBareMath("If x^{n-r} is an integer"), "If $x^{n-r}$ is an integer");
  assert.equal(wrapBareMath("The Sun is 1.496 \\times 10^{11}\\, m away."), "The Sun is $1.496 \\times 10^{11}\\,$ m away.");
  assert.equal(wrapBareMath("Plain text, e.g. the cell is the unit of life."), "Plain text, e.g. the cell is the unit of life.");
  assert.equal(wrapBareMath("file_name and snake_case"), "file_name and snake_case");
  assert.equal(wrapBareMath("x_1 and T_{r+1}"), "$x_1$ and $T_{r+1}$");
});

test("paragraphs: a display formula over several lines stays in one piece", () => {
  const sol = "Differentiating:\n$$\na = \\frac{dv}{dt}\n= 2\n$$\nSo A is correct.\n\nAlso B.";
  assert.deepEqual(splitParagraphs(sol), ["Differentiating:", "$$a = \\frac{dv}{dt}\n= 2$$", "So A is correct.", "Also B."]);
  for (const para of splitParagraphs(sol)) assert.equal((para.match(/\$\$/g) || []).length % 2, 0, para);
});

test("paragraphs: a plain dollar sign stays plain", () => {
  assert.deepEqual(splitParagraphs("costs \\$5\nnext"), ["costs \\$5", "next"]);
  assert.deepEqual(splitMath(splitParagraphs("costs \\$5")[0]), [{ math: false, text: "costs $5" }]);
});

test("text parts: wrapped maths becomes maths parts", () => {
  const p = textParts("Find x^{2} when $y=1$");
  assert.deepEqual(p.filter((x) => x.math).map((x) => x.tex), ["x^{2}", "y=1"]);
});
