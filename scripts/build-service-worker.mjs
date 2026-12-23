import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Browsers only install a new service worker when its bytes change, and the worker serves
// the editor from its cache. Without a new version per build, returning visitors would
// keep the editor they first cached.
const PLACEHOLDER = "__BUILD_VERSION__";
const scripts = dirname(fileURLToPath(import.meta.url));
const output = process.argv[2] ?? join(scripts, "..", "public", "sw.js");

const source = await readFile(join(scripts, "service-worker.js"), "utf8");
if (!source.includes(PLACEHOLDER)) throw new Error("The service worker has no build version placeholder.");
await writeFile(output, source.replace(PLACEHOLDER, Date.now().toString(36)));
