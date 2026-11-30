import { sanitizeMermaidSvg } from "@/lib/mermaid-security";

/**
 * Mermaid draws arrowheads, class-diagram symbols and ER cardinality as SVG markers, which lines
 * reference with url(#id). sanitizeMermaidSvg removes every url() and must keep doing so, so
 * the markers are drawn here as ordinary shapes first. Colours and stroke widths come from the
 * diagram's own stylesheet, so a copy that is already sanitised is laid out briefly to read them.
 * The result must still be passed through sanitizeMermaidSvg.
 *
 * Anything unsupported or unexpected is left without a marker.
 */

/** 500 statements, two ends each, plus line-number badges and bends. */
export const MAX_DRAWN_MARKERS = 2_000;
const MAX_SHAPES_PER_MARKER = 16;
const MAX_MARKER_DEPTH = 4;
const MAX_VERTICES_PER_LINE = 2_000;
const MAX_GEOMETRY_CHARACTERS = 2_000;
const MAX_STYLE_CHARACTERS = 200;

const SVG_NS = "http://www.w3.org/2000/svg";
const POSITIONS = ["start", "mid", "end"] as const;
type Position = (typeof POSITIONS)[number];
type Point = { x: number; y: number };
/** Directions are in radians; null when the line has no direction there. */
export type Vertex = Point & { incoming: number | null; outgoing: number | null };

const LINE_TAGS = new Set(["path", "line", "polyline", "polygon"]);
const NOT_RENDERED = "defs, marker, symbol, clipPath, mask, pattern";
const MARKER_TAG = "data-marker-definition";
const referenceTag = (position: Position) => `data-marker-${position}`;

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const PATH_DATA = /^[MLHVCSQTAZ\d\s.,e+-]*$/i;
const POINTS = /^[\d\s.,e+-]*$/i;
const TRANSFORM = /^(?:[\s,]*(?:translate|rotate|scale|matrix|skewX|skewY)\([\d\s.,e+-]*\))+\s*$/i;
const PAINT = /^(?:[a-z]+|context-(?:fill|stroke)|#[0-9a-f]{3,8}|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([a-z\d\s.,%/+-]*\))$/i;
const STROKE_WIDTH = /^[\d.]+(?:px)?$/i;
const DASHES = /^(?:none|[\d.,px\s]+)$/i;
const KEYWORD = /^[a-z-]+$/i;

const GEOMETRY: Record<string, Record<string, RegExp>> = {
  path: { d: PATH_DATA },
  polygon: { points: POINTS },
  polyline: { points: POINTS },
  circle: { cx: NUMBER, cy: NUMBER, r: NUMBER },
  ellipse: { cx: NUMBER, cy: NUMBER, rx: NUMBER, ry: NUMBER },
  line: { x1: NUMBER, y1: NUMBER, x2: NUMBER, y2: NUMBER },
  rect: { x: NUMBER, y: NUMBER, width: NUMBER, height: NUMBER, rx: NUMBER, ry: NUMBER },
};

/** Property, allowed values, and the value that does not need writing. */
const PAINT_PROPERTIES: readonly (readonly [string, RegExp, string | null])[] = [
  // Written even when they match the SVG default, so diagram rules for lines cannot apply.
  ["fill", PAINT, null],
  ["stroke", PAINT, null],
  ["stroke-width", STROKE_WIDTH, null],
  ["stroke-dasharray", DASHES, null],
  ["fill-opacity", NUMBER, "1"],
  ["fill-rule", KEYWORD, "nonzero"],
  ["stroke-opacity", NUMBER, "1"],
  ["stroke-linecap", KEYWORD, "butt"],
  ["stroke-linejoin", KEYWORD, "miter"],
  ["stroke-miterlimit", NUMBER, "4"],
  ["opacity", NUMBER, "1"],
];

export function drawMermaidMarkers(svg: string) {
  if (typeof document === "undefined" || !/\bmarker-(?:start|mid|end)\s*=/.test(svg)) return svg;
  let host: HTMLElement | null = null;
  try {
    const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
    if (parsed.documentElement.localName !== "svg" || parsed.querySelector("parsererror")) return svg;
    if (!tagReferences(parsed.documentElement)) return svg;

    // From here on only sanitised markup is used.
    const safe = new DOMParser().parseFromString(
      sanitizeMermaidSvg(new XMLSerializer().serializeToString(parsed.documentElement)),
      "image/svg+xml",
    );
    const root = document.importNode(safe.documentElement, true) as unknown as SVGSVGElement;
    host = document.createElement("div");
    host.setAttribute("aria-hidden", "true");
    // Not hidden with display or visibility: lines would inherit it.
    host.style.cssText = "position:fixed;left:-10000px;top:0;width:1px;height:1px;overflow:hidden;pointer-events:none";
    host.append(root);
    document.body.append(host);
    drawTaggedMarkers(root);
    return new XMLSerializer().serializeToString(root);
  } catch {
    return svg;
  } finally {
    host?.remove();
  }
}

/** Swaps references for plain numbers that survive sanitising. Only ids in this SVG resolve. */
function tagReferences(root: Element) {
  const elements = [root, ...Array.from(root.querySelectorAll("*"))];
  const markers = new Map<string, number>();
  const definitions: Element[] = [];
  for (const element of elements) {
    for (const name of [MARKER_TAG, ...POSITIONS.map(referenceTag)]) element.removeAttribute(name);
    if (element.localName !== "marker" || element.namespaceURI !== SVG_NS) continue;
    const id = element.getAttribute("id");
    if (!id || markers.has(id)) continue;
    markers.set(id, definitions.length);
    definitions.push(element);
  }
  let found = false;
  const used = new Set<number>();
  for (const element of elements) {
    if (!LINE_TAGS.has(element.localName) || element.closest(NOT_RENDERED)) continue;
    for (const position of POSITIONS) {
      const reference = /^\s*url\(\s*(["']?)#([^"'()\\\s]+)\1\s*\)\s*$/.exec(element.getAttribute(`marker-${position}`) ?? "");
      const index = reference ? markers.get(reference[2] ?? "") : undefined;
      if (index === undefined) continue;
      element.setAttribute(referenceTag(position), String(index));
      used.add(index);
      found = true;
    }
  }
  for (const index of used) definitions[index]?.setAttribute(MARKER_TAG, String(index));
  return found;
}

type Definition = { element: Element; shapes: ShapeNode[] };

function drawTaggedMarkers(root: SVGSVGElement) {
  const definitions = new Map<string, Definition | null>();
  for (const element of Array.from(root.querySelectorAll(`marker[${MARKER_TAG}]`))) {
    const index = element.getAttribute(MARKER_TAG) ?? "";
    element.removeAttribute(MARKER_TAG);
    if (!definitions.has(index)) definitions.set(index, { element, shapes: readShapes(element) });
  }

  let drawn = 0;
  const tagged = Array.from(root.querySelectorAll(POSITIONS.map((position) => `[${referenceTag(position)}]`).join(",")));
  const pending: { line: Element; group: Element }[] = [];
  for (const line of tagged) {
    const references = POSITIONS.map((position) => {
      const value = line.getAttribute(referenceTag(position));
      line.removeAttribute(referenceTag(position));
      return [position, value === null ? null : definitions.get(value)] as const;
    });
    if (drawn >= MAX_DRAWN_MARKERS) continue;
    const look = getComputedStyle(line);
    const transform = line.getAttribute("transform");
    if (transform !== null && !usableTransform(transform)) continue;
    if ((line as SVGElement).style?.transform) continue;
    if (look.display === "none" || look.visibility === "hidden" || look.visibility === "collapse") continue;
    const vertices = lineVertices(line);
    if (!vertices) continue;

    const strokeWidth = styleNumber(look, line, "stroke-width", 1);
    const group = document.createElementNS(SVG_NS, "g");
    for (const [position, definition] of references) {
      if (!definition || !definition.shapes.length) continue;
      const targets =
        position === "start" ? vertices.slice(0, 1) : position === "end" ? vertices.slice(-1) : vertices.slice(1, -1);
      for (const vertex of targets) {
        if (drawn >= MAX_DRAWN_MARKERS) break;
        const marker = buildMarker(definition, vertex, position, strokeWidth, look);
        if (!marker) continue;
        group.append(marker);
        drawn += 1;
      }
    }
    if (!group.childNodes.length) continue;
    if (transform !== null) group.setAttribute("transform", transform);
    const opacity = look.getPropertyValue("opacity").trim();
    if (NUMBER.test(opacity) && Number(opacity) !== 1) group.setAttribute("opacity", opacity);
    pending.push({ line, group });
  }
  // Added after all styles are read, so reading never sees a half-drawn diagram.
  for (const { line, group } of pending) line.after(group);
}

function buildMarker(definition: Definition, vertex: Vertex, position: Position, strokeWidth: number | null, lineLook: CSSStyleDeclaration) {
  const { element } = definition;
  const width = attributeNumber(element, "markerWidth", 3);
  const height = attributeNumber(element, "markerHeight", 3);
  if (width === null || height === null || width <= 0 || height <= 0) return null;

  let scale = 1;
  if (element.getAttribute("markerUnits") !== "userSpaceOnUse") {
    if (strokeWidth === null || strokeWidth <= 0) return null;
    scale = strokeWidth;
  }
  const angle = markerAngle(element.getAttribute("orient"), vertex, position);
  const viewBox = readViewBox(element);
  if (angle === null || viewBox === null) return null;
  const aspect = (element.getAttribute("preserveAspectRatio") ?? "xMidYMid meet").trim();
  if (viewBox && !/^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max))(?:\s+(?:meet|slice))?$/.test(aspect)) return null;

  const box = viewBox ?? { x: 0, y: 0, width, height };
  const refX = referenceCoordinate(element.getAttribute("refX"), box.x, box.width, "left", "right");
  const refY = referenceCoordinate(element.getAttribute("refY"), box.y, box.height, "top", "bottom");
  if (refX === null || refY === null) return null;
  const origin = viewBox ? mapToViewport({ x: refX, y: refY }, viewBox, width, height, aspect) : { x: refX, y: refY };

  const outer = document.createElementNS(SVG_NS, "g");
  const steps = [`translate(${format(vertex.x)} ${format(vertex.y)})`];
  if (angle) steps.push(`rotate(${format(angle)})`);
  if (scale !== 1) steps.push(`scale(${format(scale)})`);
  outer.setAttribute("transform", steps.join(" "));

  // A nested <svg> has a marker's own viewport rules (viewBox, aspect ratio, clipping) without
  // needing clip-path="url(...)". The size is repeated as a style so page rules for svg, such as
  // "height: auto" in the exports, cannot resize it.
  const viewport = document.createElementNS(SVG_NS, "svg");
  viewport.setAttribute("x", format(-origin.x));
  viewport.setAttribute("y", format(-origin.y));
  viewport.setAttribute("width", format(width));
  viewport.setAttribute("height", format(height));
  if (viewBox) {
    viewport.setAttribute("viewBox", [viewBox.x, viewBox.y, viewBox.width, viewBox.height].map(format).join(" "));
    if (aspect !== "xMidYMid meet") viewport.setAttribute("preserveAspectRatio", aspect);
  }
  const overflow = (getComputedStyle(element).overflow || element.getAttribute("overflow") || "hidden").trim();
  const visible = overflow === "visible" || overflow === "auto";
  viewport.setAttribute(
    "style",
    `width:${format(width)}px;height:${format(height)}px;max-width:none;overflow:${visible ? "visible" : "hidden"}`,
  );
  for (const shape of definition.shapes) viewport.append(buildShape(shape, lineLook));
  outer.append(viewport);
  return outer;
}

type ShapeNode = { tag: string; attributes: [string, string][]; styles: [string, string][]; children: ShapeNode[] };

function readShapes(marker: Element) {
  let remaining = MAX_SHAPES_PER_MARKER;
  const read = (parent: Element, depth: number): ShapeNode[] => {
    const nodes: ShapeNode[] = [];
    if (depth > MAX_MARKER_DEPTH) return nodes;
    for (const child of Array.from(parent.children)) {
      const geometry = GEOMETRY[child.localName];
      if (child.namespaceURI !== SVG_NS || (!geometry && child.localName !== "g")) continue;
      if (remaining <= 0) break;
      remaining -= 1;
      const look = getComputedStyle(child);
      if (look.display === "none") continue;

      const attributes: [string, string][] = [];
      const transform = child.getAttribute("transform");
      if (transform !== null) {
        if (!usableTransform(transform)) continue;
        attributes.push(["transform", transform]);
      }
      if (!geometry) {
        const opacity = styleValue(look, child, "opacity");
        const styles: [string, string][] = NUMBER.test(opacity) && Number(opacity) !== 1 ? [["opacity", opacity]] : [];
        const children = read(child, depth + 1);
        if (children.length) nodes.push({ tag: "g", attributes, styles, children });
        continue;
      }
      if (look.visibility === "hidden" || look.visibility === "collapse") continue;
      for (const [name, allowed] of Object.entries(geometry)) {
        const value = child.getAttribute(name)?.trim();
        if (value && value.length <= MAX_GEOMETRY_CHARACTERS && allowed.test(value)) attributes.push([name, value]);
      }
      const styles: [string, string][] = [];
      for (const [property, allowed, initial] of PAINT_PROPERTIES) {
        const value = styleValue(look, child, property);
        if (value && value !== initial && allowed.test(value)) styles.push([property, value]);
        // A paint that cannot be copied, such as url(#gradient), must not fall back to solid black.
        else if (value && value !== initial && (property === "fill" || property === "stroke")) styles.push([property, "none"]);
      }
      nodes.push({ tag: child.localName, attributes, styles, children: [] });
    }
    return nodes;
  };
  return read(marker, 0);
}

function buildShape(node: ShapeNode, lineLook: CSSStyleDeclaration): Element {
  const element = document.createElementNS(SVG_NS, node.tag);
  for (const [name, value] of node.attributes) element.setAttribute(name, value);
  const styles = node.styles.map(([property, value]) => {
    const context = /^context-(fill|stroke)$/i.exec(value)?.[1]?.toLowerCase();
    if (!context) return `${property}:${value}`;
    const paint = lineLook.getPropertyValue(context).trim();
    return `${property}:${PAINT.test(paint) ? paint : "none"}`;
  });
  if (styles.length) element.setAttribute("style", styles.join(";"));
  for (const child of node.children) element.append(buildShape(child, lineLook));
  return element;
}

/** Computed value, or the attribute where the environment does not compute SVG properties. */
function styleValue(look: CSSStyleDeclaration, element: Element, property: string) {
  const value = (look.getPropertyValue(property) || element.getAttribute(property) || "").trim();
  if (value.length <= MAX_STYLE_CHARACTERS) return value;
  return property === "fill" || property === "stroke" ? "none" : "";
}

function usableTransform(value: string) {
  return value.length <= MAX_STYLE_CHARACTERS && TRANSFORM.test(value);
}

function styleNumber(look: CSSStyleDeclaration, element: Element, property: string, fallback: number) {
  const value = styleValue(look, element, property).replace(/px$/i, "");
  if (!value) return fallback;
  return NUMBER.test(value) ? Number(value) : null;
}

function attributeNumber(element: Element, name: string, fallback: number) {
  const value = element.getAttribute(name)?.trim().replace(/px$/i, "");
  if (!value) return fallback;
  return NUMBER.test(value) ? Number(value) : null;
}

/** undefined: no viewBox. null: one that cannot be used. */
function readViewBox(element: Element) {
  const value = element.getAttribute("viewBox")?.trim();
  if (!value) return undefined;
  const parts = value.split(/[\s,]+/);
  if (parts.length !== 4 || !parts.every((part) => NUMBER.test(part))) return null;
  const [x, y, width, height] = parts.map(Number) as [number, number, number, number];
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

function referenceCoordinate(value: string | null, start: number, size: number, low: string, high: string) {
  const text = value?.trim().replace(/px$/i, "");
  if (!text) return 0;
  if (text === low) return start;
  if (text === "center") return start + size / 2;
  if (text === high) return start + size;
  if (text.endsWith("%") && NUMBER.test(text.slice(0, -1))) return (Number(text.slice(0, -1)) / 100) * size;
  return NUMBER.test(text) ? Number(text) : null;
}

function mapToViewport(
  point: Point,
  box: { x: number; y: number; width: number; height: number },
  width: number,
  height: number,
  aspect: string,
) {
  let scaleX = width / box.width;
  let scaleY = height / box.height;
  let offsetX = 0;
  let offsetY = 0;
  if (!aspect.startsWith("none")) {
    const scale = /slice$/.test(aspect) ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
    scaleX = scale;
    scaleY = scale;
    const share = (part: string) => (part === "Min" ? 0 : part === "Max" ? 1 : 0.5);
    offsetX = (width - box.width * scale) * share(aspect.slice(1, 4));
    offsetY = (height - box.height * scale) * share(aspect.slice(5, 8));
  }
  return { x: offsetX + (point.x - box.x) * scaleX, y: offsetY + (point.y - box.y) * scaleY };
}

/** Degrees, or null for an orient value that is not supported. */
export function markerAngle(orient: string | null, vertex: Vertex, position: Position) {
  const value = orient?.trim() ?? "";
  if (value === "auto" || value === "auto-start-reverse") {
    const degrees = (vertexDirection(vertex, position) * 180) / Math.PI;
    return value === "auto-start-reverse" && position === "start" ? degrees + 180 : degrees;
  }
  if (!value) return 0;
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+))(deg|rad|grad|turn)?$/i.exec(value);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = (match[2] ?? "deg").toLowerCase();
  if (unit === "rad") return (amount * 180) / Math.PI;
  return unit === "grad" ? amount * 0.9 : unit === "turn" ? amount * 360 : amount;
}

function vertexDirection({ incoming, outgoing }: Vertex, position: Position) {
  if (position === "start") return outgoing ?? incoming ?? 0;
  if (position === "end") return incoming ?? outgoing ?? 0;
  if (incoming === null || outgoing === null) return incoming ?? outgoing ?? 0;
  const x = Math.cos(incoming) + Math.cos(outgoing);
  const y = Math.sin(incoming) + Math.sin(outgoing);
  return Math.hypot(x, y) < 1e-9 ? incoming : Math.atan2(y, x);
}

function lineVertices(line: Element): Vertex[] | null {
  if (line.localName === "line") {
    const [x1, y1, x2, y2] = ["x1", "y1", "x2", "y2"].map((name) => attributeNumber(line, name, 0));
    if (x1 == null || y1 == null || x2 == null || y2 == null) return null;
    return pathVertices(`M${x1} ${y1}L${x2} ${y2}`);
  }
  if (line.localName === "path") return pathVertices(line.getAttribute("d") ?? "");
  const points = (line.getAttribute("points") ?? "").trim();
  if (!points || !POINTS.test(points)) return null;
  return pathVertices(`M${points}${line.localName === "polygon" ? "Z" : ""}`);
}

const ARGUMENTS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** Every vertex of a path with the directions in and out of it, or null if it cannot be read. */
export function pathVertices(d: string): Vertex[] | null {
  const tokens = d.match(/[a-z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi);
  if (!tokens || !PATH_DATA.test(d) || !/^\s*m/i.test(d)) return null;

  const vertices: Vertex[] = [];
  let current: Point = { x: 0, y: 0 };
  let subpath: Point = current;
  let subpathIndex = 0;
  let control: Point | null = null;
  let controlKind = "";
  let command = "";
  let index = 0;

  const addSegment = (start: number | null, finish: number | null, to: Point) => {
    const previous = vertices[vertices.length - 1];
    if (previous && start !== null) previous.outgoing = start;
    vertices.push({ ...to, incoming: finish, outgoing: null });
    current = to;
  };

  while (index < tokens.length) {
    const token = tokens[index] ?? "";
    if (/[a-z]/i.test(token[0] ?? "")) {
      command = token;
      index += 1;
    } else if (!command || /z/i.test(command)) {
      return null;
    }
    const kind = command.toUpperCase();
    const count = ARGUMENTS[kind];
    if (count === undefined) return null;
    const relative = command !== kind;
    const args = tokens.slice(index, index + count).map(Number);
    if (args.length !== count || !args.every(Number.isFinite)) return null;
    // Compact arc flags ("a1 1 0 01 2 2") tokenise differently; leave those lines alone.
    if (kind === "A" && !args.slice(3, 5).every((flag) => flag === 0 || flag === 1)) return null;
    index += count;
    if (vertices.length >= MAX_VERTICES_PER_LINE) return null;

    const from = current;
    const at = (position: number): Point => ({
      x: (args[position] ?? 0) + (relative ? from.x : 0),
      y: (args[position + 1] ?? 0) + (relative ? from.y : 0),
    });
    const reflected = (kinds: string): Point =>
      control && kinds.includes(controlKind) ? { x: 2 * from.x - control.x, y: 2 * from.y - control.y } : from;
    let nextControl: Point | null = null;

    if (kind === "M") {
      const to = at(0);
      current = to;
      subpath = to;
      subpathIndex = vertices.length;
      vertices.push({ ...to, incoming: null, outgoing: null });
      command = relative ? "l" : "L";
    } else if (kind === "Z") {
      const angle = direction(from, subpath);
      addSegment(angle, angle, subpath);
      const first = vertices[subpathIndex];
      const last = vertices[vertices.length - 1];
      if (first && last) {
        const incoming = last.incoming ?? vertices[vertices.length - 2]?.incoming ?? null;
        first.incoming = incoming;
        last.incoming = incoming;
        last.outgoing = first.outgoing;
      }
    } else if (kind === "C" || kind === "S" || kind === "Q" || kind === "T") {
      const cubic = kind === "C" || kind === "S";
      const first = kind === "S" ? reflected("CS") : kind === "T" ? reflected("QT") : at(0);
      const second = kind === "C" ? at(2) : kind === "S" ? at(0) : first;
      const to = kind === "C" ? at(4) : kind === "T" ? at(0) : at(2);
      const route = cubic ? [from, first, second, to] : [from, first, to];
      nextControl = cubic ? second : first;
      addSegment(firstDirection(route), lastDirection(route), to);
    } else if (kind === "A") {
      const to = at(5);
      const tangents = arcDirections(from, to, args[0] ?? 0, args[1] ?? 0, args[2] ?? 0, args[3] === 1, args[4] === 1);
      addSegment(tangents.start, tangents.finish, to);
    } else {
      const to =
        kind === "H"
          ? { x: (args[0] ?? 0) + (relative ? from.x : 0), y: from.y }
          : kind === "V"
            ? { x: from.x, y: (args[0] ?? 0) + (relative ? from.y : 0) }
            : at(0);
      const angle = direction(from, to);
      addSegment(angle, angle, to);
    }
    control = nextControl;
    controlKind = kind;
  }
  if (vertices.length < 2 || !vertices.every((vertex) => Number.isFinite(vertex.x) && Number.isFinite(vertex.y))) return null;

  // Zero-length segments take the direction of their neighbours.
  for (let position = 1; position < vertices.length; position += 1) {
    const vertex = vertices[position]!;
    vertex.incoming ??= vertices[position - 1]!.incoming;
  }
  for (let position = vertices.length - 2; position >= 0; position -= 1) {
    const vertex = vertices[position]!;
    vertex.outgoing ??= vertices[position + 1]!.outgoing;
  }
  return vertices;
}

function direction(from: Point, to: Point) {
  return Math.hypot(to.x - from.x, to.y - from.y) < 1e-9 ? null : Math.atan2(to.y - from.y, to.x - from.x);
}

function firstDirection(route: Point[]) {
  for (const point of route.slice(1)) {
    const angle = direction(route[0]!, point);
    if (angle !== null) return angle;
  }
  return null;
}

function lastDirection(route: Point[]) {
  const end = route[route.length - 1]!;
  for (const point of route.slice(0, -1).reverse()) {
    const angle = direction(point, end);
    if (angle !== null) return angle;
  }
  return null;
}

/** Tangents at both ends of an elliptical arc (SVG 2, appendix B.2.4). */
function arcDirections(from: Point, to: Point, rx: number, ry: number, rotation: number, large: boolean, sweep: boolean) {
  const straight = direction(from, to);
  let radiusX = Math.abs(rx);
  let radiusY = Math.abs(ry);
  if (straight === null || radiusX === 0 || radiusY === 0) return { start: straight, finish: straight };
  const phi = (rotation * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const x = (cos * (from.x - to.x)) / 2 + (sin * (from.y - to.y)) / 2;
  const y = (-sin * (from.x - to.x)) / 2 + (cos * (from.y - to.y)) / 2;
  const excess = (x * x) / (radiusX * radiusX) + (y * y) / (radiusY * radiusY);
  if (excess > 1) {
    radiusX *= Math.sqrt(excess);
    radiusY *= Math.sqrt(excess);
  }
  const denominator = radiusX ** 2 * y ** 2 + radiusY ** 2 * x ** 2;
  const factor =
    (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (radiusX ** 2 * radiusY ** 2 - denominator) / denominator));
  const centerX = (factor * radiusX * y) / radiusY;
  const centerY = (-factor * radiusY * x) / radiusX;
  const tangent = (px: number, py: number) => {
    const theta = Math.atan2((py - centerY) / radiusY, (px - centerX) / radiusX);
    const sign = sweep ? 1 : -1;
    const dx = -radiusX * Math.sin(theta) * sign;
    const dy = radiusY * Math.cos(theta) * sign;
    return Math.atan2(sin * dx + cos * dy, cos * dx - sin * dy);
  };
  return { start: tangent(x, y), finish: tangent(-x, -y) };
}

function format(value: number) {
  return String(Math.round(value * 1000) / 1000 || 0);
}
