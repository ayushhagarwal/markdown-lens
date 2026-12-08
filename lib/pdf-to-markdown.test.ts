import assert from "node:assert/strict";
import { test } from "vitest";
import {
  convertPdfPagesToMarkdown,
  convertPdfPagesToMarkdownWithStats,
  groupPdfTextIntoLines,
  NoExtractablePdfTextError,
  type PdfPageInput,
  type PdfTextSpan,
} from "./pdf-to-markdown.ts";

function span(
  text: string,
  x: number,
  y: number,
  fontSize = 12,
  fontName = "Helvetica",
): PdfTextSpan {
  return {
    text,
    x,
    y,
    width: Math.max(text.length * fontSize * 0.5, 1),
    height: fontSize,
    fontSize,
    fontName,
  };
}

function page(pageNumber: number, spans: PdfTextSpan[], links: string[] = []): PdfPageInput {
  return { pageNumber, width: 600, height: 800, spans, links };
}

test("groups positioned spans into reading-order lines", () => {
  const lines = groupPdfTextIntoLines(
    page(1, [span("world", 70, 700), span("Hello", 10, 700), span("Next", 10, 680)]),
  );

  assert.deepEqual(
    lines.map((line) => line.text),
    ["Hello world", "Next"],
  );
});

test("infers headings, paragraphs, lists, code, links, and page separators", () => {
  const markdown = convertPdfPagesToMarkdown({
    title: "Team Guide",
    pages: [
      page(
        1,
        [
          span("Team Guide", 20, 750, 24),
          span("Introduction", 20, 710, 18),
          span("A wrapped para-", 20, 680),
          span("graph with https://example.com.", 20, 662),
          span("• First item", 20, 625),
          span("const answer = 42;", 20, 590, 11, "Courier"),
        ],
        ["https://linked.example"],
      ),
      page(2, [span("Second page text.", 20, 700)]),
    ],
  });

  assert.match(markdown, /^# Team Guide/m);
  assert.match(markdown, /### Introduction/m);
  assert.match(markdown, /A wrapped paragraph with <https:\/\/example\.com>\./);
  assert.match(markdown, /- First item/);
  assert.match(markdown, /```text\nconst answer = 42;\n```/);
  assert.match(markdown, /- <https:\/\/linked\.example>/);
  assert.match(markdown, /<!-- Page 1 -->[\s\S]*\n---\n[\s\S]*<!-- Page 2 -->/);
});

test("removes repeated margin text and standalone page numbers", () => {
  const repeated = "Internal documentation";
  const markdown = convertPdfPagesToMarkdown({
    title: "Export",
    pages: [
      page(1, [span(repeated, 20, 780), span("First page body has enough text.", 20, 700), span("1", 300, 20)]),
      page(2, [span(repeated, 20, 780), span("Second page body has enough text.", 20, 700), span("2", 300, 20)]),
    ],
  });

  assert.equal(markdown.includes(repeated), false);
  assert.equal(markdown.includes("\n1\n"), false);
  assert.equal(markdown.includes("\n2\n"), false);
});

test("keeps a placeholder for an image-only page when other pages contain text", () => {
  const markdown = convertPdfPagesToMarkdown({
    title: "Mixed PDF",
    pages: [page(1, [span("Readable text.", 20, 700)]), page(2, [])],
  });

  assert.match(markdown, /<!-- Page 2: no extractable text -->/);
});

test("rejects a fully scanned or empty PDF", () => {
  assert.throws(
    () => convertPdfPagesToMarkdown({ title: "Scan", pages: [page(1, []), page(2, [])] }),
    NoExtractablePdfTextError,
  );
});

test("escapes attacker-controlled PDF metadata before generating the title heading", () => {
  const markdown = convertPdfPagesToMarkdown({
    title: "![opened](https://attacker.invalid/pixel)",
    pages: [page(1, [span("Readable body.", 20, 700)])],
  });

  assert.match(
    markdown,
    /^# \\\!\\\[opened\\\]\\\(https:\/\/attacker\.invalid\/pixel\\\)$/m,
  );
  assert.doesNotMatch(markdown, /^# !\[opened\]\(/m);
});

test("stops when PDF extraction or generated output crosses its budget", () => {
  assert.throws(
    () =>
      convertPdfPagesToMarkdown({
        title: "Dense",
        pages: [page(1, [span("one", 10, 700), span("two", 40, 700)])],
        limits: {
          maxPages: 1,
          maxTextItems: 1,
          maxExtractedCharacters: 100,
          maxOutputCharacters: 100,
        },
      }),
    /too many text items/,
  );
});

/** One table row: each cell is [text, x]. */
function row(y: number, cells: Array<[string, number]>, fontSize = 12) {
  return cells.map(([text, x]) => span(text, x, y, fontSize));
}

test("rebuilds a table from text in aligned columns", () => {
  const markdown = convertPdfPagesToMarkdown({
    title: "Report",
    pages: [
      page(1, [
        span("Quarterly results are below.", 20, 760),
        ...row(720, [["Region", 20], ["Owner", 180], ["Revenue", 340]]),
        ...row(705, [["North", 20], ["Asha", 180], ["1,200", 350]]),
        ...row(690, [["South", 20], ["Ben", 180], ["980", 360]]),
        span("Totals include returns.", 20, 640),
      ]),
    ],
  });

  assert.match(
    markdown,
    /\| Region \| Owner \| Revenue \|\n\| --- \| --- \| --- \|\n\| North \| Asha \| 1,200 \|\n\| South \| Ben \| 980 \|/,
  );
  assert.match(markdown, /Quarterly results are below\.\n\n\| Region/);
  assert.match(markdown, /\|\n\nTotals include returns\./);
});

test("joins a wrapped cell into the row above", () => {
  const markdown = convertPdfPagesToMarkdown({
    title: "Specs",
    pages: [
      page(1, [
        ...row(720, [["Key", 20], ["Meaning", 120], ["Default", 320]]),
        ...row(705, [["timeout", 20], ["Seconds to wait", 120], ["30", 320]]),
        ...row(692, [["before giving up", 120]]),
        ...row(677, [["retries", 20], ["Attempts", 120], ["3", 320]]),
      ]),
    ],
  });

  assert.match(markdown, /\| timeout \| Seconds to wait before giving up \| 30 \|/);
  assert.match(markdown, /\| retries \| Attempts \| 3 \|/);
});

test("does not turn a two-column page layout into a table", () => {
  const left = "This is a long sentence in the left column of";
  const right = "and this is the right column, which is also long";
  const markdown = convertPdfPagesToMarkdown({
    title: "Article",
    pages: [
      page(1, [
        ...row(720, [[left, 20], [right, 320]]),
        ...row(705, [[left, 20], [right, 320]]),
        ...row(690, [[left, 20], [right, 320]]),
      ]),
    ],
  });

  assert.doesNotMatch(markdown, /\| --- \|/);
});

test("ignores ordinary word spacing and aligned code", () => {
  const markdown = convertPdfPagesToMarkdown({
    title: "Notes",
    pages: [
      page(1, [
        span("let a", 20, 720, 10, "Courier"),
        span("= 1;", 120, 720, 10, "Courier"),
        span("let bb", 20, 705, 10, "Courier"),
        span("= 2;", 120, 705, 10, "Courier"),
        span("Words", 20, 680),
        span("with", 58, 680),
        span("normal gaps.", 88, 680),
      ]),
    ],
  });

  assert.doesNotMatch(markdown, /\| --- \|/);
  assert.match(markdown, /Words with normal gaps\./);
});

test("counts tables and marks OCR pages with their confidence", () => {
  const result = convertPdfPagesToMarkdownWithStats({
    title: "Scan",
    pages: [
      {
        ...page(1, [
          ...row(720, [["Item", 20], ["Qty", 200], ["Price", 300]]),
          ...row(705, [["Pens", 20], ["4", 200], ["2.00", 300]]),
        ]),
        ocrConfidence: 88,
      },
    ],
  });

  assert.equal(result.tables, 1);
  assert.match(result.markdown, /<!-- Page 1 \(OCR, 88% confidence\) -->/);
});
