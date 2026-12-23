import type { PDFPageProxy } from "pdfjs-dist";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { abortable } from "@/lib/converters/error";
import { imageConverter } from "@/lib/converters/image-converter";
import { DEFAULT_CONVERSION_LIMITS } from "@/lib/converters/types";
import { createOcrWorker } from "@/lib/ocr-worker";
import { createPdfOcrEngine } from "@/lib/pdf-ocr";

const { createWorker } = vi.hoisted(() => ({ createWorker: vi.fn() }));
vi.mock("tesseract.js", () => ({ createWorker }));

const cancelled = { name: "ConverterError", code: "cancelled" };
/** Like Tesseract once its worker is terminated: the promise never settles. */
const never = () => new Promise<never>(() => undefined);

function fakeWorker() {
  return {
    setParameters: vi.fn(async () => undefined),
    recognize: vi.fn((): Promise<unknown> => never()),
    terminate: vi.fn(async () => undefined),
  };
}

let worker: ReturnType<typeof fakeWorker>;

beforeEach(() => {
  worker = fakeWorker();
  createWorker.mockReset().mockImplementation(async () => worker);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("abortable", () => {
  test("does not start work for a signal that is already aborted", async () => {
    const work = vi.fn(never);
    await expect(abortable(AbortSignal.abort(), work)).rejects.toMatchObject(cancelled);
    expect(work).not.toHaveBeenCalled();
  });

  test("passes results and errors through and leaves no listener behind", async () => {
    const { signal } = new AbortController();
    const add = vi.spyOn(signal, "addEventListener");
    const remove = vi.spyOn(signal, "removeEventListener");
    await expect(abortable(signal, async () => "done")).resolves.toBe("done");
    await expect(abortable(signal, async () => { throw new Error("broken"); })).rejects.toThrow("broken");
    expect(add).toHaveBeenCalledTimes(2);
    expect(remove.mock.calls.map(([, listener]) => listener)).toEqual(add.mock.calls.map(([, listener]) => listener));
  });
});

describe("cancelling OCR", () => {
  test("rejects a recognition that would never settle and terminates the worker", async () => {
    const controller = new AbortController();
    const ocr = await createOcrWorker(() => undefined, controller.signal);
    const recognition = ocr.recognize("page");
    controller.abort();
    await expect(recognition).rejects.toMatchObject(cancelled);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    await expect(ocr.recognize("next page")).rejects.toMatchObject(cancelled);
    expect(worker.recognize).toHaveBeenCalledTimes(1);
  });

  test("stops waiting for a worker that is still starting, and terminates it once it has", async () => {
    let finishStarting: (value: unknown) => void = () => undefined;
    createWorker.mockImplementation(() => new Promise((resolve) => { finishStarting = resolve; }));
    const controller = new AbortController();
    const starting = createOcrWorker(() => undefined, controller.signal);
    await vi.waitFor(() => expect(createWorker).toHaveBeenCalled());
    controller.abort();
    await expect(starting).rejects.toMatchObject(cancelled);
    finishStarting(worker);
    await vi.waitFor(() => expect(worker.terminate).toHaveBeenCalledTimes(1));
  });

  test("cancels a PDF page that is still being drawn", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);
    const cancel = vi.fn();
    const render = vi.fn(() => ({ promise: never(), cancel }));
    const page = { getViewport: () => ({ width: 600, height: 800 }), render } as unknown as PDFPageProxy;
    const controller = new AbortController();
    const engine = await createPdfOcrEngine(controller.signal);
    const recognition = engine.recognizePage(page, () => undefined);
    controller.abort();
    await expect(recognition).rejects.toMatchObject(cancelled);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(worker.recognize).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalled();
  });

  test("cancels a PDF page that is being read", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);
    const render = () => ({ promise: Promise.resolve(), cancel: () => undefined });
    const page = { getViewport: () => ({ width: 600, height: 800 }), render } as unknown as PDFPageProxy;
    const controller = new AbortController();
    const engine = await createPdfOcrEngine(controller.signal);
    const recognition = engine.recognizePage(page, () => undefined);
    await vi.waitFor(() => expect(worker.recognize).toHaveBeenCalled());
    controller.abort();
    await expect(recognition).rejects.toMatchObject(cancelled);
    expect(worker.terminate).toHaveBeenCalled();
  });

  test("cancels an image", async () => {
    vi.stubGlobal("Image", class {
      naturalWidth = 8;
      naturalHeight = 8;
      onload: () => void = () => undefined;
      set src(_url: string) { queueMicrotask(() => this.onload()); }
    });
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:test", revokeObjectURL: () => undefined }));
    const header = new Uint8Array(33);
    header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 8, 0, 0, 0, 8]);
    const controller = new AbortController();
    const conversion = imageConverter.convert(
      new File([header], "scan.png", { type: "image/png" }),
      { ocr: true },
      { signal: controller.signal, onProgress: () => undefined, limits: DEFAULT_CONVERSION_LIMITS },
    );
    await vi.waitFor(() => expect(worker.recognize).toHaveBeenCalled());
    controller.abort();
    await expect(conversion).rejects.toMatchObject(cancelled);
    expect(worker.terminate).toHaveBeenCalled();
  });
});
