import { zipSync, strToU8, type Zippable } from "fflate";
import { escapeTableCell, safeAssetFileName } from "@/lib/converters/helpers";

/**
 * Packs converted documents into one ZIP of Markdown files. Each document's
 * images go in `assets/<document>/` beside its .md file, so several documents
 * in one folder never overwrite each other's `image1.png`.
 */

export type LinkStyle = "markdown" | "obsidian";

export type BatchExportOptions = {
  /** "markdown" keeps standard links (GitHub, Docusaurus, most editors); "obsidian" writes `![[embeds]]`. */
  linkStyle: LinkStyle;
  /** Starts each file with YAML front matter: title, source and date. */
  frontMatter: boolean;
  /** Adds conversion-report.md at the top of the ZIP. */
  report: boolean;
  /** The date written into front matter and the report. */
  exportedAt?: Date;
};

export type ExportAsset = { name: string; blob: Blob };

export type ExportDocument = {
  /** Where the document came from, as a relative path: `docs/guide.docx`. Decides where its .md goes. */
  sourcePath: string;
  title: string;
  markdown: string;
  assets: readonly ExportAsset[];
  converterId?: string;
  warnings?: readonly string[];
};

export type ExportFailure = { sourcePath: string; message: string };

export type ExportEntry = { sourcePath: string; outputPath: string; assetCount: number; warnings: readonly string[] };

/** The most files one batch accepts. */
export const MAX_BATCH_FILES = 500;

const HIDDEN_OR_TOOLING = /^(?:\..*|node_modules|__MACOSX|Thumbs\.db|desktop\.ini)$/i;
const ALREADY_COMPRESSED = /\.(?:png|jpe?g|gif|webp|avif|bmp)$/i;

/** The relative path of a picked file: its folder path when a folder was picked, else its name. */
export function batchSourcePath(file: File) {
  return (file.webkitRelativePath || file.name).replace(/\\/g, "/");
}

/**
 * Picks the files a batch should convert: no hidden files, no `.git`,
 * `node_modules` or macOS resource folders, in path order.
 */
export function selectBatchFiles(files: readonly File[]) {
  return [...files]
    .filter((file) => batchSourcePath(file).split("/").every((segment) => !HIDDEN_OR_TOOLING.test(segment)))
    .sort((left, right) => batchSourcePath(left).localeCompare(batchSourcePath(right), undefined, { numeric: true }));
}

/** Path segments safe to use inside a ZIP: no empty, `.` or `..` parts, no characters Windows rejects. */
export function safePathSegments(path: string) {
  return path
    .replace(/\\/g, "/")
    .split("/")
    .map((segment) => segment.replace(/[<>:"|?*\u0000-\u001f]/g, "-").replace(/[. ]+$/, "").trim())
    .filter((segment) => segment && segment !== "." && segment !== "..");
}

/** `docs/guide.docx` → `docs/guide.md`, adding `-2`, `-3`… when the path is taken. */
export function planOutputPath(sourcePath: string, used: Set<string>) {
  const segments = safePathSegments(sourcePath);
  const file = segments.pop() ?? "Untitled";
  const dot = file.lastIndexOf(".");
  const stem = (dot > 0 ? file.slice(0, dot) : file) || "Untitled";
  const directory = segments.length ? `${segments.join("/")}/` : "";
  let candidate = `${directory}${stem}.md`;
  for (let suffix = 2; used.has(candidate.toLowerCase()); suffix += 1) {
    candidate = `${directory}${stem}-${suffix}.md`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

/** A folder name for a document's images: lower case, no spaces, so links need no escaping. */
export function assetFolderName(outputPath: string) {
  const stem = (outputPath.split("/").pop() ?? "").replace(/\.md$/i, "");
  return (
    stem
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "document"
  );
}

const MARKDOWN_ASSET_LINK = /(!?)\[((?:[^\]\\\n]|\\.)*)\]\(assets\/([^)\s]+)((?:\s+"[^"\n]*")?)\)/g;
const HTML_ASSET_SRC = /(<img\b[^>]*?\bsrc=["'])assets\/([^"']+)(["'])/gi;

/**
 * Points `assets/<name>` links at `<folder>/<name>`, in the chosen link style.
 * `fileNames` maps an asset's name to its file name in the ZIP where the two differ.
 */
export function rewriteAssetLinks(
  markdown: string,
  folder: string,
  style: LinkStyle,
  fileNames: ReadonlyMap<string, string> = new Map(),
) {
  const targetFor = (name: string) => `${folder}/${fileNames.get(name) ?? name}`;
  return markdown
    .replace(MARKDOWN_ASSET_LINK, (_match, bang: string, text: string, name: string, title: string) => {
      const target = targetFor(name);
      if (style === "obsidian") return bang ? `![[${target}]]` : `[[${target}|${text.replace(/\\([\\[\]])/g, "$1") || name}]]`;
      return `${bang}[${text}](${target}${title})`;
    })
    .replace(HTML_ASSET_SRC, (_match, before: string, name: string, quote: string) => `${before}${targetFor(name)}${quote}`);
}

/** YAML front matter. Values are written as JSON strings, which YAML reads as-is. */
export function frontMatter(fields: Record<string, string | undefined>) {
  const lines = Object.entries(fields)
    .filter((entry): entry is [string, string] => Boolean(entry[1]))
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
  return `---\n${lines.join("\n")}\n---\n\n`;
}

function hasFrontMatter(markdown: string) {
  return /^---\r?\n[\s\S]*?\r?\n---\r?\n/.test(markdown);
}

export function buildConversionReport(entries: readonly ExportEntry[], failures: readonly ExportFailure[], exportedAt: Date) {
  const total = entries.length + failures.length;
  const lines = [
    "# Conversion report",
    "",
    `Converted ${entries.length} of ${total} file${total === 1 ? "" : "s"} with Markdown Lens on ${isoDate(exportedAt)}. Every file was converted in the browser; nothing was uploaded.`,
  ];
  if (entries.length) {
    lines.push("", "| Source | Markdown | Images | Warnings |", "| --- | --- | ---: | ---: |");
    for (const entry of entries) {
      lines.push(
        `| ${escapeTableCell(entry.sourcePath)} | ${escapeTableCell(entry.outputPath)} | ${entry.assetCount} | ${entry.warnings.length} |`,
      );
    }
  }
  const warned = entries.filter((entry) => entry.warnings.length);
  if (warned.length) {
    lines.push("", "## Warnings", "");
    for (const entry of warned) {
      for (const warning of entry.warnings) lines.push(`- **${escapeTableCell(entry.sourcePath)}**: ${warning}`);
    }
  }
  if (failures.length) {
    lines.push("", "## Not converted", "");
    for (const failure of failures) lines.push(`- **${escapeTableCell(failure.sourcePath)}**: ${failure.message}`);
  }
  return `${lines.join("\n")}\n`;
}

/** Builds the ZIP. Returns its bytes and where each document went. */
export async function buildMarkdownZip(
  documents: readonly ExportDocument[],
  failures: readonly ExportFailure[],
  options: BatchExportOptions,
) {
  const exportedAt = options.exportedAt ?? new Date();
  const used = new Set<string>(options.report ? ["conversion-report.md"] : []);
  const files: Zippable = {};
  const entries: ExportEntry[] = [];
  const usedFolders = new Set<string>();

  for (const document of documents) {
    const outputPath = planOutputPath(document.sourcePath, used);
    const directory = outputPath.includes("/") ? outputPath.slice(0, outputPath.lastIndexOf("/") + 1) : "";
    // "My Doc.md" and "my-doc.md" in one directory would share an image folder otherwise.
    let folder = `assets/${assetFolderName(outputPath)}`;
    for (let suffix = 2; usedFolders.has(`${directory}${folder}`); suffix += 1) {
      folder = `assets/${assetFolderName(outputPath)}-${suffix}`;
    }
    usedFolders.add(`${directory}${folder}`);
    // Asset names can come from a restored backup, so they are not trusted as ZIP paths.
    const usedAssetNames = new Set<string>();
    const assetFiles = document.assets.map((asset) => ({ asset, fileName: safeAssetFileName(asset.name, usedAssetNames) }));
    const fileNames = new Map<string, string>();
    for (const { asset, fileName } of assetFiles) {
      if (!fileNames.has(asset.name)) fileNames.set(asset.name, fileName);
    }
    let markdown = document.assets.length
      ? rewriteAssetLinks(document.markdown, folder, options.linkStyle, fileNames)
      : document.markdown;
    if (options.frontMatter && !hasFrontMatter(markdown)) {
      markdown =
        frontMatter({
          title: document.title,
          source: document.sourcePath,
          converted: isoDate(exportedAt),
          converter: document.converterId,
        }) + markdown;
    }
    files[outputPath] = strToU8(markdown);
    for (const { asset, fileName } of assetFiles) {
      const bytes = new Uint8Array(await asset.blob.arrayBuffer());
      files[`${directory}${folder}/${fileName}`] = ALREADY_COMPRESSED.test(fileName) ? [bytes, { level: 0 }] : bytes;
    }
    entries.push({ sourcePath: document.sourcePath, outputPath, assetCount: document.assets.length, warnings: document.warnings ?? [] });
  }

  if (options.report) files["conversion-report.md"] = strToU8(buildConversionReport(entries, failures, exportedAt));
  return { bytes: zipSync(files, { level: 6, mtime: exportedAt }), entries };
}

function isoDate(date: Date) {
  return date.toISOString().slice(0, 10);
}
