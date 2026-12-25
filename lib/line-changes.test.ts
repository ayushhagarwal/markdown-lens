// @vitest-environment node
import { describe, expect, test } from "vitest";
import { applyChanges, lineChanges } from "@/lib/line-changes";

describe("lineChanges", () => {
  test.each([
    ["a\nb\nc\n", "a\nB\nc\n"],
    ["one\n\n\n\ntwo", "one\n\ntwo\n"],
    ["* a\n* b\ntext\n* c", "- a\n- b\ntext\n- c\n"],
    ["a\n   ", "a\n"],
    ["", "new\n"],
    ["old\n", ""],
    ["#A\ntext\n", "# A\n\ntext\n"],
    ["a\nb", "b"],
  ])("turns %j into %j", (before, after) => {
    expect(applyChanges(before, lineChanges(before, after))).toBe(after);
  });

  test("leaves the lines between two changes alone", () => {
    const middle = Array.from({ length: 50 }, (_, index) => `line ${index}`).join("\n");
    const changes = lineChanges(`* first\n${middle}\n* last\n`, `- first\n${middle}\n- last\n`);
    expect(changes).toEqual([
      { from: 0, to: 1, insert: "-" },
      { from: 9 + middle.length, to: 10 + middle.length, insert: "-" },
    ]);
  });
});
