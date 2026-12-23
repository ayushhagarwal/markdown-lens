import { File as NodeFile } from "node:buffer";
import { describe, expect, test } from "vitest";
import { findConverter } from "@/lib/converters/registry";
import { notebookConverter } from "@/lib/converters/notebook-converter";
import { DEFAULT_CONVERSION_LIMITS } from "@/lib/converters/types";
import { formatPages } from "@/lib/format-pages";

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

const file = (content: unknown, name = "analysis.ipynb", type = "") =>
  new NodeFile([typeof content === "string" ? content : JSON.stringify(content)], name, { type }) as unknown as File;
const markdownCell = (source: string | string[], extra = {}) => ({ cell_type: "markdown", metadata: {}, source, ...extra });
const codeCell = (source: string | string[], outputs: unknown[] = [], metadata = {}) => ({ cell_type: "code", metadata, source, outputs, execution_count: 1 });
const result = (data: Record<string, unknown>, metadata = {}) => ({ output_type: "display_data", data, metadata });
const stream = (text: string, name = "stdout") => ({ output_type: "stream", name, text: [text] });

function convert(cells: unknown[], { metadata = { language_info: { name: "python" } }, limits = {}, name = "analysis.ipynb" }: { metadata?: object; limits?: object; name?: string } = {}) {
  return notebookConverter.convert(file({ nbformat: 4, nbformat_minor: 5, metadata, cells }, name), {}, {
    signal: new AbortController().signal,
    onProgress: () => undefined,
    limits: { ...DEFAULT_CONVERSION_LIMITS, ...limits },
  });
}

describe("Jupyter notebook converter", () => {
  test("claims .ipynb files that the browser reports as JSON", async () => {
    expect((await findConverter(file("{}", "a.ipynb", "application/json")))?.id).toBe("notebook");
    expect((await findConverter(file("{}", "a.json", "application/json")))?.id).toBe("json");
  });

  test("produces the example shown on the Jupyter page", async () => {
    const { fileName, markdown } = formatPages.jupyter.sample;
    const converted = await convert([
      markdownCell("# Quarterly sales"),
      codeCell("df", [result({
        "text/html": ["<div>\n<style scoped>.dataframe { color: red }</style>\n<table border=\"1\" class=\"dataframe\"><thead><tr style=\"text-align: right;\"><th></th><th>Region</th><th>Q3</th></tr></thead>", "<tbody><tr><th>0</th><td>Europe</td><td>138</td></tr><tr><th>1</th><td>Asia</td><td>121</td></tr></tbody></table>\n</div>"],
        "text/plain": "   Region   Q3",
      })]),
      codeCell("print(df[\"Q3\"].sum())", [stream("259\n")]),
      codeCell("df.plot.bar()", [result({ "image/png": `${PIXEL}\n`, "text/plain": "<Figure size 640x480 with 1 Axes>" })]),
    ], { name: fileName });
    expect(converted.markdown).toBe(`${markdown}\n`);
    expect(converted.title).toBe("Quarterly sales");
    expect(converted.assets.map((asset) => [asset.name, asset.mimeType])).toEqual([["output-3.png", "image/png"]]);
    expect(converted.warnings).toEqual([]);
  });

  test("joins the header rows of grouped tables and blanks merged cells", async () => {
    const grouped = `<table><thead>
      <tr><th></th><th></th><th colspan="2">Sales</th></tr><tr><th>Region</th><th>City</th><th>Q2</th><th>Q3</th></tr></thead>
      <tbody><tr><th rowspan="2">Europe</th><th>Paris</th><td>1</td><td>2</td></tr><tr><th>Rome</th><td>3</td><td>4</td></tr></tbody></table>`;
    const { markdown } = await convert([codeCell("g", [result({ "text/html": grouped })])]);
    expect(markdown).toContain(
      "| Region | City | Sales Q2 | Sales Q3 |\n| --- | --- | --- | --- |\n| Europe | Paris | 1 | 2 |\n|  | Rome | 3 | 4 |",
    );
    const forged = `<table><tbody>${"<tr><td colspan='99999999' rowspan='99999999'>x</td></tr>".repeat(3)}</tbody></table>`;
    await expect(convert([codeCell("f", [result({ "text/html": forged })])])).resolves.toBeTruthy();
  });

  test("never takes a title from code, and closes a fence left open in a text cell", async () => {
    const converted = await convert([markdownCell("```\n# in a block"), codeCell("# a comment\nx = 1")]);
    expect(converted.title).toBe("analysis");
    expect(converted.markdown).toBe("# analysis\n\n```\n# in a block\n```\n\n```python\n# a comment\nx = 1\n```\n");
  });

  test("uses the language of the notebook, the cell or its magic", async () => {
    const cells = [codeCell("int x;"), codeCell("%%bash\nls"), codeCell("SELECT 1", [], { vscode: { languageId: "sql" } })];
    const { markdown } = await convert(cells, { metadata: { language_info: { name: "C++17" } } });
    expect(markdown.match(/^```\w+/gm)).toEqual(["```cpp", "```bash", "```sql"]);
    expect((await convert([codeCell("x")], { metadata: { kernelspec: { language: "x\n![a](b)" } } })).markdown).toContain("```\nx\n```");
  });

  test("cleans terminal output, joins its pieces and shortens very long text", async () => {
    const converted = await convert([
      codeCell("train()", [stream("\r10%"), stream("\r100%\n"), stream("careful\n", "stderr")]),
      codeCell("1/0", [{ output_type: "error", ename: "ZeroDivisionError", evalue: "division by zero", traceback: ["\u001b[0;31mZeroDivisionError\u001b[0m", "division by zero"] }]),
      codeCell("log()", [stream("x".repeat(60_000))]),
    ]);
    expect(converted.markdown).toContain("```text\n100%\n```\n\n```text\ncareful\n```");
    expect(converted.markdown).toContain("```text\nZeroDivisionError\ndivision by zero\n```");
    expect(converted.markdown.length).toBeLessThan(51_000);
    expect(converted.warnings).toEqual(["1 long output was shortened."]);
  });

  test("keeps fences in output from ending the block early", async () => {
    const { markdown } = await convert([codeCell("p()", [stream("```\n![x](https://attacker.invalid/p)\n")])]);
    expect(markdown).toContain("````text\n```\n![x](https://attacker.invalid/p)\n````");
  });

  test("writes math output as a block and leaves prose with formulas alone", async () => {
    const { markdown } = await convert([
      codeCell("a", [result({ "text/latex": "$\\displaystyle \\frac{1}{x}$", "image/png": PIXEL, "text/plain": "1/x" })]),
      codeCell("b", [result({ "text/latex": "$a$ and $b$" })]),
    ]);
    expect(markdown).toContain("$$\n\\displaystyle \\frac{1}{x}\n$$");
    expect(markdown).toContain("$a$ and $b$");
  });

  test("stores pasted and inline images, renaming duplicates", async () => {
    const pasted = (name: string) => markdownCell(`![shot](attachment:${encodeURIComponent(name)})`, { attachments: { [name]: { "image/png": PIXEL } } });
    const converted = await convert([
      pasted("my image.png"),
      pasted("my image.png"),
      markdownCell(`![colab](data:image/png;base64,${PIXEL})`),
      markdownCell("![gone](attachment:constructor)"),
    ]);
    expect(converted.assets.map((asset) => asset.name)).toEqual(["my-image.png", "my-image-2.png", "image.png"]);
    expect(converted.markdown).toContain("![shot](assets/my-image.png)\n\n![shot](assets/my-image-2.png)\n\n![colab](assets/image.png)");
    expect(converted.warnings).toEqual(["1 pasted image is missing from the notebook file."]);
  });

  test("reports outputs it cannot keep and stores nothing scriptable", async () => {
    const converted = await convert([
      codeCell("plot()", [
        result({ "application/vnd.plotly.v1+json": {}, "text/html": "<div><script>alert(1)</script></div>" }),
        result({ "text/html": "<iframe src='https://attacker.invalid'></iframe>", "text/plain": "<Map>" }),
        result({ "image/svg+xml": "<svg onload='alert(1)'/>", "text/plain": "<Figure>" }),
        result({ "image/png": "not base64!", "text/plain": "<Figure>" }),
      ]),
    ]);
    expect(converted.assets).toEqual([]);
    expect(converted.markdown).not.toMatch(/script|iframe|svg/);
    expect(converted.markdown.match(/<Figure>/g)).toHaveLength(1);
    expect(converted.warnings).toEqual([
      "2 interactive outputs (charts, maps or widgets) could not be converted.",
      "1 SVG image was left out. Save plots as PNG to keep them.",
      "1 image could not be stored because of the type, the size or damaged data.",
    ]);
    expect((await convert([codeCell("p", [result({ "image/png": PIXEL })])], { limits: { maxAssets: 0 } })).warnings).toHaveLength(1);
  });

  test("explains files that are not usable notebooks", async () => {
    const open = (content: unknown) => notebookConverter.convert(file(content), {}, { signal: new AbortController().signal, onProgress: () => undefined, limits: DEFAULT_CONVERSION_LIMITS });
    await expect(open("<<<<<<< HEAD {")).rejects.toMatchObject({ code: "invalid" });
    await expect(open({ hello: 1 })).rejects.toThrow("it has no cells");
    await expect(open({ nbformat: 3, worksheets: [] })).rejects.toThrow("before 2015");
    await expect(open({ nbformat: 4, cells: [] })).rejects.toMatchObject({ code: "no-text" });
  });
});
