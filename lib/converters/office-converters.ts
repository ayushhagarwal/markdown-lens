import { safeImageMimeTypeFromName } from "@/lib/asset-mime";
import { XMLParser } from "fast-xml-parser";
import { strFromU8 } from "fflate";
import type { ConversionContext, ConversionResult, LocalConverter } from "@/lib/converters/types";

type ConversionAsset = ConversionResult["assets"][number];
import { ConverterError, throwIfAborted } from "@/lib/converters/error";
import {
  assertFileAllowed,
  assertGeneratedMarkdown,
  assertNonEmpty,
  baseResult,
  createPartBudget,
  escapeMarkdownText,
  markdownHeading,
  markdownListItem,
  matchesFile,
  matrixToMarkdown,
  safeAssetFileName,
  titleFromFile,
} from "@/lib/converters/helpers";
import { extractBoundedZip } from "@/lib/converters/bounded-zip";
import { htmlToMarkdown } from "@/lib/converters/text-converters";
import {
  parseChart,
  parseNotes,
  parseRelationships,
  parseSlide,
  parseSlideOrder,
  type ParsedSlide,
  type Relationship,
} from "@/lib/converters/pptx";
import { copyBytes } from "@/lib/bytes";
import { formatExcelNumber, numberFormatKind, type NumberKind } from "@/lib/converters/xlsx-format";

const MAX_OFFICE_XML_BYTES = 8 * 1024 * 1024;
const MAX_EXCEL_ROW = 1_048_576;
const MAX_EXCEL_COLUMN = 16_384;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  parseTagValue: false,
  trimValues: false,
  // Also what turns on numeric references such as &#252;.
  htmlEntities: true,
  // Some exporters prefix every element (x:row). Dublin Core keeps its prefix: dc:title is the book's.
  transformTagName: (name) => (name.startsWith("dc:") ? name : name.slice(name.indexOf(":") + 1)),
});

export const spreadsheetConverter: LocalConverter = {
  id: "spreadsheet",
  label: "Excel workbook",
  extensions: ["xlsx"],
  mimeTypes: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  canConvert(file, hints) {
    return matchesFile(file, this.extensions, this.mimeTypes, hints);
  },
  async convert(file, options, context) {
    assertFileAllowed(file, context);
    context.onProgress({ stage: "opening", message: `Opening workbook “${file.name}”…` });
    const { entries: archive } = await extractBoundedZip(
      file,
      officePackageContext(context),
      (entry) =>
        !entry.directory &&
        (entry.name === "xl/workbook.xml" ||
          entry.name === "xl/_rels/workbook.xml.rels" ||
          entry.name === "xl/sharedStrings.xml" ||
          entry.name === "xl/styles.xml" ||
          entry.name.startsWith("xl/worksheets/")),
    );
    const workbook = parseXml(archive, "xl/workbook.xml")?.workbook;
    const relationships = asArray(parseXml(archive, "xl/_rels/workbook.xml.rels")?.Relationships?.Relationship);
    const relationTargets = new Map(relationships.map((relation) => [relation.Id, relation.Target]));
    const sharedStrings = readSharedStrings(archive);
    const cellFormat: CellFormat = {
      sharedStrings,
      kinds: readCellKinds(archive),
      date1904: isTrue(workbook?.workbookPr?.date1904),
    };
    const workbookSheets = asArray(workbook?.sheets?.sheet);
    const hasHiddenSheets = workbookSheets.some((sheet) => sheet.state && sheet.state !== "visible");
    const sheets = workbookSheets.filter(
      (sheet) => options.includeHiddenSheets || !sheet.state || sheet.state === "visible",
    );
    const sections: string[] = [];
    const budget = createPartBudget(context, "Excel workbook");
    let totalRows = 0;

    for (let index = 0; index < sheets.length; index += 1) {
      throwIfAborted(context.signal);
      const sheet = sheets[index];
      context.onProgress({
        stage: "sheets",
        current: index + 1,
        total: sheets.length,
        message: `Converting sheet ${index + 1} of ${sheets.length}: ${sheet.name}`,
      });
      const relationshipTarget = relationTargets.get(sheet["r:id"]);
      if (!relationshipTarget) continue;
      const normalizedTarget = resolveArchivePath("xl/workbook.xml", relationshipTarget);
      budget.read(archive[normalizedTarget]);
      const worksheet = parseXml(archive, normalizedTarget)?.worksheet;
      const sheetRows = asArray(worksheet?.sheetData?.row);
      if (sheetRows.length > context.limits.maxTableRows) {
        throw new ConverterError("resource-limit", "This worksheet has too many rows to convert safely.");
      }
      const sourceCells = sheetRows.reduce(
        (total, row) =>
          total +
          asArray(row?.c as Record<string, unknown> | Record<string, unknown>[]).length,
        0,
      );
      if (sourceCells > context.limits.maxTableCells) {
        throw new ConverterError("resource-limit", "This worksheet has too many cells to convert safely.");
      }
      assertTableFits(sheetRows, context.limits);
      const rows = sheetRows.map((row) => rowToValues(row, cellFormat));
      totalRows += rows.length;
      sections.push(
        budget.write(
          `${markdownHeading(2, sheet.name, `Sheet ${index + 1}`)}\n\n${matrixToMarkdown(rows, context.limits)}`,
        ),
      );
    }

    const title = titleFromFile(file);
    const markdown = `${markdownHeading(1, title)}\n\n${sections.join("\n\n")}\n`;
    assertNonEmpty(sections.join(""), "Excel workbook");
    assertGeneratedMarkdown(markdown, context, "Excel workbook");
    return baseResult(file, {
      converterId: this.id,
      detectedFormat: "xlsx",
      title,
      markdown,
      warnings: !options.includeHiddenSheets && hasHiddenSheets ? ["Hidden worksheets were excluded."] : [],
      statistics: { sheets: sheets.length, rows: totalRows },
    });
  },
};

export const presentationConverter: LocalConverter = {
  id: "presentation",
  label: "PowerPoint presentation",
  extensions: ["pptx"],
  mimeTypes: ["application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  canConvert(file, hints) {
    return matchesFile(file, this.extensions, this.mimeTypes, hints);
  },
  async convert(file, _options, context) {
    assertFileAllowed(file, context);
    const { entries: archive } = await extractBoundedZip(
      file,
      officePackageContext(context),
      (entry) =>
        !entry.directory &&
        (entry.name === "ppt/presentation.xml" ||
          entry.name === "ppt/_rels/presentation.xml.rels" ||
          entry.name.startsWith("ppt/slides/") ||
          entry.name.startsWith("ppt/notesSlides/") ||
          /^ppt\/charts\/chart\d+\.xml$/.test(entry.name) ||
          entry.name.startsWith("ppt/media/")),
    );
    const slidePaths = orderedSlidePaths(archive);
    const hasSlideRelationships = slidePaths.some((path) => archive[slideRelationshipsPath(path)]);
    const assets = new PresentationAssets(archive, context);
    const sections: string[] = [];
    let tables = 0;
    let charts = 0;
    for (let index = 0; index < slidePaths.length; index += 1) {
      throwIfAborted(context.signal);
      context.onProgress({
        stage: "slides",
        current: index + 1,
        total: slidePaths.length,
        message: `Converting slide ${index + 1} of ${slidePaths.length}…`,
      });
      const slidePath = slidePaths[index];
      const slideXml = readArchiveText(archive, slidePath);
      const relationships = archive[slideRelationshipsPath(slidePath)]
        ? parseRelationships(readArchiveText(archive, slideRelationshipsPath(slidePath)))
        : new Map<string, Relationship>();
      const notesTarget = [...relationships.values()].find(
        (relation) => !relation.external && relation.type.endsWith("/notesSlide"),
      );
      const notesPath = notesTarget
        ? resolveArchivePath(slidePath, notesTarget.target)
        : hasSlideRelationships
          ? undefined
          : `ppt/notesSlides/notesSlide${index + 1}.xml`;
      const notes = notesPath && archive[notesPath] ? parseNotes(readArchiveText(archive, notesPath)) : [];
      const slide = parseSlide(slideXml) ?? legacySlide(slideXml);

      const blocks = [...slide.blocks];
      let heading = slide.title;
      if (!heading) {
        // No title placeholder: promote the first line of text, as PowerPoint's outline view does.
        const first = blocks.find((block) => block.kind === "text");
        if (first?.kind === "text") {
          heading = first.paragraphs[0].text;
          const rest = first.paragraphs.slice(1).filter((paragraph) => paragraph.text !== heading);
          blocks.splice(blocks.indexOf(first), 1, ...(rest.length ? [{ ...first, paragraphs: rest }] : []));
        }
      }

      const body: string[] = [];
      for (const block of blocks) {
        if (block.kind === "text") {
          body.push(
            block.paragraphs
              .map((paragraph) => `${"  ".repeat(paragraph.level)}${markdownListItem(paragraph.text)}`)
              .join("\n"),
          );
        } else if (block.kind === "table") {
          tables += 1;
          body.push(matrixToMarkdown(block.rows, context.limits));
        } else if (block.kind === "chart") {
          const relation = relationships.get(block.relationshipId);
          const chartPath = relation && !relation.external ? resolveArchivePath(slidePath, relation.target) : "";
          const chart = archive[chartPath] ? parseChart(readArchiveText(archive, chartPath)) : null;
          if (!chart) continue;
          charts += 1;
          const label = chart.title ? `${chart.type}: ${chart.title}` : chart.type;
          body.push(`${markdownHeading(3, label)}\n\n${matrixToMarkdown(chart.rows, context.limits)}`);
        } else {
          const relation = relationships.get(block.relationshipId);
          if (!relation || relation.external) continue;
          const asset = assets.add(resolveArchivePath(slidePath, relation.target), block.altText);
          if (!asset) continue;
          const alt = escapeMarkdownText(block.altText) || `Image from slide ${index + 1}`;
          body.push(`![${alt}](assets/${asset.name})`);
        }
      }
      sections.push(
        [
          markdownHeading(2, heading, `Slide ${index + 1}`),
          ...body,
          notes.length
            ? `${markdownHeading(3, "Speaker notes")}\n\n${escapeMarkdownText(notes.join(" "))}`
            : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
      );
    }

    const markdownSections = [...sections];
    if (!hasSlideRelationships) {
      // Without relationship parts there is no way to tell which slide shows which picture,
      // so keep every media file and attach it to the slide with the same position.
      Object.keys(archive)
        .filter((path) => path.startsWith("ppt/media/"))
        .sort(numericPathSort)
        .forEach((path, index) => {
          const asset = assets.add(path, "");
          if (asset && markdownSections[index] !== undefined) {
            markdownSections[index] += `\n\n![Image from slide ${index + 1}](assets/${asset.name})`;
          }
        });
    }
    const title = titleFromFile(file);
    const markdown = `${markdownHeading(1, title)}\n\n${markdownSections.join("\n\n---\n\n")}\n`;
    assertNonEmpty(sections.join(""), "PowerPoint presentation");
    assertGeneratedMarkdown(markdown, context, "PowerPoint presentation");
    const extracted = assets.list();
    const omitted = assets.omitted.size;
    return baseResult(file, {
      converterId: this.id,
      detectedFormat: "pptx",
      title,
      markdown,
      assets: extracted,
      warnings: [
        ...(extracted.length
          ? [`${extracted.length} slide image${extracted.length === 1 ? " was" : "s were"} extracted as document assets.`]
          : []),
        ...(omitted
          ? [`${omitted} media file${omitted === 1 ? " was" : "s were"} left out because ${omitted === 1 ? "it is" : "they are"} missing or a type browsers cannot show as an image, such as EMF, WMF or SVG.`]
          : []),
      ],
      statistics: { slides: slidePaths.length, images: extracted.length, tables, charts },
    });
  },
};

/** Collects each referenced media file once, within the converter's asset limits. */
class PresentationAssets {
  readonly omitted = new Set<string>();
  private readonly byPath = new Map<string, ConversionAsset>();
  private readonly usedNames = new Set<string>();
  private totalBytes = 0;

  constructor(
    private readonly archive: Record<string, Uint8Array>,
    private readonly context: ConversionContext,
  ) {}

  add(path: string, altText: string) {
    const existing = this.byPath.get(path);
    if (existing) return existing;
    const bytes = this.archive[path];
    // Only raster types: SVG would be scriptable behind a same-origin blob URL, and browsers cannot show EMF or WMF.
    const mimeType = safeImageMimeTypeFromName(path);
    if (!bytes || !mimeType || !path.startsWith("ppt/media/")) {
      this.omitted.add(path);
      return undefined;
    }
    const { limits } = this.context;
    this.totalBytes += bytes.byteLength;
    if (
      this.byPath.size + 1 > limits.maxAssets ||
      bytes.byteLength > limits.maxAssetBytes ||
      this.totalBytes > limits.maxTotalAssetBytes
    ) {
      throw new ConverterError("resource-limit", "This presentation contains too many or too-large media assets.");
    }
    const asset: ConversionAsset = {
      name: safeAssetFileName(path, this.usedNames),
      mimeType,
      blob: new Blob([copyBytes(bytes)], { type: mimeType }),
      sourceLocation: path,
      altText: altText || "Image extracted from presentation",
    };
    this.byPath.set(path, asset);
    return asset;
  }

  list() {
    return [...this.byPath.values()];
  }
}

/** Slide parts in presentation order, falling back to file-name order. */
function orderedSlidePaths(archive: Record<string, Uint8Array>) {
  const available = Object.keys(archive)
    .filter((path) => /^ppt\/slides\/slide\d+\.xml$/.test(path))
    .sort(numericPathSort);
  if (!archive["ppt/presentation.xml"] || !archive["ppt/_rels/presentation.xml.rels"]) return available;
  const relationships = parseRelationships(readArchiveText(archive, "ppt/_rels/presentation.xml.rels"));
  const ordered = parseSlideOrder(readArchiveText(archive, "ppt/presentation.xml"))
    .map((id) => relationships.get(id))
    .filter((relation): relation is Relationship => Boolean(relation && !relation.external))
    .map((relation) => resolveArchivePath("ppt/presentation.xml", relation.target))
    .filter((path) => available.includes(path));
  const unique = [...new Set(ordered)];
  return unique.length ? unique : available;
}

function slideRelationshipsPath(slidePath: string) {
  const name = slidePath.split("/").pop();
  return `ppt/slides/_rels/${name}.rels`;
}

/** Text-run fallback for slide parts without a shape tree. */
function legacySlide(xml: string): ParsedSlide {
  const paragraphs = xmlTextRuns(xml).map((text) => ({ text, level: 0 }));
  return { title: "", blocks: paragraphs.length ? [{ kind: "text", paragraphs }] : [] };
}

/** Collects the pictures an EPUB shows. Ones that cannot be stored are left out, not fatal. */
class BookImages {
  readonly assets: ConversionAsset[] = [];
  readonly omitted = new Set<string>();
  private readonly byPath = new Map<string, ConversionAsset>();
  private readonly usedNames = new Set<string>();
  private totalBytes = 0;

  constructor(
    private readonly archive: Record<string, Uint8Array>,
    private readonly limits: ConversionContext["limits"],
  ) {}

  /** Markdown for an image in a chapter; empty when the picture was left out. */
  markdown(chapterPath: string, source: string, altText: string) {
    const alt = escapeMarkdownText(altText);
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(source)) {
      if (/^https?:/i.test(source)) return `![${alt}](${source.replace(/[<>()\s]/g, (character) => `%${character.charCodeAt(0).toString(16).padStart(2, "0")}`)})`;
      this.omitted.add(source.slice(0, 200));
      return "";
    }
    const reference = source.split(/[?#]/, 1)[0];
    if (!reference) return "";
    const path = findLinkedPath(this.archive, chapterPath, reference);
    const asset = path ? this.add(path, altText) : undefined;
    if (!asset) {
      this.omitted.add(path ?? reference);
      return "";
    }
    return `![${alt || "Image"}](assets/${asset.name})`;
  }

  private add(path: string, altText: string) {
    const existing = this.byPath.get(path);
    if (existing) return existing;
    const bytes = this.archive[path];
    // Only raster types: SVG would be scriptable behind a same-origin blob URL.
    const mimeType = safeImageMimeTypeFromName(path);
    if (
      !mimeType ||
      this.assets.length >= this.limits.maxAssets ||
      bytes.byteLength > this.limits.maxAssetBytes ||
      this.totalBytes + bytes.byteLength > this.limits.maxTotalAssetBytes
    ) {
      return undefined;
    }
    this.totalBytes += bytes.byteLength;
    const asset: ConversionAsset = {
      name: safeAssetFileName(path, this.usedNames),
      mimeType,
      blob: new Blob([copyBytes(bytes)], { type: mimeType }),
      sourceLocation: path,
      altText: altText || "Image extracted from book",
    };
    this.byPath.set(path, asset);
    this.assets.push(asset);
    return asset;
  }
}

/** The archive path a link in a book points at. Links are URLs, so "Part%201.xhtml" names "Part 1.xhtml". */
function findLinkedPath(archive: Record<string, Uint8Array>, base: string, reference: string) {
  return [safeDecode(reference), reference]
    .map((candidate) => resolveArchivePath(base, candidate))
    .find((candidate) => archive[candidate]);
}

function safeDecode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Covers are often an SVG wrapper around one picture; keep the picture. */
export function unwrapSvgImages(html: string) {
  // Stopping at "<" keeps this linear when many tags are never closed.
  return html.replace(/<(?:svg:)?image\b([^<>]*)>/gi, (match, attributes: string) => {
    const source = /(?:xlink:)?href=(["'])(.*?)\1/i.exec(attributes)?.[2];
    return source ? `<img src="${source.replace(/"/g, "&quot;")}" alt="">` : match;
  });
}

export const epubConverter: LocalConverter = {
  id: "epub",
  label: "EPUB book",
  extensions: ["epub"],
  mimeTypes: ["application/epub+zip"],
  canConvert(file, hints) {
    return matchesFile(file, this.extensions, this.mimeTypes, hints);
  },
  async convert(file, _options, context) {
    assertFileAllowed(file, context);
    const { entries: archive } = await extractBoundedZip(file, officePackageContext(context));
    const container = parseXml(archive, "META-INF/container.xml");
    // A book can list several versions of itself; the first is the default one.
    const opfPath = asArray(container?.container?.rootfiles?.rootfile)
      .map((rootfile) => rootfile["full-path"])
      .find((path) => archive[path]);
    if (!opfPath) throw new ConverterError("invalid", "This EPUB has no readable package manifest.");
    const packageDocument = parseXml(archive, opfPath)?.package;
    const title = asArray(packageDocument?.metadata?.["dc:title"]).map(textOf).join(" ").trim() || titleFromFile(file);
    const manifest = new Map(asArray(packageDocument?.manifest?.item).map((item) => [item.id, item.href]));
    const spine = asArray(packageDocument?.spine?.itemref);
    const budget = createPartBudget(context, "EPUB");
    const images = new BookImages(archive, context.limits);
    const sections: string[] = [];
    let missingChapters = 0;
    for (let index = 0; index < spine.length; index += 1) {
      throwIfAborted(context.signal);
      const href = manifest.get(spine[index].idref);
      const contentPath = href ? findLinkedPath(archive, opfPath, href.split("#", 1)[0]) : undefined;
      if (!contentPath) {
        missingChapters += 1;
        continue;
      }
      context.onProgress({
        stage: "chapters",
        current: index + 1,
        total: spine.length,
        message: `Converting chapter ${index + 1} of ${spine.length}…`,
      });
      if (archive[contentPath].byteLength > context.limits.maxGeneratedHtmlChars) {
        throw new ConverterError("resource-limit", `EPUB chapter “${contentPath}” is too large.`);
      }
      budget.read(archive[contentPath]);
      const markdown = await htmlToMarkdown(unwrapSvgImages(strFromU8(archive[contentPath])), {
        image: (source, altText) => images.markdown(contentPath, source, altText),
      });
      if (markdown) sections.push(budget.write(markdown));
    }
    assertNonEmpty(sections.join(""), "EPUB");
    const markdown = `${markdownHeading(1, title)}\n\n${sections.join("\n\n---\n\n")}\n`;
    assertGeneratedMarkdown(markdown, context, "EPUB");
    return baseResult(file, {
      converterId: this.id,
      detectedFormat: "epub",
      title,
      markdown,
      assets: images.assets,
      warnings: [
        ...(missingChapters
          ? [`${missingChapters} chapter${missingChapters === 1 ? "" : "s"} listed in the book could not be found in the file and ${missingChapters === 1 ? "was" : "were"} left out.`]
          : []),
        ...(images.omitted.size
          ? [`${images.omitted.size} image${images.omitted.size === 1 ? " was" : "s were"} left out because ${images.omitted.size === 1 ? "it is" : "they are"} missing, too large or an unsupported type such as SVG.`]
          : []),
      ],
      statistics: { chapters: sections.length, images: images.assets.length },
    });
  },
};

export const officeConverters = [spreadsheetConverter, presentationConverter, epubConverter];

/** Applies the package file-count cap in place of the general archive cap. */
function officePackageContext(context: ConversionContext): ConversionContext {
  return {
    ...context,
    limits: { ...context.limits, maxArchiveEntries: context.limits.maxOfficePackageEntries },
  };
}

function parseXml(archive: Record<string, Uint8Array>, path: string) {
  const bytes = archive[path];
  if (bytes && bytes.byteLength > MAX_OFFICE_XML_BYTES) {
    throw new ConverterError("resource-limit", `Archive entry “${path}” is too large to parse safely.`);
  }
  return bytes ? parser.parse(strFromU8(bytes)) : null;
}

function readArchiveText(archive: Record<string, Uint8Array>, path: string) {
  const bytes = archive[path];
  if (!bytes || bytes.byteLength > MAX_OFFICE_XML_BYTES) {
    throw new ConverterError("resource-limit", `Archive entry “${path}” is too large to parse safely.`);
  }
  return strFromU8(bytes);
}

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function readSharedStrings(archive: Record<string, Uint8Array>) {
  const strings = parseXml(archive, "xl/sharedStrings.xml")?.sst?.si;
  return asArray(strings).map(richText);
}

/** Text of a string item: plain, or split into formatted runs. Phonetic guides are left out. */
function richText(item: unknown): string {
  if (!item || typeof item !== "object") return textOf(item);
  const { t, r } = item as { t?: unknown; r?: unknown };
  return [...asArray(t), ...asArray(r).map((run) => (run as { t?: unknown })?.t)].map(textOf).join("");
}

/** Text of a parsed element, without its attributes. */
function textOf(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "object") return textOf((value as Record<string, unknown>)["#text"]);
  return String(value);
}

type CellFormat = { sharedStrings: string[]; kinds: NumberKind[]; date1904: boolean };

/** How each cell style displays its numbers, by style index. */
function readCellKinds(archive: Record<string, Uint8Array>): NumberKind[] {
  const styles = parseXml(archive, "xl/styles.xml")?.styleSheet;
  const codes = new Map(asArray(styles?.numFmts?.numFmt).map((format) => [format.numFmtId, format.formatCode]));
  return asArray(styles?.cellXfs?.xf).map((style) => numberFormatKind(Number(style.numFmtId ?? 0), codes.get(style.numFmtId)));
}

function isTrue(value: unknown) {
  return value === "1" || value === "true";
}

function cellValue(cell: Record<string, unknown>, { sharedStrings, kinds, date1904 }: CellFormat) {
  if (cell.t === "inlineStr") return richText(cell.is);
  const raw = textOf(cell.v);
  switch (cell.t) {
    case "s":
      return sharedStrings[Number(raw)] ?? "";
    case "b":
      return raw === "" ? "" : isTrue(raw.trim()) ? "TRUE" : "FALSE";
    case "str":
    case "e":
      return raw;
    case "d":
      return raw.replace(/T00:00(?::00(?:\.0+)?)?Z?$/, "").replace("T", " ");
    default:
      return formatExcelNumber(raw, kinds[Number(cell.s ?? 0)] ?? "number", date1904);
  }
}

function rowToValues(row: Record<string, unknown>, format: CellFormat) {
  const values: string[] = [];
  for (const { cell, column } of cellsInRow(row)) {
    while (values.length < column) values.push("");
    values[column] = cellValue(cell, format);
  }
  return values;
}

/** A row's cells with their columns. A cell without a reference follows the one before it. */
function cellsInRow(row: Record<string, unknown>) {
  let column = -1;
  return asArray(row?.c as Record<string, unknown> | Record<string, unknown>[]).map((cell) => {
    column = cell.r === undefined ? column + 1 : parseCellReference(String(cell.r)).column;
    return { cell, column };
  });
}

/** Refuses a sparse sheet before its rows are padded: one cell in the last column makes a row 16,384 wide. */
function assertTableFits(rows: Record<string, unknown>[], limits: ConversionContext["limits"]) {
  let width = 0;
  for (const row of rows) {
    for (const { column } of cellsInRow(row)) width = Math.max(width, column + 1);
  }
  if (width > limits.maxTableColumns || rows.length * width > limits.maxTableCells) {
    throw new ConverterError("resource-limit", "This worksheet covers too many cells to convert safely.");
  }
}

export function parseCellReference(reference: string) {
  const match = /^([A-Z]{1,3})([1-9][0-9]*)$/.exec(reference);
  if (!match || match[2].length > 7) {
    throw new ConverterError("invalid", `Invalid spreadsheet cell reference: ${reference}`);
  }
  let result = 0;
  for (const character of match[1]) result = result * 26 + character.charCodeAt(0) - 64;
  const row = Number(match[2]);
  if (result < 1 || result > MAX_EXCEL_COLUMN || row < 1 || row > MAX_EXCEL_ROW) {
    throw new ConverterError("invalid", `Spreadsheet cell reference is outside Excel limits: ${reference}`);
  }
  return { column: result - 1, row };
}

function xmlTextRuns(xml: string) {
  return [...xml.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g)]
    .map((match) => decodeXml(match[1]).trim())
    .filter(Boolean);
}

function decodeXml(value: string) {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function numericPathSort(left: string, right: string) {
  return Number(left.match(/\d+/)?.[0]) - Number(right.match(/\d+/)?.[0]);
}

/** Resolves a target against the part that names it. One that starts with "/" counts from the archive's root. */
function resolveArchivePath(base: string, target: string) {
  const folder = target.startsWith("/") ? [] : base.split("/").slice(0, -1);
  const segments = folder.concat(target.split("/"));
  const result: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === ".") continue;
    if (segment === "..") result.pop();
    else result.push(segment);
  }
  return result.join("/");
}
