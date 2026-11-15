import { describe, expect, it } from "vitest";
import { collectKeys, firstIssue, ID } from "../collect-keys.fixtures.js";
import {
  COMMERCIAL_INQUIRY_ANONYMIZED_FIELDS,
  COMMERCIAL_INQUIRY_HTTP_STATUS,
  COMMERCIAL_INQUIRY_RETENTION_DAYS,
  CommercialInquiryAlertPayloadSchema,
  CommercialInquiryArchiveSchema,
  CommercialInquiryDetailDtoSchema,
  CommercialInquiryListItemDtoSchema,
  CommercialInquiryListQuerySchema,
  CommercialInquiryMarkReadSchema,
  CommercialInquiryRequestSchema,
  CommercialInquiryResponseDataSchema,
  CommercialInquiryResponseSchema,
  PublicLeadResponseSchema,
  PublicLeadBotSignalsSchema,
  checkCommercialInquiryAction,
  commercialInquiryAlertIdempotencyKey,
  commercialInquiryAnonymizeCutoff,
  commercialInquiryFormStateFromOutcome,
  commercialInquiryState,
  contactFormStateFromOutcome,
  isCommercialInquiryDueForAnonymization,
  isHoneypotTripped,
} from "../index.js";

const valid = {
  name: "Marcela Rivas",
  email: "Marcela@Inmo-Ejemplo.com",
  phone: "+54 9 343 412-3456",
  message: "Queremos conocer el plan Base para nuestra inmobiliaria.",
  consent: true,
  consentTextVersion: 2,
  website: "",
  turnstileToken: "0.abc-token",
};

describe("CommercialInquiryRequestSchema", () => {
  it("acepta el formulario completo y normaliza email y teléfono", () => {
    const r = CommercialInquiryRequestSchema.safeParse(valid);
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.email).toBe("marcela@inmo-ejemplo.com");
      expect(r.data.phone).toBe("+5493434123456");
    }
  });

  it("acepta teléfono vacío o ausente (opcional) y honeypot ausente", () => {
    const { website: _w, phone: _p, ...rest } = valid;
    const r = CommercialInquiryRequestSchema.safeParse({ ...rest, phone: "" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.phone).toBeUndefined();
    expect(CommercialInquiryRequestSchema.safeParse(rest).success).toBe(true);
  });

  it("rechaza un teléfono inválido", () => {
    expect(CommercialInquiryRequestSchema.safeParse({ ...valid, phone: "abc" }).success).toBe(
      false,
    );
  });

  it("exige email válido (no alcanza el teléfono)", () => {
    expect(CommercialInquiryRequestSchema.safeParse({ ...valid, email: "" }).success).toBe(false);
    expect(
      CommercialInquiryRequestSchema.safeParse({ ...valid, email: "no-es-email" }).success,
    ).toBe(false);
  });

  it("exige nombre", () => {
    expect(CommercialInquiryRequestSchema.safeParse({ ...valid, name: "   " }).success).toBe(false);
  });

  it("acota el mensaje: mínimo 10 y máximo 2.000 caracteres", () => {
    expect(CommercialInquiryRequestSchema.safeParse({ ...valid, message: "Hola" }).success).toBe(
      false,
    );
    expect(
      CommercialInquiryRequestSchema.safeParse({ ...valid, message: "a".repeat(2000) }).success,
    ).toBe(true);
    expect(
      CommercialInquiryRequestSchema.safeParse({ ...valid, message: "a".repeat(2001) }).success,
    ).toBe(false);
    expect(CommercialInquiryRequestSchema.safeParse({ ...valid, message: "" }).success).toBe(false);
  });

  it("rechaza caracteres de control en el mensaje pero acepta saltos de línea", () => {
    expect(
      CommercialInquiryRequestSchema.safeParse({ ...valid, message: "Línea uno\nLínea dos ok" })
        .success,
    ).toBe(true);
    expect(
      CommercialInquiryRequestSchema.safeParse({ ...valid, message: "Mensaje\u0000 con nulo" })
        .success,
    ).toBe(false);
  });

  it("exige consentimiento literal true, con el mensaje del prototipo", () => {
    const r = CommercialInquiryRequestSchema.safeParse({ ...valid, consent: false });
    expect(r.success).toBe(false);
    expect(firstIssue(r)).toEqual({
      path: "consent",
      message: "Tenés que aceptar para enviar la consulta.",
    });
    expect(CommercialInquiryRequestSchema.safeParse({ ...valid, consent: "true" }).success).toBe(
      false,
    );
    const { consent: _c, ...sin } = valid;
    expect(CommercialInquiryRequestSchema.safeParse(sin).success).toBe(false);
  });

  it("exige versión de política entera de 1 a 9999", () => {
    expect(
      CommercialInquiryRequestSchema.safeParse({ ...valid, consentTextVersion: 0 }).success,
    ).toBe(false);
    expect(
      CommercialInquiryRequestSchema.safeParse({ ...valid, consentTextVersion: 1.5 }).success,
    ).toBe(false);
    expect(
      CommercialInquiryRequestSchema.safeParse({ ...valid, consentTextVersion: 9999 }).success,
    ).toBe(true);
  });

  it("exige token de Turnstile de hasta 2.048 caracteres", () => {
    const { turnstileToken: _t, ...sin } = valid;
    expect(CommercialInquiryRequestSchema.safeParse(sin).success).toBe(false);
    expect(CommercialInquiryRequestSchema.safeParse({ ...valid, turnstileToken: "" }).success).toBe(
      false,
    );
    expect(
      CommercialInquiryRequestSchema.safeParse({ ...valid, turnstileToken: "x".repeat(2049) })
        .success,
    ).toBe(false);
  });

  it("hostil: rechaza tenantId y cualquier campo extra (estricto)", () => {
    for (const extra of [
      { tenantId: ID.a },
      { listingId: ID.a },
      { isAdmin: true },
      { id: ID.b },
    ]) {
      const r = CommercialInquiryRequestSchema.safeParse({ ...valid, ...extra });
      expect(r.success).toBe(false);
    }
  });

  it("hostil: campos con tipos inesperados no pasan", () => {
    for (const bad of [
      { name: { $ne: "" } },
      { email: ["a@b.com"] },
      { message: 12345678901 },
      { website: { x: 1 } },
      { turnstileToken: 123 },
    ]) {
      expect(CommercialInquiryRequestSchema.safeParse({ ...valid, ...bad }).success).toBe(false);
    }
  });

  it("hostil: honeypot demasiado largo no pasa; el honeypot con contenido se detecta aparte", () => {
    expect(
      CommercialInquiryRequestSchema.safeParse({ ...valid, website: "x".repeat(201) }).success,
    ).toBe(false);
    expect(isHoneypotTripped("http://spam.example")).toBe(true);
    expect(isHoneypotTripped("")).toBe(false);
    expect(PublicLeadBotSignalsSchema.safeParse({ ...valid, tenantId: ID.a }).success).toBe(true);
  });

  it("no declara tenantId ni campos de tenant en ningún nivel", () => {
    expect(collectKeys(CommercialInquiryRequestSchema)).not.toContain("tenantId");
  });
});

describe("CommercialInquiryResponseSchema", () => {
  it("la respuesta es idéntica a la de leads y no lleva ids ni datos (sin oráculos)", () => {
    const body = { status: "success", data: { received: true } };
    expect(CommercialInquiryResponseSchema.safeParse(body).success).toBe(true);
    expect(PublicLeadResponseSchema.safeParse(body).success).toBe(true);
    expect(collectKeys(CommercialInquiryResponseDataSchema)).toEqual(["received"]);
  });

  it("rechaza una respuesta con datos adicionales", () => {
    expect(
      CommercialInquiryResponseSchema.safeParse({
        status: "success",
        data: { received: true, id: ID.a },
      }).success,
    ).toBe(false);
    expect(
      CommercialInquiryResponseSchema.safeParse({ status: "success", data: { received: false } })
        .success,
    ).toBe(false);
  });
});

describe("estados del formulario y códigos HTTP", () => {
  it("200 simulado y 201 llevan al mismo estado de éxito", () => {
    expect(COMMERCIAL_INQUIRY_HTTP_STATUS.simulated).toBe(200);
    expect(COMMERCIAL_INQUIRY_HTTP_STATUS.created).toBe(201);
    for (const httpStatus of [200, 201]) {
      expect(commercialInquiryFormStateFromOutcome({ kind: "response", httpStatus })).toEqual({
        status: "success",
      });
    }
  });

  it("422 → validación con errores por campo; 429 → rate_limited; 503 y red → indisponible", () => {
    const fieldErrors = [{ field: "email", message: "El email no es válido" }];
    expect(
      commercialInquiryFormStateFromOutcome({ kind: "response", httpStatus: 422, fieldErrors }),
    ).toEqual({ status: "error", reason: "validation", fieldErrors });
    expect(
      commercialInquiryFormStateFromOutcome({
        kind: "response",
        httpStatus: 429,
        retryAfterSeconds: 120,
      }),
    ).toEqual({ status: "rate_limited", retryAfterSeconds: 120 });
    expect(commercialInquiryFormStateFromOutcome({ kind: "response", httpStatus: 429 })).toEqual({
      status: "rate_limited",
      retryAfterSeconds: null,
    });
    expect(commercialInquiryFormStateFromOutcome({ kind: "response", httpStatus: 503 })).toEqual({
      status: "error",
      reason: "unavailable",
    });
    expect(commercialInquiryFormStateFromOutcome({ kind: "network_error" })).toEqual({
      status: "error",
      reason: "unavailable",
    });
  });

  it("reutiliza el mapeo de leads (compatibilidad)", () => {
    expect(commercialInquiryFormStateFromOutcome).toBe(contactFormStateFromOutcome);
  });
});

describe("outbox del aviso", () => {
  it("acepta solo template e inquiryId", () => {
    const p = { template: "commercial_inquiry_new", inquiryId: ID.a };
    expect(CommercialInquiryAlertPayloadSchema.safeParse(p).success).toBe(true);
    expect(CommercialInquiryAlertPayloadSchema.safeParse({ ...p, email: "a@b.com" }).success).toBe(
      false,
    );
    expect(CommercialInquiryAlertPayloadSchema.safeParse({ ...p, name: "Ana" }).success).toBe(
      false,
    );
    expect(CommercialInquiryAlertPayloadSchema.safeParse({ ...p, tenantId: ID.b }).success).toBe(
      false,
    );
    expect(CommercialInquiryAlertPayloadSchema.safeParse({ ...p, inquiryId: "x" }).success).toBe(
      false,
    );
    expect(CommercialInquiryAlertPayloadSchema.safeParse({ ...p, template: "otro" }).success).toBe(
      false,
    );
  });

  it("la clave de idempotencia es estable, solo lleva el id y cabe en 160 caracteres", () => {
    const key = commercialInquiryAlertIdempotencyKey({ inquiryId: ID.a });
    expect(key).toBe(`commercial-inquiry:${ID.a}:notify-admin`);
    expect(key).toBe(commercialInquiryAlertIdempotencyKey({ inquiryId: ID.a }));
    expect(key).not.toBe(commercialInquiryAlertIdempotencyKey({ inquiryId: ID.b }));
    expect(key.length).toBeLessThanOrEqual(160);
  });
});

describe("retención y anonimización", () => {
  const now = new Date("2026-11-15T12:00:00.000Z");

  it("son 90 días y el corte es now - 90 días", () => {
    expect(COMMERCIAL_INQUIRY_RETENTION_DAYS).toBe(90);
    expect(commercialInquiryAnonymizeCutoff(now).toISOString()).toBe("2026-08-17T12:00:00.000Z");
  });

  it("vence a los 90 días justos y no antes", () => {
    const at90 = new Date("2026-08-17T12:00:00.000Z");
    const at89 = new Date("2026-08-18T12:00:00.000Z");
    expect(
      isCommercialInquiryDueForAnonymization({ createdAt: at90, anonymizedAt: null }, now),
    ).toBe(true);
    expect(
      isCommercialInquiryDueForAnonymization({ createdAt: at89, anonymizedAt: null }, now),
    ).toBe(false);
  });

  it("una consulta ya anonimizada no vuelve a procesarse (idempotente)", () => {
    const old = new Date("2026-01-01T00:00:00.000Z");
    expect(isCommercialInquiryDueForAnonymization({ createdAt: old, anonymizedAt: now }, now)).toBe(
      false,
    );
  });

  it("anula nombre, email, teléfono y mensaje", () => {
    expect([...COMMERCIAL_INQUIRY_ANONYMIZED_FIELDS]).toEqual([
      "name",
      "email",
      "phone",
      "message",
    ]);
  });
});

const instant = "2026-11-10T15:00:00.000Z";
const detail = {
  id: ID.a,
  state: "unread",
  createdAt: instant,
  readAt: null,
  archivedAt: null,
  anonymizedAt: null,
  name: "Marcela Rivas",
  email: "marcela@inmo-ejemplo.com",
  phone: "+5493434123456",
  message: "Queremos conocer el plan Base.",
  consentTextVersion: 2,
  lastAction: null,
};

describe("DTOs del superadmin", () => {
  it("la lista no declara datos personales", () => {
    const keys = collectKeys(CommercialInquiryListItemDtoSchema);
    for (const pii of ["name", "email", "phone", "message"]) expect(keys).not.toContain(pii);
    expect(
      CommercialInquiryListItemDtoSchema.safeParse({
        id: ID.a,
        state: "read",
        createdAt: instant,
        readAt: instant,
        archivedAt: null,
        anonymizedAt: null,
      }).success,
    ).toBe(true);
    expect(
      CommercialInquiryListItemDtoSchema.safeParse({
        id: ID.a,
        state: "bogus",
        createdAt: instant,
        readAt: null,
        archivedAt: null,
        anonymizedAt: null,
      }).success,
    ).toBe(false);
  });

  it("el detalle acepta una consulta sin leer, leída y archivada coherentes", () => {
    expect(CommercialInquiryDetailDtoSchema.safeParse(detail).success).toBe(true);
    expect(
      CommercialInquiryDetailDtoSchema.safeParse({ ...detail, state: "read", readAt: instant })
        .success,
    ).toBe(true);
    expect(
      CommercialInquiryDetailDtoSchema.safeParse({
        ...detail,
        state: "archived",
        readAt: instant,
        archivedAt: instant,
        lastAction: { action: "archive", at: instant, note: "Spam evidente" },
      }).success,
    ).toBe(true);
  });

  it("el detalle rechaza un estado incoherente con las fechas", () => {
    expect(CommercialInquiryDetailDtoSchema.safeParse({ ...detail, state: "read" }).success).toBe(
      false,
    );
    expect(
      CommercialInquiryDetailDtoSchema.safeParse({
        ...detail,
        state: "archived",
        archivedAt: instant,
      }).success,
    ).toBe(false);
  });

  it("anonimizada: sin datos personales; con datos personales o sin anonimizar con nulos no pasa", () => {
    const anon = {
      ...detail,
      anonymizedAt: instant,
      name: null,
      email: null,
      phone: null,
      message: null,
    };
    expect(CommercialInquiryDetailDtoSchema.safeParse(anon).success).toBe(true);
    expect(CommercialInquiryDetailDtoSchema.safeParse({ ...anon, name: "Ana" }).success).toBe(
      false,
    );
    expect(CommercialInquiryDetailDtoSchema.safeParse({ ...detail, message: null }).success).toBe(
      false,
    );
  });

  it("filtros de lista: valores por defecto, estados y rango", () => {
    const d = CommercialInquiryListQuerySchema.parse({});
    expect(d).toMatchObject({ state: "open", page: 1, order: "desc" });
    for (const state of ["open", "unread", "read", "archived", "all"]) {
      expect(CommercialInquiryListQuerySchema.safeParse({ state }).success).toBe(true);
    }
    expect(CommercialInquiryListQuerySchema.safeParse({ state: "spam" }).success).toBe(false);
    expect(
      CommercialInquiryListQuerySchema.safeParse({ from: instant, to: "2026-11-11T00:00:00.000Z" })
        .success,
    ).toBe(true);
    const bad = CommercialInquiryListQuerySchema.safeParse({
      from: "2026-11-12T00:00:00.000Z",
      to: instant,
    });
    expect(bad.success).toBe(false);
    expect(firstIssue(bad)?.path).toBe("from");
    expect(CommercialInquiryListQuerySchema.safeParse({ from: "ayer" }).success).toBe(false);
    expect(CommercialInquiryListQuerySchema.safeParse({ pageSize: 10_000 }).success).toBe(false);
  });

  it("acciones: marcar leída admite nota opcional; archivar la exige", () => {
    expect(CommercialInquiryMarkReadSchema.safeParse({}).success).toBe(true);
    expect(CommercialInquiryMarkReadSchema.safeParse({ note: "" }).success).toBe(true);
    expect(CommercialInquiryMarkReadSchema.safeParse({ note: "Respondida por mail" }).success).toBe(
      true,
    );
    expect(CommercialInquiryMarkReadSchema.safeParse({ note: "ok" }).success).toBe(false);
    expect(CommercialInquiryArchiveSchema.safeParse({ note: "Duplicada de otra" }).success).toBe(
      true,
    );
    expect(CommercialInquiryArchiveSchema.safeParse({}).success).toBe(false);
    expect(CommercialInquiryArchiveSchema.safeParse({ note: "a".repeat(501) }).success).toBe(false);
  });

  it("hostil: las acciones rechazan campos extra (estado, id, readAt)", () => {
    expect(
      CommercialInquiryArchiveSchema.safeParse({ note: "Nota válida", state: "read" }).success,
    ).toBe(false);
    expect(CommercialInquiryMarkReadSchema.safeParse({ id: ID.a }).success).toBe(false);
    expect(CommercialInquiryMarkReadSchema.safeParse({ readAt: instant }).success).toBe(false);
  });

  it("transiciones de estado", () => {
    expect(commercialInquiryState({ readAt: null, archivedAt: null })).toBe("unread");
    expect(checkCommercialInquiryAction("unread", "mark_read")).toEqual({ ok: true, next: "read" });
    expect(checkCommercialInquiryAction("read", "mark_read")).toEqual({
      ok: false,
      code: "INVALID_TRANSITION",
    });
    expect(checkCommercialInquiryAction("unread", "archive")).toEqual({
      ok: true,
      next: "archived",
    });
    expect(checkCommercialInquiryAction("read", "archive")).toEqual({ ok: true, next: "archived" });
    expect(checkCommercialInquiryAction("archived", "archive")).toEqual({
      ok: false,
      code: "INVALID_TRANSITION",
    });
    expect(checkCommercialInquiryAction("archived", "unarchive")).toEqual({
      ok: true,
      next: "read",
    });
    expect(checkCommercialInquiryAction("read", "unarchive")).toEqual({
      ok: false,
      code: "INVALID_TRANSITION",
    });
  });
});
