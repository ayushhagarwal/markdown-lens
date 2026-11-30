/**
 * Mermaid colours its SVG with an embedded <style> element, which export sanitising removes
 * (and must keep removing). These are the only properties copied from the rendered diagram
 * onto its clone, as plain SVG presentation attributes, so the sanitiser rules stay unchanged.
 */
const PRESENTATION_PROPERTIES = [
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "opacity",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "text-anchor",
  "dominant-baseline",
  "visibility",
  "display",
] as const;

export const DIAGRAM_HOST_SELECTOR = "[role='img'][aria-label='Mermaid diagram']";

/** Values are written into attributes; anything that could reference a resource is skipped. */
const UNSAFE_VALUE = /url\s*\(|\\|[<>]|@import|expression\s*\(/i;

/** Clones the preview and, when it is on the page, freezes each diagram's computed look. */
export function clonePreview(source: HTMLElement) {
  const clone = source.cloneNode(true) as HTMLElement;
  if (source.isConnected) inlineDiagramStyles(source, clone);
  return clone;
}

function inlineDiagramStyles(source: HTMLElement, clone: HTMLElement) {
  const hosts = Array.from(source.querySelectorAll<HTMLElement>(DIAGRAM_HOST_SELECTOR));
  const cloneHosts = Array.from(clone.querySelectorAll<HTMLElement>(DIAGRAM_HOST_SELECTOR));
  const view = source.ownerDocument.defaultView;
  if (!view) return;

  hosts.forEach((host, index) => {
    const svg = host.querySelector("svg");
    const cloneSvg = cloneHosts[index]?.querySelector("svg");
    if (!svg || !cloneSvg) return;
    // Keep the panel behind the diagram, so dark-theme diagrams stay readable on white paper.
    const background = view.getComputedStyle(host).backgroundColor;
    if (background && !UNSAFE_VALUE.test(background)) cloneHosts[index].style.backgroundColor = background;

    const elements = [svg, ...Array.from(svg.querySelectorAll("*"))];
    const cloneElements = [cloneSvg, ...Array.from(cloneSvg.querySelectorAll("*"))];
    elements.forEach((element, position) => {
      if (element.localName === "style") return;
      const computed = view.getComputedStyle(element);
      for (const property of PRESENTATION_PROPERTIES) {
        const value = computed.getPropertyValue(property).trim();
        if (value && !UNSAFE_VALUE.test(value)) cloneElements[position].setAttribute(property, value);
      }
    });
  });
}
