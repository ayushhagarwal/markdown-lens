import { diffLines } from "@/lib/text-diff";

export type TextChange = { from: number; to: number; insert: string };

/** What the two lines do not share at their start and end, as a change at `offset`. */
function changeWithinLine(before: string, after: string, offset: number): TextChange | null {
  if (before === after) return null;
  const limit = Math.min(before.length, after.length);
  let start = 0;
  while (start < limit && before[start] === after[start]) start += 1;
  let end = 0;
  while (end < limit - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1;
  return { from: offset + start, to: offset + before.length - end, insert: after.slice(start, after.length - end) };
}

/**
 * The edits that turn `before` into `after`, one per changed line, so an editor keeps its cursor
 * and scroll position. Both texts use `\n`.
 */
export function lineChanges(before: string, after: string): TextChange[] {
  if (before === after) return [];
  const changes: TextChange[] = [];
  const add = (from: number, to: number, insert: string) => {
    const end = Math.min(to, before.length);
    if (from < end || insert) changes.push({ from: Math.min(from, before.length), to: end, insert });
  };
  let offset = 0;
  for (const hunk of diffLines(before, after)) {
    const oldLength = hunk.oldLines.reduce((total, line) => total + line.length + 1, 0);
    if (hunk.type === "equal") {
      offset += oldLength;
      continue;
    }
    add(offset, offset + oldLength, hunk.newLines.map((line) => `${line}\n`).join(""));
    offset += oldLength;
  }

  // A removed block followed directly by an added one is an edit of those lines.
  const merged: TextChange[] = [];
  for (const change of changes) {
    const last = merged[merged.length - 1];
    if (last && last.to === change.from) {
      last.to = change.to;
      last.insert += change.insert;
    } else {
      merged.push({ ...change });
    }
  }
  const precise = merged.flatMap((change) => {
    const oldLines = before.slice(change.from, change.to).split("\n");
    const newLines = change.insert.split("\n");
    if (oldLines.length !== newLines.length) return [change];
    let position = change.from;
    return oldLines.flatMap((line, index) => {
      const edit = changeWithinLine(line, newLines[index], position);
      position += line.length + 1;
      return edit ? [edit] : [];
    });
  });
  if (applyChanges(before, precise) === after) return precise;
  // The end of the text (with or without a final line break) did not line up.
  const whole = changeWithinLine(before, after, 0);
  return whole ? [whole] : [];
}

export function applyChanges(text: string, changes: readonly TextChange[]) {
  let result = "";
  let position = 0;
  for (const { from, to, insert } of changes) {
    result += text.slice(position, from) + insert;
    position = to;
  }
  return result + text.slice(position);
}
