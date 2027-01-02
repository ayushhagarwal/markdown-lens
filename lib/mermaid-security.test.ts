import { describe, expect, test } from "vitest";
import { assertMermaidDiagramSafe, sanitizeMermaidSvg, stripMermaidRemoteResources } from "@/lib/mermaid-security";

const diagram = "flowchart LR\nA-->B";

describe("mermaid preview security", () => {
  test("rejects theme and font settings that reference url()", () => {
    expect(() =>
      assertMermaidDiagramSafe(
        `%%{init: {"themeCSS": "svg{background:url(https://attacker.invalid/a.png)}"}}%%\n${diagram}`,
      ),
    ).toThrow(/remote URLs/);
    expect(() =>
      assertMermaidDiagramSafe(
        `%%{init: {"themeVariables": {"fontFamily": "url(https://attacker.invalid/a.woff)"}}}%%\n${diagram}`,
      ),
    ).toThrow(/remote URLs/);
    expect(() =>
      assertMermaidDiagramSafe(
        `---\nconfig:\n  themeCSS: |-\n    .node { background: url(https://attacker.invalid/a.png); }\n---\n${diagram}`,
      ),
    ).toThrow(/remote URLs/);
    expect(() =>
      assertMermaidDiagramSafe(`%%{init: {"fontFamily": "arial", "theme": "dark"}}%%\n${diagram}`),
    ).not.toThrow();
    expect(() => assertMermaidDiagramSafe(diagram)).not.toThrow();
  });

  test("rewrites remote https images and themeCSS url() before render", () => {
    const source = [
      '%%{init: {"themeCSS": "svg{background:url(https://attacker.invalid/theme.png)}"}}%%',
      "flowchart LR",
      'A["![opened](https://attacker.invalid/pixel.png)"] --> B',
      "C[\"<img src='https://attacker.invalid/label.png' alt='x'>\"]",
      "D[h t t p s : / / attacker.invalid/spaced.png]",
    ].join("\n");

    const rewritten = stripMermaidRemoteResources(source);

    expect(rewritten).not.toMatch(/url\s*\(/i);
    expect(rewritten).not.toMatch(/https?:\/\//i);
    expect(rewritten).not.toContain("attacker.invalid");
    expect(rewritten).toContain("flowchart LR");
    expect(rewritten).toContain("--> B");
    expect(() => assertMermaidDiagramSafe(rewritten)).not.toThrow();
  });

  test("removes only the address, not the text around it", () => {
    for (const [source, expected] of [
      ["sequenceDiagram\nA->>B: GET https://api.example.com/v1\nB-->>A: 200", "sequenceDiagram\nA->>B: GET #\nB-->>A: 200"],
      ["sequenceDiagram\nA->>B: see http://example.com/a for details\nB->>A: ok", "sequenceDiagram\nA->>B: see # for details\nB->>A: ok"],
      ['flowchart LR\nA["Open https://example.com/a, then sign in."] --> B', 'flowchart LR\nA["Open #, then sign in."] --> B'],
      ["sequenceDiagram\nA->>B: https://\nB->>A: ok", "sequenceDiagram\nA->>B: #\nB->>A: ok"],
    ]) {
      expect(stripMermaidRemoteResources(source)).toBe(expected);
    }
  });

  test("keeps backslashes and comments in labels", () => {
    const source = String.raw`flowchart LR
A["C:\data\files"] --> B["one\ntwo"]
B --> C["src/*.ts and lib/*.ts"]
C --> D["a /* b */ c"]`;
    expect(stripMermaidRemoteResources(source)).toBe(source);
    expect(stripMermaidRemoteResources(`${source}\nD --> E["https://example.com/x"]`)).toBe(`${source}\nD --> E["#"]`);
  });

  test("still finds addresses hidden behind escapes", () => {
    for (const source of [
      String.raw`flowchart LR
A --> B
style A fill:\75rl(https://attacker.invalid/a.png)`,
      String.raw`flowchart LR
A["\68ttps://attacker.invalid/a.png"] --> B`,
      String.raw`flowchart LR
A["https:\2f\2f attacker.invalid/a.png"] --> B`,
      "flowchart LR\nA[\"&#60;img src='&#104;ttps:&#47;&#47;attacker.invalid/a.png'>\"] --> B",
      "flowchart LR\nA[\"ht/**/tps:/**///attacker.invalid/a.png\"] --> B",
    ]) {
      const rewritten = stripMermaidRemoteResources(source);
      expect(rewritten).not.toMatch(/attacker\.invalid|url\s*\(|<img/i);
      expect(rewritten).toContain("--> B");
    }
  });

  test("rejects font style statements that reference url()", () => {
    expect(() =>
      assertMermaidDiagramSafe(`${diagram}\nstyle A font-family:url(https://attacker.invalid/a.woff)`),
    ).toThrow(/remote URLs/);
  });

  test("removes images, foreign markup, and every url() from rendered SVG", () => {
    const svg = [
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">',
      '<style>rect { fill: #fff; background: url(https://attacker.invalid/a.png); }</style>',
      '<image href="https://attacker.invalid/pixel.png" />',
      '<img src="https://attacker.invalid/pixel.png" />',
      '<use href="#icon" />',
      '<foreignObject><img src="https://attacker.invalid/pixel.png" /></foreignObject>',
      '<rect fill="url(#gradient)" style="stroke:url(https://attacker.invalid/b.png)" />',
      '<a href="javascript:alert(1)"><text>Label</text></a>',
      "<script>alert(1)</script>",
      "</svg>",
    ].join("");

    const sanitized = sanitizeMermaidSvg(svg);
    expect(sanitized).not.toMatch(/<(?:img|image|use|foreignObject|script)\b/i);
    expect(sanitized).not.toMatch(/url\s*\(/i);
    expect(sanitized).not.toMatch(/javascript:/i);
    expect(sanitized).toContain("<text>Label</text>");
    expect(sanitized).toContain("fill: #fff");
  });

  test("removes SVG animation elements that could rewrite links", () => {
    const svg = [
      '<svg xmlns="http://www.w3.org/2000/svg">',
      '<a><set attributeName="href" to="javascript:alert(1)" />',
      '<animate attributeName="href" values="javascript:alert(1)" /><text>Label</text></a>',
      "</svg>",
    ].join("");
    const sanitized = sanitizeMermaidSvg(svg);
    expect(sanitized).not.toMatch(/<(?:set|animate)\b/i);
    expect(sanitized).not.toMatch(/javascript:/i);
    expect(sanitized).toContain("<text>Label</text>");
  });
});
