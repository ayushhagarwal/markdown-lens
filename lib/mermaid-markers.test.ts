import { afterEach, describe, expect, it, vi } from "vitest";
import { drawMermaidMarkers, markerAngle, MAX_DRAWN_MARKERS, pathVertices } from "@/lib/mermaid-markers";
import { sanitizeMermaidSvg } from "@/lib/mermaid-security";

const ARROW = '<path d="M 0 0 L 10 5 L 0 10 z" style="fill:rgb(51, 51, 51);stroke:rgb(147, 112, 219);stroke-width:1" />';
const LINE = '<path id="line" d="M0 0L100 0" marker-end="url(#arrow)" />';

function marker(content = ARROW, attributes = 'refX="9" refY="5" markerWidth="12" markerHeight="12" orient="auto" markerUnits="userSpaceOnUse"') {
  return `<marker id="arrow" ${attributes}>${content}</marker>`;
}

/** What the preview mounts: markers drawn, then the unchanged sanitiser. */
function render(content: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${content}</svg>`;
  const output = sanitizeMermaidSvg(drawMermaidMarkers(svg));
  const root = new DOMParser().parseFromString(output, "image/svg+xml").documentElement;
  const viewports = Array.from(root.querySelectorAll("svg"));
  return {
    output,
    root,
    viewports,
    transforms: viewports.map((viewport) => viewport.parentElement?.getAttribute("transform")),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  expect(document.body.children).toHaveLength(0);
});

describe("drawing markers", () => {
  it("draws an arrowhead at the end of a line as plain shapes next to it", () => {
    const { output, root, viewports, transforms } = render(`<defs>${marker()}</defs>${LINE}`);
    expect(transforms).toEqual(["translate(100 0)"]);
    expect(viewports[0]?.getAttribute("x")).toBe("-9");
    expect(viewports[0]?.getAttribute("y")).toBe("-5");
    expect(viewports[0]?.getAttribute("style")).toBe("width:12px;height:12px;max-width:none;overflow:hidden");
    expect(root.querySelector("#line")?.nextElementSibling?.contains(viewports[0]!)).toBe(true);
    const shape = viewports[0]?.querySelector("path");
    expect(shape?.getAttribute("d")).toBe("M 0 0 L 10 5 L 0 10 z");
    expect(shape?.getAttribute("style")).toContain("fill:rgb(51, 51, 51);stroke:rgb(147, 112, 219);stroke-width:1;");
    expect(output).not.toMatch(/url\s*\(|marker-(?:start|mid|end)|data-marker/i);
  });

  it("draws start, mid and end markers with their directions", () => {
    const { transforms } = render(
      `${marker()}<polyline points="0,0 10,0 10,10" marker-start="url(#arrow)" marker-mid="url('#arrow')" marker-end="url(#arrow)" />`,
    );
    expect(transforms).toEqual(["translate(0 0)", "translate(10 0) rotate(45)", "translate(10 10) rotate(90)"]);
  });

  it.each([
    ["auto", "start", 90],
    ["auto", "end", 0],
    ["auto-start-reverse", "start", 270],
    ["auto-start-reverse", "end", 0],
    ["30", "end", 30],
    ["0.5turn", "end", 180],
    [null, "end", 0],
    ["sideways", "end", null],
  ] as const)("orient=%s at the %s of a line", (orient, position, expected) => {
    const vertex = { x: 0, y: 0, incoming: 0, outgoing: Math.PI / 2 };
    expect(markerAngle(orient, vertex, position)).toBe(expected);
  });

  it("scales by the line's stroke width unless the marker uses user space", () => {
    const attributes = 'refX="4" refY="4" markerWidth="8" markerHeight="8" orient="auto"';
    const line = '<line x1="0" y1="0" x2="0" y2="50" style="stroke-width:2px" marker-end="url(#arrow)" />';
    expect(render(marker(ARROW, attributes) + line).transforms).toEqual(["translate(0 50) rotate(90) scale(2)"]);
    expect(render(marker(ARROW, `${attributes} markerUnits="userSpaceOnUse"`) + line).transforms).toEqual([
      "translate(0 50) rotate(90)",
    ]);
  });

  it("maps refX and refY through the viewBox and keeps overflow", () => {
    const { viewports } = render(
      marker(ARROW, 'viewBox="0 0 10 20" refX="10" refY="10" markerWidth="20" markerHeight="20" style="overflow:visible" markerUnits="userSpaceOnUse"') + LINE,
    );
    expect(viewports[0]?.getAttribute("x")).toBe("-15");
    expect(viewports[0]?.getAttribute("y")).toBe("-10");
    expect(viewports[0]?.getAttribute("viewBox")).toBe("0 0 10 20");
    expect(viewports[0]?.getAttribute("style")).toContain("overflow:visible");
  });

  it("uses the computed colours, so stylesheet rules survive in exports", () => {
    vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
      const values: Record<string, string> = element.closest("marker")
        ? { fill: "rgb(211, 211, 211)", stroke: "context-stroke", "stroke-width": "1.5px" }
        : { stroke: "rgb(255, 0, 0)" };
      return { getPropertyValue: (name: string) => values[name] ?? "" } as unknown as CSSStyleDeclaration;
    });
    const style = render(marker() + LINE).viewports[0]?.querySelector("path")?.getAttribute("style");
    expect(style).toBe("fill:rgb(211, 211, 211);stroke:rgb(255, 0, 0);stroke-width:1.5px");
  });

  it("keeps groups, circles and lines, and copies the line's own transform", () => {
    const { root, viewports } = render(
      `${marker('<g transform="translate(1 2)"><circle cx="10" cy="10" r="9" style="fill:none" /><line x1="1" y1="10" x2="19" y2="10" /></g>')}<path transform="translate(5,5)" d="M0 0L100 0" marker-end="url(#arrow)" />`,
    );
    expect(viewports[0]?.querySelector("g")?.getAttribute("transform")).toBe("translate(1 2)");
    expect(viewports[0]?.querySelector("circle")?.getAttribute("style")).toContain("fill:none;");
    expect(viewports[0]?.querySelector("line")?.getAttribute("x2")).toBe("19");
    expect(root.querySelector('g[transform="translate(5,5)"]')?.contains(viewports[0]!)).toBe(true);
  });
});

describe("path vertices", () => {
  const ends = (d: string) => {
    const vertices = pathVertices(d);
    const last = vertices?.[vertices.length - 1];
    const degrees = (value: number | null | undefined) => (value == null ? value : Math.round((value * 180) / Math.PI));
    return last && vertices ? [degrees(vertices[0]?.outgoing), last.x, last.y, degrees(last.incoming)] : null;
  };

  it.each([
    ["M0,0L10,0L10,10", [0, 10, 10, 90]],
    ["m5 5 h10 v-5", [0, 15, 0, -90]],
    ["M0 0C10 0 10 10 20 10", [0, 20, 10, 0]],
    ["M0 0C0 0 10 10 10 10", [45, 10, 10, 45]],
    ["M0 0C0 10 5 10 10 10S20 20 20 30", [90, 20, 30, 90]],
    ["M0 0Q10 0 10 10", [0, 10, 10, 90]],
    ["M0 0Q10 0 10 10T20 20", [0, 20, 20, 0]],
    ["M0 0A10 10 0 0 1 10 10", [0, 10, 10, 90]],
    ["M0 0L10 0L10 0", [0, 10, 0, 0]],
    ["M0 0L10 0L10 10Z", [0, 0, 0, -135]],
    ["M0 0 10 0 10 10", [0, 10, 10, 90]],
    ["M1e1-5.5L20-5.5", [0, 20, -5.5, 0]],
  ])("reads %s", (d, expected) => {
    expect(ends(d)).toEqual(expected);
  });

  it.each(["", "M0 0", "L10 10", "M0 0L10", "M0 0LNaN 4", "M0 0 X 4", "M0 0L1e999 4", "M0 0A1 1 0 011 1 2"])("rejects %j", (d) => {
    expect(pathVertices(d)).toBeNull();
  });

  it("rejects a path with too many points", () => {
    expect(pathVertices(`M0 0${"L1 1".repeat(5_000)}`)).toBeNull();
  });
});

describe("hostile markers", () => {
  it("copies only allowlisted shapes and attributes", () => {
    const { output, viewports } = render(
      marker(
        [
          "<script>alert(1)</script>",
          '<foreignObject width="10" height="10"><img src="https://attacker.invalid/a.png" /></foreignObject>',
          '<image href="https://attacker.invalid/b.png" />',
          '<use xlink:href="https://attacker.invalid/c.svg#x" />',
          '<a href="https://attacker.invalid/d"><path d="M0 0L9 9" /></a>',
          "<text>Label</text>",
          '<animate attributeName="d" to="M0 0" />',
          '<path d="M0 0L1 1" onload="alert(1)" href="https://attacker.invalid/e" class="x" id="y" filter="url(#f)" mask="url(https://attacker.invalid/m)" />',
        ].join(""),
      ) + LINE,
    );
    expect(viewports).toHaveLength(1);
    expect(Array.from(viewports[0]!.querySelectorAll("*"), (element) => element.localName)).toEqual(["path"]);
    expect(Array.from(viewports[0]!.querySelector("path")!.attributes, (attribute) => attribute.name)).toEqual(["d", "style"]);
    expect(viewports[0]!.outerHTML).not.toContain("attacker.invalid");
    expect(output).not.toMatch(/<script|<foreignObject|<image|<use|onload|url\s*\(|alert/i);
  });

  it.each(["url(#g)", "url(https://attacker.invalid/p.svg#g)", "u\\72l(https://attacker.invalid/p)", "red;background:url(x)", "expression(1)"])(
    "never copies the paint %s",
    (paint) => {
      const { output, viewports } = render(`${marker(`<path d="M0 0L9 9" fill="${paint}" style="stroke:${paint}" />`)}${LINE}`);
      const style = viewports[0]?.querySelector("path")?.getAttribute("style") ?? "";
      expect(style).not.toMatch(/url|attacker|expression|background|\\/i);
      expect(output).not.toMatch(/url\s*\(/i);
    },
  );

  it("drops geometry that is not plain numbers", () => {
    const { viewports } = render(
      `${marker('<circle cx="var(--x)" cy="calc(1px)" r="4" /><path d="M0 0 javascript:alert(1)" /><g transform="translate(1) matrix(x)"><path d="M0 0L9 9" /></g>')}${LINE}`,
    );
    expect(Array.from(viewports[0]!.children, (shape) => Array.from(shape.attributes, ({ name }) => name))).toEqual([["r", "style"], ["style"]]);
  });

  it("replaces a computed paint that references a resource with none", () => {
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      () => ({ getPropertyValue: () => 'url("https://attacker.invalid/p.svg#g") rgb(1, 2, 3)' }) as unknown as CSSStyleDeclaration,
    );
    const line = '<path d="M0 0L9 9" marker-end="url(#arrow)" />';
    const userSpace = 'markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse"';
    expect(render(marker(ARROW, userSpace) + line).viewports[0]?.querySelector("path")?.getAttribute("style")).toBe("fill:none;stroke:none");
  });

  it.each([
    "url(https://attacker.invalid/markers.svg#arrow)",
    "url(//attacker.invalid#arrow)",
    "url(/editor#arrow)",
    "url(#missing)",
    "url(#arrow) url(https://attacker.invalid)",
    "url(javascript:alert(1)#arrow)",
    "url(\\23 arrow)",
    "arrow",
  ])("ignores the reference %s", (reference) => {
    const { output, viewports } = render(`${marker()}<path d="M0 0L9 9" marker-end="${reference}" />`);
    expect(viewports).toHaveLength(0);
    expect(output).not.toMatch(/attacker\.invalid|url\s*\(/i);
  });

  it("does not resolve ids from another SVG on the page", () => {
    const other = document.createElement("div");
    other.innerHTML = `<svg>${marker()}</svg>`;
    document.body.append(other);
    expect(render(LINE).viewports).toHaveLength(0);
    other.remove();
  });

  it("does not trust ids that point at other elements or tags written by the diagram", () => {
    expect(render(`<g id="arrow">${ARROW}</g>${LINE}`).viewports).toHaveLength(0);
    const { viewports, output } = render(
      `<marker id="other" data-marker-definition="0">${ARROW}</marker><path d="M0 0L9 9" data-marker-end="0" />${marker()}${LINE}`,
    );
    expect(viewports).toHaveLength(1);
    expect(output).not.toContain("data-marker");
  });

  it("does not follow markers inside markers", () => {
    const { viewports } = render(marker('<path d="M0 0L9 9" marker-end="url(#arrow)" />') + LINE);
    expect(viewports).toHaveLength(1);
  });

  it("limits how many markers and shapes are drawn", () => {
    const many = render(marker() + LINE.replace(' id="line"', "").repeat(MAX_DRAWN_MARKERS + 50));
    expect(many.viewports).toHaveLength(MAX_DRAWN_MARKERS);
    const points = Array.from({ length: 1_500 }, (_, index) => `${index},${index % 2}`).join(" ");
    const bends = render(`${marker()}${`<polyline points="${points}" marker-mid="url(#arrow)" />`.repeat(4)}`);
    expect(bends.viewports).toHaveLength(MAX_DRAWN_MARKERS);
    expect(render(marker(ARROW.repeat(500)) + LINE).viewports[0]?.children).toHaveLength(16);
    const deep = `${"<g>".repeat(50)}${ARROW}${"</g>".repeat(50)}`;
    expect(render(marker(deep) + LINE).viewports).toHaveLength(0);
  });

  it.each([
    ["an unreadable line", marker() + LINE.replace("M0 0L100 0", "M0 0 X")],
    ["a transform it cannot copy", marker() + LINE.replace("<path", '<path transform="rotate(1deg)"')],
    ["a CSS transform", marker() + LINE.replace("<path", '<path style="transform:rotate(45deg)"')],
    ["an unusable size", marker(ARROW, 'markerWidth="-1" markerHeight="huge"') + LINE],
    ["an unusable viewBox", marker(ARROW, 'viewBox="0 0 0 0" markerWidth="8" markerHeight="8"') + LINE],
    ["an unusable orient", marker(ARROW, 'orient="calc(1deg)" markerWidth="8" markerHeight="8"') + LINE],
    ["a hidden line", marker() + LINE.replace("<path", '<path style="display:none"')],
  ])("leaves the line without a marker for %s", (_name, content) => {
    const { root, viewports } = render(content);
    expect(viewports).toHaveLength(0);
    expect(root.querySelector("#line")).not.toBeNull();
  });

  it("returns the diagram untouched when anything throws", () => {
    vi.spyOn(window, "getComputedStyle").mockImplementation(() => {
      throw new Error("no styles");
    });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg">${marker()}${LINE}</svg>`;
    expect(drawMermaidMarkers(svg)).toBe(svg);
    expect(drawMermaidMarkers("<svg marker-end='x'")).toBe("<svg marker-end='x'");
  });
});
