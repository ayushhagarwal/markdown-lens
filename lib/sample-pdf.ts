type SampleLine = { text: string; x: number; y: number; size: number };

/** A one-page handbook that shows what the converter keeps: headings, a list and a table. */
const SAMPLE_LINES: SampleLine[] = [
  { text: "Sample handbook", x: 72, y: 720, size: 24 },
  { text: "This PDF was converted on your device. Nothing was uploaded.", x: 72, y: 690, size: 11 },
  { text: "Overview", x: 72, y: 652, size: 19 },
  { text: "Keep decisions written down so the next person can follow them.", x: 72, y: 628, size: 11 },
  { text: "Checklist", x: 72, y: 590, size: 19 },
  { text: "- Write the decision and the reason behind it.", x: 72, y: 566, size: 11 },
  { text: "- Link the ticket or thread where it was made.", x: 72, y: 550, size: 11 },
  { text: "- Review it again after a month.", x: 72, y: 534, size: 11 },
  { text: "Owners", x: 72, y: 496, size: 19 },
  { text: "Area", x: 72, y: 472, size: 11 },
  { text: "Owner", x: 220, y: 472, size: 11 },
  { text: "Review", x: 360, y: 472, size: 11 },
  { text: "Product", x: 72, y: 456, size: 11 },
  { text: "Priya", x: 220, y: 456, size: 11 },
  { text: "Monthly", x: 360, y: 456, size: 11 },
  { text: "Engineering", x: 72, y: 440, size: 11 },
  { text: "Sam", x: 220, y: 440, size: 11 },
  { text: "Weekly", x: 360, y: 440, size: 11 },
  { text: "Support", x: 72, y: 424, size: 11 },
  { text: "Alex", x: 220, y: 424, size: 11 },
  { text: "Quarterly", x: 360, y: 424, size: 11 },
];

const SAMPLE_PDF_TEXT = SAMPLE_LINES.map((line) => line.text);

function pdfString(text: string) {
  return `(${text.replace(/[\\()]/g, (character) => `\\${character}`)})`;
}

export function createSamplePdfBytes() {
  const content = [
    "BT",
    ...SAMPLE_LINES.map((line) => `/F1 ${line.size} Tf 1 0 0 1 ${line.x} ${line.y} Tm ${pdfString(line.text)} Tj`),
    "ET",
  ].join("\n");

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Title (Sample handbook) /Producer (Markdown Lens) >>",
  ];

  let body = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefAt = body.length;
  let xref = `xref\n0 ${objects.length + 1}\n`;
  xref += "0000000000 65535 f \n";
  for (let index = 1; index <= objects.length; index += 1) {
    xref += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  }
  body += xref;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xrefAt}\n%%EOF`;
  return new TextEncoder().encode(body);
}

export function createSamplePdfFile() {
  const bytes = createSamplePdfBytes();
  return new File([Uint8Array.from(bytes)], "sample-handbook.pdf", { type: "application/pdf" });
}

export const samplePdfLines = SAMPLE_PDF_TEXT;
