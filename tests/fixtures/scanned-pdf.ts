import type { Page } from "@playwright/test";

/** An A4 page drawn at 150 DPI, like a typical office scan. */
const SCAN_WIDTH = 1240;
const SCAN_HEIGHT = 1754;
const A4_POINTS = { width: 595, height: 842 };

/** The page a scanner would photograph: a heading, a paragraph and a table. */
export const scannedInvoiceHtml = `<!doctype html>
<html><body style="margin:0;background:#fff;color:#111;font:26px/1.5 Arial,Helvetica,sans-serif">
  <div style="padding:120px 100px">
    <h1 style="font-size:46px;margin:0 0 60px">Supplier Invoice Review</h1>
    <p style="margin:0 0 50px">Every line item was checked against the delivery note.</p>
    <table style="border-collapse:collapse;font-size:26px">
      <tr><th style="text-align:left;width:300px">Part</th><th style="text-align:left;width:360px">Supplier</th><th style="text-align:left;width:160px">Qty</th></tr>
      <tr><td>Bracket</td><td>Nordic Steel</td><td>120</td></tr>
      <tr><td>Hinge</td><td>Atlas Parts</td><td>64</td></tr>
      <tr><td>Gasket</td><td>Rubber Works</td><td>300</td></tr>
    </table>
  </div>
</body></html>`;

/** German text whose umlauts and ß the English model cannot read. */
export const scannedGermanHtml = `<!doctype html>
<html lang="de"><body style="margin:0;background:#fff;color:#111;font:30px/1.6 Arial,Helvetica,sans-serif">
  <div style="padding:120px 100px">
    <h1 style="font-size:46px;margin:0 0 60px">Prüfung der Öfen</h1>
    <p style="margin:0">Die Maße sind größer als im Lieferschein angegeben. Bitte überprüfen Sie die Stückzahl vor der nächsten Übergabe.</p>
  </div>
</body></html>`;

/** A page full of small text, which takes OCR long enough to cancel it part-way. */
export const denseScanHtml = `<!doctype html>
<html><body style="margin:0;background:#fff;color:#111;font:16px/1.35 Arial,Helvetica,sans-serif">
  <div style="padding:60px">${"Every line item was checked against the delivery note before the invoice was approved for payment. ".repeat(130)}</div>
</body></html>`;

/**
 * Builds a one-page PDF with no text layer: the page is only a JPEG picture of
 * `html`, which is what a scanner produces. Uses `page` to draw the picture.
 */
export async function createScannedPdf(page: Page, html = scannedInvoiceHtml) {
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: SCAN_WIDTH, height: SCAN_HEIGHT });
  await page.setContent(html);
  const jpeg = await page.screenshot({ type: "jpeg", quality: 85 });
  if (viewport) await page.setViewportSize(viewport);
  return jpegToPdf(jpeg, SCAN_WIDTH, SCAN_HEIGHT);
}

/** Wraps a JPEG in a minimal single-page PDF that draws it across the whole page. */
export function jpegToPdf(jpeg: Buffer, width: number, height: number) {
  const content = `q ${A4_POINTS.width} 0 0 ${A4_POINTS.height} 0 0 cm /Scan Do Q`;
  const objects: Buffer[] = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    Buffer.from(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4_POINTS.width} ${A4_POINTS.height}] /Resources << /XObject << /Scan 4 0 R >> >> /Contents 5 0 R >>`,
    ),
    Buffer.concat([
      Buffer.from(
        `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
      ),
      jpeg,
      Buffer.from("\nendstream"),
    ]),
    Buffer.from(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`),
  ];

  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  const offsets: number[] = [];
  let length = parts[0].length;
  objects.forEach((body, index) => {
    offsets.push(length);
    const object = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), body, Buffer.from("\nendobj\n")]);
    parts.push(object);
    length += object.length;
  });
  const xref = [
    "xref",
    `0 ${objects.length + 1}`,
    "0000000000 65535 f ",
    ...offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n `),
    "trailer",
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    "startxref",
    String(length),
    "%%EOF",
  ].join("\n");
  parts.push(Buffer.from(`${xref}\n`));
  return Buffer.concat(parts);
}
