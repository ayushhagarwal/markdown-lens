import assert from "node:assert/strict";
import { test } from "vitest";
import { hasTextLayer, ocrLinesToSpans, ocrRenderScale } from "./pdf-ocr.ts";
import { formatPageList, scannedPageSummary } from "./pdf-import.ts";
import { convertPdfPagesToMarkdown } from "./pdf-to-markdown.ts";

const word = (text: string, x0: number, x1: number, confidence = 90) => ({
  text,
  confidence,
  bbox: { x0, y0: 100, x1, y1: 140 },
});

test("treats a page with only a scanner stamp as having no text layer", () => {
  assert.equal(hasTextLayer([{ text: "CamScanner" }]), false);
  assert.equal(hasTextLayer([{ text: "A real sentence of selectable text." }]), true);
});

test("renders near 300 DPI but stays within the pixel budget", () => {
  assert.equal(ocrRenderScale(612, 792), 300 / 72);
  assert.equal(ocrRenderScale(1191, 1684), Math.sqrt(10_000_000 / (1191 * 1684)));
  assert.equal(ocrRenderScale(20_000, 20_000), 1);
});

test("maps OCR words from canvas pixels to PDF points on a shared baseline", () => {
  const scale = 4;
  const { spans, confidence, words } = ocrLinesToSpans(
    [
      {
        words: [word("Invoice", 80, 360, 96), word("total", 400, 560, 80), word("~", 600, 610, 10)],
        bbox: { x0: 80, y0: 100, x1: 560, y1: 150 },
        baseline: { y0: 140, y1: 142 },
        rowAttributes: { rowHeight: 48 },
      },
    ],
    scale,
    3200,
  );

  assert.equal(words, 2, "low-confidence specks are dropped");
  assert.equal(confidence, 88);
  assert.deepEqual(
    spans.map(({ text, x, y, width, fontSize }) => ({ text, x, y, width, fontSize })),
    [
      { text: "Invoice", x: 20, y: (3200 - 141) / 4, width: 70, fontSize: 12 },
      { text: "total", x: 100, y: (3200 - 141) / 4, width: 40, fontSize: 12 },
    ],
  );
});

test("OCR spans flow through the PDF layout into Markdown", () => {
  const scale = 4;
  const line = (y: number, entries: Array<[string, number, number]>) => ({
    words: entries.map(([text, x0, x1]) => ({ text, confidence: 90, bbox: { x0, y0: y - 40, x1, y1: y } })),
    bbox: { x0: entries[0][1], y0: y - 40, x1: entries.at(-1)![2], y1: y },
    baseline: { y0: y, y1: y },
    rowAttributes: { rowHeight: 40 },
  });
  const { spans } = ocrLinesToSpans(
    [
      line(400, [["Scanned", 80, 380], ["letter", 405, 620], ["body.", 645, 820]]),
      line(600, [["Name", 80, 280], ["Qty", 1000, 1120]]),
      line(660, [["Pens", 80, 250], ["4", 1000, 1040]]),
      line(720, [["Paper", 80, 290], ["12", 1000, 1080]]),
    ],
    scale,
    3200,
  );
  const markdown = convertPdfPagesToMarkdown({
    title: "Scan",
    pages: [{ pageNumber: 1, width: 600, height: 800, spans, ocrConfidence: 90 }],
  });

  assert.match(markdown, /Scanned letter body\./);
  assert.match(markdown, /\| Name \| Qty \|\n\| --- \| --- \|\n\| Pens \| 4 \|\n\| Paper \| 12 \|/);
});

test("describes scanned pages in plain words", () => {
  assert.equal(formatPageList([4]), "Page 4");
  assert.equal(formatPageList([9, 2, 5]), "Pages 2, 5 and 9");
  assert.equal(formatPageList([1, 2, 3, 7]), "Pages 1–3 and 7");
  assert.equal(formatPageList([1, 2, 8]), "Pages 1, 2 and 8");
  assert.equal(scannedPageSummary([1], 1), "This PDF is a scanned image with no text layer.");
  assert.equal(scannedPageSummary([1, 2, 3], 3), "All 3 pages of this PDF are scanned images with no text layer.");
  assert.equal(scannedPageSummary([2, 3], 5), "Pages 2 and 3 are scanned images with no text layer.");
});

test("joins word pieces that the OCR line text does not separate", () => {
  const { spans, words } = ocrLinesToSpans(
    [{
      text: "이 제품은 서울",
      words: [word("이", 0, 30), word("제", 42, 72), word("품", 80, 110), word("은", 118, 148), word("서울", 162, 222)],
      bbox: { x0: 0, y0: 100, x1: 222, y1: 140 },
    }],
    1,
    800,
  );
  assert.deepEqual(spans.map((span) => [span.text, span.x, span.width]), [["이", 0, 30], ["제품은", 42, 106], ["서울", 162, 60]]);
  assert.equal(words, 5);
});
