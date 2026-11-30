import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sanitizePreviewHtml } from "@/lib/editor-utils";
import { clonePreview } from "@/lib/export/diagram-styles";
import { prepareExportClone } from "@/lib/export/preview-clone";

const SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg"><style>',
  ".node { fill: rgb(236, 236, 255); stroke: rgb(147, 112, 219); }",
  ".bad { fill: url(https://attacker.invalid/a.svg#x); }",
  '</style><rect class="node"></rect><rect class="bad"></rect><text class="label">Order placed</text>',
  "<script>alert(1)</script></svg>",
].join("");

function mount() {
  const preview = document.createElement("div");
  preview.innerHTML = `<div role="img" aria-label="Mermaid diagram" style="background-color: rgb(255, 255, 255)" class="panel">${SVG}</div><svg class="icon"><rect class="node"></rect></svg>`;
  document.body.append(preview);
  return preview;
}

/** jsdom does not apply stylesheet rules to SVG paint properties, so supply what a browser computes. */
const COMPUTED: Record<string, Record<string, string>> = {
  node: { fill: "rgb(236, 236, 255)", stroke: "rgb(147, 112, 219)" },
  bad: { fill: 'url("https://attacker.invalid/a.svg#x")', stroke: "rgb(1, 2, 3)" },
  panel: { "background-color": "rgb(255, 255, 255)" },
};

describe("clonePreview", () => {
  beforeEach(() => {
    vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
      const values = COMPUTED[element.getAttribute("class") ?? ""] ?? {};
      return { backgroundColor: values["background-color"] ?? "", getPropertyValue: (name: string) => values[name] ?? "" } as unknown as CSSStyleDeclaration;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it.each([
    ["print and rich text", (preview: HTMLElement) => prepareExportClone(preview)],
    ["HTML", (preview: HTMLElement) => clonePreview(preview)],
  ])("keeps diagram colours and labels after the export sanitiser removes <style> (%s)", (_name, clone) => {
    const result = document.createElement("div");
    result.innerHTML = sanitizePreviewHtml(clone(mount()));
    expect(result.querySelectorAll("style, script")).toHaveLength(0);
    const node = result.querySelector("[role='img'] .node");
    expect(node?.getAttribute("fill")).toBe("rgb(236, 236, 255)");
    expect(node?.getAttribute("stroke")).toBe("rgb(147, 112, 219)");
    expect(result.querySelector("[role='img'] text")?.textContent).toBe("Order placed");
  });

  it("never copies a value that references a resource", () => {
    const html = sanitizePreviewHtml(clonePreview(mount()));
    expect(html).not.toMatch(/url\s*\(/i);
    expect(html).not.toContain("attacker.invalid");
  });

  it("leaves other SVGs, the live preview and detached previews alone", () => {
    const preview = mount();
    const before = preview.innerHTML;
    const clone = clonePreview(preview);
    expect(clone.querySelector(".icon .node")?.hasAttribute("fill")).toBe(false);
    expect(preview.innerHTML).toBe(before);
    preview.remove();
    expect(clonePreview(preview).innerHTML).toBe(before);
  });
});
