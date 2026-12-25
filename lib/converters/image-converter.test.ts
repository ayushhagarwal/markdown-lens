import { File as NodeFile } from "node:buffer";
import { describe, expect, test, vi } from "vitest";
import {
  assertImageBudget,
  formatExtractedText,
  imageConverter,
  parseImageHeader,
} from "@/lib/converters/image-converter";
import { DEFAULT_CONVERSION_LIMITS } from "@/lib/converters/types";

describe("image header budgets", () => {
  test("reads PNG dimensions without decoding pixels", () => {
    const bytes = pngHeader(800, 600);
    expect(parseImageHeader(bytes)).toEqual({
      width: 800,
      height: 600,
      animated: false,
    });
    expect(() =>
      assertImageBudget(parseImageHeader(bytes), DEFAULT_CONVERSION_LIMITS),
    ).not.toThrow();
  });

  test("rejects extreme dimensions and animation metadata", () => {
    expect(() =>
      assertImageBudget(
        { width: 50_000, height: 50_000, animated: false },
        DEFAULT_CONVERSION_LIMITS,
      ),
    ).toThrow("width, height, pixel, or frame limit");
    expect(() =>
      assertImageBudget(
        { width: 100, height: 100, animated: true },
        DEFAULT_CONVERSION_LIMITS,
      ),
    ).toThrow("width, height, pixel, or frame limit");
  });

  test("opens a JPEG whose size comes after more than 64 KB of metadata", async () => {
    const segment = (marker: number, data: number[]) => [0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 0xff, ...data];
    const metadata = segment(0xe2, new Array<number>(60_000).fill(1));
    const bytes = new Uint8Array([0xff, 0xd8, ...metadata, ...metadata, ...segment(0xc0, [8, 1, 0x90, 2, 0x58, 1, 1, 0x11, 0])]);
    class DecodedImage {
      naturalWidth = 600;
      naturalHeight = 400;
      onload = () => undefined;
      set src(_url: string) {
        queueMicrotask(() => this.onload());
      }
    }
    vi.stubGlobal("Image", DecodedImage);
    vi.stubGlobal("URL", { createObjectURL: () => "blob:test", revokeObjectURL: () => undefined });
    try {
      const result = await imageConverter.convert(
        new NodeFile([bytes], "photo.jpg", { type: "image/jpeg" }) as unknown as File,
        {},
        { signal: new AbortController().signal, onProgress: () => undefined, limits: DEFAULT_CONVERSION_LIMITS },
      );
      expect(result.markdown).toContain("Dimensions: 600 × 400");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("puts OCR text in a fence so formulas and images stay literal", () => {
    const section = formatExtractedText("![opened](https://attacker.invalid/pixel)\n$E=mc^2$");
    expect(section.startsWith("## Extracted text\n\n```text\n")).toBe(true);
    expect(section).toContain("![opened](https://attacker.invalid/pixel)\n$E=mc^2$");
    expect(section.endsWith("\n```")).toBe(true);
    expect(formatExtractedText("   ")).toBe("");
  });

  test("fails closed on malformed headers", () => {
    expect(() => parseImageHeader(new Uint8Array([1, 2, 3, 4]))).toThrow(
      "unsupported or malformed",
    );
  });
});

function pngHeader(width: number, height: number) {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}
