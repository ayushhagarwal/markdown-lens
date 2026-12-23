import packageJson from "../package.json";

export const siteConfig = {
  name: "Markdown Lens",
  url: "https://markdownlens.ayushdev.com",
  githubUrl: "https://github.com/ayushhagarwal/markdown-lens",
  /** Buy Me a Coffee page. A plain link: no widget script, so nothing third-party loads on the site. */
  supportUrl: "https://buymeacoffee.com/ayushdev",
  /** Where bug reports and feature requests go. */
  supportEmail: "support@ayushdev.com",
  title: "Free Local Markdown Editor and Document Converter | Markdown Lens",
  description:
    "Markdown Lens is a free, privacy-first Markdown editor and document-to-Markdown workbench with local PDF, Word, PowerPoint, Excel, HTML, EPUB, Jupyter, data, archive, and image OCR conversion plus editable GitHub-style previews.",
  shortDescription:
    "Edit Markdown privately in your browser and convert PDF, Word, PowerPoint, Excel, HTML, and more into GitHub-style Markdown without an account or server upload.",
  dateModified: "2026-09-04",
  softwareVersion: packageJson.version,
  author: {
    id: "https://ayushdev.com/#person",
    name: "Ayush Agarwal",
    url: "https://github.com/ayushhagarwal",
    sameAs: ["https://ayushdev.com/", "https://github.com/ayushhagarwal"],
  },
  features: [
    "Live Markdown editor and preview",
    "GitHub-flavored Markdown rendering",
    "Mermaid diagram rendering",
    "KaTeX math rendering",
    "Syntax-highlighted code blocks",
    "Tables, task lists, strikethrough, and autolinks",
    "Copy raw Markdown",
    "Download Markdown files",
    "Import local Markdown files",
    "Upload PDFs and Word .docx files",
    "Convert PowerPoint .pptx and Excel .xlsx locally",
    "Convert HTML, CSV, TSV, JSON, XML, EPUB, and safe ZIP archives locally",
    "Convert Jupyter .ipynb notebooks with their code, tables, math, and plots",
    "Import images with optional local OCR in 10 languages",
    "Convert text-based PDFs to Markdown locally",
    "Convert Word .docx files to Markdown locally",
    "Export Markdown as a Word .docx with heading styles, numbered lists, and tables",
    "Export rendered Markdown as standalone HTML",
    "Print or save preview as PDF",
    "Local draft autosave with no account required",
    "Local multi-document workspace with IndexedDB persistence",
    "Document outline, find and replace, command palette, and resizable preview",
    "Privacy-preserving URL-fragment share links",
    "Installable offline-capable Progressive Web App",
    "Keyboard shortcuts for common workspace actions",
    "Light and dark mode",
  ],
};

/**
 * Opens a bug report or feature request email. The body is a short template
 * with the app version; nothing about the person or their documents is added.
 */
export const feedbackMailto = `mailto:${siteConfig.supportEmail}?${new URLSearchParams({
  subject: "Markdown Lens bug and feature request",
  body: [
    "Bug or feature request:",
    "",
    "What happened, or what would you like Markdown Lens to do?",
    "",
    "",
    "Steps to reproduce (for a bug):",
    "",
    "",
    `Markdown Lens ${siteConfig.softwareVersion}`,
  ].join("\n"),
})
  .toString()
  .replace(/\+/g, "%20")}`;

export const primaryNav = [
  { href: "/pdf-to-markdown", label: "PDF" },
  { href: "/word-to-markdown", label: "Word" },
  { href: "/supported-formats", label: "Formats" },
  { href: "/markdown-cheatsheet", label: "Guide" },
] as const;

export const converterLinks = [
  { href: "/pdf-to-markdown", label: "PDF", description: "Convert text-based PDFs locally." },
  { href: "/word-to-markdown", label: "Word", description: "Convert .docx files locally." },
  { href: "/pptx-to-markdown", label: "PowerPoint", description: "Convert PPTX slides locally." },
  { href: "/excel-to-markdown", label: "Excel", description: "Convert XLSX sheets to tables." },
  { href: "/html-to-markdown", label: "HTML", description: "Convert local HTML files." },
  { href: "/csv-to-markdown", label: "CSV", description: "Convert CSV or TSV to tables." },
  { href: "/json-to-markdown", label: "JSON", description: "Turn JSON into fenced Markdown." },
  { href: "/xml-to-markdown", label: "XML", description: "Turn XML into fenced Markdown." },
  { href: "/epub-to-markdown", label: "EPUB", description: "Convert EPUB chapters locally." },
  { href: "/jupyter-to-markdown", label: "Jupyter", description: "Convert .ipynb notebooks with outputs." },
  { href: "/image-to-markdown", label: "Images", description: "Import images with optional OCR." },
  { href: "/zip-to-markdown", label: "ZIP", description: "Import supported files from a ZIP." },
] as const;

/** Pages about turning Markdown into another format; linked from the footer and the home page. */
export const exportLinks = [
  { href: "/markdown-to-pdf", label: "Markdown to PDF" },
  { href: "/markdown-to-word", label: "Markdown to Word" },
] as const;

/**
 * Last meaningful content change per public path (YYYY-MM-DD). Update the entry
 * when a page's content changes: it feeds the sitemap `lastmod`, each page's
 * `dateModified`, and the IndexNow workflow, which only resubmits URLs whose
 * `lastmod` changed.
 */
const pageModified: Record<string, string> = {
  "": "2026-12-23",
  "/pdf-to-markdown": "2026-12-23",
  "/word-to-markdown": "2026-11-30",
  "/supported-formats": "2026-12-23",
  "/markdown-cheatsheet": "2026-11-12",
  "/pptx-to-markdown": "2026-12-19",
  "/excel-to-markdown": "2026-11-12",
  "/html-to-markdown": "2026-11-12",
  "/csv-to-markdown": "2026-11-12",
  "/json-to-markdown": "2026-11-12",
  "/xml-to-markdown": "2026-11-12",
  "/epub-to-markdown": "2026-11-12",
  "/jupyter-to-markdown": "2026-12-23",
  "/image-to-markdown": "2026-12-23",
  "/zip-to-markdown": "2026-11-12",
  "/markdown-to-word": "2026-11-30",
  "/markdown-to-pdf": "2026-11-30",
  "/about": "2026-12-23",
  "/privacy": "2026-12-23",
};

export function modifiedFor(path: string) {
  return pageModified[path === "/" ? "" : path] ?? siteConfig.dateModified;
}

export const sitemapPaths = [
  { path: "", priority: 1, changeFrequency: "weekly" as const },
  { path: "/pdf-to-markdown", priority: 0.9, changeFrequency: "monthly" as const },
  { path: "/word-to-markdown", priority: 0.9, changeFrequency: "monthly" as const },
  { path: "/supported-formats", priority: 0.9, changeFrequency: "monthly" as const },
  { path: "/markdown-cheatsheet", priority: 0.8, changeFrequency: "monthly" as const },
  { path: "/markdown-to-word", priority: 0.8, changeFrequency: "monthly" as const },
  { path: "/markdown-to-pdf", priority: 0.8, changeFrequency: "monthly" as const },
  ...converterLinks
    .filter((link) => !["/pdf-to-markdown", "/word-to-markdown"].includes(link.href))
    .map((link) => ({
      path: link.href,
      priority: 0.8,
      changeFrequency: "monthly" as const,
    })),
  { path: "/about", priority: 0.5, changeFrequency: "yearly" as const },
  { path: "/privacy", priority: 0.4, changeFrequency: "yearly" as const },
];
