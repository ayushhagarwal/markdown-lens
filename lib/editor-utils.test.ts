import { describe, expect, test } from "vitest";
import {
  getDocumentHeadings,
  getDocumentStats,
  getDocumentTitle,
  getUniqueAssetFileName,
  toFileName,
} from "@/lib/editor-utils";

describe("editor utilities", () => {
  test("derives titles, filenames, and reading statistics", () => {
    const markdown = "# Release Notes\n\nOne two three.";
    expect(getDocumentTitle(markdown)).toBe("Release Notes");
    expect(toFileName(getDocumentTitle(markdown))).toBe("release-notes");
    expect(getDocumentStats(markdown)).toMatchObject({ words: 6, characters: markdown.length, minutes: 1 });
    expect(getDocumentStats("")).toMatchObject({ words: 0, minutes: 0 });
  });

  test("creates safe, deterministic, case-insensitive unique asset filenames", () => {
    const usedNames = new Set<string>();
    expect(getUniqueAssetFileName("uploads/photo.png", usedNames)).toBe("photo.png");
    expect(getUniqueAssetFileName("photo.png", usedNames)).toBe("photo-2.png");
    expect(getUniqueAssetFileName("PHOTO.PNG", usedNames)).toBe("PHOTO-3.PNG");
    expect(getUniqueAssetFileName("../unsafe folder/report?.pdf", usedNames)).toBe("report-.pdf");
  });

  test("creates duplicate-safe GitHub-compatible heading anchors", () => {
    const headings = getDocumentHeadings("# Intro\n## Details\n## Details");
    expect(headings.map((heading) => heading.id)).toEqual(["intro", "details", "details-1"]);
    expect(headings.map((heading) => heading.line)).toEqual([1, 2, 3]);
  });

  test("matches rendered Markdown heading semantics", () => {
    const markdown = [
      "Title with *emphasis*",
      "=====================",
      "",
      "> ## Nested [link](https://example.com)",
      "",
      "```md",
      "# Not a heading",
      "```",
      "",
      "Repeated",
      "--------",
      "",
      "Repeated",
      "--------",
    ].join("\n");

    expect(getDocumentHeadings(markdown)).toEqual([
      { level: 1, text: "Title with emphasis", id: "title-with-emphasis", line: 1 },
      { level: 2, text: "Nested link", id: "nested-link", line: 4 },
      { level: 2, text: "Repeated", id: "repeated", line: 10 },
      { level: 2, text: "Repeated", id: "repeated-1", line: 13 },
    ]);
    expect(getDocumentTitle(markdown)).toBe("Title with emphasis");
  });
});
