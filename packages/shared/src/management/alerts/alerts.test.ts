import { describe, expect, it } from "vitest";
import { collectKeys } from "../../collect-keys.fixtures.js";
import {
  ALERT_DATA_SCHEMAS,
  ALERT_SEVERITIES,
  ALERT_SEVERITY_LABELS,
  ALERT_SEVERITY_RANK,
  ALERT_TYPE_LABELS,
  ALERT_TYPES,
  ALERTS_JOB_START_HOUR,
  AlertDtoSchema,
  AlertIdParamSchema,
  AlertListQuerySchema,
  AlertSummaryDtoSchema,
  OVERDUE_CRITICAL_FROM_DAYS,
  adjustmentPendingIndexSeverity,
  adjustmentProposedSeverity,
  alertDedupeKey,
  contractEndingSeverity,
  coverageDeficitSeverity,
  isDailyJobDue,
  ownerUnsettledSeverity,
  overdueSeverity,
  parseAlertData,
  shouldReopenDismissedAlert,
  shouldSendAlertsDigest,
  summarizeAlerts,
} from "../../index.js";

const U1 = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const U2 = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const NOW = "2026-11-27T12:00:00.000Z";

describe("severidad de las alertas", () => {
  it("mora: 1 a 30 días warning, 31 o más critical, hasta hoy sin alerta (L21-02)", () => {
    expect(overdueSeverity(0)).toBeNull();
    expect(overdueSeverity(-3)).toBeNull();
    expect(overdueSeverity(1)).toBe("warning");
    expect(overdueSeverity(30)).toBe("warning");
    expect(overdueSeverity(OVERDUE_CRITICAL_FROM_DAYS)).toBe("critical");
    expect(overdueSeverity(90)).toBe("critical");
    expect(() => overdueSeverity(1.5)).toThrow(RangeError);
  });

  it("ajuste pending_index: warning; critical si el período ya empezó (L21-04)", () => {
    expect(adjustmentPendingIndexSeverity({ blocksInstallment: false })).toBe("warning");
    expect(adjustmentPendingIndexSeverity({ blocksInstallment: true })).toBe("critical");
  });

  it("ajuste proposed: info; warning a 7 días; critical si bloquea la cuota (L21-05)", () => {
    expect(adjustmentProposedSeverity({ blocksInstallment: false, daysProposed: 0 })).toBe("info");
    expect(adjustmentProposedSeverity({ blocksInstallment: false, daysProposed: 6 })).toBe("info");
    expect(adjustmentProposedSeverity({ blocksInstallment: false, daysProposed: 7 })).toBe(
      "warning",
    );
    expect(adjustmentProposedSeverity({ blocksInstallment: true, daysProposed: 0 })).toBe(
      "critical",
    );
  });

  it("contrato por vencer: info; warning a 30 días o menos (L21-06)", () => {
    expect(contractEndingSeverity(90)).toBe("info");
    expect(contractEndingSeverity(31)).toBe("info");
    expect(contractEndingSeverity(30)).toBe("warning");
    expect(contractEndingSeverity(0)).toBe("warning");
  });

  it("una alerta descartada reaparece solo si la severidad sube (L21-11)", () => {
    expect(ALERT_SEVERITY_RANK.info).toBeLessThan(ALERT_SEVERITY_RANK.warning);
    expect(ALERT_SEVERITY_RANK.warning).toBeLessThan(ALERT_SEVERITY_RANK.critical);
    expect(shouldReopenDismissedAlert("warning", "critical")).toBe(true);
    expect(shouldReopenDismissedAlert("info", "warning")).toBe(true);
    expect(shouldReopenDismissedAlert("warning", "warning")).toBe(false);
    expect(shouldReopenDismissedAlert("critical", "warning")).toBe(false);
  });
});

describe("claves de deduplicación (UPSERT sin duplicar, L21-10)", () => {
  it("usan el id y una etiqueta; el mismo origen da siempre la misma clave", () => {
    expect(alertDedupeKey.overdue(U1)).toBe(`overdue:${U1}`);
    expect(alertDedupeKey.overdue(U1)).toBe(alertDedupeKey.overdue(U1));
    expect(alertDedupeKey.adjustmentPendingIndex(U1)).toBe(`adjustment_pending_index:${U1}`);
    expect(alertDedupeKey.adjustmentProposed(U1)).toBe(`adjustment_proposed:${U1}`);
    expect(alertDedupeKey.contractEnding(U2)).toBe(`contract_ending:${U2}`);
    expect(alertDedupeKey.installmentDraft(U2)).toBe(`installment_draft:${U2}`);
    expect(alertDedupeKey.ownerUnsettled(U1, "USD")).toBe(`owner_unsettled:${U1}:USD`);
    expect(alertDedupeKey.coverageDeficit("ARS")).toBe("coverage_deficit:ARS");
  });

  it("rechaza un identificador que no es un UUID (nunca texto libre ni un nombre)", () => {
    expect(() => alertDedupeKey.overdue("Garcia")).toThrow();
    expect(() => alertDedupeKey.contractEnding("juan@example.com")).toThrow();
  });
});

describe("corrida diaria y resumen por email", () => {
  it("actúa desde las 07:00 locales y una sola vez por día local (L21-01)", () => {
    const base = { localDay: "2026-11-27", lastRunOn: null, startHour: ALERTS_JOB_START_HOUR };
    expect(ALERTS_JOB_START_HOUR).toBe(7);
    expect(isDailyJobDue({ ...base, localHour: 6 })).toBe(false);
    expect(isDailyJobDue({ ...base, localHour: 7 })).toBe(true);
    expect(isDailyJobDue({ ...base, localHour: 23 })).toBe(true);
    expect(isDailyJobDue({ ...base, localHour: 9, lastRunOn: "2026-11-27" })).toBe(false);
    expect(isDailyJobDue({ ...base, localHour: 9, lastRunOn: "2026-11-26" })).toBe(true);
  });

  it("el ajuste diario no tiene hora de inicio (startHour 0) y rechaza una hora imposible", () => {
    expect(
      isDailyJobDue({ localDay: "2026-11-27", localHour: 0, lastRunOn: null, startHour: 0 }),
    ).toBe(true);
    expect(() =>
      isDailyJobDue({ localDay: "2026-11-27", localHour: 24, lastRunOn: null, startHour: 0 }),
    ).toThrow(RangeError);
  });

  it("dos tenants con zonas horarias distintas corren a sus 07:00 locales (L21-14)", () => {
    // Con el mismo instante UTC (10:00), Córdoba (UTC−3) está en las 07:00 y Alaska (UTC−9) en la 01:00.
    expect(
      isDailyJobDue({ localDay: "2026-11-27", localHour: 7, lastRunOn: null, startHour: 7 }),
    ).toBe(true);
    expect(
      isDailyJobDue({ localDay: "2026-11-27", localHour: 1, lastRunOn: null, startHour: 7 }),
    ).toBe(false);
  });

  it("el resumen se envía si está activado y hay alertas nuevas o críticas (L21-12, L21-13)", () => {
    expect(
      shouldSendAlertsDigest({ alertDigestEnabled: true, newAlertsCount: 2, openCriticalCount: 0 }),
    ).toBe(true);
    expect(
      shouldSendAlertsDigest({ alertDigestEnabled: true, newAlertsCount: 0, openCriticalCount: 1 }),
    ).toBe(true);
    expect(
      shouldSendAlertsDigest({ alertDigestEnabled: true, newAlertsCount: 0, openCriticalCount: 0 }),
    ).toBe(false);
    expect(
      shouldSendAlertsDigest({
        alertDigestEnabled: false,
        newAlertsCount: 5,
        openCriticalCount: 5,
      }),
    ).toBe(false);
  });
});

describe("conteos y rótulos", () => {
  it("summarizeAlerts cuenta solo las abiertas, por severidad y por tipo", () => {
    const counts = summarizeAlerts([
      { type: "overdue", severity: "critical", status: "open" },
      { type: "overdue", severity: "warning", status: "open" },
      { type: "overdue", severity: "warning", status: "resolved" },
      { type: "contract_ending", severity: "info", status: "dismissed" },
      { type: "installment_draft", severity: "warning", status: "open" },
    ]);
    expect(counts.total).toBe(3);
    expect(counts.bySeverity).toEqual({ info: 0, warning: 2, critical: 1 });
    expect(counts.byType.overdue).toBe(2);
    expect(counts.byType.installment_draft).toBe(1);
    expect(counts.byType.contract_ending).toBe(0);
    expect(AlertSummaryDtoSchema.safeParse(counts).success).toBe(true);
    expect(summarizeAlerts([]).total).toBe(0);
  });

  it("hay un rótulo en español por cada tipo y severidad", () => {
    for (const t of ALERT_TYPES) expect(ALERT_TYPE_LABELS[t].length).toBeGreaterThan(0);
    for (const s of ALERT_SEVERITIES) expect(ALERT_SEVERITY_LABELS[s].length).toBeGreaterThan(0);
  });
});

describe("Alert.data estricto: solo números, fechas y códigos (L21-15, SEC-30)", () => {
  const valid = {
    overdue: { daysOverdue: 12, amount: 42_447_200, currency: "ARS" },
    adjustment_pending_index: { effectivePeriod: "2026-04-01", daysToPeriod: -3 },
    adjustment_proposed: { effectivePeriod: "2026-04-01", daysToPeriod: 10, daysProposed: 2 },
    contract_ending: { endDate: "2027-12-31", daysToEnd: 60 },
    owner_unsettled: { daysUnsettled: 41, amount: 40_324_840, currency: "ARS" },
    installment_draft: { periodMonth: "2026-04-01", reviewReason: "variable_amount" },
    coverage_deficit: { deficitAmount: 5_000, currency: "USD" },
  } as const;

  it("cada tipo acepta sus datos válidos", () => {
    for (const type of ALERT_TYPES) {
      expect(ALERT_DATA_SCHEMAS[type].safeParse(valid[type]).success).toBe(true);
    }
    expect(parseAlertData("overdue", valid.overdue)).toEqual(valid.overdue);
  });

  it("rechaza una clave de más: un nombre, un email o un texto libre", () => {
    for (const type of ALERT_TYPES) {
      for (const extra of [
        { name: "Juan Pérez" },
        { email: "juan@example.com" },
        { note: "texto" },
      ]) {
        expect(ALERT_DATA_SCHEMAS[type].safeParse({ ...valid[type], ...extra }).success).toBe(
          false,
        );
      }
    }
    expect(() =>
      parseAlertData("overdue", { ...valid.overdue, tenantName: "Inmobiliaria Mohr" }),
    ).toThrow();
  });

  it("rechaza un valor que no es un número, una fecha o un código del conjunto cerrado", () => {
    expect(
      ALERT_DATA_SCHEMAS.overdue.safeParse({ ...valid.overdue, daysOverdue: "doce" }).success,
    ).toBe(false);
    expect(ALERT_DATA_SCHEMAS.overdue.safeParse({ ...valid.overdue, daysOverdue: 0 }).success).toBe(
      false,
    );
    expect(ALERT_DATA_SCHEMAS.overdue.safeParse({ ...valid.overdue, amount: 1.5 }).success).toBe(
      false,
    );
    expect(
      ALERT_DATA_SCHEMAS.overdue.safeParse({ ...valid.overdue, currency: "Juan" }).success,
    ).toBe(false);
    expect(
      ALERT_DATA_SCHEMAS.contract_ending.safeParse({ endDate: "Calle Falsa 123", daysToEnd: 1 })
        .success,
    ).toBe(false);
    expect(
      ALERT_DATA_SCHEMAS.installment_draft.safeParse({
        ...valid.installment_draft,
        reviewReason: "García",
      }).success,
    ).toBe(false);
    expect(
      ALERT_DATA_SCHEMAS.adjustment_pending_index.safeParse({
        effectivePeriod: "2026-04-15",
        daysToPeriod: 1,
      }).success,
    ).toBe(false);
    expect(
      ALERT_DATA_SCHEMAS.coverage_deficit.safeParse({ ...valid.coverage_deficit, deficitAmount: 0 })
        .success,
    ).toBe(false);
    expect(ALERT_DATA_SCHEMAS.overdue.safeParse(null).success).toBe(false);
  });
});

describe("DTOs y consultas de alertas", () => {
  const dto = {
    id: U1,
    type: "overdue",
    severity: "critical",
    status: "open",
    contract: { id: U2, number: 4 },
    person: { id: U1, name: "Persona de prueba" },
    installmentId: U2,
    data: { daysOverdue: 31, amount: 40_000_000, currency: "ARS" },
    createdAt: NOW,
    updatedAt: NOW,
  };

  it("el DTO de cada tipo valida su propio data; con un data de otro tipo no pasa", () => {
    expect(AlertDtoSchema.safeParse(dto).success).toBe(true);
    expect(
      AlertDtoSchema.safeParse({
        ...dto,
        type: "coverage_deficit",
        contract: null,
        person: null,
        installmentId: null,
        data: { deficitAmount: 100, currency: "ARS" },
      }).success,
    ).toBe(true);
    expect(
      AlertDtoSchema.safeParse({ ...dto, data: { endDate: "2027-01-01", daysToEnd: 3 } }).success,
    ).toBe(false);
    expect(AlertDtoSchema.safeParse({ ...dto, type: "unknown" }).success).toBe(false);
    expect(AlertDtoSchema.safeParse({ ...dto, severity: "fatal" }).success).toBe(false);
  });

  it("el DTO no lleva tenantId ni dedupeKey", () => {
    const keys = collectKeys(AlertDtoSchema).map((k) => k.toLowerCase());
    expect(keys).not.toContain("tenantid");
    expect(keys).not.toContain("dedupekey");
  });

  it("consulta: filtros válidos y página por defecto; inválida con un estado, tipo o severidad inexistentes", () => {
    const q = AlertListQuerySchema.parse({ status: "open", type: "overdue", severity: "critical" });
    expect(q.page).toBe(1);
    expect(AlertListQuerySchema.safeParse({ status: "closed" }).success).toBe(false);
    expect(AlertListQuerySchema.safeParse({ type: "fire" }).success).toBe(false);
    expect(AlertListQuerySchema.safeParse({ severity: "low" }).success).toBe(false);
    expect(AlertIdParamSchema.safeParse({ id: U1 }).success).toBe(true);
    expect(AlertIdParamSchema.safeParse({ id: "x" }).success).toBe(false);
  });

  it("el resumen exige todas las severidades y tipos", () => {
    expect(
      AlertSummaryDtoSchema.safeParse({ total: 1, bySeverity: { info: 1 }, byType: {} }).success,
    ).toBe(false);
  });
});

describe("severidad de owner_unsettled y coverage_deficit (L21-07, L21-09, O-49, O-66)", () => {
  it("propietario sin liquidar: warning solo con más de N días (L21-07)", () => {
    expect(ownerUnsettledSeverity({ daysUnsettled: 40, thresholdDays: 40 })).toBeNull();
    expect(ownerUnsettledSeverity({ daysUnsettled: 41, thresholdDays: 40 })).toBe("warning");
    expect(ownerUnsettledSeverity({ daysUnsettled: 0, thresholdDays: 1 })).toBeNull();
    expect(() => ownerUnsettledSeverity({ daysUnsettled: 1.5, thresholdDays: 40 })).toThrow(
      RangeError,
    );
  });

  it("cobertura de terceros: critical mientras falte plata, sin alerta si no hay déficit (L21-09)", () => {
    expect(coverageDeficitSeverity(1)).toBe("critical");
    expect(coverageDeficitSeverity(805_000n)).toBe("critical");
    expect(coverageDeficitSeverity(0)).toBeNull();
    expect(coverageDeficitSeverity(0n)).toBeNull();
    expect(coverageDeficitSeverity(-5)).toBeNull();
    expect(() => coverageDeficitSeverity(1.5)).toThrow(RangeError);
  });

  it("una alerta de cobertura descartada no se reabre: ya es critical (O-49)", () => {
    expect(shouldReopenDismissedAlert("critical", coverageDeficitSeverity(10)!)).toBe(false);
  });

  it("el data estricto de cada una solo admite números y códigos (L21-15)", () => {
    expect(
      parseAlertData("owner_unsettled", { daysUnsettled: 45, amount: 4_700_000, currency: "ARS" }),
    ).toMatchObject({ daysUnsettled: 45 });
    expect(() =>
      parseAlertData("owner_unsettled", {
        daysUnsettled: 45,
        amount: 4_700_000,
        currency: "ARS",
        name: "Ana",
      }),
    ).toThrow();
    expect(parseAlertData("coverage_deficit", { deficitAmount: 1000, currency: "USD" })).toEqual({
      deficitAmount: 1000,
      currency: "USD",
    });
    expect(() =>
      parseAlertData("coverage_deficit", { deficitAmount: 0, currency: "USD" }),
    ).toThrow();
    expect(alertDedupeKey.coverageDeficit("ARS")).toBe("coverage_deficit:ARS");
  });
});
