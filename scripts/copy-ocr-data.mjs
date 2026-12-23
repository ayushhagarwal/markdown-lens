import { copyFile, mkdir, readFile, readdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DATA_SCOPE = "@tesseract.js-data/";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const languageDirectory = join(root, "public", "tessdata");
const runtimeDirectory = join(root, "public", "tesseract");
const coreDirectory = join(runtimeDirectory, "core");

const { dependencies } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const languages = Object.keys(dependencies)
  .filter((name) => name.startsWith(DATA_SCOPE))
  .map((name) => name.slice(DATA_SCOPE.length));
const languageFiles = languages.map((language) => `${language}.traineddata.gz`);

await Promise.all([
  mkdir(languageDirectory, { recursive: true }),
  mkdir(coreDirectory, { recursive: true }),
]);

// This generated folder is published, so files of languages no longer offered go.
await Promise.all(
  (await readdir(languageDirectory))
    .filter((name) => name.endsWith(".traineddata.gz") && !languageFiles.includes(name))
    .map((name) => rm(join(languageDirectory, name))),
);

await Promise.all([
  ...languages.map((language, index) =>
    copyFile(
      join(
        root,
        "node_modules",
        "@tesseract.js-data",
        language,
        // The compact build holds only the LSTM model, which is all the worker uses,
        // at 1 to 2 MB a language. English stays on the build it has always used.
        language === "eng" ? "4.0.0" : "4.0.0_best_int",
        languageFiles[index],
      ),
      join(languageDirectory, languageFiles[index]),
    ),
  ),
  copyFile(
    join(root, "node_modules", "tesseract.js", "dist", "worker.min.js"),
    join(runtimeDirectory, "worker.min.js"),
  ),
  ...[
    "tesseract-core-lstm.wasm.js",
    "tesseract-core-simd-lstm.wasm.js",
    "tesseract-core-relaxedsimd-lstm.wasm.js",
  ].map((filename) =>
    copyFile(
      join(root, "node_modules", "tesseract.js-core", filename),
      join(coreDirectory, filename),
    ),
  ),
]);
