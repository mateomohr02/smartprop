import { describe, expect, it } from "vitest";
import {
  ADJUSTMENT_NOTICE_STATUSES,
  ADJUSTMENT_SKIP_REASONS,
  ADJUSTMENT_SOURCES,
  ADJUSTMENT_STATUSES,
  ALERT_SEVERITIES,
  ALERT_STATUSES,
  ALERT_TYPES,
  AdjustmentNoticeStatusSchema,
  AdjustmentSkipReasonSchema,
  AdjustmentSourceSchema,
  AdjustmentStatusSchema,
  AlertSeveritySchema,
  AlertStatusSchema,
  AlertTypeSchema,
  ERROR_CODES,
  ErrorCodeSchema,
  INDEX_SERIES,
  INDEX_VALUE_SOURCES,
  INSTALLMENT_LINE_KINDS,
  INSTALLMENT_REVIEW_REASONS,
  INSTALLMENT_STATUSES,
  IndexSeriesSchema,
  IndexValueSourceSchema,
  InstallmentLineKindSchema,
  InstallmentReviewReasonSchema,
  InstallmentStatusSchema,
  LEASE_INDEX_TYPES,
  MANAGEMENT_EMAIL_TEMPLATES,
  ManagementEmailTemplateSchema,
} from "../../index.js";

/**
 * Los enums de GM3 son los del diccionario (modelo-datos §8.4): la prueba los fija para que un cambio sea una
 * decisión y no un accidente (se guardan como `TEXT` + `CHECK` generado desde el mismo arreglo).
 */
describe("enums de cuotas, índices, ajustes y alertas (GM3)", () => {
  it("valores del diccionario", () => {
    expect([...INSTALLMENT_STATUSES]).toEqual(["draft", "issued", "partial", "paid", "void"]);
    expect([...INSTALLMENT_LINE_KINDS]).toEqual([
      "rent",
      "expenses",
      "utilities",
      "charge",
      "discount",
    ]);
    expect([...INSTALLMENT_REVIEW_REASONS]).toEqual([
      "partial_period",
      "variable_amount",
      "negative_total",
    ]);
    expect([...INDEX_SERIES]).toEqual(["icl", "ipc"]);
    expect([...INDEX_VALUE_SOURCES]).toEqual(["provider", "manual"]);
    expect([...ADJUSTMENT_STATUSES]).toEqual([
      "pending_index",
      "proposed",
      "applied",
      "skipped",
      "reverted",
    ]);
    expect([...ADJUSTMENT_SOURCES]).toEqual(["index", "manual"]);
    expect([...ADJUSTMENT_SKIP_REASONS]).toEqual([
      "agreed_no_adjustment",
      "contract_ending",
      "other",
    ]);
    expect([...ADJUSTMENT_NOTICE_STATUSES]).toEqual(["queued", "disabled", "no_email"]);
    expect([...ALERT_TYPES]).toEqual([
      "overdue",
      "adjustment_pending_index",
      "adjustment_proposed",
      "contract_ending",
      "owner_unsettled",
      "installment_draft",
      "coverage_deficit",
    ]);
    expect([...ALERT_SEVERITIES]).toEqual(["info", "warning", "critical"]);
    expect([...ALERT_STATUSES]).toEqual(["open", "dismissed", "resolved"]);
    expect([...MANAGEMENT_EMAIL_TEMPLATES]).toEqual([
      "settlement_issued",
      "rent_adjustment_notice",
      "alerts_digest",
    ]);
  });

  it("la serie de un índice es el tipo de índice del contrato sin `none`", () => {
    expect([...LEASE_INDEX_TYPES].filter((t) => t !== "none")).toEqual([...INDEX_SERIES]);
  });

  it("cada enum acepta sus valores y rechaza otros con un mensaje en español", () => {
    const cases: [
      {
        safeParse: (v: unknown) => { success: boolean; error?: { issues: { message: string }[] } };
      },
      string,
      string,
    ][] = [
      [InstallmentStatusSchema, "issued", "El estado de la cuota no es válido"],
      [InstallmentLineKindSchema, "discount", "El tipo de línea de la cuota no es válido"],
      [
        InstallmentReviewReasonSchema,
        "partial_period",
        "El motivo de revisión de la cuota no es válido",
      ],
      [
        InstallmentReviewReasonSchema,
        "negative_total",
        "El motivo de revisión de la cuota no es válido",
      ],
      [IndexSeriesSchema, "ipc", "La serie del índice no es válida"],
      [IndexValueSourceSchema, "manual", "El origen del valor del índice no es válido"],
      [AdjustmentStatusSchema, "proposed", "El estado del ajuste no es válido"],
      [AdjustmentSourceSchema, "index", "El origen del ajuste no es válido"],
      [AdjustmentSkipReasonSchema, "other", "El motivo para omitir el ajuste no es válido"],
      [AdjustmentNoticeStatusSchema, "queued", "El estado del aviso del ajuste no es válido"],
      [AlertTypeSchema, "overdue", "El tipo de alerta no es válido"],
      [AlertSeveritySchema, "critical", "La severidad de la alerta no es válida"],
      [AlertStatusSchema, "open", "El estado de la alerta no es válido"],
      [ManagementEmailTemplateSchema, "alerts_digest", "La plantilla no es válida"],
    ];
    for (const [schema, good, message] of cases) {
      expect(schema.safeParse(good).success).toBe(true);
      const bad = schema.safeParse("nope");
      expect(bad.success).toBe(false);
      expect(bad.error?.issues[0]?.message).toBe(message);
    }
  });

  it("códigos de error nuevos de GM3 (expand): se suman y los existentes siguen", () => {
    for (const code of [
      "INSTALLMENT_HAS_PAYMENTS",
      "INDEX_MISSING",
      "INDEX_CHANGED",
      "INDEX_VALUE_INVALID",
      "ADJUSTMENT_ORDER",
      "ADJUSTMENT_PERIOD_ISSUED",
    ]) {
      expect(ErrorCodeSchema.safeParse(code).success).toBe(true);
    }
    // Expand: los códigos de GM1 y GM2 y los generales no cambian.
    for (const code of [
      "VALIDATION_ERROR",
      "NOT_FOUND",
      "IDEMPOTENCY_CONFLICT",
      "LEASE_REGIME_MISMATCH",
      "STORAGE_NOT_CONFIGURED",
    ]) {
      expect(ERROR_CODES).toContain(code);
    }
    expect(ERROR_CODES).toContain("INTERNAL_ERROR");
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
  });
});
