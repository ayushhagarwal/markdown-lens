import { readLocalPreference, writeLocalPreference } from "@/lib/local-preference";

/**
 * Languages offered for local OCR. Each needs its `@tesseract.js-data` package in
 * package.json; scripts/copy-ocr-data.mjs then serves the file from this site.
 */
export const OCR_LANGUAGES = [
  { code: "eng", label: "English", nativeLabel: "English" },
  { code: "chi_sim", label: "Chinese (Simplified)", nativeLabel: "简体中文" },
  { code: "fra", label: "French", nativeLabel: "Français" },
  { code: "deu", label: "German", nativeLabel: "Deutsch" },
  { code: "hin", label: "Hindi", nativeLabel: "हिन्दी" },
  { code: "ita", label: "Italian", nativeLabel: "Italiano" },
  { code: "jpn", label: "Japanese", nativeLabel: "日本語" },
  { code: "kor", label: "Korean", nativeLabel: "한국어" },
  { code: "por", label: "Portuguese", nativeLabel: "Português" },
  { code: "spa", label: "Spanish", nativeLabel: "Español" },
] as const;

export type OcrLanguage = (typeof OCR_LANGUAGES)[number]["code"];

export const DEFAULT_OCR_LANGUAGE: OcrLanguage = "eng";

const OCR_LANGUAGE_KEY = "markdown-lens-ocr-language";

export function isOcrLanguage(value: unknown): value is OcrLanguage {
  return OCR_LANGUAGES.some((language) => language.code === value);
}

export function ocrLanguageLabel(code: OcrLanguage = DEFAULT_OCR_LANGUAGE) {
  return OCR_LANGUAGES.find((language) => language.code === code)?.label ?? code;
}

/** The language chosen last time on this device. */
export function readOcrLanguage(): OcrLanguage {
  const saved = readLocalPreference(OCR_LANGUAGE_KEY);
  return isOcrLanguage(saved) ? saved : DEFAULT_OCR_LANGUAGE;
}

export function writeOcrLanguage(language: OcrLanguage) {
  writeLocalPreference(OCR_LANGUAGE_KEY, language);
}
