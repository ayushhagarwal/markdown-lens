import { describe, expect, test } from "vitest";
import { File as NodeFile } from "node:buffer";
import {
  csvConverter,
  htmlConverter,
  htmlTitle,
  jsonConverter,
  xmlConverter,
} from "@/lib/converters/text-converters";
import { indentXml } from "@/lib/converters/indent-source";
import { DEFAULT_CONVERSION_LIMITS } from "@/lib/converters/types";

const context = {
  signal: new AbortController().signal,
  onProgress: () => undefined,
  limits: DEFAULT_CONVERSION_LIMITS,
};

function file(parts: string[], name: string, type: string) {
  return new NodeFile(parts, name, { type }) as unknown as File;
}

describe("structured text converters", () => {
  test("converts quoted CSV into a GFM table", async () => {
    const result = await csvConverter.convert(
      file(['Name,Note\nAda,"Uses, commas"'], "people.csv", "text/csv"),
      {},
      context,
    );
    expect(result.markdown).toContain("| Name | Note |");
    expect(result.markdown).toContain("| Ada | Uses, commas |");
  });

  test("rejects ragged CSV before rectangular padding amplifies it", async () => {
    const wideRow = Array.from({ length: 20 }, (_, index) => `column-${index}`).join(",");
    const narrowRows = Array.from({ length: 20 }, (_, index) => `row-${index}`).join("\n");
    await expect(
      csvConverter.convert(
        file([`${wideRow}\n${narrowRows}`], "ragged.csv", "text/csv"),
        {},
        {
          ...context,
          limits: { ...DEFAULT_CONVERSION_LIMITS, maxTableCells: 100 },
        },
      ),
    ).rejects.toThrow("cell limit");
  });

  test("formats JSON without flattening its structure", async () => {
    const result = await jsonConverter.convert(
      file(['{"ready":true,"items":[1,2]}'], "state.json", "application/json"),
      {},
      context,
    );
    expect(result.markdown).toContain("```json");
    expect(result.markdown).toContain('"ready": true');
  });

  const converted = async (converter: typeof jsonConverter, source: string, name: string) =>
    (await converter.convert(file([source], name, ""), {}, context)).markdown.split("\n").slice(3, -2).join("\n");

  test("keeps JSON numbers, key order and repeated keys as written", async () => {
    expect(await converted(
      jsonConverter,
      '{"id":9007199254740993,"price":2.50,"big":1e3,\t"b":-0.0,"2":null,"1":[],"id":{ },"s":"caf\\u00e9 \\"{,:}\\" \\\\"}',
      "data.json",
    )).toBe(`{
  "id": 9007199254740993,
  "price": 2.50,
  "big": 1e3,
  "b": -0.0,
  "2": null,
  "1": [],
  "id": {},
  "s": "café \\"{,:}\\" \\\\"
}`);
    const source = { a: [1, [2, { b: "x", c: [] }], true], d: { e: {} }, "f g": "\n" };
    expect(await converted(jsonConverter, JSON.stringify(source), "nested.json")).toBe(JSON.stringify(source, null, 2));
    expect(await converted(jsonConverter, " 12.0 ", "number.json")).toBe("12.0");
    await expect(converted(jsonConverter, '{"a":1,}', "bad.json")).rejects.toThrow();
  });

  test("keeps XML elements in order, with their text, numbers and comments", async () => {
    expect(await converted(
      xmlConverter,
      `<?xml version="1.0"?><!DOCTYPE doc [<!ENTITY co "AB">]><doc><title a="1 > 0">1</title><para>Say <em>very</em> <b>loud</b></para><title>2</title><!-- note --><n>0042</n><v>1.10 &amp; &co;</v><gap> </gap><e/><g>
  <h>x</h></g><raw><![CDATA[<a> ]]></raw><p xml:space="preserve"> <i/> </p></doc>`,
      "doc.xml",
    )).toBe(`<?xml version="1.0"?>
<!DOCTYPE doc [<!ENTITY co "AB">]>
<doc>
  <title a="1 > 0">1</title>
  <para>Say <em>very</em> <b>loud</b></para>
  <title>2</title>
  <!-- note -->
  <n>0042</n>
  <v>1.10 &amp; &co;</v>
  <gap> </gap>
  <e/>
  <g>
    <h>x</h>
  </g>
  <raw><![CDATA[<a> ]]></raw>
  <p xml:space="preserve"> <i/> </p>
</doc>`);
    const doctype = `<!DOCTYPE doc [<!ENTITY co "A > B"><!-- it's > --> ]>`;
    expect(indentXml(`${doctype}<doc><a/></doc>`, 1_000)).toBe(`${doctype}\n<doc>\n  <a/>\n</doc>`);
    await expect(converted(xmlConverter, "<a><b></a>", "bad.xml")).rejects.toThrow("Invalid XML");
  });

  test("stops before deep nesting makes the indentation enormous", async () => {
    const depth = 100_000;
    await expect(converted(jsonConverter, "[".repeat(depth) + "]".repeat(depth), "deep.json")).rejects.toThrow("more Markdown than");
    await expect(converted(xmlConverter, "<a>".repeat(depth) + "</a>".repeat(depth), "deep.xml")).rejects.toThrow("more Markdown than");
  });

  test("removes executable HTML while preserving document content", async () => {
    const result = await htmlConverter.convert(
      file(["<title>Guide</title><h1>Guide</h1><script>alert(1)</script><p>Safe.</p>"], "guide.html", "text/html"),
      {},
      context,
    );
    expect(result.markdown).toContain("# Guide");
    expect(result.markdown).toContain("Safe.");
    expect(result.markdown).not.toContain("alert(1)");
  });

  test("escapes an HTML title before using it as a generated heading", async () => {
    const result = await htmlConverter.convert(
      file(
        ["<title>![opened](https://attacker.invalid/pixel)</title><p>Safe.</p>"],
        "guide.html",
        "text/html",
      ),
      {},
      context,
    );
    expect(result.markdown).toContain(
      "# \\!\\[opened\\]\\(https://attacker.invalid/pixel\\)",
    );
    expect(result.markdown).not.toContain("# ![opened](");
  });

  test("uses a fence longer than backtick runs preserved from XML", async () => {
    const result = await xmlConverter.convert(
      file(
        ["<root><![CDATA[\n```\n![opened](https://attacker.invalid/pixel)\n]]></root>"],
        "payload.xml",
        "application/xml",
      ),
      {},
      context,
    );
    expect(result.markdown).toContain("````xml\n");
    expect(result.markdown.trim().endsWith("````")).toBe(true);
  });

  test("reads an HTML title in linear time, even from unclosed titles", () => {
    expect(htmlTitle('<head><TITLE data-x="1">My <b>page</b>\n</TITLE></head>')).toBe("My page");
    expect(htmlTitle("<titlebar>No</titlebar>")).toBe("");
    const started = performance.now();
    expect(htmlTitle("<title".repeat(500_000))).toBe("");
    expect(htmlTitle("<title>".repeat(500_000))).toBe("");
    expect(htmlTitle(`<title>${"<".repeat(3_000_000)}</title>`)).toHaveLength(2_000);
    // The old pattern needed minutes for these.
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});
