import { describe, expect, it, vi } from "vitest";
import { UploadError } from "@/lib/api/cloudinary-upload";
import type * as CloudinaryUploadModule from "@/lib/api/cloudinary-upload";
import { uuid } from "@/test/admin";
import {
  applyBrandAsset,
  brandAccept,
  brandDeliveryUrl,
  brandFormatsText,
  parseCloudName,
  uploadBrandAsset,
  validateBrandFile,
} from "./brand-assets";

const sign = vi.fn();
const upload = vi.fn();
vi.mock("../actions/site.actions", () => ({
  signBrandAssetAction: (...a: unknown[]) => sign(...a),
}));
vi.mock("@/lib/api/cloudinary-upload", async (importOriginal) => ({
  ...(await importOriginal<typeof CloudinaryUploadModule>()),
  uploadToCloudinary: (...a: unknown[]) => upload(...a),
}));

const TENANT = uuid(1);
const SIGNED = {
  cloudName: "demo",
  apiKey: "k",
  timestamp: 1,
  signature: "s",
  folder: `smartprop/${TENANT}/brand`,
  resourceType: "image",
  kind: "logoLight",
};
const file = (type: string, size = 100) => {
  const f = new File(["x"], "a", { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
};

describe("validacion previa del archivo de marca", () => {
  it("acepta los formatos de cada recurso", () => {
    expect(validateBrandFile("logoLight", file("image/svg+xml"))).toBeNull();
    expect(validateBrandFile("logoDark", file("image/webp", 2 * 1024 * 1024))).toBeNull();
    expect(validateBrandFile("favicon", file("image/x-icon", 512 * 1024))).toBeNull();
    expect(validateBrandFile("favicon", file("image/vnd.microsoft.icon"))).toBeNull();
  });

  it("rechaza tipo y tamano con mensajes en espanol", () => {
    expect(validateBrandFile("logoLight", file("application/pdf"))).toMatch(/svg, png, webp/);
    expect(validateBrandFile("favicon", file("image/jpeg"))).toMatch(/no corresponde/);
    expect(validateBrandFile("logoLight", file("image/png", 2 * 1024 * 1024 + 1))).toBe(
      "El archivo no puede superar los 2 MB",
    );
    expect(validateBrandFile("favicon", file("image/png", 512 * 1024 + 1))).toBe(
      "El archivo no puede superar los 512 KB",
    );
    expect(validateBrandFile("logoLight", file("image/png", 0))).toBe("El archivo está vacío");
  });

  it("muestra formatos y tamanos aceptados", () => {
    expect(brandFormatsText("logoLight")).toBe("Formatos: SVG, PNG, WebP o JPG, hasta 2 MB.");
    expect(brandFormatsText("favicon")).toBe("Formatos: PNG, SVG o ICO, hasta 512 KB.");
    expect(brandAccept("favicon")).toContain(".ico");
    expect(brandAccept("logoDark")).not.toContain(".ico");
  });
});

describe("URL de la vista previa", () => {
  it("arma la URL de entrega y rechaza cuentas invalidas", () => {
    expect(brandDeliveryUrl("demo", `smartprop/${TENANT}/brand/a b`, "logoLight")).toBe(
      `https://res.cloudinary.com/demo/image/upload/c_limit,w_480/smartprop/${TENANT}/brand/a%20b`,
    );
    expect(brandDeliveryUrl("demo", "x/y", "favicon")).toContain("c_fit,w_64,h_64");
    expect(brandDeliveryUrl(null, "x", "logoLight")).toBeNull();
    expect(brandDeliveryUrl("a/../b", "x", "logoLight")).toBeNull();
    expect(parseCloudName("demo")).toBe("demo");
    expect(parseCloudName(undefined)).toBeNull();
    expect(parseCloudName("a b")).toBeNull();
  });
});

describe("cambios sobre la marca del borrador", () => {
  const id = (n: string) => `smartprop/${TENANT}/brand/${n}`;
  it("carga claro, oscuro y favicon conservando el alt", () => {
    let brand = applyBrandAsset({}, "logoLight", id("l"));
    expect(brand.logo).toEqual({ light: { cloudinaryId: id("l") } });
    brand = applyBrandAsset(brand, "logoDark", id("d"));
    brand = applyBrandAsset(brand, "favicon", id("f"));
    expect(brand).toEqual({
      logo: { light: { cloudinaryId: id("l") }, dark: { cloudinaryId: id("d") } },
      favicon: { cloudinaryId: id("f") },
    });
    const withAlt = applyBrandAsset(
      { logo: { light: { cloudinaryId: id("l"), alt: { es: "Logo" } } } },
      "logoLight",
      id("n"),
    );
    expect(withAlt.logo?.light).toEqual({ cloudinaryId: id("n"), alt: { es: "Logo" } });
  });

  it("quitar el claro quita tambien el oscuro y no toca el favicon", () => {
    const next = applyBrandAsset(
      {
        logo: { light: { cloudinaryId: id("l") }, dark: { cloudinaryId: id("d") } },
        favicon: { cloudinaryId: id("f") },
      },
      "logoLight",
      null,
    );
    expect(next).toEqual({ favicon: { cloudinaryId: id("f") } });
  });

  it("quitar el oscuro deja el claro; quitar el favicon deja los logos; no cambia el original", () => {
    const original = {
      logo: { light: { cloudinaryId: id("l") }, dark: { cloudinaryId: id("d") } },
      favicon: { cloudinaryId: id("f") },
    };
    expect(applyBrandAsset(original, "logoDark", null).logo).toEqual({
      light: { cloudinaryId: id("l") },
    });
    expect(applyBrandAsset(original, "favicon", null)).toEqual({ logo: original.logo });
    expect(original.logo.dark).toEqual({ cloudinaryId: id("d") });
  });

  it("el oscuro no se carga sin claro", () => {
    expect(applyBrandAsset({}, "logoDark", id("d"))).toEqual({});
  });
});

describe("subida de un recurso de marca", () => {
  const ok = () => sign.mockResolvedValue({ ok: true, data: SIGNED });

  it("no llama a la API si el archivo es invalido", async () => {
    const result = await uploadBrandAsset(TENANT, "logoLight", file("text/plain"));
    expect(result.ok).toBe(false);
    expect(sign).not.toHaveBeenCalled();
  });

  it("pide la firma y sube; devuelve el public_id y la cuenta", async () => {
    ok();
    const publicId = `smartprop/${TENANT}/brand/logo`;
    upload.mockResolvedValue({ publicId });
    const progress = vi.fn();
    const f = file("image/png", 1234);
    const result = await uploadBrandAsset(TENANT, "logoLight", f, progress);
    expect(sign).toHaveBeenCalledWith(TENANT, {
      kind: "logoLight",
      mimeType: "image/png",
      bytes: 1234,
    });
    expect(upload).toHaveBeenCalledWith(f, SIGNED, { onProgress: progress });
    expect(result).toEqual({ ok: true, publicId, cloudName: "demo" });
  });

  it("traduce los fallos de la firma y de la subida", async () => {
    sign.mockResolvedValue({
      ok: false,
      kind: "forbidden",
      statusCode: 403,
      message: "x",
      fieldErrors: [],
    });
    expect(await uploadBrandAsset(TENANT, "favicon", file("image/png"))).toMatchObject({
      ok: false,
      message: expect.stringContaining("permiso"),
    });
    ok();
    upload.mockRejectedValue(new UploadError("rejected", 400));
    expect(await uploadBrandAsset(TENANT, "favicon", file("image/png"))).toMatchObject({
      message: expect.stringContaining("rechazó"),
    });
    upload.mockRejectedValue(new UploadError("network"));
    expect(await uploadBrandAsset(TENANT, "favicon", file("image/png"))).toMatchObject({
      message: expect.stringContaining("conexión"),
    });
  });

  it("descarta un public_id que no es de la carpeta de marca del tenant", async () => {
    ok();
    upload.mockResolvedValue({ publicId: `smartprop/${uuid(2)}/brand/logo` });
    expect(await uploadBrandAsset(TENANT, "logoLight", file("image/png"))).toMatchObject({
      ok: false,
      message: expect.stringContaining("inesperado"),
    });
  });
});
