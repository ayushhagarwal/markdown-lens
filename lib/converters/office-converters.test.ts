import { File as NodeFile } from "node:buffer";
import { strToU8, zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import {
  epubConverter,
  parseCellReference,
  presentationConverter,
  spreadsheetConverter,
  unwrapSvgImages,
} from "@/lib/converters/office-converters";
import { DEFAULT_CONVERSION_LIMITS } from "@/lib/converters/types";

const context = {
  signal: new AbortController().signal,
  onProgress: () => undefined,
  limits: DEFAULT_CONVERSION_LIMITS,
};

describe("Office converters", () => {
  test("converts a minimal XLSX worksheet without a vulnerable spreadsheet runtime", async () => {
    const bytes = zipSync({
      "xl/workbook.xml": strToU8(`
        <workbook xmlns:r="relationships"><sheets>
          <sheet name="Roadmap ![opened](https://attacker.invalid/pixel)" sheetId="1" r:id="rId1" />
          <sheet name="Hidden" sheetId="2" state="hidden" r:id="rId2" />
        </sheets></workbook>`),
      "xl/_rels/workbook.xml.rels": strToU8(`
        <Relationships>
          <Relationship Id="rId1" Target="worksheets/sheet1.xml" />
          <Relationship Id="rId2" Target="worksheets/sheet2.xml" />
        </Relationships>`),
      "xl/sharedStrings.xml": strToU8(`<sst><si><t>Feature</t></si><si><t>Status</t></si><si><t>Workspace</t></si><si><t>Ready</t></si></sst>`),
      "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData>
        <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
        <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" t="s"><v>3</v></c></row>
      </sheetData></worksheet>`),
      "xl/worksheets/sheet2.xml": strToU8(`<worksheet><sheetData><row><c r="A1"><v>secret</v></c></row></sheetData></worksheet>`),
    });
    const file = new NodeFile([bytes], "roadmap.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }) as unknown as File;

    const result = await spreadsheetConverter.convert(file, {}, context);
    expect(result.markdown).toContain(
      "## Roadmap \\!\\[opened\\]\\(https://attacker.invalid/pixel\\)",
    );
    expect(result.markdown).not.toContain("## Roadmap ![opened](");
    expect(result.markdown).toContain("| Feature | Status |");
    expect(result.markdown).toContain("| Workspace | Ready |");
    expect(result.markdown).not.toContain("Hidden");
    expect(result.warnings).toContain("Hidden worksheets were excluded.");
  });

  test("shows spreadsheet dates, percentages and booleans as Excel does", async () => {
    const bytes = zipSync({
      "xl/workbook.xml": strToU8(`<workbook><workbookPr/><sheets><sheet name="Log" r:id="rId1"/></sheets></workbook>`),
      "xl/_rels/workbook.xml.rels": strToU8(`<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`),
      "xl/styles.xml": strToU8(`<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd hh:mm"/></numFmts>
        <cellStyleXfs><xf numFmtId="9"/></cellStyleXfs>
        <cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="9"/><xf numFmtId="164"/></cellXfs></styleSheet>`),
      "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData><row r="1">
        <c r="A1"><v>46000</v></c><c r="B1" s="1"><v>46000</v></c><c r="C1" s="2"><v>0.125</v></c>
        <c r="D1" s="3"><v>46000.5</v></c><c r="E1" t="b"><v>1</v></c><c r="F1" t="b"><v>0</v></c>
        <c r="G1" t="str" s="1"><f>A1</f><v>46000</v></c><c r="H1" t="e"><v>#N/A</v></c><c r="I1" s="1"/>
      </row></sheetData></worksheet>`),
    });
    const file = new NodeFile([bytes], "log.xlsx") as unknown as File;
    const { markdown } = await spreadsheetConverter.convert(file, {}, context);
    expect(markdown).toContain("| 46000 | 2025-12-09 | 12.5% | 2025-12-09 12:00 | TRUE | FALSE | 46000 | \\#N/A |  |");
  });

  test("reads spreadsheet text without its formatting attributes or phonetic guides", async () => {
    const bytes = zipSync({
      "xl/workbook.xml": strToU8(`<workbook><sheets><sheet name="S" r:id="rId1"/></sheets></workbook>`),
      "xl/_rels/workbook.xml.rels": strToU8(`<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`),
      "xl/sharedStrings.xml": strToU8(`<sst><si><t xml:space="preserve">Hello </t></si>
        <si><r><rPr><sz val="11"/><rFont val="Calibri"/></rPr><t>Rich</t></r><r><t xml:space="preserve"> text</t></r></si>
        <si><t>東京</t><rPh sb="0" eb="2"><t>トウキョウ</t></rPh></si></sst>`),
      "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c>
        <c r="C1" t="s"><v>2</v></c><c r="D1" t="inlineStr"><is><t xml:space="preserve">In line</t></is></c></row></sheetData></worksheet>`),
    });
    const { markdown } = await spreadsheetConverter.convert(new NodeFile([bytes], "s.xlsx") as unknown as File, {}, context);
    expect(markdown).toContain("| Hello | Rich text | 東京 | In line |");
  });

  test("keeps EPUB images as assets and reports the ones it leaves out", async () => {
    const bytes = zipSync({
      "META-INF/container.xml": strToU8(`<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>`),
      "OEBPS/book.opf": strToU8(`<package><metadata><dc:title id="t1">Atlas</dc:title></metadata><manifest>
        <item id="cover" href="cover.xhtml"/><item id="a" href="text/a.xhtml"/></manifest>
        <spine><itemref idref="cover"/><itemref idref="a"/></spine></package>`),
      "OEBPS/cover.xhtml": strToU8(`<html><body><svg viewBox="0 0 1 1"><image width="1" xlink:href="images/cover.jpg"/></svg></body></html>`),
      "OEBPS/text/a.xhtml": strToU8(`<html><body><h2>One</h2><p><img src="../images/my%20map.png" alt="A [map]"/></p>
        <p>Again <img src="../images/my%20map.png"/></p><p><img src="../images/icon.svg"/><img src="gone.png"/></p>
        <p><img src="https://example.com/a.png" alt="web"/></p></body></html>`),
      "OEBPS/images/cover.jpg": strToU8("cover"),
      "OEBPS/images/my map.png": strToU8("map"),
      "OEBPS/images/icon.svg": strToU8("<svg/>"),
    });
    const result = await epubConverter.convert(new NodeFile([bytes], "atlas.epub") as unknown as File, {}, context);
    expect(result.title).toBe("Atlas");
    expect(result.markdown).toContain("![Image](assets/cover.jpg)");
    expect(result.markdown).toContain("![A \\[map\\]](assets/my-map.png)");
    expect(result.markdown).toContain("Again ![Image](assets/my-map.png)");
    expect(result.markdown).toContain("![web](https://example.com/a.png)");
    expect(result.markdown).not.toMatch(/svg|gone/);
    expect(result.assets.map((asset) => [asset.name, asset.mimeType])).toEqual([["cover.jpg", "image/jpeg"], ["my-map.png", "image/png"]]);
    expect(result.warnings).toEqual([expect.stringContaining("2 images were left out")]);
  });

  test("embeds presentation media under a safe basename", async () => {
    const bytes = zipSync({
      "ppt/slides/slide1.xml": strToU8(
        `<p:sld><a:t>Launch ![opened](https://attacker.invalid/pixel)</a:t><a:t>Body</a:t></p:sld>`,
      ),
      "ppt/media/photo).png ![x](javascript:alert(1)).png": strToU8("image-bytes"),
    });
    const file = new NodeFile([bytes], "deck.pptx", {
      type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    }) as unknown as File;

    const result = await presentationConverter.convert(file, {}, context);
    expect(result.markdown).toContain("## Launch \\!\\[opened\\]\\(https://attacker.invalid/pixel\\)");
    expect(result.markdown).toContain("![Image from slide 1](assets/photo-.png-x-javascript-alert-1-.png)");
    expect(result.markdown).not.toContain("assets/photo).png");
    expect(result.markdown).not.toContain("](javascript:");
    expect(result.assets[0]?.name).toBe("photo-.png-x-javascript-alert-1-.png");
  });

  test("does not store presentation SVG media as assets", async () => {
    const bytes = zipSync({
      "ppt/slides/slide1.xml": strToU8(`<p:sld><a:t>Launch</a:t></p:sld>`),
      "ppt/media/logo.svg": strToU8('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      "ppt/media/photo.png": strToU8("image-bytes"),
    });
    const file = new NodeFile([bytes], "deck.pptx", {
      type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    }) as unknown as File;

    const result = await presentationConverter.convert(file, {}, context);
    expect(result.assets.map((asset) => asset.mimeType)).toEqual(["image/png"]);
    expect(result.assets.some((asset) => /svg/i.test(asset.name))).toBe(false);
  });

  test("converts slide tables, charts, alt text and notes in presentation order", async () => {
    const ns = `xmlns:p="p" xmlns:a="a" xmlns:r="r" xmlns:c="c"`;
    const textShape = (text: string, placeholder = "", level = 0) =>
      `<p:sp><p:nvSpPr><p:nvPr>${placeholder ? `<p:ph type="${placeholder}"/>` : ""}</p:nvPr></p:nvSpPr>` +
      `<p:txBody><a:p>${level ? `<a:pPr lvl="${level}"/>` : ""}${text}</a:p></p:txBody></p:sp>`;
    const picture = (id: string, descr: string) =>
      `<p:pic><p:nvPicPr><p:cNvPr id="4" name="Picture 3" descr="${descr}"/></p:nvPicPr>` +
      `<p:blipFill><a:blip r:embed="${id}"/></p:blipFill></p:pic>`;
    const bytes = zipSync({
      "ppt/presentation.xml": strToU8(
        `<p:presentation ${ns}><p:sldIdLst><p:sldId id="256" r:id="rId9"/><p:sldId id="257" r:id="rId8"/></p:sldIdLst></p:presentation>`,
      ),
      "ppt/_rels/presentation.xml.rels": strToU8(`<Relationships>
        <Relationship Id="rId8" Type="slide" Target="slides/slide1.xml"/>
        <Relationship Id="rId9" Type="slide" Target="slides/slide2.xml"/>
      </Relationships>`),
      // Listed second in presentation.xml even though its file name sorts first.
      "ppt/slides/slide1.xml": strToU8(`<p:sld ${ns}><p:cSld><p:spTree>
        ${textShape("<a:r><a:t>Results</a:t></a:r>", "title")}
        <p:graphicFrame><a:graphic><a:graphicData><a:tbl>
          <a:tr><a:tc><p:txBody><a:p><a:r><a:t>Region</a:t></a:r></a:p></p:txBody></a:tc><a:tc><p:txBody><a:p><a:r><a:t>Revenue</a:t></a:r></a:p></p:txBody></a:tc></a:tr>
          <a:tr><a:tc><p:txBody><a:p><a:r><a:t>EU | West</a:t></a:r></a:p></p:txBody></a:tc><a:tc><p:txBody><a:p><a:r><a:t>12</a:t></a:r></a:p></p:txBody></a:tc></a:tr>
        </a:tbl></a:graphicData></a:graphic></p:graphicFrame>
        <p:graphicFrame><a:graphic><a:graphicData><c:chart r:id="rId2"/></a:graphicData></a:graphic></p:graphicFrame>
        ${picture("rId3", "Team photo at launch")}
        ${picture("rId4", "")}
        ${textShape("<a:fld><a:t>7</a:t></a:fld>", "sldNum")}
      </p:spTree></p:cSld></p:sld>`),
      "ppt/slides/_rels/slide1.xml.rels": strToU8(`<Relationships>
        <Relationship Id="rId2" Type="chart" Target="../charts/chart1.xml"/>
        <Relationship Id="rId3" Type="image" Target="../media/image1.png"/>
        <Relationship Id="rId4" Type="image" Target="https://example.invalid/x.png" TargetMode="External"/>
        <Relationship Id="rId5" Type="http://schemas/notesSlide" Target="../notesSlides/notesSlide7.xml"/>
      </Relationships>`),
      "ppt/slides/slide2.xml": strToU8(`<p:sld ${ns}><p:cSld><p:spTree>
        ${textShape("<a:r><a:t>Agenda</a:t></a:r>")}
        ${textShape("<a:r><a:t>Plan </a:t></a:r><a:r><a:t>overview</a:t></a:r>")}
        ${textShape("<a:r><a:t>Detail</a:t></a:r>", "", 1)}
        ${picture("rId1", "Logo")}
      </p:spTree></p:cSld></p:sld>`),
      "ppt/slides/_rels/slide2.xml.rels": strToU8(
        `<Relationships><Relationship Id="rId1" Type="image" Target="../media/image1.png"/></Relationships>`,
      ),
      "ppt/notesSlides/notesSlide7.xml": strToU8(`<p:notes ${ns}><p:cSld><p:spTree>
        ${textShape("<a:r><a:t>Mention the EU numbers</a:t></a:r>", "body")}
        ${textShape("<a:r><a:t>7</a:t></a:r>", "sldNum")}
      </p:spTree></p:cSld></p:notes>`),
      "ppt/charts/chart1.xml": strToU8(`<c:chartSpace ${ns}><c:chart>
        <c:title><c:tx><c:rich><a:p><a:r><a:t>Revenue by quarter</a:t></a:r></a:p></c:rich></c:tx></c:title>
        <c:plotArea><c:barChart>
          <c:ser><c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>2025</c:v></c:pt></c:strCache></c:strRef></c:tx>
            <c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>Q1</c:v></c:pt><c:pt idx="1"><c:v>Q2</c:v></c:pt></c:strCache></c:strRef></c:cat>
            <c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>10</c:v></c:pt><c:pt idx="1"><c:v>14</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser>
          <c:ser><c:tx><c:v>2026</c:v></c:tx>
            <c:val><c:numRef><c:numCache><c:pt idx="1"><c:v>18</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser>
        </c:barChart></c:plotArea></c:chart></c:chartSpace>`),
      "ppt/media/image1.png": strToU8("image-bytes"),
      "ppt/media/unused-layout-logo.png": strToU8("unused"),
    });
    const file = new NodeFile([bytes], "deck.pptx", {
      type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    }) as unknown as File;

    const result = await presentationConverter.convert(file, {}, context);
    const markdown = result.markdown;
    expect(markdown.indexOf("## Agenda")).toBeLessThan(markdown.indexOf("## Results"));
    expect(markdown).toContain("## Agenda\n\n- Plan overview\n\n  - Detail\n\n![Logo](assets/image1.png)");
    expect(markdown).toContain("| Region | Revenue |\n| --- | --- |\n| EU \\| West | 12 |");
    expect(markdown).toContain(
      "### Bar chart: Revenue by quarter\n\n| Category | 2025 | 2026 |\n| --- | --- | --- |\n| Q1 | 10 |  |\n| Q2 | 14 | 18 |",
    );
    expect(markdown).toContain("![Team photo at launch](assets/image1.png)");
    expect(markdown).toContain("### Speaker notes\n\nMention the EU numbers\n");
    expect(markdown).not.toContain("example.invalid");
    expect(markdown).not.toMatch(/^- 7$/m);
    expect(result.assets.map((asset) => asset.name)).toEqual(["image1.png"]);
    expect(result.assets[0]?.altText).toBe("Logo");
    expect(result.statistics).toMatchObject({ slides: 2, images: 1, tables: 1, charts: 1 });
  });

  test("opens presentations with more parts than the general archive cap, up to the Office cap", async () => {
    const deck = (fillerParts: number) => {
      const entries: Record<string, Uint8Array> = {
        "ppt/slides/slide1.xml": strToU8(`<p:sld><a:t>Launch</a:t></p:sld>`),
      };
      for (let index = 0; index < fillerParts; index += 1) {
        entries[`ppt/slideLayouts/slideLayout${index}.xml`] = strToU8("<p:sldLayout/>");
      }
      return new NodeFile([zipSync(entries)], "deck.pptx", {
        type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      }) as unknown as File;
    };

    const result = await presentationConverter.convert(deck(DEFAULT_CONVERSION_LIMITS.maxArchiveEntries + 50), {}, context);
    expect(result.markdown).toContain("## Launch");
    await expect(
      presentationConverter.convert(deck(DEFAULT_CONVERSION_LIMITS.maxOfficePackageEntries), {}, context),
    ).rejects.toThrow(`more than ${DEFAULT_CONVERSION_LIMITS.maxOfficePackageEntries} entries`);
  });

  test("accepts Excel's last column and rejects malformed or out-of-range references", () => {
    expect(parseCellReference("XFD1")).toEqual({ column: 16_383, row: 1 });
    for (const reference of ["XFE1", "ZZZZZ1", "A0", "A-1", "A+1", "a1", "A", "1"]) {
      expect(() => parseCellReference(reference)).toThrow();
    }
  });

  function workbook(sheets: number, sheetXml: string, sharedStrings = "<sst/>") {
    const bytes = zipSync({
      "xl/workbook.xml": strToU8(
        `<workbook><sheets>${Array.from({ length: sheets }, (_, index) => `<sheet name="S${index}" r:id="rId1"/>`).join("")}</sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(`<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`),
      "xl/sharedStrings.xml": strToU8(sharedStrings),
      "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData>${sheetXml}</sheetData></worksheet>`),
    }, { level: 0 });
    return new NodeFile([bytes], "book.xlsx") as unknown as File;
  }

  test("refuses sparse, repeated and amplified worksheets before building them", async () => {
    const sparse = Array.from({ length: 2_000 }, (_, index) => `<row><c r="XFD${index + 1}"><v>1</v></c></row>`).join("");
    await expect(spreadsheetConverter.convert(workbook(1, sparse), {}, context)).rejects.toThrow("covers too many cells");

    const text = "x".repeat(100_000);
    const repeated = workbook(100, `<row><c r="A1" t="inlineStr"><is><t>${text}</t></is></c></row>`);
    await expect(spreadsheetConverter.convert(repeated, {}, context)).rejects.toThrow("too large to convert safely");

    const cells = Array.from({ length: 1_000 }, (_, index) => `<row><c r="A${index + 1}" t="s"><v>0</v></c></row>`).join("");
    await expect(
      spreadsheetConverter.convert(workbook(1, cells, `<sst><si><t>${text}</t></si></sst>`), {}, context),
    ).rejects.toThrow("more Markdown than can be opened safely");
  });

  test("keeps spreadsheet cells that carry no reference", async () => {
    const { markdown } = await spreadsheetConverter.convert(
      workbook(1, `<row><c><v>10</v></c><c><v>20</v></c><c r="E1"><v>30</v></c><c><v>40</v></c></row>`),
      {},
      context,
    );
    expect(markdown).toContain("| 10 | 20 |  |  | 30 | 40 |");
    const wide = `<row>${"<c><v>1</v></c>".repeat(DEFAULT_CONVERSION_LIMITS.maxTableColumns + 1)}</row>`;
    await expect(spreadsheetConverter.convert(workbook(1, wide), {}, context)).rejects.toThrow("covers too many cells");
  });

  test("reads workbooks with prefixed elements, numeric references and targets from the root", async () => {
    const bytes = zipSync({
      "xl/workbook.xml": strToU8(`<x:workbook><x:sheets><x:sheet name="S&#252;d" sheetId="1" r:id="rId1"/></x:sheets></x:workbook>`),
      "xl/_rels/workbook.xml.rels": strToU8(`<Relationships><Relationship Id="rId1" Target="/xl/worksheets/sheet1.xml"/></Relationships>`),
      "xl/sharedStrings.xml": strToU8(`<x:sst><x:si><x:t>Z&#252;rich &#x26; &amp;#252;</x:t></x:si></x:sst>`),
      "xl/worksheets/sheet1.xml": strToU8(`<x:worksheet><x:sheetData><x:row r="1"><x:c r="A1" t="s"><x:v>0</x:v></x:c><x:c r="B1"><x:v>5</x:v></x:c></x:row></x:sheetData></x:worksheet>`),
    });
    const { markdown } = await spreadsheetConverter.convert(new NodeFile([bytes], "x.xlsx") as unknown as File, {}, context);
    expect(markdown).toContain("## Süd");
    expect(markdown).toContain("| Zürich & &\\#252; | 5 |");
  });

  test("follows slide targets from the root and leaves out pictures a browser cannot show", async () => {
    const slide = (title: string, ...pictures: string[]) => strToU8(`<p:sld><p:cSld><p:spTree>
      <p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${title}</a:t></a:r></a:p></p:txBody></p:sp>
      ${pictures.map((id) => `<p:pic><p:blipFill><a:blip r:embed="${id}"/></p:blipFill></p:pic>`).join("")}
    </p:spTree></p:cSld></p:sld>`);
    const bytes = zipSync({
      "ppt/presentation.xml": strToU8(`<p:presentation><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId1"/></p:sldIdLst></p:presentation>`),
      "ppt/_rels/presentation.xml.rels": strToU8(`<Relationships><Relationship Id="rId1" Target="/ppt/slides/slide1.xml"/><Relationship Id="rId2" Target="/ppt/slides/slide2.xml"/></Relationships>`),
      "ppt/slides/slide1.xml": slide("Second"),
      "ppt/slides/slide2.xml": slide("Z&#252;rich first", "a", "b", "c"),
      "ppt/slides/_rels/slide2.xml.rels": strToU8(`<Relationships><Relationship Id="a" Target="/ppt/media/p.png"/><Relationship Id="b" Target="../media/drawing.emf"/><Relationship Id="c" Target="../media/scan.tiff"/></Relationships>`),
      "ppt/media/p.png": strToU8("png"),
      "ppt/media/drawing.emf": strToU8("emf"),
      "ppt/media/scan.tiff": strToU8("tiff"),
    });
    const result = await presentationConverter.convert(new NodeFile([bytes], "deck.pptx") as unknown as File, {}, context);
    expect(result.markdown).toBe("# deck\n\n## Zürich first\n\n![Image from slide 1](assets/p.png)\n\n---\n\n## Second\n");
    expect(result.assets.map((asset) => asset.name)).toEqual(["p.png"]);
    expect(result.warnings).toEqual(["1 slide image was extracted as document assets.", expect.stringContaining("2 media files were left out")]);
  });

  test("finds encoded chapter names, other versions of the book and many files, and reports missing chapters", async () => {
    const entries: Record<string, Uint8Array> = {
      "META-INF/container.xml": strToU8(`<container><rootfiles><rootfile full-path="OEBPS/book.opf"/><rootfile full-path="fixed/book.opf"/></rootfiles></container>`),
      "OEBPS/book.opf": strToU8(`<opf:package><opf:metadata><dc:title>Book</dc:title></opf:metadata><opf:manifest>
        <opf:item id="a" href="Part%201.xhtml"/><opf:item id="b" href="100%25.xhtml#top"/><opf:item id="c" href="gone.xhtml"/></opf:manifest>
        <opf:spine><opf:itemref idref="a"/><opf:itemref idref="b"/><opf:itemref idref="c"/><opf:itemref idref="d"/></opf:spine></opf:package>`),
      "OEBPS/Part 1.xhtml": strToU8("<p>One</p>"),
      "OEBPS/100%.xhtml": strToU8("<p>Two</p>"),
    };
    for (let index = 0; index < DEFAULT_CONVERSION_LIMITS.maxArchiveEntries; index += 1) entries[`OEBPS/f${index}.css`] = strToU8("p{}");
    const result = await epubConverter.convert(new NodeFile([zipSync(entries)], "book.epub") as unknown as File, {}, context);
    expect(result.markdown).toBe("# Book\n\nOne\n\n---\n\nTwo\n");
    expect(result.warnings).toEqual(["2 chapters listed in the book could not be found in the file and were left out."]);
  });

  test("stops an EPUB that repeats chapters or has an oversized manifest", async () => {
    const book = (spine: number, chapter: string, padding = "") => new NodeFile([zipSync({
      "META-INF/container.xml": strToU8(`<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>`),
      "book.opf": strToU8(
        `<package><metadata><dc:title>Book</dc:title></metadata><manifest><item id="c" href="c.xhtml"/></manifest><spine>${'<itemref idref="c"/>'.repeat(spine)}</spine>${padding}</package>`,
      ),
      "c.xhtml": strToU8(`<p>${chapter}</p>`),
    }, { level: 0 })], "book.epub") as unknown as File;

    expect((await epubConverter.convert(book(2, "Hello"), {}, context)).markdown).toBe("# Book\n\nHello\n\n---\n\nHello\n");
    await expect(epubConverter.convert(book(1_000, "word ".repeat(20_000)), {}, context)).rejects.toThrow("too large to convert safely");
    await expect(epubConverter.convert(book(1, "Hello", `<!--${"x".repeat(8 * 1024 * 1024)}-->`), {}, context)).rejects.toThrow("too large to parse");
  });

  test("unwraps SVG covers in linear time, even from unclosed tags", () => {
    expect(unwrapSvgImages('<svg><image xlink:href="cover.jpg"/></svg>')).toBe('<svg><img src="cover.jpg" alt=""></svg>');
    const unclosed = "<image ".repeat(300_000);
    const started = performance.now();
    expect(unwrapSvgImages(unclosed)).toBe(unclosed);
    // Scanning to the end from every tag needed minutes.
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});
