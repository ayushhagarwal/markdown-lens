import { expect, test } from "vitest";
import { isRelativeLink } from "@/lib/relative-link";

test.each(["notes.md", "./notes.md", "../a/b.md#part", "/docs", "?page=2", "folder/a:b.md", ""])("%j is relative", (href) => {
  expect(isRelativeLink(href)).toBe(true);
});

test.each(["#part", "https://example.com", "HTTP://example.com", "//example.com", "mailto:a@example.com", "tel:123", null, undefined])(
  "%j is not relative",
  (href) => {
    expect(isRelativeLink(href)).toBe(false);
  },
);
