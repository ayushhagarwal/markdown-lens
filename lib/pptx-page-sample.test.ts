import { File as NodeFile } from "node:buffer";
import { strToU8, zipSync } from "fflate";
import { expect, test } from "vitest";
import { presentationConverter } from "@/lib/converters/office-converters";
import { DEFAULT_CONVERSION_LIMITS } from "@/lib/converters/types";
import { formatPages } from "@/lib/format-pages";

const ns = `xmlns:p="p" xmlns:a="a" xmlns:r="r" xmlns:c="c"`;
const paragraph = (text: string, level = 0) => `<a:p><a:pPr lvl="${level}"/><a:r><a:t>${text}</a:t></a:r></a:p>`;
const shape = (type: string, paragraphs: string) =>
  `<p:sp><p:nvSpPr><p:nvPr><p:ph type="${type}"/></p:nvPr></p:nvSpPr><p:txBody>${paragraphs}</p:txBody></p:sp>`;
const slide = (shapes: string) => strToU8(`<p:sld ${ns}><p:cSld><p:spTree>${shapes}</p:spTree></p:cSld></p:sld>`);
const row = (cells: string[]) =>
  `<a:tr>${cells.map((cell) => `<a:tc><a:txBody>${paragraph(cell)}</a:txBody></a:tc>`).join("")}</a:tr>`;
const points = (values: string[]) => values.map((value, index) => `<c:pt idx="${index}"><c:v>${value}</c:v></c:pt>`).join("");

test("the PowerPoint page shows the exact Markdown the converter writes for its sample deck", async () => {
  const bytes = zipSync({
    "ppt/slides/slide1.xml": slide(
      shape("title", paragraph("Q3 product roadmap")) +
        shape("body", paragraph("Ship offline mode") + paragraph("Start with the mobile app", 1) + paragraph("Launch shared workspaces")),
    ),
    "ppt/slides/_rels/slide1.xml.rels": strToU8(
      `<Relationships><Relationship Id="rId1" Type="http://schemas/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>`,
    ),
    "ppt/notesSlides/notesSlide1.xml": strToU8(
      `<p:notes ${ns}><p:cSld><p:spTree>${shape("body", paragraph("Open with the two customer quotes."))}</p:spTree></p:cSld></p:notes>`,
    ),
    "ppt/slides/slide2.xml": slide(
      shape("title", paragraph("Revenue by region")) +
        `<p:graphicFrame><a:graphic><a:graphicData><a:tbl>${row(["Region", "Q2", "Q3"])}${row(["Europe", "120", "138"])}${row(["Asia", "95", "121"])}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
    ),
    "ppt/slides/slide3.xml": slide(
      shape("title", paragraph("Sign-ups")) +
        `<p:graphicFrame><a:graphic><a:graphicData><c:chart r:id="rId1"/></a:graphicData></a:graphic></p:graphicFrame>` +
        `<p:pic><p:nvPicPr><p:cNvPr id="4" name="Picture 3" descr="Sign-up page on a phone"/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/></p:blipFill></p:pic>`,
    ),
    "ppt/slides/_rels/slide3.xml.rels": strToU8(
      `<Relationships><Relationship Id="rId1" Type="chart" Target="../charts/chart1.xml"/><Relationship Id="rId2" Type="image" Target="../media/image1.png"/></Relationships>`,
    ),
    "ppt/charts/chart1.xml": strToU8(
      `<c:chartSpace ${ns}><c:chart><c:title><c:tx><c:rich>${paragraph("New accounts")}</c:rich></c:tx></c:title><c:plotArea><c:barChart><c:ser>` +
        `<c:tx><c:strRef><c:strCache>${points(["2026"])}</c:strCache></c:strRef></c:tx>` +
        `<c:cat><c:strRef><c:strCache>${points(["July", "August"])}</c:strCache></c:strRef></c:cat>` +
        `<c:val><c:numRef><c:numCache>${points(["410", "530"])}</c:numCache></c:numRef></c:val>` +
        `</c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`,
    ),
    "ppt/media/image1.png": strToU8("image-bytes"),
  });
  const { fileName, markdown } = formatPages.pptx.sample;
  const file = new NodeFile([bytes], fileName) as unknown as File;
  const result = await presentationConverter.convert(file, {}, {
    signal: new AbortController().signal,
    onProgress: () => undefined,
    limits: DEFAULT_CONVERSION_LIMITS,
  });
  expect(result.markdown).toBe(`${markdown}\n`);
});
