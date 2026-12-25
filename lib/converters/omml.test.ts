// @vitest-environment node
import katex from "katex";
import { describe, expect, test } from "vitest";
import { EquationPlaceholders, ommlToLatex } from "@/lib/converters/omml";

const M = 'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const r = (text: string, properties = "") => `<m:r>${properties ? `<m:rPr>${properties}</m:rPr>` : ""}<m:t xml:space="preserve">${text}</m:t></m:r>`;
const up = (text: string) => r(text, '<m:sty m:val="p"/>');
const e = (content: string) => `<m:e>${content}</m:e>`;

/** Converts, and checks KaTeX accepts the result. */
function latex(content: string) {
  const result = ommlToLatex(`<m:oMath>${content}</m:oMath>`);
  expect(() => katex.renderToString(result, { throwOnError: true, strict: false })).not.toThrow();
  return result;
}

describe("ommlToLatex", () => {
  test.each([
    ["letters and Greek", r("mλx"), "m\\lambda x"],
    ["upright units", up("mm"), "\\mathrm{mm}"],
    ["plain text", r("if x_1 costs $5", "<m:nor/>"), "\\text{if x\\_1 costs \\textdollar 5}"],
    ["function runs", up("sin\u2061") + r("θ"), "\\sin\\theta"],
    ["fractions", `<m:f><m:num>${r("a")}</m:num><m:den>${r("b")}</m:den></m:f>`, "\\frac{a}{b}"],
    ["stacks", `<m:f><m:fPr><m:type m:val="noBar"/></m:fPr><m:num>${r("n")}</m:num><m:den>${r("k")}</m:den></m:f>`, "{n \\atop k}"],
    ["square roots", `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/>${e(r("x"))}</m:rad>`, "\\sqrt{x}"],
    ["cube roots", `<m:rad><m:deg>${r("3")}</m:deg>${e(r("x"))}</m:rad>`, "\\sqrt[{3}]{x}"],
    ["scripts", `<m:sSubSup>${e(r("x"))}<m:sub>${r("i")}</m:sub><m:sup>${r("2")}</m:sup></m:sSubSup>`, "x_{i}^{2}"],
    ["primes", `<m:sSup>${e(r("f"))}<m:sup>${r("′")}</m:sup></m:sSup>`, "f'"],
    ["prescripts", `<m:sPre><m:sub>${r("6")}</m:sub><m:sup>${r("14")}</m:sup>${e(up("C"))}</m:sPre>`, "{}_{6}^{14}{\\mathrm{C}}"],
    ["sums", `<m:nary><m:naryPr><m:chr m:val="∑"/><m:limLoc m:val="undOvr"/></m:naryPr><m:sub>${r("i=1")}</m:sub><m:sup>${r("n")}</m:sup>${e(r("i"))}</m:nary>`, "\\sum\\limits_{i=1}^{n} i"],
    ["default integral", `<m:nary><m:sub/><m:sup/>${e(r("x"))}</m:nary>`, "\\int x"],
    ["default parentheses", `<m:d>${e(r("x"))}</m:d>`, "\\left( x \\right)"],
    ["cases", `<m:d><m:dPr><m:begChr m:val="{"/><m:endChr m:val=""/></m:dPr>${e(`<m:eqArr>${e(r("x&amp;=1"))}${e(r("y&amp;=2"))}</m:eqArr>`)}</m:d>`, "\\left\\{ \\begin{aligned} x&=1 \\\\ y&=2 \\end{aligned} \\right."],
    ["limits", `<m:func><m:fName><m:limLow>${e(up("lim"))}<m:lim>${r("x→0")}</m:lim></m:limLow></m:fName>${e(r("x"))}</m:func>`, "\\lim_{x\\to0} x"],
    ["split function names", `<m:func><m:fName>${up("si")}${up("n")}</m:fName>${e(r("x"))}</m:func>`, "\\sin x"],
    ["custom functions", `<m:func><m:fName>${up("softmax")}</m:fName>${e(r("x"))}</m:func>`, "\\operatorname{softmax} x"],
    ["accents", `<m:acc><m:accPr><m:chr m:val="⃗"/></m:accPr>${e(r("v"))}</m:acc>`, "\\overrightarrow{v}"],
    ["bars", `<m:bar><m:barPr><m:pos m:val="top"/></m:barPr>${e(r("x"))}</m:bar>`, "\\overline{x}"],
    ["matrices", `<m:m><m:mr>${e(r("a"))}${e(r("b"))}</m:mr><m:mr>${e(r("c"))}${e(r("d"))}</m:mr></m:m>`, "\\begin{matrix} a & b \\\\ c & d \\end{matrix}"],
    ["double-struck letters", r("R", '<m:scr m:val="double-struck"/>'), "\\mathbb{R}"],
    ["bold letters", r("v", '<m:sty m:val="b"/>'), "\\mathbf{v}"],
    ["special characters", r("50% #1 a|b"), "50\\%\\ \\#1\\ a\\vert b"],
    ["XML entities", r("a&lt;b&#8804;c"), "a<b\\leq c"],
  ])("%s", (_name, omml, expected) => {
    expect(latex(omml)).toBe(expected);
  });

  test("every mapped accent and grouping mark renders", () => {
    for (const mark of ["\u0300", "\u0301", "\u0302", "\u0303", "\u0304", "\u0306", "\u0307", "\u0308", "\u030c", "\u20d6", "\u20e1"]) {
      latex(`<m:acc><m:accPr><m:chr m:val="${mark}"/></m:accPr>${e(r("x"))}</m:acc>`);
    }
    for (const mark of ["⏟", "⏞", "→"]) latex(`<m:groupChr><m:groupChrPr><m:chr m:val="${mark}"/></m:groupChrPr>${e(r("x"))}</m:groupChr>`);
  });

  test("every mapped symbol renders", () => {
    latex(r("αβγδεϵζηθϑικλμνξπϖρϱσςτυφϕχψωΓΔΘΛΞΠΣΥΦΨΩ×÷±∓·∙∗∘°≤≥≠≈≡≅≃∼∝≪≫≺≻∈∉∋⊂⊃⊆⊇∪∩∖∅∀∃∄¬∧∨⊕⊗⊥∥∠"));
    latex(r("→←↔⇒⇐⇔↑↓↦⟶⟵⇌∞∂∇ℏℓℜℑℵ…⋯⋮⋱∴∵⟨⟩⌈⌉⌊⌋‖∣|~\\∑∏∐∫∬∭∮⋃⋂⋁⋀⨁⨂ℝℂℕℤℚℙ{}$%_#&amp;^𝑥𝛼`"));
  });
});

describe("EquationPlaceholders", () => {
  const document = (body: string) => `<w:document ${W} ${M}><w:body>${body}</w:body></w:document>`;

  test("writes display and inline math back into Markdown", () => {
    const placeholders = new EquationPlaceholders("TESTEQ");
    const xml = placeholders.replaceIn(
      document(`<m:oMathPara><m:oMath>${r("a")}</m:oMath></m:oMathPara><m:oMath>${r("b")}</m:oMath><m:oMath/><m:oMath>${r("c")}</m:oMath>`),
    );
    expect(xml).toContain("<w:r><w:t>TESTEQ0Z</w:t></w:r>");
    expect(xml).not.toContain("oMath");
    expect(placeholders.restoreIn("Text\n\nTESTEQ0Z\n\nSo TESTEQ1ZTESTEQ2Z.")).toBe("Text\n\n$$\na\n$$\n\nSo $b$ $c$.");
    expect(placeholders.restoreIn("| TESTEQ0Z |")).toBe("| $a$ |");
  });

  test("leaves documents without equations untouched", () => {
    const xml = document("<w:p/>");
    expect(new EquationPlaceholders("TESTEQ").replaceIn(xml)).toBe(xml);
  });
});
