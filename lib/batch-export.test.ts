import { strFromU8, unzipSync } from "fflate";
import { describe, expect, test } from "vitest";
import {
  assetFolderName,
  buildConversionReport,
  buildMarkdownZip,
  frontMatter,
  planOutputPath,
  rewriteAssetLinks,
  safePathSegments,
  selectBatchFiles,
} from "./batch-export.ts";

const png = () => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" });
const fileAt = (path: string) => {
  const file = new File(["x"], path.split("/").pop()!);
  Object.defineProperty(file, "webkitRelativePath", { value: path });
  return file;
};

describe("paths", () => {
  test("mirrors the source path and never escapes the ZIP", () => {
    const used = new Set<string>();
    expect(planOutputPath("docs/guide.docx", used)).toBe("docs/guide.md");
    expect(planOutputPath("docs/guide.pdf", used)).toBe("docs/guide-2.md");
    expect(planOutputPath("DOCS/Guide.html", used)).toBe("DOCS/Guide-3.md");
    expect(planOutputPath("../../etc/passwd", used)).toBe("etc/passwd.md");
    expect(safePathSegments("a/./b\\c/../d:e")).toEqual(["a", "b", "c", "d-e"]);
  });

  test("names image folders without spaces or accents", () => {
    expect(assetFolderName("docs/Café Notes 2.md")).toBe("cafe-notes-2");
    expect(assetFolderName("docs/!!!.md")).toBe("document");
  });

  test("skips hidden files and tooling folders, in path order", () => {
    const picked = selectBatchFiles([
      fileAt("site/b.md"),
      fileAt("site/.DS_Store"),
      fileAt("site/node_modules/pkg/readme.md"),
      fileAt("site/.git/HEAD"),
      fileAt("site/a10.md"),
      fileAt("site/a2.md"),
    ]);
    expect(picked.map((file) => file.webkitRelativePath)).toEqual(["site/a2.md", "site/a10.md", "site/b.md"]);
  });
});

describe("links", () => {
  const markdown = '![Chart](assets/chart.png "Q1")\n[Attachment](assets/data.csv)\n<img src="assets/logo.png" alt="">';

  test("standard Markdown keeps relative links into the document's folder", () => {
    expect(rewriteAssetLinks(markdown, "assets/report", "markdown")).toBe(
      '![Chart](assets/report/chart.png "Q1")\n[Attachment](assets/report/data.csv)\n<img src="assets/report/logo.png" alt="">',
    );
  });

  test("Obsidian style writes embeds and wiki links", () => {
    expect(rewriteAssetLinks(markdown, "assets/report", "obsidian")).toBe(
      '![[assets/report/chart.png]]\n[[assets/report/data.csv|Attachment]]\n<img src="assets/report/logo.png" alt="">',
    );
  });

  test("moves links whose text has brackets", () => {
    const bracketed = "![Figure \\[NASA\\]](assets/m.png) [Data \\[1\\]](assets/d.csv)";
    expect(rewriteAssetLinks(bracketed, "assets/a", "markdown")).toBe(
      "![Figure \\[NASA\\]](assets/a/m.png) [Data \\[1\\]](assets/a/d.csv)",
    );
    expect(rewriteAssetLinks(bracketed, "assets/a", "obsidian")).toBe("![[assets/a/m.png]] [[assets/a/d.csv|Data [1]]]");
  });

  test("leaves other links alone", () => {
    const other = "[Site](https://example.com/assets/x.png) and ![](other/assets/x.png)";
    expect(rewriteAssetLinks(other, "assets/a", "markdown")).toBe(other);
  });
});

test("front matter quotes values so YAML reads them literally", () => {
  expect(frontMatter({ title: 'Q1: "Plan"', source: "a.docx", converter: undefined })).toBe(
    '---\ntitle: "Q1: \\"Plan\\""\nsource: "a.docx"\n---\n\n',
  );
});

test("the report lists conversions, warnings and failures", () => {
  const report = buildConversionReport(
    [{ sourcePath: "scan.pdf", outputPath: "scan.md", assetCount: 0, warnings: ["Page 2 had low OCR confidence."] }],
    [{ sourcePath: "deck.key", message: "Skipped: not a supported format." }],
    new Date("2026-12-09T10:00:00Z"),
  );
  expect(report).toContain("Converted 1 of 2 files with Markdown Lens on 2026-12-09.");
  expect(report).toContain("| scan.pdf | scan.md | 0 | 1 |");
  expect(report).toContain("- **scan.pdf**: Page 2 had low OCR confidence.");
  expect(report).toContain("## Not converted\n\n- **deck.key**: Skipped: not a supported format.");
});

test("builds a ZIP with Markdown, per-document images and a report", async () => {
  const { bytes, entries } = await buildMarkdownZip(
    [
      { sourcePath: "docs/Plan.docx", title: "Plan", markdown: "# Plan\n\n![Diagram](assets/image1.png)\n", assets: [{ name: "image1.png", blob: png() }], converterId: "word" },
      { sourcePath: "docs/plan.pdf", title: "plan", markdown: "# plan\n\n![Scan](assets/image1.png)\n", assets: [{ name: "image1.png", blob: png() }] },
      { sourcePath: "notes.md", title: "Notes", markdown: "---\ntitle: Mine\n---\n\nBody\n", assets: [] },
    ],
    [],
    { linkStyle: "markdown", frontMatter: true, report: true, exportedAt: new Date("2026-12-09T10:00:00Z") },
  );
  const files = unzipSync(bytes);
  expect(Object.keys(files).sort()).toEqual([
    "conversion-report.md",
    "docs/Plan.md",
    "docs/assets/plan-2/image1.png",
    "docs/assets/plan/image1.png",
    "docs/plan-2.md",
    "notes.md",
  ]);
  expect(strFromU8(files["docs/Plan.md"])).toBe(
    '---\ntitle: "Plan"\nsource: "docs/Plan.docx"\nconverted: "2026-12-09"\nconverter: "word"\n---\n\n# Plan\n\n![Diagram](assets/plan/image1.png)\n',
  );
  expect(strFromU8(files["docs/plan-2.md"])).toContain("![Scan](assets/plan-2/image1.png)");
  // A file that already has front matter keeps its own.
  expect(strFromU8(files["notes.md"])).toBe("---\ntitle: Mine\n---\n\nBody\n");
  expect(entries.map((entry) => entry.outputPath)).toEqual(["docs/Plan.md", "docs/plan-2.md", "notes.md"]);
});

test("asset names cannot place files outside the document's image folder", async () => {
  const { bytes } = await buildMarkdownZip(
    [
      {
        sourcePath: "note.md",
        title: "Note",
        markdown: "![A](assets/../../../evil.sh)\n![B](assets/chart.png)\n",
        assets: ["../../../evil.sh", "..", "chart.png", "Chart.png"].map((name) => ({ name, blob: png() })),
      },
    ],
    [],
    { linkStyle: "markdown", frontMatter: false, report: false },
  );
  const files = unzipSync(bytes);
  expect(Object.keys(files).sort()).toEqual([
    "assets/note/Chart-2.png",
    "assets/note/asset",
    "assets/note/chart.png",
    "assets/note/evil.sh",
    "note.md",
  ]);
  expect(strFromU8(files["note.md"])).toBe("![A](assets/note/evil.sh)\n![B](assets/note/chart.png)\n");
});
