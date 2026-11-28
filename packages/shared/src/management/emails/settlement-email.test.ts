import { describe, expect, it } from "vitest";
import { ID } from "../../collect-keys.fixtures.js";
import {
  ManagementEmailPayloadSchema,
  MANAGEMENT_EMAIL_TEMPLATES,
  SettlementIssuedContentSchema,
  SettlementIssuedEmailPayloadSchema,
  settlementIssuedEmailIdempotencyKey,
  settlementPdfFileName,
  settlementResendEmailIdempotencyKey,
} from "../../index.js";

const PII_KEY = /mail|name|nombre|phone|tel|cbu|address|direcc|amount|monto|tenant/i;

describe("email settlement_issued (L18-10, FUN-23, SEC-30)", () => {
  it("el payload del outbox es solo la plantilla y el id de la liquidación", () => {
    const payload = { template: "settlement_issued", settlementId: ID.a };
    expect(SettlementIssuedEmailPayloadSchema.parse(payload)).toEqual(payload);
    expect(ManagementEmailPayloadSchema.parse(payload)).toEqual(payload);
    expect(MANAGEMENT_EMAIL_TEMPLATES).toContain("settlement_issued");
  });

  it("rechaza un campo de más (email, nombre, monto, tenant), un id inválido y un payload incompleto", () => {
    for (const extra of [
      { email: "ana@example.com" },
      { ownerName: "García" },
      { netAmount: 25_800_000 },
      { tenantId: ID.b },
      { pdf: "JVBERi0=" },
    ]) {
      expect(
        SettlementIssuedEmailPayloadSchema.safeParse({
          template: "settlement_issued",
          settlementId: ID.a,
          ...extra,
        }).success,
      ).toBe(false);
    }
    expect(
      SettlementIssuedEmailPayloadSchema.safeParse({
        template: "settlement_issued",
        settlementId: "17",
      }).success,
    ).toBe(false);
    expect(
      SettlementIssuedEmailPayloadSchema.safeParse({ template: "settlement_issued" }).success,
    ).toBe(false);
    expect(
      ManagementEmailPayloadSchema.safeParse({ template: "settlement_paid", settlementId: ID.a })
        .success,
    ).toBe(false);
  });

  it("las claves del payload no sugieren datos personales", () => {
    for (const key of Object.keys(SettlementIssuedEmailPayloadSchema.shape)) {
      expect(PII_KEY.test(key)).toBe(false);
      expect(key === "template" || /^[a-z][A-Za-z0-9]*Id$/.test(key)).toBe(true);
    }
  });

  it("el email original tiene una clave por liquidación; un reenvío, otra distinta cada vez (L18-13)", () => {
    const original = settlementIssuedEmailIdempotencyKey(ID.a);
    expect(original).toBe(`settlement:${ID.a}:email`);
    expect(settlementIssuedEmailIdempotencyKey(ID.a)).toBe(original);
    expect(settlementIssuedEmailIdempotencyKey(ID.b)).not.toBe(original);
    const first = settlementResendEmailIdempotencyKey(ID.a, ID.c);
    const second = settlementResendEmailIdempotencyKey(ID.a, ID.d);
    expect(first).not.toBe(original);
    expect(second).not.toBe(first);
    // Reintentar el mismo pedido de red (mismo nonce) no duplica el job.
    expect(settlementResendEmailIdempotencyKey(ID.a, ID.c)).toBe(first);
  });

  it("las claves caben en los 160 caracteres de OutboxJob.idempotencyKey y solo llevan ASCII sin espacios", () => {
    for (const key of [
      settlementIssuedEmailIdempotencyKey(ID.a),
      settlementResendEmailIdempotencyKey(ID.a, ID.b),
    ]) {
      expect(key.length).toBeLessThanOrEqual(160);
      expect(/^[\x21-\x7E]+$/.test(key)).toBe(true);
    }
    expect(() => settlementIssuedEmailIdempotencyKey("ana@example.com")).toThrow();
    expect(() => settlementResendEmailIdempotencyKey(ID.a, "otro")).toThrow();
  });

  it("el contenido lleva número, moneda, corte, neto y el nombre del adjunto; nada más", () => {
    const content = {
      number: 17,
      currency: "ARS",
      cutoffDate: "2026-09-30",
      netAmount: 25_800_000,
      pdfFileName: settlementPdfFileName(17),
    };
    expect(SettlementIssuedContentSchema.safeParse(content).success).toBe(true);
    // Neto negativo: la liquidación se cierra sin transferencia.
    expect(SettlementIssuedContentSchema.safeParse({ ...content, netAmount: -100 }).success).toBe(
      true,
    );
    expect(SettlementIssuedContentSchema.safeParse({ ...content, netAmount: 10.5 }).success).toBe(
      false,
    );
    expect(
      SettlementIssuedContentSchema.safeParse({ ...content, ownerName: "García" }).success,
    ).toBe(false);
    expect(SettlementIssuedContentSchema.safeParse({ ...content, number: 0 }).success).toBe(false);
    expect(
      SettlementIssuedContentSchema.safeParse({ ...content, pdfFileName: "../../etc/passwd" })
        .success,
    ).toBe(false);
    expect(
      SettlementIssuedContentSchema.safeParse({ ...content, cutoffDate: "30/09/2026" }).success,
    ).toBe(false);
  });
});
