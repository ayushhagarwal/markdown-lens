// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";

test("every build writes a service worker with a new cache version", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "markdown-lens-sw-"));
  const output = path.join(directory, "sw.js");
  const build = () => {
    execFileSync(process.execPath, ["scripts/build-service-worker.mjs", output]);
    return readFileSync(output, "utf8");
  };
  try {
    const first = build();
    const second = build();
    expect(first).toMatch(/const CACHE_VERSION = "[a-z0-9]+";/);
    expect(first).not.toContain("__BUILD_VERSION__");
    expect(second).not.toBe(first);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
