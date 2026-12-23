import { XMLParser } from "fast-xml-parser";

/**
 * Converts Word equations (Office Math Markup, OMML) to LaTeX that KaTeX and GitHub render.
 * Mammoth drops equations, so they are swapped for placeholder text before it runs and
 * written back as Markdown math afterwards.
 */

type XmlNode = Record<string, unknown>;
type Scope = { /** Inside an equation array, where "&" marks alignment. */ aligned?: boolean };

const MATH_NAMESPACES = [
  "http://schemas.openxmlformats.org/officeDocument/2006/math",
  "http://purl.oclc.org/ooxml/officeDocument/math",
];
const WORD_NAMESPACES = [
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
];

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "",
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  htmlEntities: true,
});

const FUNCTIONS = new Set(
  ("sin cos tan cot sec csc sinh cosh tanh coth arcsin arccos arctan log ln lg exp " +
    "lim limsup liminf max min sup inf det gcd dim ker hom arg deg Pr").split(" "),
);
const LIMIT_FUNCTIONS = new Set("lim limsup liminf max min sup inf det gcd Pr".split(" ").map((name) => `\\${name}`));

const SYMBOLS = new Map<string, string>(
  (
    "α alpha β beta γ gamma δ delta ε varepsilon ϵ epsilon ζ zeta η eta θ theta ϑ vartheta ι iota κ kappa " +
    "λ lambda μ mu µ mu ν nu ξ xi π pi ϖ varpi ρ rho ϱ varrho σ sigma ς varsigma τ tau υ upsilon φ varphi " +
    "ϕ phi χ chi ψ psi ω omega Γ Gamma Δ Delta ∆ Delta Θ Theta Λ Lambda Ξ Xi Π Pi Σ Sigma Υ Upsilon " +
    "Φ Phi Ψ Psi Ω Omega × times ÷ div ± pm ∓ mp · cdot ⋅ cdot ∙ bullet ∗ ast ∘ circ ° degree " +
    "≤ leq ≥ geq ≠ neq ≈ approx ≡ equiv ≅ cong ≃ simeq ∼ sim ∝ propto ≪ ll ≫ gg ≺ prec ≻ succ " +
    "∈ in ∉ notin ∋ ni ⊂ subset ⊃ supset ⊆ subseteq ⊇ supseteq ∪ cup ∩ cap ∖ setminus ∅ emptyset " +
    "∀ forall ∃ exists ∄ nexists ¬ neg ∧ wedge ∨ vee ⊕ oplus ⊗ otimes ⊥ perp ∥ parallel ∠ angle " +
    "→ to ← leftarrow ↔ leftrightarrow ⇒ Rightarrow ⇐ Leftarrow ⇔ Leftrightarrow ↑ uparrow ↓ downarrow " +
    "↦ mapsto ⟶ longrightarrow ⟵ longleftarrow ⇌ rightleftharpoons ∞ infty ∂ partial ∇ nabla ℏ hbar ℓ ell ℜ Re ℑ Im ℵ aleph " +
    "… ldots ⋯ cdots ⋮ vdots ⋱ ddots ∴ therefore ∵ because ⟨ langle ⟩ rangle 〈 langle 〉 rangle " +
    "⌈ lceil ⌉ rceil ⌊ lfloor ⌋ rfloor ‖ Vert ∣ mid | vert ~ sim \\ backslash " +
    "∑ sum ∏ prod ∐ coprod ∫ int ∬ iint ∭ iiint ∮ oint ⋃ bigcup ⋂ bigcap ⋁ bigvee ⋀ bigwedge ⨁ bigoplus ⨂ bigotimes"
  )
    .split(" ")
    .reduce<[string, string][]>((pairs, item, index, all) => {
      if (index % 2 === 0) pairs.push([item, `\\${all[index + 1]}`]);
      return pairs;
    }, []),
);
for (const [character, latex] of [
  ["−", "-"], ["′", "'"], ["″", "''"], ["‴", "'''"], ["`", "'"],
  ["ℝ", "\\mathbb{R}"], ["ℂ", "\\mathbb{C}"], ["ℕ", "\\mathbb{N}"], ["ℤ", "\\mathbb{Z}"], ["ℚ", "\\mathbb{Q}"], ["ℙ", "\\mathbb{P}"],
  ["{", "\\{"], ["}", "\\}"], ["$", "\\text{\\textdollar}"], ["%", "\\%"], ["_", "\\_"], ["#", "\\#"], ["&", "\\&"], ["^", "\\text{\\textasciicircum}"],
  ["\u2009", "\\,"], ["\u2002", "\\enspace "], ["\u2003", "\\quad "],
]) SYMBOLS.set(character, latex);

/** Function application, invisible operators, zero-width characters and joiners. */
const INVISIBLE = /[\u2061-\u2064\u200b-\u200d\u2060\ufeff]/g;

const ACCENTS: Record<string, string> = {
  "\u0300": "grave", "\u0301": "acute", "\u0302": "widehat", "\u0303": "widetilde", "\u0304": "overline",
  "\u0305": "overline", "¯": "overline", "‾": "overline", "\u0306": "breve", "\u0307": "dot", "\u0308": "ddot",
  "\u030c": "check", "\u20d7": "overrightarrow", "→": "overrightarrow", "\u20d6": "overleftarrow",
  "\u20e1": "overleftrightarrow", "^": "widehat", "~": "widetilde",
};

const DELIMITERS: Record<string, string> = {
  "(": "(", ")": ")", "[": "[", "]": "]", "{": "\\{", "}": "\\}", "|": "\\vert", "∣": "\\vert", "‖": "\\Vert", "∥": "\\Vert",
  "⟨": "\\langle", "⟩": "\\rangle", "〈": "\\langle", "〉": "\\rangle", "⌈": "\\lceil", "⌉": "\\rceil", "⌊": "\\lfloor", "⌋": "\\rfloor",
  "/": "/", "": ".",
};

/** Joins LaTeX, keeping a command apart from a following letter ("\alpha" + "x"). */
function join(parts: string[]) {
  return parts.reduce(
    (left, right) => left + (/\\[a-zA-Z]+$/.test(left) && /^[a-zA-Z]/.test(right) ? " " : "") + right,
    "",
  );
}

function nameOf(node: XmlNode) {
  return Object.keys(node).find((key) => key !== ":@") ?? "";
}

function childrenOf(node: XmlNode | undefined): XmlNode[] {
  const value = node?.[nameOf(node)];
  return Array.isArray(value) ? (value as XmlNode[]) : [];
}

function child(node: XmlNode | undefined, name: string) {
  return childrenOf(node).find((item) => nameOf(item) === name);
}

function valueOf(node: XmlNode | undefined) {
  const value = (node?.[":@"] as Record<string, unknown> | undefined)?.val;
  return value === undefined ? undefined : String(value);
}

function isOn(node: XmlNode | undefined) {
  return Boolean(node) && !/^(?:0|off|false)$/.test(valueOf(node) ?? "1");
}

function runText(run: XmlNode) {
  return childrenOf(run)
    .filter((item) => nameOf(item) === "t")
    .flatMap(childrenOf)
    .map((item) => String(item["#text"] ?? ""))
    .join("")
    .replace(INVISIBLE, "")
    .replace(/[\t\r\n]+/g, " ");
}

function plainText(value: string) {
  const escapes: Record<string, string> = {
    "\\": "\\textbackslash ", "{": "\\{", "}": "\\}", $: "\\textdollar ", "%": "\\%", _: "\\_", "#": "\\#", "&": "\\&",
    "~": "\\textasciitilde ", "^": "\\textasciicircum ", "|": "\\textbar ", "`": "'",
  };
  return `\\text{${value.replace(/[\\{}$%_#&~^|`]/g, (character) => escapes[character])}}`;
}

function convertRun(run: XmlNode, scope: Scope) {
  const text = runText(run);
  if (!text) return "";
  const properties = child(run, "rPr");
  if (isOn(child(properties, "nor"))) return plainText(text);
  const style = valueOf(child(properties, "sty"));
  const script = valueOf(child(properties, "scr"));
  const upright = style === "p";

  const parts: string[] = [];
  for (const [token] of text.matchAll(/[A-Za-z]+| +|[^A-Za-z ]/gu)) {
    if (/^[A-Za-z]/.test(token)) {
      parts.push(upright && !script ? (FUNCTIONS.has(token) ? `\\${token}` : `\\mathrm{${token}}`) : token);
    } else if (token.trim() === "" && token[0] === " ") {
      parts.push("\\ ");
    } else if (scope.aligned && token === "&") {
      parts.push("&");
    } else if (scope.aligned && token === "#") {
      parts.push("\\qquad "); // Word's marker before an equation number.
    } else {
      const known = SYMBOLS.get(token);
      // Mathematical alphanumerics (𝑥, 𝐀) fold to their plain letters.
      parts.push(known ?? (/[\u{1d400}-\u{1d7ff}]/u.test(token) ? foldSymbol(token) : token));
    }
  }
  const latex = join(parts);
  const alphabet = { "double-struck": "mathbb", fraktur: "mathfrak", script: "mathcal", "sans-serif": "mathsf", monospace: "mathtt" }[script ?? ""];
  if (alphabet && /^[A-Za-z0-9]+$/.test(latex)) return `\\${alphabet}{${latex}}`;
  if ((style === "b" || style === "bi") && latex.trim()) {
    if (scope.aligned && latex.includes("&")) return latex;
    return /^[A-Za-z0-9]+$/.test(latex) && style === "b" ? `\\mathbf{${latex}}` : `\\boldsymbol{${latex}}`;
  }
  return latex;
}

function foldSymbol(token: string) {
  const plain = token.normalize("NFKC");
  return SYMBOLS.get(plain) ?? plain;
}

function convertAll(nodes: XmlNode[], scope: Scope): string {
  return join(nodes.map((node) => convertNode(node, scope)));
}

/** Converts the children of a named argument, such as a fraction's numerator. */
function argument(node: XmlNode, name: string, scope: Scope = {}) {
  return convertAll(childrenOf(child(node, name)), scope).trim();
}

/** Braces a script base unless it is a single character or command. */
function scriptBase(latex: string) {
  if (!latex) return "{}";
  return /^(?:\\[a-zA-Z]+|[^\\{}])$/u.test(latex) ? latex : `{${latex}}`;
}

function superscript(latex: string) {
  if (!latex) return "";
  return /^'+$/.test(latex) ? latex : `^{${latex}}`;
}

function subscript(latex: string) {
  return latex ? `_{${latex}}` : "";
}

function convertNode(node: XmlNode, scope: Scope): string {
  const name = nameOf(node);
  const properties = child(node, `${name}Pr`);
  switch (name) {
    case "r":
      return convertRun(node, scope);
    case "f": {
      const numerator = argument(node, "num");
      const denominator = argument(node, "den");
      const type = valueOf(child(properties, "type"));
      if (type === "lin" || type === "skw") return `{${numerator}}/{${denominator}}`;
      if (type === "noBar") return `{${numerator} \\atop ${denominator}}`;
      return `\\frac{${numerator}}{${denominator}}`;
    }
    case "rad": {
      const degree = isOn(child(properties, "degHide")) ? "" : argument(node, "deg");
      return `\\sqrt${degree ? `[{${degree}}]` : ""}{${argument(node, "e")}}`;
    }
    case "sSup":
      return scriptBase(argument(node, "e")) + superscript(argument(node, "sup"));
    case "sSub":
      return scriptBase(argument(node, "e")) + subscript(argument(node, "sub"));
    case "sSubSup":
      return scriptBase(argument(node, "e")) + subscript(argument(node, "sub")) + superscript(argument(node, "sup"));
    case "sPre":
      return `{}${subscript(argument(node, "sub"))}${superscript(argument(node, "sup"))}${scriptBase(argument(node, "e"))}`;
    case "nary": {
      const operator = SYMBOLS.get(valueOf(child(properties, "chr")) ?? "∫") ?? `\\mathop{${valueOf(child(properties, "chr"))}}`;
      const limits = valueOf(child(properties, "limLoc"));
      const lower = isOn(child(properties, "subHide")) ? "" : argument(node, "sub");
      const upper = isOn(child(properties, "supHide")) ? "" : argument(node, "sup");
      const placement = lower || upper ? (limits === "undOvr" ? "\\limits" : limits === "subSup" ? "\\nolimits" : "") : "";
      return join([`${operator}${placement}${subscript(lower)}${superscript(upper)}`, lower || upper ? " " : "", argument(node, "e")]);
    }
    case "d": {
      const open = valueOf(child(properties, "begChr")) ?? "(";
      const close = valueOf(child(properties, "endChr")) ?? ")";
      const separator = valueOf(child(properties, "sepChr")) ?? "|";
      const items = childrenOf(node).filter((item) => nameOf(item) === "e").map((item) => convertAll(childrenOf(item), {}).trim());
      if (!(open in DELIMITERS) || !(close in DELIMITERS)) {
        return join([SYMBOLS.get(open) ?? open, items.join(SYMBOLS.get(separator) ?? separator), SYMBOLS.get(close) ?? close]);
      }
      const middle = separator === "|" || separator === "∣" ? " \\middle\\vert " : ` ${SYMBOLS.get(separator) ?? separator} `;
      return `\\left${DELIMITERS[open]} ${items.join(middle)} \\right${DELIMITERS[close]}`;
    }
    case "func":
      return join([functionName(childrenOf(child(node, "fName"))), " ", argument(node, "e")]);
    case "limLow": {
      const base = argument(node, "e");
      const limit = argument(node, "lim");
      if (LIMIT_FUNCTIONS.has(base) || base.startsWith("\\underbrace{")) return `${base}${subscript(limit)}`;
      return `\\underset{${limit}}{${base}}`;
    }
    case "limUpp": {
      const base = argument(node, "e");
      const limit = argument(node, "lim");
      return base.startsWith("\\overbrace{") ? `${base}^{${limit}}` : `\\overset{${limit}}{${base}}`;
    }
    case "acc":
      return `\\${ACCENTS[valueOf(child(properties, "chr")) ?? "\u0302"] ?? "widehat"}{${argument(node, "e")}}`;
    case "bar":
      return `\\${valueOf(child(properties, "pos")) === "top" ? "overline" : "underline"}{${argument(node, "e")}}`;
    case "groupChr": {
      const character = valueOf(child(properties, "chr")) ?? "⏟";
      const body = argument(node, "e");
      if (character === "⏟") return `\\underbrace{${body}}`;
      if (character === "⏞") return `\\overbrace{${body}}`;
      const mark = SYMBOLS.get(character) ?? character;
      return `\\${valueOf(child(properties, "pos")) === "top" ? "overset" : "underset"}{${mark}}{${body}}`;
    }
    case "m": {
      const rows = childrenOf(node)
        .filter((row) => nameOf(row) === "mr")
        .map((row) => childrenOf(row).filter((cell) => nameOf(cell) === "e").map((cell) => convertAll(childrenOf(cell), {}).trim()).join(" & "));
      return `\\begin{matrix} ${rows.join(" \\\\ ")} \\end{matrix}`;
    }
    case "eqArr": {
      const rows = childrenOf(node)
        .filter((row) => nameOf(row) === "e")
        .map((row) => convertAll(childrenOf(row), { aligned: true }).trim());
      return `\\begin{aligned} ${rows.join(" \\\\ ")} \\end{aligned}`;
    }
    case "borderBox":
      return `\\boxed{${argument(node, "e")}}`;
    case "phant": {
      const show = child(properties, "show");
      return `${show && !isOn(show) ? "\\phantom" : ""}{${argument(node, "e")}}`;
    }
    case "del": // Tracked deletion.
    case "#text":
      return "";
    default:
      // Properties carry no content; anything else (box, argument, tracked insertion) is a container.
      return name.endsWith("Pr") ? "" : convertAll(childrenOf(node), scope);
  }
}

/** Word can split one function name over several runs, so adjacent runs are joined first. */
function functionName(nodes: XmlNode[]) {
  const content = nodes.filter((node) => nameOf(node) !== "ctrlPr");
  if (content.length && content.every((node) => nameOf(node) === "r")) {
    const text = content.map(runText).join("").trim();
    if (FUNCTIONS.has(text)) return `\\${text}`;
    if (/^[A-Za-z]{2,}$/.test(text)) return `\\operatorname{${text}}`;
  }
  return convertAll(content, {}).trim();
}

/** LaTeX for one `oMath` or `oMathPara` element. */
export function ommlToLatex(xml: string) {
  const root = (parser.parse(xml) as XmlNode[]).find((node) => /^oMath(?:Para)?$/.test(nameOf(node)));
  if (!root) throw new Error("No equation found.");
  if (nameOf(root) === "oMath") return convertAll(childrenOf(root), {}).trim();
  const lines = childrenOf(root)
    .filter((node) => nameOf(node) === "oMath")
    .map((node) => convertAll(childrenOf(node), {}).trim())
    .filter(Boolean);
  return lines.length > 1 ? `\\begin{gathered} ${lines.join(" \\\\ ")} \\end{gathered}` : (lines[0] ?? "");
}

export type ExtractedEquation = { latex: string | null; display: boolean };

/** Collects equations from Word XML parts, leaving a plain-text placeholder run for each. */
export class EquationPlaceholders {
  readonly equations: ExtractedEquation[] = [];

  /** @param id Alphanumeric text that does not occur in the document. */
  constructor(private readonly id: string) {}

  get failed() {
    return this.equations.filter((equation) => equation.latex === null).length;
  }

  replaceIn(xml: string) {
    const math = namespacePrefix(xml, MATH_NAMESPACES);
    const word = namespacePrefix(xml, WORD_NAMESPACES);
    if (math === null || word === null) return xml;
    // Stopping at "<" keeps this linear when many tags are never closed.
    const opening = new RegExp(`<${math}oMath(Para)?(?=[\\s/>])[^<>]*>`, "g");
    let output = "";
    let position = 0;
    for (let match = opening.exec(xml); match; match = opening.exec(xml)) {
      output += xml.slice(position, match.index);
      position = opening.lastIndex;
      if (match[0].endsWith("/>")) continue;
      const closing = `</${math}oMath${match[1] ?? ""}>`;
      const end = xml.indexOf(closing, position);
      if (end < 0) return xml; // Malformed; let the document parser report it.
      position = end + closing.length;
      opening.lastIndex = position;
      let latex: string | null = null;
      try {
        latex = ommlToLatex(xml.slice(match.index, position));
      } catch {
        // Reported to the reader as an equation that could not be converted.
      }
      if (latex === "") continue;
      output += `<${word}r><${word}t>${this.id}${this.equations.length}Z</${word}t></${word}r>`;
      this.equations.push({ latex, display: match[1] !== undefined });
    }
    return output + xml.slice(position);
  }

  /** Writes the equations into converted Markdown: `$$` blocks on their own line, `$` elsewhere. */
  restoreIn(markdown: string) {
    if (!this.equations.length) return markdown;
    const inline = (index: string) => {
      const latex = this.equations[Number(index)]?.latex;
      return latex ? `$${latex}$` : "\\[Equation could not be converted\\]";
    };
    return markdown
      .replace(new RegExp(`\\n*^${this.id}(\\d+)Z$\\n*`, "gm"), (_match, index: string) => {
        const equation = this.equations[Number(index)];
        return `\n\n${equation?.display && equation.latex ? `$$\n${equation.latex}\n$$` : inline(index)}\n\n`;
      })
      // "$a$$b$" would not parse as two equations.
      .replace(new RegExp(`(Z)(?=${this.id}\\d+Z)`, "g"), "$1 ")
      .replace(new RegExp(`${this.id}(\\d+)Z`, "g"), (_match, index: string) => inline(index))
      .trim();
  }
}

/** The prefix (with its colon) bound to a namespace, or null when the part does not declare it. */
function namespacePrefix(xml: string, namespaces: string[]) {
  for (const namespace of namespaces) {
    const match = new RegExp(`xmlns(?::([\\w.-]+))?=["']${namespace.replace(/[.]/g, "\\.")}["']`).exec(xml);
    if (match) return match[1] ? `${match[1]}:` : "";
  }
  return null;
}
