import { describe, expect, it } from "vitest";
import { collectKeys, firstIssue, ID } from "../collect-keys.fixtures.js";
import {
  CONTACT_FORM_INITIAL_STATE,
  CONTACT_FORM_STATUSES,
  PUBLIC_LEAD_HTTP_STATUS,
  PublicLeadBotSignalsSchema,
  PublicLeadRequestSchema,
  PublicLeadResponseDataSchema,
  PublicLeadResponseSchema,
  contactFormStateFromOutcome,
  contactFormStateOnSubmit,
  isHoneypotTripped,
  type ContactFormState,
} from "./index.js";

const valid = {
  name: "Laura Gómez",
  email: "Laura@Example.com",
  phone: "+54 9 343 412-3456",
  message: "Hola, me interesa esta propiedad.",
  listingId: ID.a,
  locale: "es",
  consent: true,
  consentTextVersion: 3,
  attribution: { utm: { source: "instagram", medium: "social" }, referrerHost: "l.instagram.com" },
  website: "",
  turnstileToken: "0.abc-token",
};

describe("PublicLeadRequestSchema (formulario de S3)", () => {
  it("acepta el formulario completo y normaliza email y teléfono", () => {
    const r = PublicLeadRequestSchema.safeParse(valid);
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.email).toBe("laura@example.com");
      expect(r.data.phone).toBe("+5493434123456");
    }
  });

  it("acepta solo email, solo teléfono y los campos opcionales vacíos como los manda un formulario", () => {
    const onlyEmail = PublicLeadRequestSchema.safeParse({
      ...valid,
      phone: "",
      message: "",
      listingId: "",
    });
    expect(onlyEmail.success).toBe(true);
    if (onlyEmail.success) {
      expect(onlyEmail.data.phone).toBeUndefined();
      expect(onlyEmail.data.message).toBeUndefined();
      expect(onlyEmail.data.listingId).toBeUndefined();
    }
    expect(PublicLeadRequestSchema.safeParse({ ...valid, email: "" }).success).toBe(true);
  });

  it("rechaza sin email ni teléfono, con el mensaje del prototipo", () => {
    const r = PublicLeadRequestSchema.safeParse({ ...valid, email: "", phone: "" });
    expect(r.success).toBe(false);
    expect(firstIssue(r)).toEqual({
      message: "Ingresá un email válido o un teléfono.",
      path: "email",
    });
  });

  it("rechaza un email inválido aunque haya teléfono", () => {
    const r = PublicLeadRequestSchema.safeParse({ ...valid, email: "no-es-un-email" });
    expect(r.success).toBe(false);
    expect(firstIssue(r)?.path).toBe("email");
  });

  it("exige el consentimiento: `false`, ausente o texto no envían la consulta", () => {
    for (const consent of [false, undefined, "true", 1]) {
      const r = PublicLeadRequestSchema.safeParse({ ...valid, consent });
      expect(r.success, String(consent)).toBe(false);
      expect(firstIssue(r)?.message).toBe("Tenés que aceptar para enviar la consulta.");
    }
  });

  it("exige la versión del texto de consentimiento (entero de 1 a 9999)", () => {
    for (const v of [undefined, 0, 1.5, 10_000, "2"]) {
      expect(
        PublicLeadRequestSchema.safeParse({ ...valid, consentTextVersion: v }).success,
        String(v),
      ).toBe(false);
    }
  });

  it("exige nombre, idioma válido y token de Turnstile", () => {
    expect(PublicLeadRequestSchema.safeParse({ ...valid, name: "  " }).success).toBe(false);
    expect(PublicLeadRequestSchema.safeParse({ ...valid, locale: "fr" }).success).toBe(false);
    expect(PublicLeadRequestSchema.safeParse({ ...valid, turnstileToken: "" }).success).toBe(false);
    expect(PublicLeadRequestSchema.safeParse({ ...valid, turnstileToken: undefined }).success).toBe(
      false,
    );
    expect(
      PublicLeadRequestSchema.safeParse({ ...valid, turnstileToken: "t".repeat(2049) }).success,
    ).toBe(false);
  });

  it("acota el mensaje a 5.000 caracteres y rechaza caracteres de control", () => {
    expect(PublicLeadRequestSchema.safeParse({ ...valid, message: "a".repeat(5000) }).success).toBe(
      true,
    );
    expect(PublicLeadRequestSchema.safeParse({ ...valid, message: "a".repeat(5001) }).success).toBe(
      false,
    );
    expect(PublicLeadRequestSchema.safeParse({ ...valid, message: "hola\u0000" }).success).toBe(
      false,
    );
    expect(
      PublicLeadRequestSchema.safeParse({ ...valid, message: "línea 1\nlínea 2" }).success,
    ).toBe(true);
  });

  it("rechaza una publicación que no es un UUID", () => {
    expect(PublicLeadRequestSchema.safeParse({ ...valid, listingId: "casa-3-dorm" }).success).toBe(
      false,
    );
  });

  it("PROHIBIDO: `tenantId` y cualquier campo no declarado se descartan al parsear (el tenant sale de la firma)", () => {
    const r = PublicLeadRequestSchema.safeParse({
      ...valid,
      tenantId: ID.b,
      role: "owner",
      assignedUserId: ID.c,
      status: "won",
      visitorDayHash: "abc",
    });
    expect(r.success).toBe(true);
    if (r.success) {
      for (const key of ["tenantId", "role", "assignedUserId", "status", "visitorDayHash"]) {
        expect(r.data).not.toHaveProperty(key);
      }
    }
    expect(collectKeys(PublicLeadRequestSchema)).not.toContain("tenantId");
  });

  it("PROHIBIDO: la atribución no acepta valores de click id, URLs ni cookies", () => {
    for (const attribution of [
      { clickId: "gclid=123" },
      { referrerHost: "https://google.com/x" },
      { cookie: "sid=1" },
    ]) {
      expect(PublicLeadRequestSchema.safeParse({ ...valid, attribution }).success).toBe(false);
    }
  });
});

describe("honeypot y señales de bot (L03, D15)", () => {
  it("un honeypot vacío o ausente no es sospechoso; con contenido sí", () => {
    expect(isHoneypotTripped("")).toBe(false);
    expect(isHoneypotTripped("   ")).toBe(false);
    expect(isHoneypotTripped(undefined)).toBe(false);
    expect(isHoneypotTripped(null)).toBe(false);
    expect(isHoneypotTripped("https://spam.example")).toBe(true);
    expect(isHoneypotTripped(["a"])).toBe(true);
  });

  it("el cuerpo con el honeypot completo sigue siendo parseable: la API responde 200 simulado, no un error", () => {
    expect(
      PublicLeadRequestSchema.safeParse({ ...valid, website: "http://spam.example" }).success,
    ).toBe(true);
  });

  it("la API lee honeypot y token del cuerpo crudo aunque el resto sea inválido", () => {
    const r = PublicLeadBotSignalsSchema.safeParse({
      name: 1,
      website: "x",
      turnstileToken: undefined,
    });
    expect(r.success).toBe(true);
    if (r.success) expect(isHoneypotTripped(r.data.website)).toBe(true);
  });
});

describe("respuesta del formulario", () => {
  it("es idéntica para consulta guardada (201) y sospecha de bot (200 simulado)", () => {
    expect(PUBLIC_LEAD_HTTP_STATUS).toEqual({ created: 201, simulated: 200, rate_limited: 429 });
    const body = { status: "success", data: { received: true } };
    expect(PublicLeadResponseSchema.safeParse(body).success).toBe(true);
  });

  it("no lleva ids ni datos de la consulta: un cuerpo con `leadId` o `received: false` no es válido", () => {
    expect(
      PublicLeadResponseSchema.safeParse({ status: "success", data: { received: false } }).success,
    ).toBe(false);
    const keys = collectKeys(PublicLeadResponseDataSchema);
    expect(keys).toEqual(["received"]);
    const parsed = PublicLeadResponseSchema.parse({
      status: "success",
      data: { received: true, leadId: ID.a, contactId: ID.b },
    });
    expect(parsed.data).toEqual({ received: true });
  });
});

describe("estados del formulario (5 estados)", () => {
  it("son idle, sending, success, error y rate_limited", () => {
    expect([...CONTACT_FORM_STATUSES]).toEqual([
      "idle",
      "sending",
      "success",
      "error",
      "rate_limited",
    ]);
    expect(CONTACT_FORM_INITIAL_STATE).toEqual({ status: "idle" });
  });

  it("enviar pasa a `sending` desde idle, error y rate_limited; no desde sending ni success", () => {
    const from = (s: ContactFormState) => contactFormStateOnSubmit(s).status;
    expect(from({ status: "idle" })).toBe("sending");
    expect(from({ status: "error", reason: "unavailable" })).toBe("sending");
    expect(from({ status: "rate_limited", retryAfterSeconds: 30 })).toBe("sending");
    expect(from({ status: "sending" })).toBe("sending");
    expect(from({ status: "success" })).toBe("success");
  });

  it("200 y 201 son éxito (no se distingue el 200 simulado)", () => {
    for (const httpStatus of [200, 201]) {
      expect(contactFormStateFromOutcome({ kind: "response", httpStatus })).toEqual({
        status: "success",
      });
    }
  });

  it("429 es limitado y conserva el Retry-After", () => {
    expect(
      contactFormStateFromOutcome({ kind: "response", httpStatus: 429, retryAfterSeconds: 45 }),
    ).toEqual({
      status: "rate_limited",
      retryAfterSeconds: 45,
    });
    expect(contactFormStateFromOutcome({ kind: "response", httpStatus: 429 })).toEqual({
      status: "rate_limited",
      retryAfterSeconds: null,
    });
  });

  it("400 y 422 son error de validación con los errores por campo", () => {
    const fieldErrors = [{ field: "email", message: "El email no es válido" }];
    for (const httpStatus of [400, 422]) {
      expect(contactFormStateFromOutcome({ kind: "response", httpStatus, fieldErrors })).toEqual({
        status: "error",
        reason: "validation",
        fieldErrors,
      });
    }
  });

  it("5xx, 401, 403, 404 y red caída son error de indisponibilidad (fallback a WhatsApp)", () => {
    for (const httpStatus of [500, 502, 503, 401, 403, 404]) {
      expect(contactFormStateFromOutcome({ kind: "response", httpStatus })).toEqual({
        status: "error",
        reason: "unavailable",
      });
    }
    expect(contactFormStateFromOutcome({ kind: "network_error" })).toEqual({
      status: "error",
      reason: "unavailable",
    });
  });
});
