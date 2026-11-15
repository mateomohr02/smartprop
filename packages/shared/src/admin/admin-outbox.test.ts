import { describe, expect, it } from "vitest";
import { collectKeys } from "../collect-keys.fixtures.js";
import {
  ERROR_LOG_RETENTION_DAYS,
  OUTBOX_JOB_STATUSES,
  OUTBOX_LAST_ERROR_DTO_MAX,
  OutboxFailedJobDtoSchema,
  OutboxFailedListDtoSchema,
  OutboxFailedListQuerySchema,
  OutboxRetryResultDtoSchema,
  RetryOutboxJobSchema,
  checkOutboxRetry,
} from "../index.js";
import { NOW_ISO, T_ID } from "./admin.fixtures.js";

const job = (patch: Record<string, unknown> = {}) => ({
  id: "550e8400-e29b-41d4-a716-446655440020",
  type: "revalidate",
  tenant: { id: T_ID, slug: "piloto2" },
  idempotencyKey: `site:${T_ID}:v8:revalidate`,
  attempts: 6,
  lastError: "timeout",
  createdAt: "2026-11-14T10:00:00.000Z",
  failedAt: NOW_ISO,
  ...patch,
});

describe("envíos fallidos (outbox) de B3", () => {
  it("lista: solo `failed`, más recientes primero", () => {
    expect(OutboxFailedListQuerySchema.parse({})).toMatchObject({
      status: "failed",
      sort: "updatedAt",
      order: "desc",
      page: 1,
    });
  });

  it("filtros válidos", () => {
    const q = OutboxFailedListQuerySchema.parse({
      type: "email",
      tenantId: T_ID,
      from: "2026-11-01T00:00:00.000Z",
      to: NOW_ISO,
      sort: "attempts",
      page: "3",
    });
    expect(q).toMatchObject({ type: "email", sort: "attempts", page: 3 });
    expect(OutboxFailedListQuerySchema.parse({ withoutTenant: "true" }).withoutTenant).toBe(true);
  });

  it.each([
    ["estado pending", { status: "pending" }],
    ["estado done", { status: "done" }],
    ["tipo inexistente", { type: "sms" }],
    ["tenant que no es un id", { tenantId: "piloto2" }],
    ["tenant y sin tenant", { tenantId: T_ID, withoutTenant: "true" }],
    ["rango invertido", { from: NOW_ISO, to: "2026-01-01T00:00:00.000Z" }],
    ["rango mayor a la retención", { from: "2026-01-01T00:00:00.000Z", to: NOW_ISO }],
    ["orden inexistente", { sort: "payload" }],
    ["tamaño enorme", { pageSize: "100000" }],
  ])("rechaza %s", (_caso, q) => {
    expect(OutboxFailedListQuerySchema.safeParse(q).success).toBe(false);
  });

  it("el tope exacto de retención es válido", () => {
    const to = new Date(NOW_ISO);
    const from = new Date(to.getTime() - ERROR_LOG_RETENTION_DAYS * 86_400_000);
    expect(
      OutboxFailedListQuerySchema.safeParse({ from: from.toISOString(), to: to.toISOString() })
        .success,
    ).toBe(true);
  });

  it("fila válida; alerta global sin tenant; filas inválidas", () => {
    expect(OutboxFailedJobDtoSchema.safeParse(job()).success).toBe(true);
    expect(
      OutboxFailedJobDtoSchema.safeParse(job({ tenant: null, type: "admin_alert" })).success,
    ).toBe(true);
    expect(OutboxFailedJobDtoSchema.safeParse(job({ lastError: null })).success).toBe(true);
    for (const bad of [
      { type: "sms" },
      { attempts: 0 },
      { idempotencyKey: "tiene espacios" },
      { idempotencyKey: "" },
      { lastError: "x".repeat(OUTBOX_LAST_ERROR_DTO_MAX + 1) },
      { failedAt: "ayer" },
      { tenant: { id: T_ID, slug: "X" } },
    ]) {
      expect(OutboxFailedJobDtoSchema.safeParse(job(bad)).success).toBe(false);
    }
  });

  it("paginado", () => {
    expect(
      OutboxFailedListDtoSchema.safeParse({
        items: [job()],
        page: 1,
        pageSize: 20,
        total: 1,
        totalPages: 1,
      }).success,
    ).toBe(true);
  });

  it("solo ids: ni payload, ni destinatarios, ni contenido; lo que se cuele se descarta", () => {
    const keys = collectKeys(OutboxFailedJobDtoSchema);
    for (const k of ["payload", "recipient", "to", "email", "html", "body", "subject", "data"]) {
      expect(keys).not.toContain(k);
    }
    const parsed = OutboxFailedJobDtoSchema.parse({
      ...job(),
      payload: { leadId: "x", email: "ana@mohr.com.ar" },
      email: "ana@mohr.com.ar",
    });
    expect(parsed).not.toHaveProperty("payload");
    expect(parsed).not.toHaveProperty("email");
  });

  it("reintento: nota obligatoria y estricto", () => {
    expect(RetryOutboxJobSchema.safeParse({ note: "El sitio ya responde" }).success).toBe(true);
    for (const bad of [
      {},
      { note: "cort" },
      { note: "x".repeat(501) },
      { note: "a\u0000bcdef" },
      { note: "nota valida", payload: {} },
      { note: "nota valida", status: "pending" },
      { note: "nota valida", tenantId: T_ID },
    ]) {
      expect(RetryOutboxJobSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("transiciones: solo failed -> pending (reintentar un done duplicaría el efecto)", () => {
    for (const from of OUTBOX_JOB_STATUSES) {
      const r = checkOutboxRetry(from);
      expect(r.ok, from).toBe(from === "failed");
      if (r.ok) expect(r.next).toBe("pending");
      else expect(r.code).toBe("INVALID_TRANSITION");
    }
  });

  it("resultado del reintento", () => {
    const ok = {
      id: "550e8400-e29b-41d4-a716-446655440020",
      status: "pending",
      attempts: 0,
      retriedAt: NOW_ISO,
    };
    expect(OutboxRetryResultDtoSchema.safeParse(ok).success).toBe(true);
    expect(OutboxRetryResultDtoSchema.safeParse({ ...ok, status: "done" }).success).toBe(false);
    expect(OutboxRetryResultDtoSchema.safeParse({ ...ok, attempts: 3 }).success).toBe(false);
  });
});
