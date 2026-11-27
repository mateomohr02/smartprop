import { describe, expect, it } from "vitest";
import { collectKeys, ID } from "../collect-keys.fixtures.js";
import {
  BRAND_ASSET_KINDS,
  BRAND_ASSET_MAX_BYTES,
  BRAND_ASSET_MIME_TYPES,
  BrandAssetKindSchema,
  BrandAssetSignRequestSchema,
  BrandAssetSignResponseSchema,
  SiteImageSchema,
  TenantSiteSchema,
  brandCloudinaryFolder,
  isBrandCloudinaryId,
} from "../index.js";
import { validSiteInput } from "../site/site.fixtures.js";

const req = { kind: "logoLight", mimeType: "image/svg+xml", bytes: 1000 };
const sign = {
  cloudName: "demo",
  apiKey: "123456",
  timestamp: 1_760_000_000,
  signature: "abcdef",
  folder: `smartprop/${ID.a}/brand`,
  resourceType: "image",
  kind: "logoLight",
};
const issues = (v: unknown) => {
  const r = BrandAssetSignRequestSchema.safeParse(v);
  return r.success ? null : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};
const ok = (v: unknown) => BrandAssetSignRequestSchema.safeParse(v).success;

describe("BrandAssetKind (D46)", () => {
  it("válido e inválido", () => {
    expect([...BRAND_ASSET_KINDS]).toEqual(["logoLight", "logoDark", "favicon"]);
    expect(BrandAssetKindSchema.safeParse("favicon").success).toBe(true);
    expect(BrandAssetKindSchema.safeParse("banner").success).toBe(false);
  });
});

describe("BrandAssetSignRequest", () => {
  it("logo: svg, png, webp y jpeg válidos", () => {
    for (const kind of ["logoLight", "logoDark"] as const) {
      for (const mimeType of BRAND_ASSET_MIME_TYPES[kind]) {
        expect(ok({ kind, mimeType, bytes: 5 })).toBe(true);
      }
    }
  });
  it("favicon: png e ico válidos; svg, webp y jpeg no (D46.3)", () => {
    for (const mimeType of BRAND_ASSET_MIME_TYPES.favicon) {
      expect(ok({ kind: "favicon", mimeType, bytes: 5 })).toBe(true);
    }
    for (const mimeType of ["image/svg+xml", "image/webp", "image/jpeg"]) {
      expect(issues({ kind: "favicon", mimeType, bytes: 5 })).toEqual([
        "mimeType: El formato del archivo no corresponde a este recurso de marca",
      ]);
    }
  });
  it("logo: ico no corresponde", () => {
    expect(issues({ ...req, mimeType: "image/x-icon" })).toEqual([
      "mimeType: El formato del archivo no corresponde a este recurso de marca",
    ]);
  });
  it("tipo MIME fuera de la lista (gif, video, vacío)", () => {
    for (const mimeType of ["image/gif", "video/mp4", ""]) {
      expect(ok({ ...req, mimeType })).toBe(false);
    }
  });
  it("tamaño: logo hasta 2 MB exactos, favicon hasta 512 KB exactos", () => {
    expect(ok({ ...req, bytes: BRAND_ASSET_MAX_BYTES.logoLight })).toBe(true);
    expect(issues({ ...req, bytes: BRAND_ASSET_MAX_BYTES.logoLight + 1 })).toEqual([
      "bytes: El archivo no puede superar los 2 MB",
    ]);
    const fav = { kind: "favicon", mimeType: "image/png" };
    expect(ok({ ...fav, bytes: 512 * 1024 })).toBe(true);
    expect(issues({ ...fav, bytes: 512 * 1024 + 1 })).toEqual([
      "bytes: El archivo no puede superar los 512 KB",
    ]);
  });
  it("tamaño: vacío, negativo, decimal y no numérico", () => {
    for (const bytes of [0, -1, 10.5, "10", null]) {
      expect(ok({ ...req, bytes })).toBe(false);
    }
  });
  it("kind inválido y claves extra (tenantId o carpeta del cliente) se rechazan", () => {
    expect(ok({ ...req, kind: "banner" })).toBe(false);
    expect(ok({ ...req, tenantId: ID.a })).toBe(false);
    expect(ok({ ...req, folder: "x" })).toBe(false);
  });
});

describe("BrandAssetSignResponse", () => {
  it("válida con la carpeta de marca; mismo formato que la firma de fotos", () => {
    expect(BrandAssetSignResponseSchema.safeParse(sign).success).toBe(true);
    const parsed = BrandAssetSignResponseSchema.parse({ ...sign, allowedFormats: "svg,png" });
    expect(parsed.allowedFormats).toBe("svg,png");
  });
  it("carpeta ajena a la marca, resourceType video o sin firma: inválidas", () => {
    for (const folder of [
      `smartprop/${ID.a}/properties/${ID.b}`,
      `smartprop/${ID.a}/brand/../x`,
      "tenants/abc",
      `smartprop/${ID.a}/brand/`,
    ]) {
      expect(BrandAssetSignResponseSchema.safeParse({ ...sign, folder }).success).toBe(false);
    }
    const noSig = { ...sign, signature: undefined };
    expect(BrandAssetSignResponseSchema.safeParse({ ...sign, resourceType: "video" }).success).toBe(
      false,
    );
    expect(BrandAssetSignResponseSchema.safeParse(noSig).success).toBe(false);
  });
  it("declara la clave pública y no el secreto", () => {
    const keys = collectKeys(BrandAssetSignResponseSchema);
    expect(keys).toContain("apiKey");
    expect(keys).toContain("signature");
    for (const k of ["apiSecret", "api_secret", "secret", "tenantId", "password", "token"]) {
      expect(keys).not.toContain(k);
    }
  });
});

describe("carpeta e ids de marca", () => {
  it("brandCloudinaryFolder arma smartprop/<tenantId>/brand en minúsculas", () => {
    expect(brandCloudinaryFolder(ID.a.toUpperCase())).toBe(`smartprop/${ID.a}/brand`);
  });
  it("isBrandCloudinaryId: válido, de otro tenant, traversal y forma ajena", () => {
    const id = `smartprop/${ID.a}/brand/logo_claro.v2`;
    expect(isBrandCloudinaryId(id)).toBe(true);
    expect(isBrandCloudinaryId(id, ID.a)).toBe(true);
    expect(isBrandCloudinaryId(id, ID.b)).toBe(false);
    expect(isBrandCloudinaryId(`smartprop/${ID.a}/brand/../x`)).toBe(false);
    expect(isBrandCloudinaryId(`smartprop/${ID.a}/blog/x`)).toBe(false);
    expect(isBrandCloudinaryId(42)).toBe(false);
  });
  it("lo que devuelve la subida se guarda en brand.* del borrador sin cambiar TenantSiteSchema", () => {
    const light = `smartprop/${ID.a}/brand/logo-claro`;
    const dark = `smartprop/${ID.a}/brand/logo-oscuro`;
    const fav = `smartprop/${ID.a}/brand/favicon`;
    expect(SiteImageSchema.safeParse({ cloudinaryId: light }).success).toBe(true);
    const base = validSiteInput();
    const config = {
      ...base,
      brand: {
        ...base.brand,
        logo: { light: { cloudinaryId: light }, dark: { cloudinaryId: dark } },
        favicon: { cloudinaryId: fav },
      },
    };
    expect(TenantSiteSchema.safeParse(config).success).toBe(true);
  });
});
