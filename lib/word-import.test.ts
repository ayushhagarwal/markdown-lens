import { File as NodeFile } from "node:buffer";
import { strToU8, zipSync } from "fflate";
import { expect, test, vi } from "vitest";
import { importWordAsMarkdown } from "@/lib/word-import";
import { DEFAULT_CONVERSION_LIMITS } from "@/lib/converters/types";

// The build the app uses: the Node one does not read an ArrayBuffer.
vi.mock("mammoth", () => import("mammoth/mammoth.browser.js" as string));

const NAMESPACES = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
].join(" ");
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function docx(body: string, extra: Record<string, Uint8Array> = {}) {
  const styles = ["Source Code", "HTML Preformatted"]
    .map((name) => `<w:style w:type="paragraph" w:styleId="${name.replace(" ", "")}"><w:name w:val="${name}"/></w:style>`)
    .join("");
  const bytes = zipSync({
    "[Content_Types].xml": strToU8(`<Types xmlns="${PACKAGE}/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>
      <Default Extension="svg" ContentType="image/svg+xml"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`),
    "_rels/.rels": strToU8(`<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="word/document.xml"/></Relationships>`),
    "word/_rels/document.xml.rels": strToU8(`<Relationships xmlns="${PACKAGE}/relationships">
      <Relationship Id="rStyles" Type="${OFFICE}/styles" Target="styles.xml"/>
      <Relationship Id="rPng" Type="${OFFICE}/image" Target="media/image1.png"/>
      <Relationship Id="rSvg" Type="${OFFICE}/image" Target="media/image2.svg"/></Relationships>`),
    "word/styles.xml": strToU8(`<w:styles ${NAMESPACES}>${styles}</w:styles>`),
    "word/document.xml": strToU8(`<w:document ${NAMESPACES}><w:body>${body}</w:body></w:document>`),
    "word/media/image1.png": strToU8("png"),
    "word/media/image2.svg": strToU8("<svg/>"),
    ...extra,
  });
  return new NodeFile([bytes], "Report.docx") as unknown as File;
}

const paragraph = (text: string, style = "") =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const picture = (id: string, attributes = "") =>
  `<w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="Picture 1" ${attributes}/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="${id}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;

test("makes one code block from a paragraph per line, spaces included", async () => {
  for (const style of ["SourceCode", "HTMLPreformatted"]) {
    const { markdown } = await importWordAsMarkdown(
      docx(paragraph("Intro") + paragraph("for i in x_list:", style) + paragraph("    print(i[0])", style) + paragraph("After")),
      () => undefined,
    );
    expect(markdown).toBe("# Report\n\nIntro\n\n```text\nfor i in x_list:\n    print(i[0])\n```\n\nAfter\n");
  }
});

test("keeps the author's description of an image", async () => {
  const { markdown, assets } = await importWordAsMarkdown(
    docx(picture("rPng", 'descr="Sales chart [2026] R&amp;D"') + picture("rPng") + picture("rSvg", 'descr="Logo R&amp;D"')),
    () => undefined,
  );
  expect(markdown).toContain("![Sales chart \\[2026\\] R&D](assets/embedded-image-1.png)");
  expect(markdown).toContain("![embedded image 2 (image/png)](assets/embedded-image-2.png)");
  expect(markdown).toContain("Image omitted: Logo R&D");
  expect(assets.map((asset) => asset.altText)).toEqual(["Sales chart [2026] R&D", "Embedded image 2"]);
});

test("opens a document with more parts than the general archive cap", async () => {
  const parts = Object.fromEntries(
    Array.from({ length: DEFAULT_CONVERSION_LIMITS.maxArchiveEntries }, (_, index) => [`word/media/extra${index}.png`, strToU8("png")]),
  );
  expect((await importWordAsMarkdown(docx(paragraph("Hello"), parts), () => undefined)).markdown).toBe("# Report\n\nHello\n");
});

test("rejects DOCX package expansion before Mammoth parses the document", async () => {
  const bytes = zipSync(
    {
      "[Content_Types].xml": strToU8("<Types />"),
      "word/document.xml": strToU8(`<document>${"A".repeat(2_000)}</document>`),
    },
    { level: 9 },
  );
  const file = new NodeFile([bytes], "dense.docx", {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  }) as unknown as File;

  await expect(
    importWordAsMarkdown(file, () => undefined, {
      ...DEFAULT_CONVERSION_LIMITS,
      maxArchiveEntryBytes: 100,
      maxExpandedBytes: 100,
    }),
  ).rejects.toThrow("per-entry expansion limit");
});
