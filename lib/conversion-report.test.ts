// @vitest-environment node
import { describe, expect, test } from "vitest";
import { conversionReportFacts, conversionWarnings } from "@/lib/conversion-report";
import type { ConversionReport } from "@/lib/workspace/types";

function report(overrides: Partial<ConversionReport>): ConversionReport {
  return { converterId: "pdf", usedOcr: false, warnings: [], statistics: {}, ...overrides } as ConversionReport;
}

describe("conversion report", () => {
  test("hides the retired generic PDF warning but keeps real ones", () => {
    const warnings = conversionWarnings(report({
      warnings: ["PDF layout is inferred; visually complex tables and multi-column pages should be reviewed.", "2 tables were rebuilt from the page layout. Check them against the original PDF."],
    }));
    expect(warnings).toEqual(["2 tables were rebuilt from the page layout. Check them against the original PDF."]);
    expect(conversionWarnings(undefined)).toEqual([]);
  });

  test("labels converters and statistics in plain words", () => {
    const facts = conversionReportFacts(report({
      converterId: "presentation",
      usedOcr: true,
      statistics: { durationMs: 1530, pages: 12, expandedBytes: 2048, tablesFound: 3, truncated: false },
    }));
    expect(facts).toEqual([
      { label: "Converter", value: "PowerPoint" },
      { label: "OCR", value: "Used locally" },
      { label: "Time", value: "1.5 s" },
      { label: "Pages", value: "12" },
      { label: "Unpacked size", value: "2.0 KB" },
      { label: "Tables found", value: "3" },
      { label: "Truncated", value: "No" },
    ]);
  });

  test("shows short durations in milliseconds", () => {
    const facts = conversionReportFacts(report({ statistics: { durationMs: 42.4 } }));
    expect(facts.find((fact) => fact.label === "Time")?.value).toBe("42 ms");
  });
});
