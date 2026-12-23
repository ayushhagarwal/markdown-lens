/**
 * Sankey flows are painted with url(#gradient), which sanitizeMermaidSvg removes and must keep
 * removing, so each flow gets its gradient's first colour (its source's) instead. Mermaid also
 * always blends flows with "multiply", which hides them on the dark panel.
 * The result must still be passed through sanitizeMermaidSvg.
 */
export function paintSankeyFlows(svg: string, theme: "light" | "dark") {
  if (!/^<svg[^>]*\bmermaid-sankey\b/.test(svg)) return svg;
  const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
  if (root.localName !== "svg") return svg;

  const colors = new Map<string, string>();
  for (const gradient of Array.from(root.querySelectorAll("linearGradient"))) {
    const color = gradient.querySelector("stop")?.getAttribute("stop-color");
    if (color) colors.set(`url(#${gradient.id})`, color);
  }
  for (const flow of Array.from(root.querySelectorAll(".link"))) {
    if (theme === "dark") flow.setAttribute("style", "mix-blend-mode:screen");
    for (const path of Array.from(flow.querySelectorAll("path"))) {
      const color = colors.get(path.getAttribute("stroke") ?? "");
      if (color) path.setAttribute("stroke", color);
    }
  }
  return new XMLSerializer().serializeToString(root);
}
