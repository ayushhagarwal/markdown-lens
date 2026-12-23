export const majorSyntaxMarkdown = [
  "# Rendering fixture",
  "",
  "## GitHub-flavored Markdown",
  "",
  "| Feature | Status |",
  "| --- | ---: |",
  "| Tables | Ready |",
  "| Tasks | Ready |",
  "",
  "- [x] Covered",
  "- [ ] Extendable",
  "",
  "[Safe external link](https://example.com/docs)",
  "",
  "Inline `const answer = 42`.",
  "",
  "```ts",
  "const answer: number = 42;",
  "```",
  "",
  "$$x^2 + y^2 = z^2$$",
  "",
  "```mermaid",
  "graph TD",
  "  Source --> Preview",
  "```",
].join("\n");

export const malformedMermaidMarkdown = [
  "# Diagram fallback",
  "",
  "```mermaid",
  "graph TD",
  "  Broken --",
  "```",
].join("\n");

/** Each diagram's lines end in marks such as arrowheads. */
export const markedMermaidDiagrams = [
  { name: "flowchart", marks: 6, code: "flowchart LR\n  A --> B\n  B <--> C\n  C --o D\n  D -.-x E\n  E ==> F" },
  // The "x" is two crossed strokes.
  { name: "sequence", marks: 5, code: "sequenceDiagram\n  A->>B: one\n  B-->>A: two\n  A-xB: three\n  B-)A: four" },
  { name: "class", marks: 4, code: "classDiagram\n  A <|-- B\n  C *-- D\n  E o-- F\n  G ..> H" },
  { name: "state", marks: 2, code: "stateDiagram-v2\n  [*] --> Draft\n  Draft --> Paid" },
  { name: "ER", marks: 4, code: "erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER }|--o| INVOICE : has" },
] as const;

/** Diagrams without line-end marks. */
export const unmarkedMermaidDiagrams = [
  { name: "pie", code: 'pie title Methods\n  "GET" : 5\n  "POST" : 3' },
  { name: "gantt", code: "gantt\n  dateFormat YYYY-MM-DD\n  section A\n  Task one :a1, 2026-01-01, 5d" },
] as const;
