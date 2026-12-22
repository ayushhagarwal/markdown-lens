/**
 * Reads text files that are not UTF-8. A byte-order mark, valid UTF-8 and an encoding named
 * in the file are trusted in that order; otherwise the encoding is estimated from the bytes.
 */

const SAMPLE_BYTES = 256 * 1024;

const ENCODING_LABELS: Record<string, string> = {
  "shift_jis": "Japanese (Shift_JIS)",
  "euc-jp": "Japanese (EUC-JP)",
  "gb18030": "Simplified Chinese (GB18030)",
  "big5": "Traditional Chinese (Big5)",
  "euc-kr": "Korean (EUC-KR)",
  "windows-1251": "Cyrillic (Windows-1251)",
  "windows-1252": "Western European (Windows-1252)",
};

export type DecodedText = { text: string; encoding: string; /** Set when the encoding was estimated. */ warning?: string };

export async function readTextFile(file: File, format?: "html" | "xml") {
  return decodeText(new Uint8Array(await file.arrayBuffer()), format);
}

export function decodeText(bytes: Uint8Array, format?: "html" | "xml"): DecodedText {
  const marked = byteOrderMark(bytes) ?? unmarkedUtf16(bytes);
  if (marked) return { text: new TextDecoder(marked).decode(bytes), encoding: marked };

  const utf8 = tryDecode(bytes, "utf-8");
  if (utf8 !== null) return { text: utf8, encoding: "utf-8" };

  const declared = format && declaredEncoding(bytes, format);
  if (declared && declared !== "utf-8") {
    const text = tryDecode(bytes, declared);
    if (text !== null) return { text, encoding: declared };
  }

  const encoding = estimateEncoding(bytes);
  return {
    text: new TextDecoder(encoding).decode(bytes),
    encoding,
    warning: `This file is not UTF-8. It was read as ${ENCODING_LABELS[encoding]}. If characters look wrong, save it as UTF-8 and open it again.`,
  };
}

function tryDecode(bytes: Uint8Array, encoding: string) {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function byteOrderMark(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  return null;
}

/** UTF-16 text that is mostly ASCII has a zero in every other byte. */
function unmarkedUtf16(bytes: Uint8Array) {
  const length = Math.min(bytes.length, 4096) & ~1;
  if (length < 4) return null;
  let even = 0;
  let odd = 0;
  for (let index = 0; index < length; index += 2) {
    if (bytes[index] === 0) even += 1;
    if (bytes[index + 1] === 0) odd += 1;
  }
  const pairs = length / 2;
  if (odd / pairs > 0.6 && even / pairs < 0.05) return "utf-16le";
  if (even / pairs > 0.6 && odd / pairs < 0.05) return "utf-16be";
  return null;
}

function declaredEncoding(bytes: Uint8Array, format: "html" | "xml") {
  const head = new TextDecoder("windows-1252").decode(bytes.subarray(0, 2048));
  const label = (format === "xml" ? /<\?xml[^>]*\bencoding=["']([\w.:-]+)/i : /<meta[^>]*\bcharset=["']?\s*([\w.:-]+)/i).exec(head)?.[1];
  if (!label) return null;
  try {
    return new TextDecoder(label).encoding;
  } catch {
    return null;
  }
}

type ByteRange = (byte: number) => boolean;
const between = (low: number, high: number): ByteRange => (byte) => byte >= low && byte <= high;

type DoubleByteEncoding = {
  name: string;
  isLead: ByteRange;
  /** Characters that ordinary text in this encoding is mostly made of. */
  isCommon: (lead: number, trail: number) => boolean;
  /** Characters that must appear, for encodings whose ranges overlap others. */
  requires?: ByteRange;
};

/** In order of preference when two encodings fit equally well. */
const DOUBLE_BYTE_ENCODINGS: DoubleByteEncoding[] = [
  { name: "shift_jis", isLead: (byte) => between(0x81, 0x9f)(byte) || between(0xe0, 0xfc)(byte), isCommon: (lead) => between(0x81, 0x83)(lead) || between(0x88, 0x98)(lead) },
  // Kana (lead bytes A4 and A5) separate Japanese from Chinese and Korean.
  { name: "euc-jp", isLead: between(0xa1, 0xfe), isCommon: (lead, trail) => trail >= 0xa1 && (between(0xa1, 0xa5)(lead) || between(0xb0, 0xcf)(lead)), requires: between(0xa4, 0xa5) },
  { name: "euc-kr", isLead: between(0x81, 0xfe), isCommon: (lead, trail) => trail >= 0xa1 && (between(0xa1, 0xa3)(lead) || between(0xb0, 0xc8)(lead)) },
  { name: "gb18030", isLead: between(0x81, 0xfe), isCommon: (lead, trail) => trail >= 0xa1 && (between(0xa1, 0xa3)(lead) || between(0xb0, 0xd7)(lead)) },
  { name: "big5", isLead: between(0x81, 0xfe), isCommon: (lead) => between(0xa1, 0xa3)(lead) || between(0xa4, 0xc6)(lead) },
];

function estimateEncoding(bytes: Uint8Array) {
  const sample = bytes.subarray(0, SAMPLE_BYTES);
  let best = { name: "", score: 0 };
  for (const encoding of DOUBLE_BYTE_ENCODINGS) {
    const score = doubleByteScore(sample, encoding);
    if (score > 0.8 && score > best.score && tryDecode(bytes, encoding.name) !== null) best = { name: encoding.name, score };
  }
  return best.name || (looksCyrillic(sample) ? "windows-1251" : "windows-1252");
}

/** Share of non-ASCII characters that are common in the encoding, or 0 when it does not fit. */
function doubleByteScore(bytes: Uint8Array, { isLead, isCommon, requires }: DoubleByteEncoding) {
  let characters = 0;
  let common = 0;
  let adjacent = 0;
  let required = !requires;
  let previousEnd = -1;
  for (let index = 0; index < bytes.length; index += 1) {
    const lead = bytes[index];
    if (lead < 0x80) continue;
    characters += 1;
    if (!isLead(lead) || index + 1 >= bytes.length) continue;
    if (isCommon(lead, bytes[index + 1])) common += 1;
    if (requires?.(lead)) required = true;
    if (previousEnd === index) adjacent += 1;
    index += 1;
    previousEnd = index + 1;
  }
  // Accented letters and curly quotes in Western text are isolated; East Asian characters come in runs.
  if (!required || characters === 0 || adjacent / characters < 0.3) return 0;
  return common / characters;
}

/** Cyrillic words are runs of bytes from C0 up; accented Western letters rarely sit side by side. */
function looksCyrillic(bytes: Uint8Array) {
  let letters = 0;
  let inRuns = 0;
  let run = 0;
  for (let index = 0; index <= bytes.length; index += 1) {
    if (index < bytes.length && bytes[index] >= 0xc0) {
      run += 1;
      continue;
    }
    letters += run;
    if (run >= 3) inRuns += run;
    run = 0;
  }
  return letters > 0 && inRuns / letters > 0.6;
}
