import { describe, expect, test } from "vitest";
import { convertPdfPagesToMarkdownWithStats, type PdfTextSpan } from "@/lib/pdf-to-markdown";
import { SAMPLE_PDF_TEXT, createSamplePdfFile } from "@/lib/sample-pdf";

type PdfTextItem = { str?: string; transform?: number[]; width?: number; height?: number; fontName?: string };

type LoadedPdf = {
  getPage: (pageNumber: number) => Promise<{
    getTextContent: () => Promise<{ items: PdfTextItem[] }>;
    getViewport: (options: { scale: number }) => { width: number; height: number };
  }>;
  getMetadata: () => Promise<{ info?: { Title?: string } }>;
};

async function loadSample() {
  const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as {
    getDocument: (params: { data: Uint8Array; disableWorker: boolean }) => { promise: Promise<LoadedPdf> };
  };
  const file = createSamplePdfFile();
  return pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), disableWorker: true }).promise;
}

describe("sample PDF", () => {
  test("embeds a title and extractable text for the local converter", async () => {
    const document = await loadSample();
    const page = await document.getPage(1);
    const text = await page.getTextContent();
    const extracted = text.items.map((item) => item.str ?? "").join("\n");
    for (const line of SAMPLE_PDF_TEXT) expect(extracted).toContain(line);
    const metadata = await document.getMetadata();
    expect(metadata.info?.Title).toBe("Sample handbook");
  });

  test("converts to headings, a list and a table", async () => {
    const document = await loadSample();
    const page = await document.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    const text = await page.getTextContent();
    const spans: PdfTextSpan[] = text.items
      .filter((item) => item.str?.trim() && item.transform)
      .map((item) => {
        const transform = item.transform!;
        return {
          text: item.str!,
          x: transform[4],
          y: transform[5],
          width: item.width ?? 0,
          height: item.height ?? 0,
          fontSize: Math.hypot(transform[2], transform[3]) || item.height || 12,
          fontName: item.fontName,
        };
      });
    const { markdown, tables } = convertPdfPagesToMarkdownWithStats({
      title: "Sample handbook",
      pages: [{ pageNumber: 1, width: viewport.width, height: viewport.height, spans }],
    });

    expect(markdown).toMatch(/^## Overview$/m);
    expect(markdown).toMatch(/^## Checklist$/m);
    expect(markdown).toContain("\n\nKeep decisions written down so the next person can follow them.");
    expect(markdown).toMatch(/^- Write the decision and the reason behind it\.$/m);
    expect(markdown).toMatch(/^- Review it again after a month\.$/m);
    expect(markdown).toMatch(/\| Area +\| Owner +\| Review +\|/);
    expect(markdown).toMatch(/\| Engineering +\| Sam +\| Weekly +\|/);
    expect(tables).toBe(1);
  });
});
