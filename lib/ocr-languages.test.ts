import { readFileSync } from "node:fs";
import { afterEach, describe, expect, test, vi } from "vitest";
import { removeOcrCharacterSpaces } from "@/lib/cjk-text";
import { OCR_LANGUAGES, ocrLanguageLabel, readOcrLanguage, writeOcrLanguage } from "@/lib/ocr-languages";
import { createOcrWorker } from "@/lib/ocr-worker";
import { groupPdfTextIntoLines } from "@/lib/pdf-to-markdown";

const createWorker = vi.hoisted(() => vi.fn());
vi.mock("tesseract.js", () => ({ createWorker }));

afterEach(() => {
  window.localStorage.clear();
  createWorker.mockReset();
});

describe("OCR languages", () => {
  test("every offered language has its data package, and the reverse", () => {
    const { dependencies } = JSON.parse(readFileSync("package.json", "utf8"));
    const packaged = Object.keys(dependencies)
      .filter((name) => name.startsWith("@tesseract.js-data/"))
      .map((name) => name.split("/")[1]);
    expect(OCR_LANGUAGES.map((language) => language.code as string).sort()).toEqual(packaged.sort());
  });

  test("remembers the choice and ignores unknown saved values", () => {
    expect(readOcrLanguage()).toBe("eng");
    writeOcrLanguage("jpn");
    expect(readOcrLanguage()).toBe("jpn");
    window.localStorage.setItem("markdown-lens-ocr-language", "../eng");
    expect(readOcrLanguage()).toBe("eng");
    expect(ocrLanguageLabel()).toBe("English");
  });

  test("fails when a language file cannot be loaded, although createWorker never settles", async () => {
    createWorker.mockImplementation((_language, _mode, options) => {
      queueMicrotask(() => options.errorHandler("Network error"));
      return new Promise(() => undefined);
    });
    await expect(createOcrWorker(() => undefined, new AbortController().signal, "hin")).rejects.toMatchObject({
      code: "ocr-unavailable",
      message: expect.stringContaining("Hindi"),
    });
    expect(createWorker.mock.calls[0][0]).toBe("hin");
  });
});

describe("Chinese and Japanese spacing", () => {
  test("drops single spaces between characters but keeps layout gaps and other scripts", () => {
    expect(removeOcrCharacterSpaces("東 京 タ ワ ー")).toBe("東京タワー");
    expect(removeOcrCharacterSpaces("姓名   年龄")).toBe("姓名   年龄");
    expect(removeOcrCharacterSpaces("한국 사람 and 中 文 text")).toBe("한국 사람 and 中文 text");
  });

  test("joins slightly separated characters on a PDF line and keeps wide gaps", () => {
    const span = (text: string, x: number) => ({ text, x, y: 100, width: 24, height: 12, fontSize: 12 });
    const line = (spans: ReturnType<typeof span>[]) =>
      groupPdfTextIntoLines({ pageNumber: 1, width: 600, height: 800, spans })[0].text;
    expect(line([span("東京", 0), span("都庁", 30)])).toBe("東京都庁");
    expect(line([span("姓名", 0), span("年龄", 36)])).toBe("姓名 年龄");
    expect(line([span("한국", 0), span("사람", 30)])).toBe("한국 사람");
  });
});
