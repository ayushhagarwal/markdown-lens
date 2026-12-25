// @vitest-environment node
import { describe, expect, test } from "vitest";
import { filterCommands } from "@/lib/command-search";

const commands = [
  { label: "Open or convert", keywords: "import upload pdf word docx" },
  { label: "Export PDF", keywords: "print save" },
  { label: "New document" },
];

describe("command search", () => {
  test("returns every command for an empty query", () => {
    expect(filterCommands(commands, "  ")).toHaveLength(3);
  });

  test("matches keywords as well as labels, ignoring case", () => {
    expect(filterCommands(commands, "PDF").map((command) => command.label)).toEqual(["Open or convert", "Export PDF"]);
    expect(filterCommands(commands, "docx").map((command) => command.label)).toEqual(["Open or convert"]);
  });

  test("requires every query word to match", () => {
    expect(filterCommands(commands, "pdf print").map((command) => command.label)).toEqual(["Export PDF"]);
    expect(filterCommands(commands, "new pdf")).toEqual([]);
  });
});
