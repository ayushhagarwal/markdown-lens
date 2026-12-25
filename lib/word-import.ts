import {
  convertWordHtmlToMarkdown,
  NoExtractableWordTextError,
} from "@/lib/word-to-markdown";
import { strFromU8, strToU8, zipSync } from "fflate";
import { extractBoundedZip } from "@/lib/converters/bounded-zip";
import {
  DEFAULT_CONVERSION_LIMITS,
  type ConversionLimits,
} from "@/lib/converters/types";
import { EquationPlaceholders } from "@/lib/converters/omml";
import { ConverterError } from "@/lib/converters/error";
import { isSafeImageAssetMimeType, normalizeMimeType } from "@/lib/asset-mime";
import { yieldToBrowser } from "@/lib/yield-to-browser";

const WORD_SIZE_LIMIT_BYTES = 100 * 1024 * 1024;

export type WordImportProgress = {
  stage: "reading" | "converting" | "finishing";
};

class WordImportError extends Error {
  code: "too-large" | "legacy-doc" | "invalid" | "no-text" | "resource-limit" | "unknown";

  constructor(code: WordImportError["code"], message: string) {
    super(message);
    this.name = "WordImportError";
    this.code = code;
  }
}

type MammothModule = typeof import("mammoth");
type TurndownModule = typeof import("turndown");

/** Parts whose text ends up in the Markdown. */
const WORD_TEXT_PART = /^word\/(?:document|footnotes|endnotes|comments)\d*\.xml$/;

const WORD_STYLE_MAP = [
  "p[style-name='Title'] => h1:fresh",
  "p[style-name='Subtitle'] => p:fresh",
  "p[style-name='Heading 1'] => h2:fresh",
  "p[style-name='Heading 2'] => h3:fresh",
  "p[style-name='Heading 3'] => h4:fresh",
  "p[style-name='Heading 4'] => h5:fresh",
  "p[style-name='Heading 5'] => h6:fresh",
  "p[style-name='Heading 6'] => h6:fresh",
  "r[style-name='Code'] => code",
  // Not "fresh", so paragraphs that follow each other, one per line of code, make one block.
  "p[style-name='Code'] => pre:separator('\n')",
  "p[style-name='Source Code'] => pre:separator('\n')",
  "p[style-name='Preformatted Text'] => pre:separator('\n')",
  "p[style-name='HTML Preformatted'] => pre:separator('\n')",
  "strike => del",
  "comment-reference => sup",
];

export async function importWordAsMarkdown(
  file: File,
  onProgress: (progress: WordImportProgress) => void,
  limits: ConversionLimits = DEFAULT_CONVERSION_LIMITS,
  signal: AbortSignal = new AbortController().signal,
) {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "doc") {
    throw new WordImportError(
      "legacy-doc",
      "Legacy .doc files are not converted in-browser. Open the document in Word or Google Docs, save/export it as .docx, then upload it again.",
    );
  }

  if (file.size > WORD_SIZE_LIMIT_BYTES) {
    throw new WordImportError("too-large", "Word files must be 100 MB or smaller.");
  }

  try {
    onProgress({ stage: "reading" });
    const [{ default: mammothDefault, ...mammothNamespace }, turndownModule, { gfm }] =
      await Promise.all([
        import("mammoth"),
        import("turndown"),
        import("turndown-plugin-gfm"),
      ]);
    const mammoth = resolveDefaultModule(mammothDefault, mammothNamespace) as MammothModule;
    const TurndownService = resolveDefaultModule(
      turndownModule.default,
      turndownModule,
    ) as TurndownModule;
    const title = file.name.replace(/\.docx$/i, "") || "Imported Word Document";
    const { entries } = await extractBoundedZip(
      file,
      {
        signal,
        onProgress: () => undefined,
        limits: { ...limits, maxArchiveEntries: limits.maxOfficePackageEntries },
      },
      (entry) =>
        !entry.directory &&
        (entry.name === "[Content_Types].xml" ||
          entry.name.startsWith("_rels/") ||
          entry.name.startsWith("word/")),
    );
    const equations = new EquationPlaceholders(placeholderId());
    for (const path of Object.keys(entries).filter((name) => WORD_TEXT_PART.test(name))) {
      const xml = strFromU8(entries[path]);
      const replaced = equations.replaceIn(xml);
      if (replaced !== xml) entries[path] = strToU8(replaced);
    }
    const packageBytes = zipSync(entries, { level: 0 });
    const arrayBuffer = packageBytes.slice().buffer;
    let imageCount = 0;
    let totalImageBytes = 0;
    let omittedImageCount = 0;
    const assets: Array<{
      name: string;
      mimeType: string;
      blob: Blob;
      altText: string;
      sourceLocation: string;
    }> = [];

    onProgress({ stage: "converting" });
    const result = await mammoth.convertToHtml(
      { arrayBuffer },
      {
        styleMap: WORD_STYLE_MAP,
        includeDefaultStyleMap: true,
        convertImage: mammoth.images.imgElement(async (image) => {
          imageCount += 1;
          // The author's own description; Mammoth has it, but its types do not say so.
          const altText = (image as { altText?: string }).altText?.replace(/\s+/g, " ").trim();
          if (imageCount > limits.maxAssets) {
            throw new WordImportError(
              "resource-limit",
              "This Word document contains too many embedded images.",
            );
          }
          // The content type comes from the untrusted package; never store a scriptable type
          // (SVG, HTML) behind a same-origin blob URL.
          if (!isSafeImageAssetMimeType(image.contentType)) {
            omittedImageCount += 1;
            return { src: "", alt: altText || "embedded image omitted (unsupported type)" } as { src: string };
          }
          const mimeType = normalizeMimeType(image.contentType);
          const extension = extensionForImageType(mimeType);
          const name = `embedded-image-${imageCount}.${extension}`;
          const imageBuffer = await image.readAsArrayBuffer();
          if (imageBuffer.byteLength > limits.maxAssetBytes) {
            throw new WordImportError(
              "resource-limit",
              "This Word document contains an embedded image that is too large.",
            );
          }
          totalImageBytes += imageBuffer.byteLength;
          if (totalImageBytes > limits.maxTotalAssetBytes) {
            throw new WordImportError(
              "resource-limit",
              "This Word document contains too much embedded image data.",
            );
          }
          assets.push({
            name,
            mimeType,
            blob: new Blob([imageBuffer], { type: mimeType }),
            altText: altText || `Embedded image ${imageCount}`,
            sourceLocation: `word/${name}`,
          });
          return {
            src: `assets/${name}`,
            alt: altText || `embedded image ${imageCount} (${mimeType})`,
          } as { src: string };
        }),
      },
    );

    onProgress({ stage: "finishing" });
    if (result.value.length > limits.maxGeneratedHtmlChars) {
      throw new WordImportError(
        "resource-limit",
        "This Word document expands to too much HTML to convert safely.",
      );
    }
    const converted = convertWordHtmlToMarkdown({
      html: result.value,
      title,
      dependencies: { TurndownService, gfm },
      imageCount,
      escapeDollars: equations.equations.length > 0,
    });
    const markdown = equations.equations.length ? `${equations.restoreIn(converted)}\n` : converted;
    const equationCount = equations.equations.length - equations.failed;
    if (markdown.length > limits.maxGeneratedMarkdownChars) {
      throw new WordImportError(
        "resource-limit",
        "This Word document would generate more Markdown than can be opened safely.",
      );
    }

    await yieldToBrowser();

    return {
      markdown,
      title,
      imageCount,
      assets,
      equationCount,
      warnings: [
        ...(equationCount
          ? [`${equationCount} equation${equationCount === 1 ? " was" : "s were"} converted to LaTeX. Check ${equationCount === 1 ? "it" : "them"} against the original.`]
          : []),
        ...(equations.failed
          ? [`${equations.failed} equation${equations.failed === 1 ? "" : "s"} could not be converted and ${equations.failed === 1 ? "is" : "are"} marked in the text.`]
          : []),
        ...result.messages.map((message) => message.message),
        ...(omittedImageCount
          ? [`${omittedImageCount} embedded image(s) used an unsupported type (such as SVG) and were omitted.`]
          : []),
      ],
    };
  } catch (error) {
    if (error instanceof WordImportError) throw error;
    if (error instanceof ConverterError && error.code === "archive-limit") {
      throw new WordImportError("resource-limit", error.message);
    }
    if (error instanceof NoExtractableWordTextError) {
      throw new WordImportError(
        "no-text",
        "This Word document has no extractable text to convert.",
      );
    }
    if (
      error instanceof Error &&
      /zip|end of central directory|invalid|corrupt|package/i.test(error.message)
    ) {
      throw new WordImportError(
        "invalid",
        "This Word document could not be read. It may be invalid or corrupt.",
      );
    }
    throw new WordImportError(
      "unknown",
      "Could not convert this Word document. Please try another .docx file.",
    );
  }
}

function extensionForImageType(contentType: string) {
  if (contentType === "image/png") return "png";
  if (contentType === "image/gif") return "gif";
  if (contentType === "image/webp") return "webp";
  if (contentType === "image/avif") return "avif";
  if (contentType === "image/bmp") return "bmp";
  return "jpg";
}

/** Random letters, so document text cannot collide with an equation placeholder. */
function placeholderId() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return `MDLEQ${Array.from(bytes, (byte) => String.fromCharCode(65 + (byte % 26))).join("")}`;
}

function resolveDefaultModule<TDefault, TNamespace>(defaultExport: TDefault, namespace: TNamespace) {
  return defaultExport ?? namespace;
}
