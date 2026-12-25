import { File as NodeFile } from "node:buffer";
import { strToU8, zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import {
  extractBoundedZip,
  inspectZipCentralDirectory,
} from "@/lib/converters/bounded-zip";
import { DEFAULT_CONVERSION_LIMITS } from "@/lib/converters/types";

const context = {
  signal: new AbortController().signal,
  onProgress: () => undefined,
  limits: DEFAULT_CONVERSION_LIMITS,
};

describe("bounded ZIP extraction", () => {
  test("extracts a valid archive within declared and actual limits", async () => {
    const bytes = zipSync({ "notes.txt": strToU8("bounded archive") });
    const file = new NodeFile([bytes], "notes.zip", {
      type: "application/zip",
    }) as unknown as File;
    const result = await extractBoundedZip(file, context);
    expect(new TextDecoder().decode(result.entries["notes.txt"])).toBe("bounded archive");
    expect(result.expandedBytes).toBe(15);
  });

  test("rejects excessive declared expansion before extraction", () => {
    const bytes = zipSync({ "bomb.txt": strToU8("A".repeat(10_000)) }, { level: 9 });
    expect(() =>
      inspectZipCentralDirectory(bytes, {
        ...DEFAULT_CONVERSION_LIMITS,
        maxArchiveEntryBytes: 1_000,
        maxExpandedBytes: 1_000,
      }),
    ).toThrow("per-entry expansion limit");
  });

  test("reads UTF-8 names that are not marked as UTF-8, as macOS writes them", async () => {
    const extract = (bytes: Uint8Array<ArrayBuffer>) => extractBoundedZip(new NodeFile([bytes], "notes.zip") as unknown as File, context);
    const unflagged = (bytes: Uint8Array<ArrayBuffer>) => {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      for (let offset = 0; offset <= bytes.byteLength - 4; offset += 1) {
        const signature = view.getUint32(offset, true);
        const flags = offset + (signature === 0x04034b50 ? 6 : 8);
        if (signature === 0x04034b50 || signature === 0x02014b50) view.setUint16(flags, view.getUint16(flags, true) & ~0x0800, true);
      }
      return bytes;
    };
    const names = ["café.md", "メモ/plain.md"];
    const archive = () => zipSync(Object.fromEntries(names.map((name) => [name, strToU8(name)])));
    for (const bytes of [archive(), unflagged(archive())]) {
      const { entries } = await extract(bytes);
      expect(Object.entries(entries).map(([name, data]) => [name, new TextDecoder().decode(data)])).toEqual(names.map((name) => [name, name]));
    }

    // A name that is not UTF-8 either still opens.
    const legacy = unflagged(zipSync({ "cafX.md": strToU8("old") }));
    legacy.forEach((byte, index) => { if (byte === 0x58) legacy[index] = 0xe9; });
    expect(Object.keys((await extract(legacy)).entries)).toEqual(["café.md"]);
  });

  test("enforces actual produced bytes when central-directory sizes are forged", async () => {
    const bytes = zipSync({ "forged.txt": strToU8("B".repeat(2_000)) }, { level: 9 }).slice();
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const centralOffset = findSignature(bytes, 0x02014b50);
    view.setUint32(centralOffset + 24, 1, true);
    const file = new NodeFile([bytes], "forged.zip", {
      type: "application/zip",
    }) as unknown as File;

    await expect(
      extractBoundedZip(file, {
        ...context,
        limits: {
          ...DEFAULT_CONVERSION_LIMITS,
          maxArchiveEntryBytes: 100,
          maxExpandedBytes: 100,
        },
      }),
    ).rejects.toThrow("exceeded the safe expansion limit");
  });
});

function findSignature(bytes: Uint8Array, signature: number) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let offset = 0; offset <= bytes.byteLength - 4; offset += 1) {
    if (view.getUint32(offset, true) === signature) return offset;
  }
  throw new Error("ZIP signature not found.");
}
