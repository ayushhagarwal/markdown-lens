import type { ConversionReport } from "@/lib/workspace/types";

/**
 * Before 2.2.1 every PDF carried this note as a warning, so every PDF showed a
 * "review before you export" banner. It is no longer added; hide it on
 * documents converted earlier.
 */
const RETIRED_WARNINGS = new Set([
  "PDF layout is inferred; visually complex tables and multi-column pages should be reviewed.",
]);

/** Warnings worth acting on: what the banner, badge and report show. */
export function conversionWarnings(report: ConversionReport | undefined) {
  return report?.warnings.filter((warning) => !RETIRED_WARNINGS.has(warning)) ?? [];
}

const CONVERTER_LABELS: Record<string, string> = {
  pdf: "PDF",
  word: "Word",
  presentation: "PowerPoint",
  spreadsheet: "Excel",
  html: "HTML",
  csv: "CSV / TSV",
  json: "JSON",
  xml: "XML",
  epub: "EPUB",
  image: "Image",
  archive: "ZIP",
  "legacy-office": "Legacy Office",
  markdown: "Markdown",
};

const STATISTIC_LABELS: Record<string, string> = {
  durationMs: "Time",
  ocrPages: "OCR pages",
  ocrConfidence: "OCR confidence",
  expandedBytes: "Unpacked size",
};

export type ReportFact = { label: string; value: string };

/** Human-readable facts for the conversion report, in display order. */
export function conversionReportFacts(report: ConversionReport): ReportFact[] {
  const facts: ReportFact[] = [
    { label: "Converter", value: CONVERTER_LABELS[report.converterId] ?? report.converterId },
    { label: "OCR", value: report.usedOcr ? "Used locally" : "Not used" },
  ];
  for (const [key, value] of Object.entries(report.statistics)) {
    facts.push({ label: STATISTIC_LABELS[key] ?? sentenceCase(key), value: formatStatistic(key, value) });
  }
  return facts;
}

function formatStatistic(key: string, value: number | string | boolean) {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string") return value;
  if (key === "durationMs") return value < 1000 ? `${Math.max(0, Math.round(value))} ms` : `${(value / 1000).toFixed(1)} s`;
  if (key === "expandedBytes") return formatBytes(value);
  return value.toLocaleString("en-US");
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function sentenceCase(key: string) {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
