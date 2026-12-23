import { describe, expect, test } from "vitest";
import { cleanForAi, estimateTokens, formatTokens, prepareForAi, splitMarkdown } from "@/lib/ai-export";

const ALL = { images: true, comments: true, links: true };
const NONE = { images: false, comments: false, links: false };

describe("estimateTokens", () => {
  test("stays in the range tokenizers give for prose, code and other scripts", () => {
    expect(estimateTokens("")).toBe(0);
    // Ten words and a full stop.
    expect(estimateTokens("The quick brown fox jumps over the lazy sleeping dog.")).toBe(12);
    expect(estimateTokens("東京は日本の首都です")).toBe(10);
    expect(estimateTokens("2026-12-22")).toBeGreaterThanOrEqual(5);
  });
  test("is fast on long unbroken text", () => {
    const started = performance.now();
    estimateTokens("a".repeat(2_000_000) + " word".repeat(200_000));
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

test("formatTokens shows two significant digits", () => {
  expect([7, 99, 1234, 15_600, 996].map(formatTokens)).toEqual(["7", "99", "1,200", "16,000", "1,000"]);
});

describe("cleanForAi", () => {
  test("replaces images, comments and link addresses", () => {
    expect(
      cleanForAi(
        "<!-- Page 1 -->\n\n# Title\n\n![Sales chart](assets/a.png) and ![Image](assets/b.png)\n\n![](x.png)\n\nSee [the *docs*](https://x.y/a_(b) \"t\")<!-- note -->.\n\n[![Logo](l.png)](https://x.y)",
        ALL,
      ),
    ).toBe("# Title\n\n[Image: Sales chart] and\n\nSee the *docs*.\n\n[Image: Logo]");
  });

  test("leaves code, math and front matter alone", () => {
    const markdown = "---\ntitle: x\n---\n\n```md\n![a](b)\n<!-- c -->\n\n\n[d](e)\n```\n\nUse `![a](b)` and `` `[d](e)` ``.\n\n$$\n[x](y)\n$$";
    expect(cleanForAi(markdown, ALL)).toBe(markdown);
  });

  test("changes nothing but spacing when every option is off", () => {
    const markdown = "<!-- Page 1 -->\n\n![Chart](a.png) [docs](https://x.y)";
    expect(cleanForAi(`${markdown}  \n\n\n\nEnd`, NONE)).toBe(`${markdown}\n\nEnd`);
  });
});

describe("splitMarkdown", () => {
  const words = (count: number, word = "word") => Array.from({ length: count }, () => word).join(" ");

  test("keeps short documents whole", () => {
    expect(splitMarkdown("# A\n\nText", 500)).toEqual([{ text: "# A\n\nText", path: [] }]);
    expect(splitMarkdown("", 500)).toEqual([]);
  });

  test("breaks at headings and records where each part belongs", () => {
    const parts = splitMarkdown(`# Guide\n\n## One\n\n${words(150)}\n\n## Two\n\n### Deep\n\n${words(150)}\n\n${words(150, "more")}`, 300);
    expect(parts.map((part) => part.text.split("\n")[0])).toEqual(["# Guide", "## Two", words(150, "more")]);
    expect(parts.map((part) => part.path)).toEqual([[], ["Guide"], ["Guide", "Two", "Deep"]]);
  });

  test("never exceeds the limit or loses text", () => {
    const paragraphs = Array.from({ length: 40 }, (_, index) => `${index % 5 ? "" : `## H${index}\n\n`}p${index} ${words(30 + index * 9)}.`);
    const markdown = `${paragraphs.join("\n\n")}\n\n${words(900, "tail")}`;
    const parts = splitMarkdown(markdown, 400);
    for (const part of parts) expect(estimateTokens(part.text)).toBeLessThanOrEqual(400);
    const flat = (text: string) => text.replace(/\s+/g, " ").trim();
    expect(flat(parts.map((part) => part.text).join(" "))).toBe(flat(markdown));
  });

  test("repeats table headers and code fences when it has to split them", () => {
    const table = `| Name | Value |\n| --- | --- |\n${Array.from({ length: 80 }, (_, index) => `| row ${index} | ${index} |`).join("\n")}`;
    const tableParts = splitMarkdown(table, 200);
    expect(tableParts.length).toBeGreaterThan(2);
    for (const part of tableParts) expect(part.text.startsWith("| Name | Value |\n| --- | --- |\n| row")).toBe(true);

    const code = `\`\`\`js\n${Array.from({ length: 80 }, (_, index) => `call(${index}); // # not a heading`).join("\n")}\n\`\`\``;
    const codeParts = splitMarkdown(code, 200);
    expect(codeParts.length).toBeGreaterThan(2);
    for (const part of codeParts) {
      expect(part.text.startsWith("```js\n")).toBe(true);
      expect(part.text.endsWith("\n```")).toBe(true);
      expect(part.text.match(/```/g)).toHaveLength(2);
    }
  });
});

describe("prepareForAi", () => {
  test("gives a single document as it is", () => {
    expect(prepareForAi([{ title: "A", markdown: "# A\n\nText" }], { ...ALL, maxTokens: null })).toMatchObject([{ documentTitle: "A", text: "# A\n\nText" }]);
  });

  test("marks where each combined document starts and ends, skipping empty ones", () => {
    const [part] = prepareForAi(
      [{ title: 'A "1" <x>', markdown: "One" }, { title: "Empty", markdown: "<!-- x -->" }, { title: "B", markdown: "Two" }],
      { ...ALL, maxTokens: null },
    );
    expect(part.text).toBe('<document title="A &quot;1&quot; &lt;x>">\nOne\n</document>\n\n<document title="B">\nTwo\n</document>');
    expect(prepareForAi([{ title: "Empty", markdown: " " }], { ...ALL, maxTokens: null })).toEqual([]);
  });

  test("labels parts with their document and section", () => {
    const text = Array.from({ length: 600 }, () => "word").join(" ");
    const parts = prepareForAi([{ title: "Guide", markdown: `# Guide\n\n## Setup\n\n${text}.` }, { title: "Note", markdown: "Hi" }], { ...ALL, maxTokens: 300 });
    expect(parts.length).toBeGreaterThan(2);
    expect(parts[0].text.startsWith(`[Part 1 of ${parts.length - 1}: Guide]\n\n# Guide`)).toBe(true);
    expect(parts[1].text.startsWith(`[Part 2 of ${parts.length - 1}: Guide › Setup]`)).toBe(true);
    expect(parts.at(-1)?.text).toBe("[Document: Note]\n\nHi");
    for (const part of parts) expect(part.tokens).toBeLessThanOrEqual(300);
  });
});
