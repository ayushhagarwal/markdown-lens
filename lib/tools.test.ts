import { describe, expect, test } from "vitest";
import { editorToolIds, filterTools, parseEditorTool, toolHref, toolStages, tools } from "@/lib/tools";
import { converterLinks } from "@/lib/site";

describe("tool catalog", () => {
  test("ids are unique and every tool belongs to a known stage", () => {
    const ids = tools.map((tool) => tool.id);
    expect(new Set(ids).size).toBe(ids.length);
    const stages = new Set(toolStages.map((stage) => stage.id));
    for (const tool of tools) expect(stages.has(tool.stage)).toBe(true);
  });

  test("every stage has at least one tool", () => {
    for (const stage of toolStages) expect(tools.some((tool) => tool.stage === stage.id)).toBe(true);
  });

  test("every converter page has an import tool that links to it", () => {
    const learnMore = new Set(tools.flatMap((tool) => (tool.kind === "import" ? [tool.learnMore] : [])));
    for (const link of converterLinks) expect(learnMore.has(link.href)).toBe(true);
  });

  test("editor tools link to the editor with a known action", () => {
    for (const tool of tools) {
      if (tool.kind !== "editor") continue;
      expect(editorToolIds).toContain(tool.tool);
      expect(toolHref(tool)).toBe(`/editor?tool=${tool.tool}`);
    }
  });
});

describe("parseEditorTool", () => {
  test("accepts known actions and rejects anything else", () => {
    expect(parseEditorTool("compare")).toBe("compare");
    expect(parseEditorTool("Compare")).toBeNull();
    expect(parseEditorTool("constructor")).toBeNull();
    expect(parseEditorTool("")).toBeNull();
    expect(parseEditorTool(null)).toBeNull();
  });
});

describe("filterTools", () => {
  test("filters by stage", () => {
    const ship = filterTools(tools, { stage: "ship" });
    expect(ship.length).toBeGreaterThan(0);
    expect(ship.every((tool) => tool.stage === "ship")).toBe(true);
    expect(filterTools(tools, { stage: "all" })).toHaveLength(tools.length);
  });

  test("matches every word of the query across name, description and keywords", () => {
    expect(filterTools(tools, { query: "ocr" }).map((tool) => tool.id)).toEqual(["pdf", "image"]);
    expect(filterTools(tools, { query: "  WORD  export " }).map((tool) => tool.id)).toEqual(["export-word"]);
    expect(filterTools(tools, { query: "no such tool" })).toEqual([]);
  });
});
