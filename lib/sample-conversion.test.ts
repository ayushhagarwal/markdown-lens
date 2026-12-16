import { describe, expect, test } from "vitest";
import { sampleHandbookMarkdown } from "@/lib/sample-conversion";

describe("sample handbook conversion", () => {
  test("shows the exact Markdown the converter writes for the sample page", () => {
    expect(sampleHandbookMarkdown).toBe(
      "# Sample handbook\n\n<!-- Page 1 -->\n\n## Overview\n\nKeep decisions written down so the next person can follow them.\n",
    );
  });
});
