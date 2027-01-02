/** The two the preview uses, and those a diagram can ask for by name. */
const THEMES = ["default", "dark", "base", "forest", "neutral"];

/** Needs the code for font sizes and for a diagram inside another, which belongs to no type. */
const NESTED_DIAGRAM = "flowchart LR\n  mermaid inner {\n    flowchart LR\n      A --> B\n  }\n  inner --> C";

/**
 * Downloads the code of every diagram type, which Mermaid otherwise fetches when a diagram first
 * needs it, so that the service worker has all of them offline. Draws nothing. One type that
 * cannot be loaded does not stop the others.
 */
export async function preloadMermaid() {
  const { default: mermaid } = await import("mermaid");
  await Promise.allSettled([
    ...mermaid.getRegisteredDiagramsMetadata().map(({ id }) => mermaid.preload({ types: [id] })),
    ...THEMES.map((theme) => mermaid.preload({ themes: [theme] })),
    mermaid.prepare(NESTED_DIAGRAM),
  ]);
}
