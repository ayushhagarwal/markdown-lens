import type { InitializeConfig } from "mermaid";
import { MAX_MERMAID_GRAPH_STATEMENTS, MAX_MERMAID_SOURCE_CHARACTERS } from "@/lib/markdown-limits";

/** Diagram text cannot change securityLevel, imageLabels, output or the limits. */
export function mermaidConfig(theme: "light" | "dark"): InitializeConfig {
  return {
    startOnLoad: false,
    securityLevel: "strict",
    imageLabels: false,
    // Plain colours instead of CSS variables, so exports and older browsers show the same diagram.
    output: { cssVariables: false },
    theme: theme === "dark" ? "dark" : "default",
    maxEdges: MAX_MERMAID_GRAPH_STATEMENTS,
    maxTextSize: MAX_MERMAID_SOURCE_CHARACTERS,
  };
}
