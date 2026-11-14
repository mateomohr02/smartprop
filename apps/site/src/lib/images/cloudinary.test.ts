import { describe, expect, it } from "vitest";
import {
  cloudinaryBaseUrl,
  cloudinaryLoader,
  cloudinaryOgImage,
  isValidCloudName,
} from "./cloudinary";

describe("cloudinaryBaseUrl", () => {
  it("arma la URL base con el cloud name y el id con su carpeta", () => {
    expect(cloudinaryBaseUrl("demo", "tenant-x/frente.casa")).toBe(
      "https://res.cloudinary.com/demo/image/upload/tenant-x/frente.casa",
    );
  });

  it("sin cloud name valido no hay imagen", () => {
    expect(cloudinaryBaseUrl(undefined, "tenant-x/a")).toBeNull();
    expect(cloudinaryBaseUrl("", "tenant-x/a")).toBeNull();
    expect(cloudinaryBaseUrl("a/b", "tenant-x/a")).toBeNull();
    expect(isValidCloudName("mi-cuenta_1")).toBe(true);
    expect(isValidCloudName("https://evil.com")).toBe(false);
  });

  it.each([
    "",
    "sin-carpeta",
    "../x/y",
    "a/../b",
    "a/b c",
    "a//b",
    "a/./b",
    "a/.x",
    "a/%2e%2e",
    "a/b?x=1",
    "https://evil/x",
  ])("rechaza el id %j", (id) => {
    expect(cloudinaryBaseUrl("demo", id)).toBeNull();
  });
});

describe("cloudinaryLoader (next/image)", () => {
  const src = "https://res.cloudinary.com/demo/image/upload/tenant-x/frente";

  it("agrega formato y calidad automaticos y el ancho pedido", () => {
    expect(cloudinaryLoader({ src, width: 640 })).toBe(
      "https://res.cloudinary.com/demo/image/upload/f_auto,q_auto,c_limit,w_640/tenant-x/frente",
    );
  });

  it("acota el ancho", () => {
    expect(cloudinaryLoader({ src, width: 100_000 })).toContain("w_3840/");
    expect(cloudinaryLoader({ src, width: 1 })).toContain("w_16/");
  });

  it.each([
    "https://evil.example/demo/image/upload/a/b",
    "http://res.cloudinary.com/demo/image/upload/a/b",
    "https://res.cloudinary.com/demo/video/upload/a/b",
    "https://res.cloudinary.com/demo/image/upload/../x",
    "https://res.cloudinary.com/demo/image/upload/a/%2e%2e/b",
    "https://res.cloudinary.com/demo/image/upload/a/./b",
    "https://res.cloudinary.com/demo/image/upload/a/.oculto",
    "https://res.cloudinary.com/demo/image/upload/a%2Fb",
    "https://resXcloudinary.com/demo/image/upload/a/b",
    "/imagen-local.png",
    "data:image/png;base64,AAAA",
  ])("solo acepta URLs de entrega de Cloudinary: rechaza %s", (bad) => {
    expect(() => cloudinaryLoader({ src: bad, width: 640 })).toThrow("Imagen no permitida");
  });

  it("la imagen de Open Graph es 1200x630", () => {
    expect(cloudinaryOgImage(src)).toBe(
      "https://res.cloudinary.com/demo/image/upload/f_jpg,q_auto,c_fill,w_1200,h_630/tenant-x/frente",
    );
  });
});
