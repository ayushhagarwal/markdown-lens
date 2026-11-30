import { describe, expect, it } from "vitest";
import { pickVisiblePreview } from "@/lib/export/visible-preview";

function preview(visible: boolean) {
  const element = document.createElement("div");
  element.getClientRects = () => (visible ? [new DOMRect(0, 0, 10, 10)] : []) as unknown as DOMRectList;
  return element;
}

describe("pickVisiblePreview", () => {
  it("uses the preview on screen, whichever layout it belongs to", () => {
    const shown = preview(true);
    expect(pickVisiblePreview(shown, preview(false))).toBe(shown);
    expect(pickVisiblePreview(preview(false), shown)).toBe(shown);
  });

  it("falls back to a mounted preview and then to null", () => {
    const hidden = preview(false);
    expect(pickVisiblePreview(hidden, null)).toBe(hidden);
    expect(pickVisiblePreview(null, null)).toBeNull();
  });
});
