import { MEDIA_MAX_BYTES } from "@smartprop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_IMAGE_SIDE, normalizeImage } from "./normalize-image";

const MAX = MEDIA_MAX_BYTES.image;
const big = (type: string, name = "IMG_0001.heic") =>
  new File([new Uint8Array(12 * 1024 * 1024)], name, { type });

interface Setup {
  bitmap: { width: number; height: number; close: ReturnType<typeof vi.fn> };
  create: ReturnType<typeof vi.fn>;
  convert: ReturnType<typeof vi.fn>;
  sizes: Array<{ width: number; height: number }>;
}

/** Simula createImageBitmap + OffscreenCanvas; `outputs` son los tamanos de cada intento de codificacion. */
function mockBrowser(outputs: number[], dims = { width: 4000, height: 3000 }): Setup {
  const bitmap = { ...dims, close: vi.fn() };
  const create = vi.fn().mockResolvedValue(bitmap);
  const sizes: Setup["sizes"] = [];
  let call = 0;
  const convert = vi.fn(async () => new Blob([new Uint8Array(outputs[call++] ?? outputs.at(-1)!)]));
  class FakeOffscreen {
    constructor(
      public width: number,
      public height: number,
    ) {
      sizes.push({ width, height });
    }
    getContext() {
      return { drawImage: vi.fn() };
    }
    convertToBlob = convert;
  }
  vi.stubGlobal("createImageBitmap", create);
  vi.stubGlobal("OffscreenCanvas", FakeOffscreen);
  return { bitmap, create, convert, sizes };
}

afterEach(() => vi.unstubAllGlobals());

describe("normalizeImage", () => {
  it("no toca una imagen valida (misma instancia, sin decodificar)", async () => {
    const mocks = mockBrowser([1000]);
    const file = new File(["x"], "casa.jpg", { type: "image/jpeg" });
    expect(await normalizeImage(file, { kind: "image" })).toBe(file);
    expect(await normalizeImage(file, { kind: "image", fromCamera: true })).toBe(file);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("recomprime una imagen de 12 MB a JPEG por debajo del maximo, respetando la orientacion", async () => {
    const mocks = mockBrowser([2 * 1024 * 1024]);
    const out = await normalizeImage(big("image/jpeg", "IMG_0001.jpeg"), { kind: "image" });
    expect(out).not.toBeNull();
    expect(out!.type).toBe("image/jpeg");
    expect(out!.name).toBe("IMG_0001.jpg");
    expect(out!.size).toBeLessThanOrEqual(MAX);
    expect(mocks.create).toHaveBeenCalledWith(expect.any(File), { imageOrientation: "from-image" });
    expect(mocks.convert).toHaveBeenCalledWith({ type: "image/jpeg", quality: 0.85 });
    expect(Math.max(...Object.values(mocks.sizes[0]!))).toBe(MAX_IMAGE_SIDE);
    expect(mocks.sizes[0]).toEqual({ width: 2560, height: 1920 });
    expect(mocks.bitmap.close).toHaveBeenCalled();
  });

  it("no agranda imagenes chicas", async () => {
    const mocks = mockBrowser([1024], { width: 800, height: 600 });
    await normalizeImage(big("image/png"), { kind: "image" });
    expect(mocks.sizes[0]).toEqual({ width: 800, height: 600 });
  });

  it("baja la calidad y despues la resolucion hasta entrar en el limite", async () => {
    const mocks = mockBrowser([MAX + 1, MAX + 1, MAX + 1, 1024]);
    const out = await normalizeImage(big("image/jpeg"), { kind: "image" });
    expect(out).not.toBeNull();
    expect(mocks.convert.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      { type: "image/jpeg", quality: 0.85 },
      { type: "image/jpeg", quality: 0.7 },
      { type: "image/jpeg", quality: 0.55 },
      { type: "image/jpeg", quality: 0.85 },
    ]);
    expect(mocks.sizes[3]!.width).toBeLessThan(mocks.sizes[0]!.width);
  });

  it("devuelve null si nunca entra en el limite", async () => {
    mockBrowser([MAX + 1]);
    expect(await normalizeImage(big("image/jpeg"), { kind: "image" })).toBeNull();
  });

  it("convierte HEIC chico solo si viene de la camara", async () => {
    const mocks = mockBrowser([1024]);
    const heic = new File(["x"], "IMG_9.HEIC", { type: "image/heic" });
    expect(await normalizeImage(heic, { kind: "image" })).toBe(heic);
    expect(mocks.create).not.toHaveBeenCalled();
    const out = await normalizeImage(heic, { kind: "image", fromCamera: true });
    expect(out!.type).toBe("image/jpeg");
    expect(out!.name).toBe("IMG_9.jpg");
  });

  it("devuelve null si el navegador no puede decodificarla", async () => {
    const mocks = mockBrowser([1024]);
    mocks.create.mockRejectedValue(new Error("unsupported"));
    expect(await normalizeImage(big("image/heic"), { kind: "image" })).toBeNull();
  });

  it("devuelve null si no existe createImageBitmap", async () => {
    vi.stubGlobal("createImageBitmap", undefined);
    expect(await normalizeImage(big("image/jpeg"), { kind: "image" })).toBeNull();
  });
});
