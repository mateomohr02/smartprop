import { InstallmentDetailDtoSchema, InstallmentSummaryDtoSchema } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import type { InstallmentRow } from "../../db/repositories/management/installments.repository.js";
import { toInstallmentDetailDto, toInstallmentSummaryDto } from "./installments.mapper.js";

const UUID = "5f0a4e5c-7c40-4a52-9d9e-1a63a0f2c111";

function row(overrides: Partial<InstallmentRow>): InstallmentRow {
  return {
    id: UUID,
    contractId: UUID,
    contractNumber: 1,
    propertyId: UUID,
    propertyAddress: "Calle 1",
    lesseeId: UUID,
    lesseeName: "Inquilino",
    currency: "ARS",
    periodMonth: "2026-11-01",
    dueDate: "2026-11-10",
    status: "draft",
    reviewReason: null,
    totalAmount: 0,
    paidAmount: 0,
    lateFeeUnpaid: 0,
    interestFromDate: null,
    issuedAt: null,
    voidedAt: null,
    createdAt: new Date("2026-11-01T00:00:00Z"),
    updatedAt: new Date("2026-11-01T00:00:00Z"),
    ...overrides,
  };
}

describe("installments.mapper · total de la cuota (O-37)", () => {
  it("un borrador negative_total publica el total real (negativo) y un saldo en 0, validos contra el contrato", () => {
    const draft = row({ reviewReason: "negative_total", totalAmount: -50_000 });
    const summary = toInstallmentSummaryDto(draft, "2026-11-05");
    expect(summary).toMatchObject({
      status: "draft",
      reviewReason: "negative_total",
      totalAmount: -50_000,
      balanceAmount: 0,
    });
    expect(InstallmentSummaryDtoSchema.safeParse(summary).success).toBe(true);
    const detail = toInstallmentDetailDto(draft, [], "2026-11-05");
    expect(detail.totalAmount).toBe(-50_000);
    expect(InstallmentDetailDtoSchema.safeParse(detail).success).toBe(true);
  });

  it("un borrador con total positivo conserva su total", () => {
    const summary = toInstallmentSummaryDto(row({ totalAmount: 80_000 }), "2026-11-05");
    expect(summary).toMatchObject({ totalAmount: 80_000, balanceAmount: 80_000 });
  });

  it("una cuota anulada que nunca se emitio y conserva el total negativo del borrador se muestra como 0", () => {
    const voided = row({ status: "void", totalAmount: -50_000, voidedAt: new Date() });
    const summary = toInstallmentSummaryDto(voided, "2026-11-05");
    expect(summary.totalAmount).toBe(0);
    expect(InstallmentSummaryDtoSchema.safeParse(summary).success).toBe(true);
  });

  it("una cuota emitida mantiene su total y su saldo", () => {
    const issued = row({
      status: "partial",
      totalAmount: 100_000,
      paidAmount: 40_000,
      issuedAt: new Date(),
    });
    expect(toInstallmentSummaryDto(issued, "2026-11-05")).toMatchObject({
      totalAmount: 100_000,
      paidAmount: 40_000,
      balanceAmount: 60_000,
    });
  });
});
