import mermaid from "mermaid";
import { describe, expect, it, vi } from "vitest";
import { mermaidConfig } from "@/lib/mermaid-config";
import { preloadMermaid } from "@/lib/mermaid-preload";
import { paintSankeyFlows } from "@/lib/mermaid-sankey";
import { sanitizeMermaidSvg, stripMermaidRemoteResources } from "@/lib/mermaid-security";
import { markedMermaidDiagrams, unmarkedMermaidDiagrams } from "@/tests/fixtures/markdown";

/** Runs the installed Mermaid, so an upgrade that changes its output shows up here. */
async function render(code: string, { strip = true, theme = "light" as "light" | "dark" } = {}) {
  mermaid.initialize(mermaidConfig(theme));
  const { svg } = await mermaid.render("probe", strip ? stripMermaidRemoteResources(code) : code);
  return { raw: svg, safe: sanitizeMermaidSvg(paintSankeyFlows(svg, theme)) };
}

describe("installed Mermaid output", () => {
  it.each([...markedMermaidDiagrams, ...unmarkedMermaidDiagrams])("draws $name without url() references or variables", async ({ code }) => {
    for (const theme of ["light", "dark"] as const) {
      const { raw, safe } = await render(code, { theme });
      expect(raw).not.toMatch(/url\s*\(|var\(|<style|<foreignObject|marker-(?:start|mid|end)=/i);
      expect(safe).toContain("<svg");
    }
  });

  it("loads every diagram type and theme ahead of time for offline use", async () => {
    const preload = vi.spyOn(mermaid, "preload");
    const prepare = vi.spyOn(mermaid, "prepare");
    await preloadMermaid();
    const failed: unknown[] = [];
    for (const [index, { value }] of preload.mock.results.entries()) {
      await (value as Promise<void>).catch(() => failed.push(preload.mock.calls[index]?.[0]));
    }
    // Mermaid's own error screens, which have nothing to load.
    expect(failed).toEqual([{ types: ["error"] }, { types: ["---"] }]);
    expect(preload.mock.calls.length).toBeGreaterThan(30);
    await expect(prepare.mock.results[0]?.value).resolves.toBeDefined();
    preload.mockRestore();
    prepare.mockRestore();
  });

  const hostile = {
    "image shape": 'flowchart LR\n  A@{ img: "https://attacker.invalid/a.png", label: "x", w: 60, h: 60 } --> B',
    "markdown image": 'flowchart LR\n  A["`![a](https://attacker.invalid/a.png)`"] --> B',
    "image tag": 'flowchart LR\n  A["pic <img src=\'https://attacker.invalid/a.png\'>"] --> B',
    "image labels turned on in the text":
      '%%{init: {"imageLabels": true, "securityLevel": "loose", "htmlLabels": true}}%%\nflowchart LR\n  A["`![a](https://attacker.invalid/a.png)`"] --> B',
    "script links": 'flowchart LR\n  A["<a href=\'javascript:alert(1)\'>x</a>"] --> B["`[t](javascript:alert(1))`"]\n  click B href "javascript:alert(1)"',
    "callback": 'flowchart LR\n  A --> B\n  click A call alert("x")',
  };

  // Without the source filter too: the sanitizer alone must be enough.
  it.each(Object.entries(hostile).flatMap(([name, code]) => [true, false].map((strip) => ({ name, code, strip }))))(
    "keeps $name inert (source filter: $strip)",
    async ({ code, strip }) => {
      const { safe } = await render(code, { strip });
      const root = new DOMParser().parseFromString(safe, "image/svg+xml").documentElement;
      expect(root.querySelector("image, img, script, foreignObject, use")).toBeNull();
      for (const element of [root, ...Array.from(root.querySelectorAll("*"))]) {
        for (const { name, value } of Array.from(element.attributes)) {
          expect(name).not.toMatch(/^on|^src/i);
          expect(value).not.toMatch(/javascript:|attacker\.invalid/i);
        }
      }
    },
  );

  it.each([
    ["by default", "", ["#4e79a7", "#f28e2c"]],
    ["when the text asks for gradients", '%%{init: {"sankey": {"linkColor": "gradient"}}}%%\n', ["#4e79a7", "#f28e2c"]],
    ["in the colour the text asks for", '%%{init: {"sankey": {"linkColor": "target"}}}%%\n', ["#f28e2c", "#e15759"]],
  ])("keeps Sankey flows visible %s", async (_, settings, colors) => {
    for (const theme of ["light", "dark"] as const) {
      const { safe } = await render(`${settings}sankey-beta\na,b,5\nb,c,3`, { theme });
      const flows = Array.from(new DOMParser().parseFromString(safe, "image/svg+xml").querySelectorAll(".link"));
      expect(flows.map((flow) => flow.querySelector("path")?.getAttribute("stroke"))).toEqual(colors);
      expect(flows[0]?.getAttribute("style")).toBe(`mix-blend-mode:${theme === "dark" ? "screen" : "multiply"}`);
      expect(safe).not.toMatch(/url\s*\(/i);
    }
  });

  it("refuses more edges than the limit, even when the text raises it", async () => {
    const edges = Array.from({ length: 501 }, (_, index) => `  A${index} --> B${index}`).join("\n");
    await expect(render(`%%{init: {"maxEdges": 9999}}%%\nflowchart LR\n${edges}`)).rejects.toThrow(/limit/i);
  });
});
