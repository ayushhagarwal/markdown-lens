import { XMLParser } from "fast-xml-parser";

/**
 * Order-preserving reader for PresentationML parts. Slides are walked in shape-tree
 * order so text, tables, charts and pictures come out where they sit on the slide.
 */

type XmlNode = Record<string, unknown>;

export type SlideBlock =
  | { kind: "text"; paragraphs: { text: string; level: number }[] }
  | { kind: "table"; rows: string[][] }
  | { kind: "chart"; relationshipId: string }
  | { kind: "image"; relationshipId: string; altText: string };

export type ParsedSlide = { title: string; blocks: SlideBlock[] };

export type ParsedChart = { title: string; type: string; rows: string[][] };

export type Relationship = { type: string; target: string; external: boolean };

const orderedParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "",
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  // Also what turns on numeric references such as &#252;.
  htmlEntities: true,
});

/** Placeholders that repeat on every slide and carry no slide content. */
const CHROME_PLACEHOLDERS = new Set(["sldNum", "dt", "ftr", "hdr", "sldImg"]);
const TITLE_PLACEHOLDERS = new Set(["title", "ctrTitle"]);

function parseOrderedXml(xml: string): XmlNode[] {
  return orderedParser.parse(xml) as XmlNode[];
}

/** Parses a slide; returns null when the part has no shape tree to walk. */
export function parseSlide(xml: string): ParsedSlide | null {
  const tree = findFirst(parseOrderedXml(xml), "spTree");
  if (!tree) return null;
  const slide: ParsedSlide = { title: "", blocks: [] };
  walkShapes(childrenOf(tree), slide);
  return slide;
}

/** Text of a notes page body, without slide-number and header/footer placeholders. */
export function parseNotes(xml: string) {
  const tree = findFirst(parseOrderedXml(xml), "spTree");
  if (!tree) return [];
  const slide: ParsedSlide = { title: "", blocks: [] };
  walkShapes(childrenOf(tree), slide);
  return [slide.title, ...slide.blocks.flatMap((block) =>
    block.kind === "text" ? block.paragraphs.map((paragraph) => paragraph.text) : [],
  )].filter(Boolean);
}

export function parseRelationships(xml: string) {
  const relationships = new Map<string, Relationship>();
  for (const node of findAll(parseOrderedXml(xml), "Relationship")) {
    const attributes = attributesOf(node);
    if (!attributes.Id || !attributes.Target) continue;
    relationships.set(attributes.Id, {
      type: attributes.Type ?? "",
      target: attributes.Target,
      external: attributes.TargetMode === "External",
    });
  }
  return relationships;
}

/** Relationship ids of the slides in presentation order. */
export function parseSlideOrder(xml: string) {
  return findAll(parseOrderedXml(xml), "sldId")
    .map((node) => namespacedAttribute(node, "id"))
    .filter((id): id is string => Boolean(id));
}

export function parseChart(xml: string): ParsedChart | null {
  const document = parseOrderedXml(xml);
  const plotArea = findFirst(document, "plotArea");
  if (!plotArea) return null;
  const chart = findFirst(document, "chart");
  const titleNode = chart ? childrenOf(chart).find((node) => localName(tagOf(node)) === "title") : undefined;
  const title = titleNode ? textRuns([titleNode]).join("").trim() : "";
  const plot = childrenOf(plotArea).find((node) => /Chart$/.test(localName(tagOf(node))));
  const type = plot ? chartTypeLabel(localName(tagOf(plot))) : "Chart";

  const series = findAll(childrenOf(plotArea), "ser").map((node, index) => {
    const children = childrenOf(node);
    const nameNode = children.find((child) => localName(tagOf(child)) === "tx");
    const name = nameNode ? cachedValues(nameNode).map(([, value]) => value).join(" ").trim() : "";
    const categoryNode = children.find((child) => ["cat", "xVal"].includes(localName(tagOf(child))));
    const valueNode = children.find((child) => ["val", "yVal"].includes(localName(tagOf(child))));
    return {
      name: name || `Series ${index + 1}`,
      categories: categoryNode ? new Map(cachedValues(categoryNode)) : new Map<number, string>(),
      values: valueNode ? new Map(cachedValues(valueNode)) : new Map<number, string>(),
    };
  });
  if (series.length === 0) return null;

  const indexes = [
    ...new Set(series.flatMap((entry) => [...entry.categories.keys(), ...entry.values.keys()])),
  ].sort((left, right) => left - right);
  const categoryFor = (index: number) =>
    series.find((entry) => entry.categories.has(index))?.categories.get(index) ?? String(index + 1);
  const rows = [
    ["Category", ...series.map((entry) => entry.name)],
    ...indexes.map((index) => [categoryFor(index), ...series.map((entry) => entry.values.get(index) ?? "")]),
  ];
  return { title, type, rows };
}

function walkShapes(nodes: XmlNode[], slide: ParsedSlide) {
  for (const node of nodes) {
    const children = childrenOf(node);
    switch (localName(tagOf(node))) {
      case "sp":
        readTextShape(node, slide);
        break;
      case "grpSp":
        walkShapes(children, slide);
        break;
      case "AlternateContent": {
        const branch =
          children.find((child) => localName(tagOf(child)) === "Choice") ??
          children.find((child) => localName(tagOf(child)) === "Fallback");
        if (branch) walkShapes(childrenOf(branch), slide);
        break;
      }
      case "graphicFrame":
        readGraphicFrame(node, slide);
        break;
      case "pic":
        readPicture(node, slide);
        break;
    }
  }
}

function readTextShape(node: XmlNode, slide: ParsedSlide) {
  const placeholder = findFirst([node], "ph");
  const placeholderType = placeholder ? attributesOf(placeholder).type ?? "" : "";
  if (CHROME_PLACEHOLDERS.has(placeholderType)) return;
  const body = findFirst([node], "txBody");
  if (!body) return;
  const paragraphs = paragraphsOf(body);
  if (paragraphs.length === 0) return;
  if (TITLE_PLACEHOLDERS.has(placeholderType) && !slide.title) {
    slide.title = paragraphs.map((paragraph) => paragraph.text).join(" ");
    return;
  }
  slide.blocks.push({ kind: "text", paragraphs });
}

function readGraphicFrame(node: XmlNode, slide: ParsedSlide) {
  const table = findFirst([node], "tbl");
  if (table) {
    const rows = childrenOf(table)
      .filter((row) => localName(tagOf(row)) === "tr")
      .map((row) =>
        childrenOf(row)
          .filter((cell) => localName(tagOf(cell)) === "tc")
          .map((cell) => {
            const attributes = attributesOf(cell);
            // Cells covered by a merge repeat nothing; keep the grid shape but leave them blank.
            if (attributes.hMerge === "1" || attributes.vMerge === "1") return "";
            const body = findFirst([cell], "txBody");
            return body ? paragraphsOf(body).map((paragraph) => paragraph.text).join("\n") : "";
          }),
      )
      .filter((row) => row.length > 0);
    if (rows.length) slide.blocks.push({ kind: "table", rows });
    return;
  }
  const chart = findAll([node], "chart").find((candidate) => namespacedAttribute(candidate, "id"));
  const relationshipId = chart ? namespacedAttribute(chart, "id") : undefined;
  if (relationshipId) slide.blocks.push({ kind: "chart", relationshipId });
}

function readPicture(node: XmlNode, slide: ParsedSlide) {
  const blip = findFirst([node], "blip");
  const relationshipId = blip ? namespacedAttribute(blip, "embed") : undefined;
  if (!relationshipId) return;
  const properties = findFirst([node], "cNvPr");
  const attributes = properties ? attributesOf(properties) : {};
  const altText = (attributes.descr || attributes.title || "").replace(/\s+/g, " ").trim();
  slide.blocks.push({ kind: "image", relationshipId, altText });
}

function paragraphsOf(body: XmlNode) {
  return childrenOf(body)
    .filter((node) => localName(tagOf(node)) === "p")
    .map((paragraph) => {
      const properties = childrenOf(paragraph).find((node) => localName(tagOf(node)) === "pPr");
      const level = Number(properties ? attributesOf(properties).lvl : 0) || 0;
      return { text: textRuns([paragraph]).join("").replace(/\s+/g, " ").trim(), level: Math.min(level, 8) };
    })
    .filter((paragraph) => paragraph.text);
}

/** Text under `t` elements, with line breaks as spaces. */
function textRuns(nodes: XmlNode[]): string[] {
  const result: string[] = [];
  for (const node of nodes) {
    const tag = tagOf(node);
    const name = localName(tag);
    if (name === "t") result.push(textContent(childrenOf(node)));
    else if (name === "br") result.push(" ");
    else if (tag !== "#text") result.push(...textRuns(childrenOf(node)));
  }
  return result;
}

/** `[index, value]` pairs from a chart reference's cached points or literal values. */
function cachedValues(node: XmlNode): [number, string][] {
  const points = findAll([node], "pt");
  if (points.length) {
    return points.map((point, position) => {
      const index = Number(attributesOf(point).idx);
      const value = findFirst(childrenOf(point), "v");
      return [Number.isInteger(index) ? index : position, value ? textContent(childrenOf(value)).trim() : ""];
    });
  }
  const literal = findFirst([node], "v");
  if (literal) return [[0, textContent(childrenOf(literal)).trim()]];
  const rich = textRuns([node]).join("").trim();
  return rich ? [[0, rich]] : [];
}

function chartTypeLabel(tag: string) {
  const base = tag.replace(/Chart$/, "").replace(/3D$/, "");
  const names: Record<string, string> = {
    bar: "Bar chart",
    line: "Line chart",
    pie: "Pie chart",
    doughnut: "Doughnut chart",
    area: "Area chart",
    scatter: "Scatter chart",
    radar: "Radar chart",
    bubble: "Bubble chart",
    stock: "Stock chart",
    surface: "Surface chart",
    ofPie: "Pie chart",
  };
  return names[base] ?? "Chart";
}

function textContent(nodes: XmlNode[]) {
  return nodes.map((node) => (typeof node["#text"] === "string" ? node["#text"] : "")).join("");
}

function tagOf(node: XmlNode) {
  return Object.keys(node).find((key) => key !== ":@") ?? "";
}

function localName(tag: string) {
  const separator = tag.indexOf(":");
  return separator >= 0 ? tag.slice(separator + 1) : tag;
}

function childrenOf(node: XmlNode): XmlNode[] {
  const value = node[tagOf(node)];
  return Array.isArray(value) ? (value as XmlNode[]) : [];
}

function attributesOf(node: XmlNode): Record<string, string> {
  return (node[":@"] as Record<string, string> | undefined) ?? {};
}

/** A prefixed attribute such as `r:id`, distinct from an unprefixed `id` on the same element. */
function namespacedAttribute(node: XmlNode, local: string) {
  const attributes = attributesOf(node);
  const key = Object.keys(attributes).find((name) => name.includes(":") && localName(name) === local);
  return key ? attributes[key] : undefined;
}

function findFirst(nodes: XmlNode[], local: string): XmlNode | undefined {
  for (const node of nodes) {
    if (localName(tagOf(node)) === local) return node;
    const nested = findFirst(childrenOf(node), local);
    if (nested) return nested;
  }
  return undefined;
}

function findAll(nodes: XmlNode[], local: string, result: XmlNode[] = []) {
  for (const node of nodes) {
    if (localName(tagOf(node)) === local) result.push(node);
    else findAll(childrenOf(node), local, result);
  }
  return result;
}
