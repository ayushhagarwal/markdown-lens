import { describe, expect, test } from "vitest";
import { clipboardHtmlToMarkdown, fitPastedMarkdown, formattedClipboardHtml } from "@/lib/smart-paste";

function clipboard(flavours: Record<string, string>) {
  return { types: Object.keys(flavours), getData: (type: string) => flavours[type] ?? "" } as unknown as DataTransfer;
}

describe("formattedClipboardHtml", () => {
  const html = "<h1>Title</h1>";
  test("offers HTML that comes with plain text", () => {
    expect(formattedClipboardHtml(clipboard({ "text/html": html, "text/plain": "Title" }))).toBe(html);
  });
  test.each([
    ["no clipboard", null],
    ["no HTML, as with Paste as plain text", clipboard({ "text/plain": "Title" })],
    ["an image copied from a page", clipboard({ "text/html": '<img src="https://x.y/a.png">', "text/plain": "" })],
    ["text copied from VS Code", clipboard({ "text/html": html, "text/plain": "Title", "vscode-editor-data": "{}" })],
    ["plain text that is a Markdown heading", clipboard({ "text/html": html, "text/plain": "# Title" })],
    ["plain text with a Markdown link", clipboard({ "text/html": html, "text/plain": "See [docs](https://x.y)." })],
    ["plain text with a Markdown table", clipboard({ "text/html": html, "text/plain": "| a |\r\n| --- |\r\n| 1 |" })],
  ])("leaves %s alone", (_name, data) => {
    expect(formattedClipboardHtml(data)).toBeNull();
  });
});

describe("clipboardHtmlToMarkdown", () => {
  test("converts web page content", async () => {
    expect(
      await clipboardHtmlToMarkdown(`<html><body><!--StartFragment--><h2>Plan <a class="anchor" href="https://x.y/#plan"><svg></svg></a></h2>
        <p>Some <strong>bold</strong>, <em>italic</em>, <del>old</del> and <a href="https://x.y/a" title="t">a link</a>.</p>
        <ul><li>One<ul><li>Nested</li></ul></li><li><p>Two</p></li></ul><ol start="3"><li>Three</li><li>Four</li></ol>
        <pre><code class="language-js">a  =  1;\n- b</code></pre><!--EndFragment--></body></html>`),
    ).toBe(
      "## Plan\n\nSome **bold**, *italic*, ~~old~~ and [a link](https://x.y/a).\n\n- One\n  - Nested\n- Two\n\n3. Three\n4. Four\n\n```js\na  =  1;\n- b\n```",
    );
  });

  test("reads Google Docs formatting from styles", async () => {
    expect(
      await clipboardHtmlToMarkdown(`<b style="font-weight:normal;" id="docs-internal-guid-1"><h1><span style="font-weight:700">Title</span></h1>
        <p><span style="font-weight:400">Plain </span><span style="font-weight:700">bold</span><span style="font-style:italic"> slanted</span></p>
        <ul><li><p role="presentation"><span>One</span></p></li><ul><li><p><span>Inner</span></p></li></ul><li><p><span>Two</span></p></li></ul></b>`),
    ).toBe("# Title\n\nPlain **bold** *slanted*\n\n- One\n  - Inner\n- Two");
  });

  test("rebuilds Word lists from their paragraphs", async () => {
    const item = (level: number, marker: string, text: string) =>
      `<p class="MsoListParagraph" style="margin-left:.5in;mso-list:l0 level${level} lfo1"><span style="mso-list:Ignore">${marker}<span>&nbsp;&nbsp;</span></span>${text}<o:p></o:p></p>`;
    expect(
      await clipboardHtmlToMarkdown(`<style>p{}</style><p>Intro</p>${item(1, "1.", "First")}${item(2, "·", "Detail")}${item(1, "2.", "Second")}<p>Between</p>${item(1, "·", "Other")}`),
    ).toBe("Intro\n\n1. First\n   - Detail\n2. Second\n\nBetween\n\n- Other");
  });

  test("turns spreadsheet cells into a table, whatever their markup", async () => {
    expect(
      await clipboardHtmlToMarkdown(`<table><colgroup><col></colgroup><tbody>
        <tr> <td>Name</td> <td style="text-align:right">A | B</td> <td>C</td> </tr>
        <tr><td rowspan="2">x</td><td colspan="2"><p>one</p><p>two</p></td></tr>
        <tr><td>y<br>z</td><td></td></tr></tbody></table>`),
    ).toBe("| Name | A \\| B | C |\n| --- | --: | --- |\n| x | one two |  |\n|  | y z |  |");
  });

  test("unwraps layout tables", async () => {
    expect(await clipboardHtmlToMarkdown(`<table><tr><td><h2>Mail</h2><table><tr><td>a</td><td>b</td></tr></table></td></tr></table>`)).toBe(
      "## Mail\n\n| a | b |\n| --- | --- |",
    );
  });

  test("keeps the TeX source of rendered math", async () => {
    const katex = (tex: string) => `<span class="katex"><math><annotation encoding="application/x-tex">${tex}</annotation></math><span class="katex-html">x2</span></span>`;
    expect(await clipboardHtmlToMarkdown(`<p>If ${katex("x_1^2")} then</p><span class="katex-display">${katex("\\frac{a}{b}")}</span>`)).toBe(
      "If $x_1^2$ then\n\n$$\n\\frac{a}{b}\n$$",
    );
  });

  test("drops unsafe and unusable targets", async () => {
    expect(
      await clipboardHtmlToMarkdown(`<p><b>x</b> <a href="javascript:alert(1)">js</a> <a href="#top">top</a> <img src="file:///C:/a.png"><img src="data:image/png;base64,AA"><script>alert(1)</script><span style="display:none">hidden</span></p>`),
    ).toBe("**x** js top");
  });

  test("returns null when there is nothing to convert", async () => {
    expect(await clipboardHtmlToMarkdown(`<meta charset="utf-8"><span style="color:red">Just text</span>`)).toBeNull();
    expect(await clipboardHtmlToMarkdown(`<pre style="font-family:'JetBrains Mono'"><b>const</b> a = 1;</pre>`)).toBeNull();
    expect(await clipboardHtmlToMarkdown(`<div style="font-family: Menlo, monospace; white-space: pre;"><b>const</b></div>`)).toBeNull();
  });
});

test("fitPastedMarkdown gives blocks their own lines", () => {
  expect(fitPastedMarkdown("**a**", "text ", " more")).toBe("**a**");
  expect(fitPastedMarkdown("# T", "text", " more")).toBe("\n\n# T\n\n");
  expect(fitPastedMarkdown("# T", "", "")).toBe("# T");
  expect(fitPastedMarkdown("# T", "above\n", "\nbelow")).toBe("\n# T\n");
  expect(fitPastedMarkdown("- a\n- b", "above\n\n", "\n\nbelow")).toBe("- a\n- b");
});
