import { File as NodeFile } from "node:buffer";
import { strToU8, zipSync } from "fflate";
import { expect, test } from "vitest";
import { convertLocalFile, describeSkippedFiles } from "@/lib/converters/registry";
import { DEFAULT_CONVERSION_LIMITS } from "@/lib/converters/types";

const archive = (entries: Record<string, Uint8Array>) =>
  new NodeFile([zipSync(entries, { level: 0 })], "bundle.zip", { type: "application/zip" }) as unknown as File;

test("says which files of a ZIP were not converted", async () => {
  const result = await convertLocalFile(archive({
    "notes.md": strToU8("# Notes"),
    "broken.json": strToU8("{"),
    "old.doc": strToU8("doc"),
    "inner.zip": strToU8("zip"),
    "pic.xyz": strToU8("xyz"),
    ".DS_Store": strToU8("finder"),
    "docs/Thumbs.db": strToU8("windows"),
  }));
  expect(result.children?.map((child) => child.source.name)).toEqual(["notes.md"]);
  expect(result.skipped).toEqual([
    { path: "broken.json", message: expect.stringMatching(/JSON/) },
    { path: "old.doc", message: "It is not a supported format." },
    { path: "inner.zip", message: "It is a ZIP inside a ZIP." },
    { path: "pic.xyz", message: "It is not a supported format." },
  ]);
  expect(describeSkippedFiles("bundle.zip", result.skipped)).toBe(
    "4 files in “bundle.zip” were not opened: “broken.json”, “old.doc”, “inner.zip” and 1 more.",
  );
  expect(describeSkippedFiles("bundle.zip", result.skipped?.slice(1, 2))).toBe(
    "“old.doc” in “bundle.zip” was not opened. It is not a supported format.",
  );
  expect(describeSkippedFiles("bundle.zip", [])).toBe("");
});

test("limits each file in a ZIP, not all of them together", async () => {
  const half = strToU8("a".repeat(DEFAULT_CONVERSION_LIMITS.maxGeneratedMarkdownChars * 0.6));
  const result = await convertLocalFile(archive({ "one.md": half, "two.md": half }));
  expect(result.children).toHaveLength(2);
  expect(result.skipped).toEqual([]);
});
