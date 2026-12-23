/**
 * Turns stored Excel numbers into the values people see. Dates are written as ISO 8601
 * so they read the same everywhere; percentages keep their full precision.
 */

export type NumberKind = "number" | "date" | "time" | "datetime" | "duration" | { percentDecimals: number };

/** Built-in formats that never appear in styles.xml. 27-36 and 50-58 are East Asian dates. */
function builtInKind(id: number): NumberKind {
  if (id === 9) return { percentDecimals: 0 };
  if (id === 10) return { percentDecimals: 2 };
  if (id === 22) return "datetime";
  if (id === 46) return "duration";
  if ((id >= 18 && id <= 21) || id === 32 || id === 33 || id === 45 || id === 47) return "time";
  if ((id >= 14 && id <= 17) || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)) return "date";
  return "number";
}

export function numberFormatKind(id: number, code?: string): NumberKind {
  if (code === undefined) return builtInKind(id);
  // Only the first section applies to positive numbers. Quoted text, escaped characters,
  // padding and fill characters are literals.
  const section = code.replace(/"[^"]*"|\\.|_.|\*./g, "").split(";")[0];
  if (/\[(?:h+|m+|s+)\]/i.test(section)) return "duration";
  const symbols = section.replace(/\[[^\]]*\]/g, "").replace(/general/gi, "").replace(/AM\/PM|A\/P/gi, "h");
  if (symbols.includes("%")) {
    return { percentDecimals: /\.([0#?]+)/.exec(symbols)?.[1].length ?? 0 };
  }
  const hasTime = /[hs]/i.test(symbols);
  const hasDate = /[yd]/i.test(symbols) || (!hasTime && /m/i.test(symbols));
  if (hasDate) return hasTime ? "datetime" : "date";
  return hasTime ? "time" : "number";
}

const SECONDS_PER_DAY = 86_400;
/** 9999-12-31, Excel's last date. */
const MAX_SERIAL = 2_958_466;

export function formatExcelNumber(raw: string, kind: NumberKind, date1904 = false) {
  if (kind === "number" || raw.trim() === "") return raw;
  const value = Number(raw);
  if (!Number.isFinite(value)) return raw;
  if (typeof kind === "object") {
    const percent = Number((value * 100).toPrecision(12));
    const decimals = String(percent).split(".")[1]?.length ?? 0;
    return `${decimals < kind.percentDecimals ? percent.toFixed(kind.percentDecimals) : percent}%`;
  }
  if (value < 0 || value >= MAX_SERIAL) return raw;

  const totalSeconds = Math.round(value * SECONDS_PER_DAY);
  const days = Math.floor(totalSeconds / SECONDS_PER_DAY);
  const seconds = totalSeconds % SECONDS_PER_DAY;
  if (kind === "duration") return clock(totalSeconds);
  if (kind === "time") return clock(seconds);
  const date = serialDate(days, date1904);
  // A zero serial is an empty date in Excel ("1900-01-00"), so the number is clearer.
  if (!date) return raw;
  return kind === "date" ? date : `${date} ${clock(seconds)}`;
}

function clock(totalSeconds: number) {
  const pad = (value: number) => String(value).padStart(2, "0");
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  return `${pad(Math.floor(totalSeconds / 3600))}:${pad(minutes)}${seconds ? `:${pad(seconds)}` : ""}`;
}

function serialDate(days: number, date1904: boolean) {
  if (date1904) return isoDate(Date.UTC(1904, 0, 1 + days));
  if (days === 0) return null;
  // Excel treats 1900 as a leap year, so serial 60 is a day that never existed.
  if (days === 60) return "1900-02-29";
  return isoDate(Date.UTC(1899, 11, (days < 60 ? 31 : 30) + days));
}

function isoDate(time: number) {
  return new Date(time).toISOString().slice(0, 10);
}
