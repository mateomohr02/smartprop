import { describe, expect, it } from "vitest";
import { collectKeys } from "../collect-keys.fixtures.js";
import {
  CatalogReviewItemDtoSchema,
  CatalogReviewListDtoSchema,
  CatalogReviewListQuerySchema,
  ERROR_LOG_RETENTION_DAYS,
  ERROR_MESSAGE_DTO_MAX,
  ErrorLogActionSchema,
  ErrorLogDetailDtoSchema,
  ErrorLogListDtoSchema,
  ErrorLogListItemDtoSchema,
  ErrorLogListQuerySchema,
  checkErrorLogAction,
  redactErrorText,
} from "../index.js";
import { NOW_ISO, T_ID } from "./admin.fixtures.js";

const item = (patch: Record<string, unknown> = {}) => ({
  id: "550e8400-e29b-41d4-a716-446655440010",
  fingerprint: "9f86d081884c7d65",
  source: "site",
  errorType: "TypeError",
  message: "Cannot read properties of undefined (reading 'media')",
  route: "/propiedades/[slug]",
  method: "GET",
  release: "a1b2c3d",
  tenant: { id: T_ID, slug: "mohr" },
  count: 37,
  countKnown: true,
  firstSeenAt: "2026-11-14T10:00:00.000Z",
  lastSeenAt: NOW_ISO,
  status: "open",
  ...patch,
});

describe("lista de errores (B3, D17)", () => {
  it("defaults: abiertos, más recientes primero", () => {
    expect(ErrorLogListQuerySchema.parse({})).toMatchObject({
      status: "open",
      sort: "lastSeenAt",
      order: "desc",
      page: 1,
    });
  });

  it("filtros válidos desde la query string", () => {
    const q = ErrorLogListQuerySchema.parse({
      status: "resolved",
      source: "panel",
      tenantId: T_ID,
      search: " TypeError ",
      from: "2026-11-01T00:00:00.000Z",
      to: NOW_ISO,
      sort: "count",
      page: "2",
    });
    expect(q).toMatchObject({ status: "resolved", source: "panel", search: "TypeError", page: 2 });
    expect(ErrorLogListQuerySchema.parse({ withoutTenant: "true" }).withoutTenant).toBe(true);
  });

  it.each([
    ["estado inexistente", { status: "ignored" }],
    ["fuente inexistente", { source: "worker" }],
    ["tenant que no es un id", { tenantId: "mohr" }],
    ["tenant y sin tenant a la vez", { tenantId: T_ID, withoutTenant: "true" }],
    ["rango invertido", { from: NOW_ISO, to: "2026-01-01T00:00:00.000Z" }],
    ["rango mayor a la retención", { from: "2026-01-01T00:00:00.000Z", to: NOW_ISO }],
    ["fecha inválida", { from: "ayer" }],
    ["orden inexistente", { sort: "stack" }],
    ["búsqueda con caracteres de control", { search: "a\u0000b" }],
    ["tamaño enorme", { pageSize: "100000" }],
  ])("rechaza %s", (_caso, q) => {
    expect(ErrorLogListQuerySchema.safeParse(q).success).toBe(false);
  });

  it("el rango del tope exacto de retención es válido", () => {
    const to = new Date(NOW_ISO);
    const from = new Date(to.getTime() - ERROR_LOG_RETENTION_DAYS * 86_400_000);
    expect(
      ErrorLogListQuerySchema.safeParse({ from: from.toISOString(), to: to.toISOString() }).success,
    ).toBe(true);
  });

  it("fila válida; sin tenant no cuenta repeticiones (D20, tercera ampliación)", () => {
    expect(ErrorLogListItemDtoSchema.safeParse(item()).success).toBe(true);
    expect(
      ErrorLogListItemDtoSchema.safeParse(item({ tenant: null, countKnown: false, count: 1 }))
        .success,
    ).toBe(true);
    expect(ErrorLogListItemDtoSchema.safeParse(item({ tenant: null })).success).toBe(false);
  });

  it.each([
    ["última vez anterior a la primera", { lastSeenAt: "2026-01-01T00:00:00.000Z" }],
    ["conteo 0", { count: 0 }],
    ["estado inválido", { status: "ignored" }],
    ["mensaje enorme", { message: "x".repeat(ERROR_MESSAGE_DTO_MAX + 1) }],
    ["slug inválido", { tenant: { id: T_ID, slug: "X" } }],
  ])("rechaza fila con %s", (_caso, patch) => {
    expect(ErrorLogListItemDtoSchema.safeParse(item(patch)).success).toBe(false);
  });

  it("la lista pagina", () => {
    expect(
      ErrorLogListDtoSchema.safeParse({
        items: [item()],
        page: 1,
        pageSize: 20,
        total: 1,
        totalPages: 1,
      }).success,
    ).toBe(true);
  });
});

describe("sin datos personales ni secretos", () => {
  it("lista y detalle no declaran usuario, email, cuerpo, cabeceras, IP ni secretos", () => {
    for (const schema of [ErrorLogListItemDtoSchema, ErrorLogDetailDtoSchema]) {
      const keys = collectKeys(schema);
      for (const k of [
        "userId",
        "user",
        "email",
        "ip",
        "body",
        "headers",
        "cookie",
        "token",
        "password",
        "query",
        "params",
      ]) {
        expect(keys).not.toContain(k);
      }
    }
  });

  it("la lista no trae el stack; el detalle sí, acotado", () => {
    expect(collectKeys(ErrorLogListItemDtoSchema)).not.toContain("stack");
    const detail = {
      ...item(),
      stack: "TypeError: x\n at f (a.js:1:1)",
      browser: "Chrome 130",
      lastStatusChange: null,
    };
    expect(ErrorLogDetailDtoSchema.safeParse(detail).success).toBe(true);
    expect(ErrorLogDetailDtoSchema.safeParse({ ...detail, stack: "x".repeat(8001) }).success).toBe(
      false,
    );
  });

  it("descarta lo que no declara (userId, cuerpo del request)", () => {
    const parsed = ErrorLogListItemDtoSchema.parse({ ...item(), userId: T_ID, requestBody: "{}" });
    expect(parsed).not.toHaveProperty("userId");
    expect(parsed).not.toHaveProperty("requestBody");
  });

  it.each([
    ["email", "falló para ana@mohr.com.ar al enviar", "ana@mohr.com.ar"],
    [
      "JWT",
      `token ${["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0In0", "abc123def456"].join(".")} inválido`,
      "eyJhbGci",
    ],
    ["Bearer", "401 con Authorization: Bearer abcdefgh12345678", "abcdefgh12345678"],
    ["password=", "body password=SuperSecreta123 rechazado", "SuperSecreta123"],
    [
      "api_key",
      `api_key: ${["sk", "live", "abc123"].join("_")} inválida`,
      ["sk", "live", "abc123"].join("_"),
    ],
    [
      "token largo",
      "clave 0123456789abcdef0123456789abcdef0123 mal",
      "0123456789abcdef0123456789abcdef",
    ],
    ["teléfono", "WhatsApp +54 9 343 412-3456 no responde", "412-3456"],
    ["IPv4", "conexión desde 190.12.34.56 rechazada", "190.12.34.56"],
  ])("redactErrorText tacha %s", (_caso, text, leak) => {
    const out = redactErrorText(text);
    expect(out).not.toContain(leak);
    expect(out.length).toBeGreaterThan(0);
  });

  it("redactErrorText: conserva el texto técnico, quita control, recorta y es idempotente", () => {
    const msg = "Cannot read properties of undefined (reading 'media')";
    expect(redactErrorText(msg)).toBe(msg);
    expect(redactErrorText("a\u0000b\r\nc")).toBe("ab c");
    expect(redactErrorText("x ".repeat(900)).length).toBe(ERROR_MESSAGE_DTO_MAX);
    const once = redactErrorText("mail a@b.com ip 1.2.3.4");
    expect(redactErrorText(once)).toBe(once);
  });
});

describe("resolver y reabrir (con nota)", () => {
  it("nota obligatoria y estricta", () => {
    expect(ErrorLogActionSchema.safeParse({ note: "Corregido en el commit a1b2c3d" }).success).toBe(
      true,
    );
    for (const bad of [
      {},
      { note: "cort" },
      { note: "x".repeat(501) },
      { note: "a\u0000bcdef" },
      { note: "valida nota", status: "resolved" },
      { note: "valida nota", tenantId: T_ID },
    ]) {
      expect(ErrorLogActionSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("resolve solo sobre abiertos y reopen solo sobre resueltos", () => {
    expect(checkErrorLogAction("open", "resolve")).toEqual({ ok: true, next: "resolved" });
    expect(checkErrorLogAction("resolved", "reopen")).toEqual({ ok: true, next: "open" });
    expect(checkErrorLogAction("resolved", "resolve")).toEqual({
      ok: false,
      code: "INVALID_TRANSITION",
    });
    expect(checkErrorLogAction("open", "reopen")).toEqual({
      ok: false,
      code: "INVALID_TRANSITION",
    });
  });
});

describe("ubicaciones pendientes de B3: se reutilizan los contratos de catálogo (no se duplican)", () => {
  it("existen en el paquete y B3 no define otros", () => {
    expect(CatalogReviewListQuerySchema.parse({}).status).toBe("pending_review");
    expect(CatalogReviewItemDtoSchema).toBeDefined();
    expect(CatalogReviewListDtoSchema).toBeDefined();
  });
});
