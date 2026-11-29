import {
  ALERT_SEVERITIES,
  ALERT_TYPE_LABELS,
  ALERT_TYPES,
  type AlertSeverity,
  type AlertType,
} from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import { buildAlertsDigestEmail } from "./alerts-digest-content.js";
import { formatIndexFactor, formatLocalDay, formatMoney, formatPeriodMonth } from "./format.js";
import { isManagementEmailPayload } from "./management-email.handler.js";
import { buildRentAdjustmentNoticeEmail } from "./rent-adjustment-notice-content.js";
import { buildSettlementIssuedEmail } from "./settlement-issued-content.js";
import { formatAmount } from "../../../shared/pdf/pdf-format.js";

const ID = "3f2b8c1e-5d4a-4b6e-9a7c-1d2e3f4a5b6c";

describe("formato es-AR con enteros", () => {
  it.each([
    [0n, "ARS", "$ 0,00"],
    [5n, "ARS", "$ 0,05"],
    [106_118n, "ARS", "$ 1.061,18"],
    [123_456_789_012n, "ARS", "$ 1.234.567.890,12"],
    [100_000n, "USD", "US$ 1.000,00"],
    [-250n, "ARS", "-$ 2,50"],
    [-11_200_000n, "ARS", "-$ 112.000,00"],
    [-150n, "USD", "-US$ 1,50"],
  ] as const)("%s %s -> %s", (amount, currency, expected) => {
    expect(formatMoney(amount, currency)).toBe(expected);
  });

  it("periodo y dia", () => {
    expect(formatPeriodMonth("2026-12-01")).toBe("diciembre de 2026");
    expect(formatPeriodMonth("2027-01-01")).toBe("enero de 2027");
    expect(() => formatPeriodMonth("2027-13-01")).toThrow(RangeError);
    expect(formatLocalDay("2026-11-07")).toBe("07/11/2026");
  });

  it("factor: el cociente de los niveles con 5 decimales y redondeo mitad arriba (L16-21)", () => {
    expect(formatIndexFactor(100_000_000n, 106_118_000n)).toBe("1,06118");
    // Tres meses encadenados 2,5 %, 2 %, 1,5 %: 1,06118 (no 1,06).
    expect(formatIndexFactor(1_000_000n, 1_061_182n)).toBe("1,06118");
    expect(formatIndexFactor(1_000_000n, 1_061_185n)).toBe("1,06119");
    expect(formatIndexFactor(100_000_000n, 98_500_000n)).toBe("0,98500");
    expect(() => formatIndexFactor(0n, 1n)).toThrow(RangeError);
  });
});

describe("buildSettlementIssuedEmail · neto negativo", () => {
  it("escribe el signo antes del simbolo, igual que el panel y el PDF (-$ 112.000,00)", () => {
    const email = buildSettlementIssuedEmail({
      brand: "Inmobiliaria Ejemplo",
      ownerName: "Ana Ejemplo",
      number: 7,
      currency: "ARS",
      cutoffDate: "2026-11-27",
      netAmount: -11_200_000n,
      pdfFileName: "liquidacion-7.pdf",
    });
    expect(email.text).toContain("Neto: -$ 112.000,00");
    expect(email.text).not.toContain("$ -");
    expect(email.html).toContain("-$ 112.000,00");
  });

  it("formatMoney del email y formatAmount del PDF dan la misma cadena", () => {
    for (const amount of [-11_200_000, -5, 0, 5, 106_118, 123_456_789_012]) {
      for (const currency of ["ARS", "USD"] as const) {
        expect(formatMoney(BigInt(amount), currency)).toBe(formatAmount(amount, currency));
      }
    }
  });
});

describe("buildRentAdjustmentNoticeEmail", () => {
  const input = {
    brand: "Inmobiliaria Mohr",
    lesseeName: "Ana Ficticia",
    currency: "ARS" as const,
    previousAmount: 100_000n,
    newAmount: 106_118n,
    effectivePeriod: "2026-12-01",
    source: "index" as const,
    indexType: "icl" as const,
    startIndexE6: 100_000_000n,
    endIndexE6: 106_118_000n,
  };

  it("lleva anterior, nuevo, desde cuando, indice y factor, en texto y HTML", () => {
    const mail = buildRentAdjustmentNoticeEmail(input);
    expect(mail.subject).toBe("Actualización de tu alquiler");
    for (const body of [mail.text, mail.html]) {
      for (const part of ["$ 1.000,00", "$ 1.061,18", "diciembre de 2026", "ICL", "1,06118"]) {
        expect(body).toContain(part);
      }
    }
    expect(mail.text).toContain("Hola, Ana Ficticia:");
    expect(mail.html).toContain('lang="es"');
  });

  it("IPC y monto en dolares", () => {
    const mail = buildRentAdjustmentNoticeEmail({ ...input, indexType: "ipc", currency: "USD" });
    expect(mail.text).toContain("IPC");
    expect(mail.text).toContain("US$ 1.000,00");
  });

  it("el asunto nunca lleva texto libre; el nombre y la marca se neutralizan (sin enlaces ni marcado)", () => {
    const mail = buildRentAdjustmentNoticeEmail({
      ...input,
      brand: "Inmo <b>x</b> https://malo.example.com",
      lesseeName: "<script>alert(1)</script> www.malo.example.com",
    });
    expect(mail.subject).toBe("Actualización de tu alquiler");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).not.toContain("<b>x</b>");
    expect(mail.text + mail.html).not.toContain("malo.example.com");
  });

  it("sin nombre: saludo generico", () => {
    expect(buildRentAdjustmentNoticeEmail({ ...input, lesseeName: null }).text).toMatch(/^Hola:/);
  });

  it("manual, o indice 'none': monto acordado, sin factor", () => {
    for (const patch of [
      { source: "manual" as const, startIndexE6: null, endIndexE6: null },
      { indexType: "none" as const },
    ]) {
      const mail = buildRentAdjustmentNoticeEmail({ ...input, ...patch });
      expect(mail.text).toContain("Monto acordado con la inmobiliaria");
      expect(mail.text).not.toContain("Factor");
    }
  });

  it("un monto fuera de rango lo rechaza el contrato compartido", () => {
    expect(() => buildRentAdjustmentNoticeEmail({ ...input, newAmount: 0n })).toThrow();
    expect(() =>
      buildRentAdjustmentNoticeEmail({ ...input, effectivePeriod: "2026-12-15" }),
    ).toThrow();
  });
});

describe("buildAlertsDigestEmail", () => {
  const zero = <K extends string>(keys: readonly K[]): Record<K, number> =>
    Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
  const bySeverity: Record<AlertSeverity, number> = {
    ...zero(ALERT_SEVERITIES),
    critical: 2,
    info: 1,
  };
  const byType: Record<AlertType, number> = {
    ...zero(ALERT_TYPES),
    overdue: 2,
    contract_ending: 1,
  };
  const noLink = { localDay: "2026-11-27", newAlertsCount: 2, bySeverity, byType };
  const input = {
    ...noLink,
    panelUrl: "https://app.example.com/smartprop/panel/gestion/alertas",
  };

  it("lleva solo conteos por severidad y por tipo, lo nuevo del dia y el enlace", () => {
    const mail = buildAlertsDigestEmail(input);
    expect(mail.subject).toBe("Resumen diario de alertas de gestión");
    for (const body of [mail.text, mail.html]) {
      expect(body).toContain("Tenés 3 alertas abiertas de gestión al 27/11/2026.");
      expect(body).toContain("Hoy aparecieron 2 alertas nuevas.");
      expect(body).toContain("Cuotas vencidas");
      expect(body).toContain("Contratos por vencer");
      expect(body).not.toContain("Cuotas en borrador"); // los tipos en cero no aparecen
      expect(body).toContain(input.panelUrl);
    }
    // Críticas antes que informativas.
    expect(mail.text.indexOf("Alertas críticas: 2")).toBeLessThan(
      mail.text.indexOf("Alertas informativas: 1"),
    );
    expect(mail.html).toContain(`href="${input.panelUrl}"`);
  });

  it("rotula cada tipo con la misma definición que el panel (`ALERT_TYPE_LABELS`)", () => {
    const all = Object.fromEntries(ALERT_TYPES.map((t) => [t, 1])) as Record<AlertType, number>;
    const mail = buildAlertsDigestEmail({ ...noLink, byType: all });
    for (const type of ALERT_TYPES) {
      expect(mail.text).toContain(`${ALERT_TYPE_LABELS[type]}: 1`);
      expect(mail.html).toContain(ALERT_TYPE_LABELS[type]);
    }
    expect(mail.text).toContain("Fondos de terceros insuficientes: 1");
    expect(mail.text).not.toContain("Cobertura de fondos de terceros negativa");
  });

  it("singular y sin enlace si no hay origen configurado", () => {
    const mail = buildAlertsDigestEmail({
      ...noLink,
      newAlertsCount: 1,
      bySeverity: { ...zero(ALERT_SEVERITIES), warning: 1 },
      byType: { ...zero(ALERT_TYPES), overdue: 1 },
    });
    expect(mail.text).toContain("Tenés 1 alerta abierta de gestión");
    expect(mail.text).toContain("Hoy aparecieron 1 alerta nueva.");
    expect(mail.text).not.toContain("http");
  });

  it("un conteo invalido lo rechaza el contrato compartido", () => {
    expect(() => buildAlertsDigestEmail({ ...input, newAlertsCount: -1 })).toThrow();
    expect(() => buildAlertsDigestEmail({ ...input, localDay: "2026-13-40" })).toThrow();
  });
});

describe("isManagementEmailPayload (contrato del outbox, SEC-30)", () => {
  it("acepta solo las dos formas de GM3, con claves exactas", () => {
    expect(isManagementEmailPayload({ template: "rent_adjustment_notice", adjustmentId: ID })).toBe(
      true,
    );
    expect(isManagementEmailPayload({ template: "alerts_digest" })).toBe(true);
  });

  it.each([
    ["una clave de mas (email)", { template: "alerts_digest", email: "a@example.com" }],
    ["un tenantId", { template: "alerts_digest", tenantId: ID }],
    ["un id que no es UUID", { template: "rent_adjustment_notice", adjustmentId: "1" }],
    ["sin id", { template: "rent_adjustment_notice" }],
    ["otra plantilla", { template: "lead_new", leadId: ID }],
    ["no es un objeto", "alerts_digest"],
  ])("rechaza %s", (_label, payload) => {
    expect(isManagementEmailPayload(payload)).toBe(false);
  });
});
