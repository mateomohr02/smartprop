import { describe, expect, it } from "vitest";
import {
  ALERTS_DIGEST_PANEL_PATH,
  AlertsDigestContentSchema,
  AlertsDigestEmailPayloadSchema,
  ManagementEmailPayloadSchema,
  RentAdjustmentNoticeContentSchema,
  RentAdjustmentNoticeEmailPayloadSchema,
  alertsDigestIdempotencyKey,
  rentAdjustmentNoticeIdempotencyKey,
  summarizeAlerts,
} from "../../index.js";

const U1 = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const U2 = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

/**
 * Mismas reglas que `OutboxPayloadSchema` de la API (lista blanca del outbox): solo `template` y claves `<algo>Id`
 * con un UUID; nada que sugiera datos personales ni el tenant. Se copian acá para que el contrato lo verifique
 * sin importar la API.
 */
const PII_KEY =
  /(mail|phone|telefono|celular|mobile|name|nombre|apellido|body|message|mensaje|address|direccion|dni|cuit|cuil|password|clave|token|secret|content|text|subject|asunto|comment)/i;

describe("payloads del outbox de gestión (SEC-30)", () => {
  it("rent_adjustment_notice: solo la plantilla y el id del ajuste", () => {
    const parsed = RentAdjustmentNoticeEmailPayloadSchema.parse({
      template: "rent_adjustment_notice",
      adjustmentId: U1,
    });
    expect(parsed).toEqual({ template: "rent_adjustment_notice", adjustmentId: U1 });
    expect(ManagementEmailPayloadSchema.safeParse(parsed).success).toBe(true);
  });

  it("alerts_digest: solo la etiqueta (el tenant sale del contexto del job)", () => {
    expect(AlertsDigestEmailPayloadSchema.parse({ template: "alerts_digest" })).toEqual({
      template: "alerts_digest",
    });
    expect(ManagementEmailPayloadSchema.safeParse({ template: "alerts_digest" }).success).toBe(
      true,
    );
  });

  it("rechaza un campo de más: un email, un nombre, un monto o el tenant", () => {
    for (const extra of [
      { recipientEmail: "juan@example.com" },
      { lesseeName: "Juan Pérez" },
      { newAmount: 42_447_200 },
      { tenantId: U2 },
    ]) {
      expect(
        RentAdjustmentNoticeEmailPayloadSchema.safeParse({
          template: "rent_adjustment_notice",
          adjustmentId: U1,
          ...extra,
        }).success,
      ).toBe(false);
      expect(
        AlertsDigestEmailPayloadSchema.safeParse({ template: "alerts_digest", ...extra }).success,
      ).toBe(false);
    }
  });

  it("rechaza un id que no es un UUID, una plantilla ajena y un payload vacío", () => {
    expect(
      RentAdjustmentNoticeEmailPayloadSchema.safeParse({
        template: "rent_adjustment_notice",
        adjustmentId: "juan",
      }).success,
    ).toBe(false);
    expect(
      RentAdjustmentNoticeEmailPayloadSchema.safeParse({ template: "rent_adjustment_notice" })
        .success,
    ).toBe(false);
    expect(
      ManagementEmailPayloadSchema.safeParse({ template: "lead_new", adjustmentId: U1 }).success,
    ).toBe(false);
    expect(ManagementEmailPayloadSchema.safeParse({}).success).toBe(false);
  });

  it("las claves de los payloads no sugieren datos personales", () => {
    for (const schema of [RentAdjustmentNoticeEmailPayloadSchema, AlertsDigestEmailPayloadSchema]) {
      for (const key of Object.keys(schema.shape)) {
        expect(PII_KEY.test(key)).toBe(false);
        expect(/tenant/i.test(key)).toBe(false);
        expect(key === "template" || /^[a-z][A-Za-z0-9]*Id$/.test(key)).toBe(true);
      }
    }
  });
});

describe("claves de idempotencia del OutboxJob", () => {
  it("aviso de ajuste: uno por ajuste; resumen: uno por tenant y día local", () => {
    expect(rentAdjustmentNoticeIdempotencyKey(U1)).toBe(`adjustment:${U1}:notice`);
    expect(alertsDigestIdempotencyKey(U2, "2026-11-27")).toBe(`alerts-digest:${U2}:2026-11-27`);
    expect(alertsDigestIdempotencyKey(U2, "2026-11-28")).not.toBe(
      alertsDigestIdempotencyKey(U2, "2026-11-27"),
    );
    expect(alertsDigestIdempotencyKey(U1, "2026-11-27")).not.toBe(
      alertsDigestIdempotencyKey(U2, "2026-11-27"),
    );
  });

  it("cabe en los 160 caracteres de OutboxJob.idempotencyKey y solo lleva ASCII sin espacios", () => {
    for (const key of [
      rentAdjustmentNoticeIdempotencyKey(U1),
      alertsDigestIdempotencyKey(U2, "2026-11-27"),
    ]) {
      expect(key.length).toBeLessThanOrEqual(160);
      expect(/^[\x21-\x7E]+$/.test(key)).toBe(true);
    }
  });

  it("rechaza un id que no es un UUID o un día que no existe", () => {
    expect(() => rentAdjustmentNoticeIdempotencyKey("juan@example.com")).toThrow();
    expect(() => alertsDigestIdempotencyKey("tenant-a", "2026-11-27")).toThrow();
    expect(() => alertsDigestIdempotencyKey(U2, "2026-02-30")).toThrow();
  });
});

describe("contenido que arma el worker al enviar", () => {
  it("aviso de ajuste: alquiler anterior, nuevo y desde cuándo; sin nombres", () => {
    expect(
      RentAdjustmentNoticeContentSchema.safeParse({
        currency: "ARS",
        previousAmount: 40_000_000,
        newAmount: 42_447_200,
        effectivePeriod: "2026-04-01",
      }).success,
    ).toBe(true);
    expect(
      RentAdjustmentNoticeContentSchema.safeParse({
        currency: "ARS",
        previousAmount: 40_000_000,
        newAmount: 42_447_200,
        effectivePeriod: "2026-04-01",
        lesseeName: "Juan Pérez",
      }).success,
    ).toBe(false);
    expect(
      RentAdjustmentNoticeContentSchema.safeParse({
        currency: "ARS",
        previousAmount: 40_000_000,
        newAmount: 10.5,
        effectivePeriod: "2026-04-01",
      }).success,
    ).toBe(false);
    expect(
      RentAdjustmentNoticeContentSchema.safeParse({
        currency: "ARS",
        previousAmount: 40_000_000,
        newAmount: 42_447_200,
        effectivePeriod: "2026-04-15",
      }).success,
    ).toBe(false);
  });

  it("resumen de alertas: solo conteos y el enlace al panel; sin nombres", () => {
    const summary = summarizeAlerts([
      { type: "overdue", severity: "critical", status: "open" },
      { type: "adjustment_proposed", severity: "info", status: "open" },
    ]);
    const content = {
      localDay: "2026-11-27",
      newAlertsCount: 2,
      summary,
      panelPath: ALERTS_DIGEST_PANEL_PATH,
    };
    expect(AlertsDigestContentSchema.safeParse(content).success).toBe(true);
    expect(
      AlertsDigestContentSchema.safeParse({ ...content, alerts: [{ person: "Juan" }] }).success,
    ).toBe(false);
    expect(
      AlertsDigestContentSchema.safeParse({ ...content, panelPath: "https://malo.example/" })
        .success,
    ).toBe(false);
    expect(AlertsDigestContentSchema.safeParse({ ...content, newAlertsCount: -1 }).success).toBe(
      false,
    );
  });
});
