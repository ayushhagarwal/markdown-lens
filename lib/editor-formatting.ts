import { EditorSelection, type ChangeSpec, type EditorState, type SelectionRange, type TransactionSpec } from "@codemirror/state";

export type InlineFormat = "bold" | "italic" | "strikethrough" | "code";

const MARKERS: Record<InlineFormat, string> = { bold: "**", italic: "*", strikethrough: "~~", code: "`" };
/** Quote, list, task and heading markers at the start of a line stay outside the formatting. */
const LINE_PREFIX = /^\s*(?:>\s?)*(?:(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?|#{1,6}\s+)?/;
/** Characters that wrap the selection when typed over it. */
const WRAPPING = new Set(["*", "_", "`", "~"]);

type Span = { from: number; to: number };

/** The pieces of `range` to format: one per line, without markers and outer spaces. */
function spansOf(state: EditorState, range: SelectionRange): Span[] {
  if (range.empty) {
    const word = state.wordAt(range.head);
    return [word ? { from: word.from, to: word.to } : { from: range.head, to: range.head }];
  }
  const spans: Span[] = [];
  for (let position = range.from; position <= range.to;) {
    const line = state.doc.lineAt(position);
    const content = line.from + (LINE_PREFIX.exec(line.text)?.[0].length ?? 0);
    let from = Math.max(range.from, Math.min(content, line.to));
    let to = Math.min(range.to, line.to);
    while (from < to && /\s/.test(state.sliceDoc(from, from + 1))) from += 1;
    while (to > from && /\s/.test(state.sliceDoc(to - 1, to))) to -= 1;
    if (to > from) spans.push({ from, to });
    position = line.to + 1;
  }
  return spans;
}

function runBefore(state: EditorState, position: number, char: string) {
  let count = 0;
  while (position - count > 0 && state.sliceDoc(position - count - 1, position - count) === char) count += 1;
  return count;
}

function runAfter(state: EditorState, position: number, char: string) {
  let count = 0;
  while (position + count < state.doc.length && state.sliceDoc(position + count, position + count + 1) === char) count += 1;
  return count;
}

/** The marker around `span` that gives it `format`, and the span inside all of that marker's characters. */
function findMarker(state: EditorState, span: Span, format: InlineFormat): { inner: Span; marker: string } | null {
  const candidates = format === "bold" ? ["**", "__"] : format === "italic" ? ["*", "_"] : [MARKERS[format]];
  for (const marker of candidates) {
    const char = marker[0];
    let { from, to } = span;
    // Markers inside the selection count as well.
    while (to - from > 1 && state.sliceDoc(from, from + 1) === char) from += 1;
    while (to - from > 1 && state.sliceDoc(to - 1, to) === char) to -= 1;
    const run = Math.min(runBefore(state, from, char), runAfter(state, to, char));
    // `*` is italic, `**` bold and `***` both.
    const present = format === "italic" ? run === 1 || run === 3 : format === "code" ? run === 1 : run >= 2;
    if (present) return { inner: { from, to }, marker };
  }
  return null;
}

/** Adds the format to the selection or the word at the cursor, or removes it when it is there already. */
export function toggleInlineFormat(state: EditorState, format: InlineFormat): TransactionSpec {
  const marker = MARKERS[format];
  return {
    ...state.changeByRange((range) => {
      const spans = spansOf(state, range);
      if (!spans.length) return { range };
      const found = spans.map((span) => findMarker(state, span, format));
      const changes: ChangeSpec[] = [];
      if (found.every((item) => item !== null)) {
        for (const { inner, marker: current } of found) {
          changes.push({ from: inner.from - current.length, to: inner.from }, { from: inner.to, to: inner.to + current.length });
        }
      } else {
        spans.forEach((span, index) => {
          if (!found[index]) changes.push({ from: span.from, insert: marker }, { from: span.to, insert: marker });
        });
      }
      const set = state.changes(changes);
      // Inside the markers, so the next keys are formatted and a second press takes it away again.
      const next = range.empty
        ? EditorSelection.cursor(spans[0].from === spans[0].to ? range.head + marker.length : set.mapPos(range.head, range.head === spans[0].to ? -1 : 1))
        : EditorSelection.range(set.mapPos(spans[0].from, 1), set.mapPos(spans[spans.length - 1].to, -1));
      return { changes, range: next };
    }),
    scrollIntoView: true,
    userEvent: "input.format",
  };
}

/** Turns the selection or the word at the cursor into a link, and selects where the address goes. */
export function insertLink(state: EditorState): TransactionSpec {
  const { main } = state.selection;
  const { from, to } = main.empty ? state.wordAt(main.head) ?? main : main;
  const text = state.sliceDoc(from, to);
  const isAddress = /^(?:https?:\/\/|mailto:)\S+$/i.test(text);
  const insert = isAddress ? `[](${text})` : `[${text}](https://)`;
  const urlStart = from + text.length + 3;
  return {
    changes: { from, to, insert },
    selection: isAddress || !text ? { anchor: from + 1 } : { anchor: urlStart, head: urlStart + "https://".length },
    scrollIntoView: true,
    userEvent: "input.format",
  };
}

/** Typing a marker over a selection puts it around the text instead of replacing it. */
export function wrapSelection(state: EditorState, typed: string): TransactionSpec | null {
  if (!WRAPPING.has(typed) || state.readOnly || state.selection.ranges.some((range) => range.empty)) return null;
  return {
    ...state.changeByRange((range) => ({
      changes: [{ from: range.from, insert: typed }, { from: range.to, insert: typed }],
      range: EditorSelection.range(range.anchor + 1, range.head + 1),
    })),
    userEvent: "input.type",
  };
}
