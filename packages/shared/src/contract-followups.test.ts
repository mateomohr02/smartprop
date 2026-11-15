import { describe, expect, it } from "vitest";
import { collectKeys } from "./collect-keys.fixtures.js";
import {
  CLOUDINARY_ID_REGEX,
  CLOUDINARY_ROOT_FOLDER,
  ERROR_CODES,
  ErrorCodeSchema,
  PostMetricsDtoSchema,
  PostMetricsResponseSchema,
  PostSchema,
  TIPTAP_MAX_BYTES,
  MediaRegisterSchema,
  normalizeLinkHref,
} from "./index.js";

const ID = "550e8400-e29b-41d4-a716-446655440001";
const NOW = "2026-11-15T12:00:00.000Z";

describe("PostSchema.authorId nullable (expand)", () => {
  const post = {
    id: ID,
    tenantId: ID,
    authorId: ID,
    status: "draft",
    coverCloudinaryId: null,
    publishedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
  it("sigue aceptando un autor y ahora también ninguno; un valor que no es id se rechaza", () => {
    expect(PostSchema.safeParse(post).success).toBe(true);
    expect(PostSchema.safeParse({ ...post, authorId: null }).success).toBe(true);
    expect(PostSchema.safeParse({ ...post, authorId: "Ana" }).success).toBe(false);
    expect(PostSchema.safeParse({ ...post, authorId: undefined }).success).toBe(false);
  });
});

describe("DTO de GET /metrics/posts en shared (misma forma que el local de la API)", () => {
  const dto = {
    range: {
      from: "2026-11-01",
      to: "2026-11-14",
      granularity: "day",
      timezone: "America/Argentina/Cordoba",
    },
    totals: { views: 120, interactions: 14, shares: 3 },
    items: [
      {
        postId: ID,
        title: "Cómo vender tu casa",
        status: "published",
        views: 100,
        interactions: 10,
        shares: 2,
      },
      { postId: ID, title: null, status: "archived", views: 20, interactions: 4, shares: 1 },
    ],
    hasMore: false,
  };
  it("válido, con el sobre", () => {
    expect(PostMetricsDtoSchema.safeParse(dto).success).toBe(true);
    expect(PostMetricsResponseSchema.safeParse({ status: "success", data: dto }).success).toBe(
      true,
    );
  });
  it.each([
    ["estado desconocido", { items: [{ ...dto.items[0], status: "active" }] }],
    ["conteo negativo", { totals: { views: -1, interactions: 0, shares: 0 } }],
    ["conteo decimal", { items: [{ ...dto.items[0], views: 1.5 }] }],
    ["postId que no es un id", { items: [{ ...dto.items[0], postId: "x" }] }],
    ["sin hasMore", { hasMore: undefined }],
    ["zona horaria inválida", { range: { ...dto.range, timezone: "Marte/Olimpo" } }],
  ])("rechaza %s", (_caso, patch) => {
    expect(PostMetricsDtoSchema.safeParse({ ...dto, ...patch }).success).toBe(false);
  });
  it("agregados: sin datos personales ni hash del visitante", () => {
    const keys = collectKeys(PostMetricsDtoSchema);
    for (const k of ["visitorDayHash", "email", "ip", "userId", "authorId", "tenantId"]) {
      expect(keys).not.toContain(k);
    }
  });
});

describe("CLOUDINARY_ID_REGEX rechaza segmentos de path traversal", () => {
  it.each([
    `${CLOUDINARY_ROOT_FOLDER}/${ID}/properties/${ID}/foto_1`,
    `${CLOUDINARY_ROOT_FOLDER}/${ID}/blog/portada.v2`,
    "smartprop/t1/archivo.final.jpg",
    "carpeta/..archivo",
    "carpeta/a..b",
    "carpeta/.oculto",
    "carpeta/archivo.",
    "a/b/c/d",
    "a-b_c/d-e_f",
    "carpeta/...",
  ])("acepta el id válido %s", (id) => {
    expect(CLOUDINARY_ID_REGEX.test(id)).toBe(true);
  });

  it.each([
    "carpeta/../secreto",
    "carpeta/./archivo",
    "../archivo",
    "carpeta/..",
    "carpeta/.",
    "carpeta/a/../b",
    "carpeta/a/./b",
    "carpeta//archivo",
    "carpeta/",
    "/carpeta/archivo",
    "archivo",
    "carpeta/a b",
    "carpeta/a\\b",
    "carpeta/%2e%2e/x",
  ])("rechaza %s", (id) => {
    expect(CLOUDINARY_ID_REGEX.test(id)).toBe(false);
  });

  it("MediaRegisterSchema aplica la misma regla", () => {
    expect(
      MediaRegisterSchema.safeParse({ type: "image", cloudinaryId: "smartprop/t/foto" }).success,
    ).toBe(true);
    expect(
      MediaRegisterSchema.safeParse({ type: "image", cloudinaryId: "smartprop/t/../x" }).success,
    ).toBe(false);
  });
});

describe("códigos de error de POST /utm-links (409)", () => {
  it.each([
    "SITE_DOMAIN_MISSING",
    "LISTING_NOT_PUBLISHED",
    "SITE_NOT_PUBLISHED",
    "LISTING_NOT_PUBLIC",
  ])("%s es un código válido y no duplicado", (code) => {
    expect(ErrorCodeSchema.safeParse(code).success).toBe(true);
    expect(ERROR_CODES.filter((c) => c === code)).toHaveLength(1);
  });
  it("los existentes siguen ahí", () => {
    for (const code of [
      "NOT_FOUND",
      "CONFLICT",
      "LISTING_GONE",
      "INVALID_TRANSITION",
      "SUBSCRIPTION_BLOCKED",
    ]) {
      expect(ERROR_CODES).toContain(code);
    }
  });
});

describe("TIPTAP_MAX_BYTES: el schema admite 256 KB, el pedido efectivo 100 KB", () => {
  it("el valor del schema no cambió", () => {
    expect(TIPTAP_MAX_BYTES).toBe(256 * 1024);
  });
});

describe("enlaces del editor: el host debe ser ASCII o punycode", () => {
  it.each([
    "https://ejemplo.com",
    "https://www.ejemplo.com.ar/ruta?x=1#a",
    "http://ejemplo.com:8080/x",
    "https://xn--ol-ia.com",
    "https://xn--bcher-kva.example",
    "https://a1.b-2.com",
  ])("acepta %s", (href) => {
    expect(normalizeLinkHref(href)).not.toBeNull();
  });

  it.each([
    ["con ñ", "https://añil.com"],
    ["con tilde", "https://café.com"],
    ["cirílico (homógrafo de apple.com)", "https://аррӏе.com"],
    ["griego", "https://ομικρον.gr"],
    ["CJK", "https://日本語.jp"],
    ["con credenciales", "https://user:pass@ejemplo.com"],
    ["host que empieza con punto", "https://.ejemplo.com"],
    ["host vacío", "https:///ruta"],
    ["puerto enorme", "https://ejemplo.com:123456"],
    ["con espacio", "https://ejem plo.com"],
  ])("rechaza %s", (_caso, href) => {
    expect(normalizeLinkHref(href)).toBeNull();
  });
});
