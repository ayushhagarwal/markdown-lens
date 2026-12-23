/**
 * The catalog of everything Markdown Lens can do, grouped by the stage of the
 * work it belongs to. The home page renders it as the tool grid; the editor
 * reads `?tool=` deep links from the same ids.
 */

export const toolStages = [
  { id: "bring-in", name: "Bring in", step: 1, heading: "Bring documents in", blurb: "Convert a file to Markdown on this device. Nothing is uploaded." },
  { id: "write", name: "Write", step: 2, heading: "Write and edit", blurb: "An editor built around the rendered result." },
  { id: "check", name: "Check", step: 3, heading: "Check and compare", blurb: "Catch problems and see what changed." },
  { id: "ship", name: "Ship", step: 4, heading: "Send it out", blurb: "Export to the format your reader needs." },
  { id: "organise", name: "Organise", step: 5, heading: "Keep it organised", blurb: "Documents, folders on disk and backups." },
] as const;

export type ToolStageId = (typeof toolStages)[number]["id"];

/** Actions the editor runs when opened as `/editor?tool=<id>`. */
export const editorToolIds = [
  "new",
  "batch",
  "table",
  "find",
  "outline",
  "lint",
  "compare",
  "versions",
  "export-word",
  "export-pdf",
  "export-html",
  "copy-rich-text",
  "share-link",
  "prepare-ai",
  "documents",
  "open-folder",
  "backup",
  "export-all",
] as const;

export type EditorToolId = (typeof editorToolIds)[number];

export function parseEditorTool(value: string | null | undefined): EditorToolId | null {
  return value && (editorToolIds as readonly string[]).includes(value) ? (value as EditorToolId) : null;
}

function editorToolHref(tool: EditorToolId) {
  return `/editor?tool=${tool}`;
}

export type ToolIcon =
  | "pdf" | "word" | "slides" | "sheet" | "html" | "book" | "table" | "braces" | "code" | "image" | "archive"
  | "file-plus" | "grid" | "search" | "list" | "book-open" | "check" | "diff" | "history"
  | "file-down" | "printer" | "globe" | "clipboard" | "link" | "files" | "folder" | "archive-restore"
  | "batch" | "folder-archive" | "sparkles" | "notebook";

type ToolBase = { id: string; stage: ToolStageId; name: string; description: string; icon: ToolIcon; keywords?: string };

/** Opens the file picker for these formats and converts the chosen file. */
export type ImportTool = ToolBase & { kind: "import"; accept: string; learnMore: string };
/** Opens the editor and runs an action there. */
export type EditorTool = ToolBase & { kind: "editor"; tool: EditorToolId };
/** A page of the site. */
export type PageTool = ToolBase & { kind: "page"; href: string };

export type Tool = ImportTool | EditorTool | PageTool;

export const tools: Tool[] = [
  { id: "pdf", stage: "bring-in", kind: "import", name: "PDF to Markdown", description: "Text and scanned PDFs, with headings, lists and tables kept.", keywords: "ocr scan scanned", icon: "pdf", accept: ".pdf", learnMore: "/pdf-to-markdown" },
  { id: "word", stage: "bring-in", kind: "import", name: "Word to Markdown", description: ".docx files with lists, tables and images.", icon: "word", accept: ".docx", learnMore: "/word-to-markdown" },
  { id: "pptx", stage: "bring-in", kind: "import", name: "PowerPoint to Markdown", description: "Each slide becomes a section.", icon: "slides", accept: ".pptx", learnMore: "/pptx-to-markdown" },
  { id: "xlsx", stage: "bring-in", kind: "import", name: "Excel to Markdown", description: "Each sheet becomes a Markdown table.", icon: "sheet", accept: ".xlsx", learnMore: "/excel-to-markdown" },
  { id: "html", stage: "bring-in", kind: "import", name: "HTML to Markdown", description: "Saved web pages and HTML exports.", icon: "html", accept: ".html,.htm", learnMore: "/html-to-markdown" },
  { id: "epub", stage: "bring-in", kind: "import", name: "EPUB to Markdown", description: "Book chapters, in reading order.", icon: "book", accept: ".epub", learnMore: "/epub-to-markdown" },
  { id: "jupyter", stage: "bring-in", kind: "import", name: "Jupyter to Markdown", description: "Notebook code, output, tables and plots.", icon: "notebook", accept: ".ipynb", learnMore: "/jupyter-to-markdown", keywords: "ipynb notebook python colab data science" },
  { id: "csv", stage: "bring-in", kind: "import", name: "CSV or TSV to table", description: "Spreadsheet exports as Markdown tables.", icon: "table", accept: ".csv,.tsv", learnMore: "/csv-to-markdown" },
  { id: "json", stage: "bring-in", kind: "import", name: "JSON to Markdown", description: "Data in a fenced, highlighted block.", icon: "braces", accept: ".json", learnMore: "/json-to-markdown" },
  { id: "xml", stage: "bring-in", kind: "import", name: "XML to Markdown", description: "Feeds and configs in a fenced block.", icon: "code", accept: ".xml", learnMore: "/xml-to-markdown" },
  { id: "image", stage: "bring-in", kind: "import", name: "Image to Markdown", description: "Embed an image, or read its text with OCR in 10 languages.", icon: "image", accept: ".png,.jpg,.jpeg,.webp,.bmp", learnMore: "/image-to-markdown", keywords: "ocr screenshot photo" },
  { id: "zip", stage: "bring-in", kind: "import", name: "ZIP of documents", description: "Every supported file inside, converted at once.", icon: "archive", accept: ".zip", learnMore: "/zip-to-markdown" },
  { id: "batch", stage: "bring-in", kind: "editor", tool: "batch", name: "Batch convert to ZIP", description: "Convert many files or a whole folder, and download the Markdown as one ZIP.", icon: "batch", keywords: "bulk folder many multiple migrate obsidian docusaurus" },

  { id: "new", stage: "write", kind: "editor", tool: "new", name: "New document", description: "A blank page with a live GitHub-style preview.", icon: "file-plus", keywords: "write editor blank" },
  { id: "table", stage: "write", kind: "editor", tool: "table", name: "Table editor", description: "Build or edit a Markdown table in a grid.", icon: "grid" },
  { id: "find", stage: "write", kind: "editor", tool: "find", name: "Find and replace", description: "Search the document, with regex support.", icon: "search", keywords: "regex search" },
  { id: "outline", stage: "write", kind: "editor", tool: "outline", name: "Outline", description: "Jump between headings of a long document.", icon: "list", keywords: "headings navigation" },
  { id: "guide", stage: "write", kind: "page", href: "/markdown-cheatsheet", name: "Markdown guide", description: "Syntax for tables, Mermaid diagrams and math.", icon: "book-open", keywords: "cheatsheet syntax mermaid katex math" },

  { id: "lint", stage: "check", kind: "editor", tool: "lint", name: "Markdown issues", description: "Find broken links, heading jumps and more. Fix all at once.", icon: "check", keywords: "lint format fix" },
  { id: "compare", stage: "check", kind: "editor", tool: "compare", name: "Compare documents", description: "A side-by-side diff of two documents.", icon: "diff", keywords: "diff" },
  { id: "versions", stage: "check", kind: "editor", tool: "versions", name: "Version history", description: "Go back to an earlier snapshot saved in this browser.", icon: "history", keywords: "restore undo snapshot" },

  { id: "export-word", stage: "ship", kind: "editor", tool: "export-word", name: "Export to Word", description: "A .docx with real heading styles and tables.", icon: "file-down", keywords: "docx" },
  { id: "export-pdf", stage: "ship", kind: "editor", tool: "export-pdf", name: "Save as PDF", description: "Choose paper size, margins and page numbers.", icon: "printer", keywords: "print" },
  { id: "export-html", stage: "ship", kind: "editor", tool: "export-html", name: "Export HTML", description: "One standalone, styled HTML file.", icon: "globe" },
  { id: "copy-rich-text", stage: "ship", kind: "editor", tool: "copy-rich-text", name: "Copy as rich text", description: "Paste formatted into Docs, Gmail or Notion.", icon: "clipboard" },
  { id: "share-link", stage: "ship", kind: "editor", tool: "share-link", name: "Share link", description: "The document travels inside the link itself.", icon: "link" },
  { id: "prepare-ai", stage: "ship", kind: "editor", tool: "prepare-ai", name: "Prepare for AI", description: "Clean up, combine and split documents, with a token estimate.", icon: "sparkles", keywords: "llm tokens chatgpt claude gemini prompt context chunk rag" },

  { id: "documents", stage: "organise", kind: "editor", tool: "documents", name: "All documents", description: "Every document saved in this browser.", icon: "files", keywords: "recent library" },
  { id: "open-folder", stage: "organise", kind: "editor", tool: "open-folder", name: "Open a folder", description: "Edit .md files on disk and save them in place.", icon: "folder", keywords: "disk local files" },
  { id: "backup", stage: "organise", kind: "editor", tool: "backup", name: "Workspace backup", description: "Export or restore every document at once.", icon: "archive-restore", keywords: "export restore" },
  { id: "export-all", stage: "organise", kind: "editor", tool: "export-all", name: "Export all as Markdown", description: "Every document as a .md file, with images, in one ZIP.", icon: "folder-archive", keywords: "zip download bulk" },
];

export function toolHref(tool: Tool) {
  if (tool.kind === "editor") return editorToolHref(tool.tool);
  if (tool.kind === "page") return tool.href;
  return tool.learnMore;
}

/** Case-insensitive match on a tool's name, description, stage and keywords. */
export function filterTools(list: readonly Tool[], { stage, query }: { stage?: ToolStageId | "all"; query?: string }) {
  const terms = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((tool) => {
    if (stage && stage !== "all" && tool.stage !== stage) return false;
    if (!terms.length) return true;
    const stageName = toolStages.find((item) => item.id === tool.stage)?.name ?? "";
    const haystack = `${tool.name} ${tool.description} ${stageName} ${tool.keywords ?? ""}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}
