// @vitest-environment node
import { describe, expect, test } from "vitest";
import { DOCUMENT_VERSION_INTERVAL_MS, MAX_DOCUMENT_VERSIONS, nextDocumentVersions, removesMuchText, versionTimeLabel } from "@/lib/document-versions";
import type { DocumentVersion } from "@/lib/workspace/types";

function version(id: string, markdown: string, savedAt: number): DocumentVersion {
  return { id, documentId: "doc", markdown, savedAt };
}

describe("local document versions", () => {
  test("keeps a spaced snapshot and skips an empty or immediate duplicate", () => {
    const first = version("1", "First draft", 0);
    expect(nextDocumentVersions([], version("blank", "  ", 10), 10)).toEqual([]);
    expect(nextDocumentVersions([first], version("same", "First draft", 10), 10)).toEqual([first]);
    expect(nextDocumentVersions([first], version("soon", "Second draft", DOCUMENT_VERSION_INTERVAL_MS - 1), DOCUMENT_VERSION_INTERVAL_MS - 1)).toEqual([first]);
    expect(nextDocumentVersions([first], version("later", "Second draft", DOCUMENT_VERSION_INTERVAL_MS), DOCUMENT_VERSION_INTERVAL_MS)).toEqual([
      version("later", "Second draft", DOCUMENT_VERSION_INTERVAL_MS),
      first,
    ]);
  });

  test("reaches back for months without keeping every edit", () => {
    const now = Date.parse("2026-09-23T12:00:00Z");
    // An edit every two minutes for 30 hours, then one a day for two months.
    let versions: readonly DocumentVersion[] = [];
    const add = (savedAt: number) => {
      versions = nextDocumentVersions(versions, version(`v${savedAt}`, `text ${savedAt}`, savedAt), savedAt);
    };
    for (let day = 60; day >= 2; day -= 1) add(now - day * 24 * 60 * 60_000);
    for (let minute = 30 * 60; minute >= 0; minute -= 2) add(now - minute * 60_000);
    expect(versions.length).toBeLessThanOrEqual(MAX_DOCUMENT_VERSIONS);
    expect(now - versions[versions.length - 1].savedAt).toBeGreaterThan(50 * 24 * 60 * 60_000);
    expect(versions.filter((item) => now - item.savedAt < 60 * 60_000)).toHaveLength(30);
  });

  test("notices edits that remove much of the text", () => {
    expect(removesMuchText("x".repeat(1_000), "")).toBe(true);
    expect(removesMuchText("x".repeat(1_000), "x".repeat(900))).toBe(false);
    expect(removesMuchText("short", "")).toBe(false);
  });

  test("labels snapshots so that no two on one day look the same", () => {
    const now = new Date(2026, 8, 23, 12, 0).getTime();
    expect(versionTimeLabel(now - 30_000, now)).toBe("Just now");
    expect(versionTimeLabel(now - 2 * 60_000, now)).toBe("2 minutes ago");
    expect(versionTimeLabel(new Date(2026, 8, 23, 9, 5).getTime(), now)).toMatch(/^Today, .*9:05/);
    expect(versionTimeLabel(new Date(2026, 8, 22, 9, 5).getTime(), now)).toMatch(/^Yesterday, .*9:05/);
    expect(versionTimeLabel(new Date(2026, 8, 20, 9, 5).getTime(), now)).toMatch(/20.*9:05/);
    expect(versionTimeLabel(new Date(2025, 8, 20, 9, 5).getTime(), now)).toContain("2025");
  });
});
