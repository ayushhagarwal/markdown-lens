import assert from "node:assert/strict";
import { test } from "vitest";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";
import {
  cleanupWordMarkdown,
  convertWordHtmlToMarkdown,
  NoExtractableWordTextError,
} from "./word-to-markdown.ts";

const dependencies = { TurndownService, gfm };

test("converts Word-style HTML into GitHub-flavored Markdown", () => {
  const markdown = convertWordHtmlToMarkdown({
    title: "Team Handbook",
    dependencies,
    html: `
      <h1>Team Handbook</h1>
      <h2>Principles</h2>
      <p><strong>Bold</strong> and <em>italic</em> with <a href="https://example.com">a link</a> and https://docs.example.com.</p>
      <ul><li>First item</li><li>Second item</li></ul>
      <ol><li>Step one</li><li>Step two</li></ol>
      <table>
        <tbody><tr><td><p>Name</p></td><td><p>Status</p></td></tr><tr><td><p>Import</p></td><td><p>Ready</p></td></tr></tbody>
      </table>
    `,
  });

  assert.match(markdown, /^# Team Handbook/m);
  assert.match(markdown, /^## Principles/m);
  assert.match(
    markdown,
    /\*\*Bold\*\* and \*italic\* with \[a link]\(https:\/\/example\.com\) and <https:\/\/docs\.example\.com>\./,
  );
  assert.match(markdown, /- First item/);
  assert.match(markdown, /1\. Step one/);
  assert.match(markdown, /\| Name\s+\| Status\s+\|/);
  assert.match(markdown, /\| Import\s+\| Ready\s+\|/);
});

test("adds a filename title when the Word document has no top-level heading", () => {
  const markdown = convertWordHtmlToMarkdown({
    title: "Imported Notes",
    dependencies,
    html: "<p>Plain imported body.</p>",
  });

  assert.equal(markdown, "# Imported Notes\n\nPlain imported body.\n");
});

test("keeps code, footnotes, superscript, subscript, strikethrough, and image placeholders", () => {
  const markdown = convertWordHtmlToMarkdown({
    title: "Rich Document",
    dependencies,
    html: `
      <h1>Rich Document</h1>
      <pre>const answer = 42;</pre>
      <p>Footnote<sup>1</sup>, exponent<sup>n</sup>, water H<sub>2</sub>O, and <del>removed</del>.</p>
      <p data-markdown-lens-image="true">Image omitted: embedded image 1 (image/png)</p>
    `,
  });

  assert.match(markdown, /```text\nconst answer = 42;\n```/);
  assert.match(markdown, /Footnote\^1\^, exponent\^n\^, water H~2~O, and ~~removed~~\./);
  assert.match(markdown, /> \[Image omitted: embedded image 1 \(image\/png\)]/);
});

test("cleans Word generated anchors, data URI images, and excessive whitespace", () => {
  const markdown = cleanupWordMarkdown(
    "Read [section](#_Toc123)\n\n\n![large](data:image/png;base64,abc)\n\n\nDone.",
  );

  assert.equal(markdown, "Read [section](#)\n\n> [Image omitted: embedded image]\n\nDone.");
});

test("keeps code exactly as written", () => {
  const code = "def get_user(ids):\n    return ids[0] * 2  # https://x.y/z\n\n\n- keep\n```\n$5";
  const markdown = convertWordHtmlToMarkdown({
    title: "Code",
    dependencies,
    escapeDollars: true,
    html: `<p>See snake_case</p><pre>${code.replace(/\n/g, "<br />")}</pre><pre>    x = 1\ny</pre><p>After https://a.b</p>`,
  });

  assert.equal(markdown, `# Code\n\nSee snake\\_case\n\n\`\`\`\`text\n${code}\n\`\`\`\`\n\n\`\`\`text\n    x = 1\ny\n\`\`\`\n\nAfter <https://a.b>\n`);
});

test("keeps the formatting, links, pictures and line breaks in table cells", () => {
  const markdown = convertWordHtmlToMarkdown({
    title: "Table",
    dependencies,
    escapeDollars: true,
    html: `<table><thead><tr><th><p><strong>Name</strong></p></th><th><h2>Info</h2></th></tr></thead><tbody>
      <tr><td><p><img src="assets/a.png" alt="Sales [2026]" /></p></td><td><p><a href="https://example.org/docs">Docs</a> <em>new</em></p></td></tr>
      <tr><td><p>first</p><p>second</p></td><td><p>line1<br />line2 | $5 &lt;name&gt;</p></td></tr>
      <tr><td><ul><li>one</li><li>two</li></ul></td><td><pre>a_b[0]<br />c</pre></td></tr>
      <tr><td><table><tr><td><p>in|1</p></td><td><p>in2</p></td></tr><tr><td><p>in3</p></td></tr></table></td></tr>
    </tbody></table>`,
  });

  assert.equal(markdown, [
    "# Table",
    "",
    "| **Name** | Info |",
    "| --- | --- |",
    "| ![Sales \\[2026\\]](assets/a.png) | [Docs](https://example.org/docs) *new* |",
    "| first<br>second | line1<br>line2 \\| \\$5 \\<name> |",
    "| - one<br>- two | `a_b[0]`<br>`c` |",
    "| in\\|1 in2<br>in3 |  |",
    "",
  ].join("\n"));
});

test("writes numbers above the line as superscripts, not as missing footnotes", () => {
  const markdown = convertWordHtmlToMarkdown({
    title: "Units",
    dependencies,
    html: "<p>10 m<sup>2</sup> and 10<sup>-3</sup></p>",
  });

  assert.equal(markdown, "# Units\n\n10 m^2^ and 10^-3^\n");
});

test("keeps text that looks like markup", () => {
  const markdown = convertWordHtmlToMarkdown({
    title: "Tags",
    dependencies,
    html: "<p>Use class=MsoNormal in &lt;p&gt;, 1 &lt; 2</p>",
  });

  assert.equal(markdown, "# Tags\n\nUse class=MsoNormal in \\<p>, 1 < 2\n");
});

test("rejects empty Word HTML", () => {
  assert.throws(
    () =>
      convertWordHtmlToMarkdown({
        title: "Empty",
        dependencies,
        html: "<p>   </p>",
      }),
    NoExtractableWordTextError,
  );
});
