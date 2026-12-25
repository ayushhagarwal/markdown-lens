// @vitest-environment node
import { expect, test } from "vitest";
import { formatExcelNumber, numberFormatKind } from "@/lib/converters/xlsx-format";

test.each([
  [0, "General", "number"],
  [14, undefined, "date"],
  [22, undefined, "datetime"],
  [164, "yyyy\\-mm\\-dd", "date"],
  [164, '[$-409]d "de" mmmm;@', "date"],
  [164, "mmm", "date"],
  [164, "h:mm AM/PM", "time"],
  [164, "mm:ss", "time"],
  [164, "dd/mm/yyyy hh:mm", "datetime"],
  [164, "[h]:mm:ss", "duration"],
  [164, '#,##0.00 "days"', "number"],
  [164, "[Red]0.00", "number"],
  [164, "0.00E+00", "number"],
  [164, "_-[$€-2]* #,##0.00_-", "number"],
])("format %s %s is %s", (id, code, kind) => {
  expect(numberFormatKind(id, code)).toBe(kind);
});

test("formats dates in both Excel date systems", () => {
  expect(formatExcelNumber("46000", "date")).toBe("2025-12-09");
  expect(formatExcelNumber("1", "date")).toBe("1900-01-01");
  expect(formatExcelNumber("61", "date")).toBe("1900-03-01");
  expect(formatExcelNumber("44538", "date", true)).toBe("2025-12-09");
  expect(formatExcelNumber("46000.604166666664", "datetime")).toBe("2025-12-09 14:30");
  // Rounds up to midnight rather than showing 24:00.
  expect(formatExcelNumber("45999.9999999", "datetime")).toBe("2025-12-09 00:00");
});

test("formats times, durations and percentages without losing precision", () => {
  expect(formatExcelNumber("0.52100694444", "time")).toBe("12:30:15");
  expect(formatExcelNumber("1.5", "duration")).toBe("36:00");
  expect(formatExcelNumber("0.125", numberFormatKind(9))).toBe("12.5%");
  expect(formatExcelNumber("0.5", numberFormatKind(10))).toBe("50.00%");
  expect(formatExcelNumber("0.07", numberFormatKind(9))).toBe("7%");
});

test("keeps numbers that are not valid dates", () => {
  for (const raw of ["-1", "0", "9999999", "abc", ""]) expect(formatExcelNumber(raw, "date")).toBe(raw);
  expect(formatExcelNumber("1234.5", "number")).toBe("1234.5");
});
