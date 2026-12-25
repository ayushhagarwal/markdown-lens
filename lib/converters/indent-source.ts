import { ConverterError } from "@/lib/converters/error";

/**
 * Re-indent JSON and XML by moving whitespace only. Parsing and writing the data again would
 * change it: long numbers lose digits, and XML loses comments and the order of its elements.
 * Both expect text that has already been checked as valid.
 */

const INDENT = "  ";

export function indentJson(text: string, maxLength: number) {
  const output = createOutput(maxLength);
  let depth = 0;
  let index = 0;
  const skipSpace = () => {
    while (/\s/.test(text[index] ?? "")) index += 1;
  };
  for (skipSpace(); index < text.length; skipSpace()) {
    const character = text[index];
    if (character === "{" || character === "[") {
      index += 1;
      skipSpace();
      if (text[index] === "}" || text[index] === "]") {
        output.write(character + text[index]);
        index += 1;
      } else {
        depth += 1;
        output.write(character);
        output.newLine(depth);
      }
    } else if (character === "}" || character === "]") {
      depth -= 1;
      output.newLine(depth);
      output.write(character);
      index += 1;
    } else if (character === ",") {
      output.write(character);
      output.newLine(depth);
      index += 1;
    } else if (character === ":") {
      output.write(": ");
      index += 1;
    } else if (character === '"') {
      const start = index;
      for (index += 1; index < text.length && text[index] !== '"'; index += 1) {
        if (text[index] === "\\") index += 1;
      }
      index += 1;
      // Shows "\u00fc" as "ü".
      output.write(JSON.stringify(JSON.parse(text.slice(start, index))));
    } else {
      const start = index;
      while (index < text.length && !/[\s,:[\]{}]/.test(text[index])) index += 1;
      output.write(text.slice(start, index));
    }
  }
  return output.text();
}

type XmlPart = { kind: "open" | "close" | "text" | "other"; source: string };

export function indentXml(text: string, maxLength: number) {
  const parts = xmlParts(text);
  const literal = literalElements(parts);
  const output = createOutput(maxLength);
  let depth = 0;
  /** How many open elements are being copied as they are, spaces included. */
  let copying = 0;
  let first = true;
  parts.forEach((part, index) => {
    if (copying) {
      output.write(part.source);
      if (part.kind === "open") copying += 1;
      if (part.kind === "close") copying -= 1;
      return;
    }
    // Between elements, only whitespace is left here.
    if (part.kind === "text") return;
    if (part.kind === "close") depth -= 1;
    if (!first) output.newLine(depth);
    first = false;
    output.write(part.source);
    if (part.kind !== "open") return;
    if (literal.has(index)) copying = 1;
    else depth += 1;
  });
  return output.text();
}

/** Elements whose spaces matter: those that hold text, or nothing but spaces, or ask to be kept. */
function literalElements(parts: XmlPart[]) {
  const literal = new Set<number>();
  const open: { index: number; hasChildren: boolean }[] = [];
  parts.forEach((part, index) => {
    const parent = open.at(-1);
    if (part.kind === "close") {
      open.pop();
      if (parent && !parent.hasChildren) literal.add(parent.index);
      return;
    }
    const isText = part.kind === "text" || part.source.startsWith("<![CDATA[");
    if (parent) {
      if (!isText) parent.hasChildren = true;
      else if (part.source.trim()) literal.add(parent.index);
    }
    if (part.kind === "open") {
      open.push({ index, hasChildren: false });
      if (/\sxml:space\s*=\s*["']preserve["']/.test(part.source)) literal.add(index);
    }
  });
  return literal;
}

/** Splits XML into tags, text and everything else, reading it once from start to end. */
function xmlParts(text: string) {
  const parts: XmlPart[] = [];
  let index = 0;
  const until = (end: string, from = index) => {
    const found = text.indexOf(end, from);
    return found < 0 ? text.length : found + end.length;
  };
  while (index < text.length) {
    const start = index;
    let kind: XmlPart["kind"] = "other";
    if (text[index] !== "<") {
      index = text.indexOf("<", index);
      if (index < 0) index = text.length;
      kind = "text";
    } else if (text.startsWith("<!--", index)) index = until("-->", index + 4);
    else if (text.startsWith("<![CDATA[", index)) index = until("]]>");
    else if (text.startsWith("<?", index)) index = until("?>");
    else if (text.startsWith("<!", index)) index = doctypeEnd(text, index);
    else {
      index = tagEnd(text, index);
      kind = text[start + 1] === "/" ? "close" : text[index - 2] === "/" ? "other" : "open";
    }
    parts.push({ kind, source: text.slice(start, index) });
  }
  return parts;
}

/** The end of a tag; an attribute may hold ">". */
function tagEnd(text: string, start: number) {
  let quote = "";
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (quote) {
      if (character === quote) quote = "";
    } else if (character === '"' || character === "'") quote = character;
    else if (character === ">") return index + 1;
  }
  return text.length;
}

/** The end of a DOCTYPE, which may hold declarations in [ ]. */
function doctypeEnd(text: string, start: number) {
  let depth = 0;
  for (let index = start; index < text.length; index += 1) {
    if (text.startsWith("<!--", index)) {
      const end = text.indexOf("-->", index + 4);
      if (end < 0) return text.length;
      index = end + 2;
    } else if (text[index] === "<") depth += 1;
    else if (text[index] === '"' || text[index] === "'") {
      const end = text.indexOf(text[index], index + 1);
      if (end < 0) return text.length;
      index = end;
    } else if (text[index] === ">") {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return text.length;
}

/** Collects the result, and stops when deep nesting would make the indentation enormous. */
function createOutput(maxLength: number) {
  const pieces: string[] = [];
  let length = 0;
  const reserve = (size: number) => {
    length += size;
    if (length > maxLength) {
      throw new ConverterError("resource-limit", "This file would generate more Markdown than can be opened safely.");
    }
  };
  return {
    write(piece: string) {
      reserve(piece.length);
      pieces.push(piece);
    },
    newLine(depth: number) {
      reserve(1 + depth * INDENT.length);
      pieces.push(`\n${INDENT.repeat(depth)}`);
    },
    text: () => pieces.join(""),
  };
}
