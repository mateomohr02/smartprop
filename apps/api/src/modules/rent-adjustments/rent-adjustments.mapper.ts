import {
  INDEX_VALUE_SCALE,
  adjustmentBlocksInstallment,
  isAdjustmentOpen,
  roundHalfUp,
  type AdjustmentNoticeStatus,
  type MissingIndexValue,
  type Paginated,
  type RentAdjustmentDetailDto,
  type RentAdjustmentSummaryDto,
} from "@smartprop/shared";
import type { AdjustmentRow } from "../../db/repositories/management/rent-adjustments.repository.js";

/**
 * Filas -> DTOs de `packages/shared`. Lista blanca: ningun DTO lleva `tenantId`. Nombre del inquilino y direccion se arman al leer
 * (join bajo RLS); el ajuste no guarda copias ni datos personales.
 */

export function toSummaryDto(row: AdjustmentRow, today: string): RentAdjustmentSummaryDto {
  return {
    id: row.id,
    contractId: row.contractId,
    contractNumber: row.contractNumber,
    property: { id: row.propertyId, address: row.propertyAddress },
    lessee: { id: row.lesseeId, name: row.lesseeName },
    effectivePeriod: row.effectivePeriod,
    status: row.status,
    source: row.source,
    currency: row.currency,
    previousAmount: row.previousAmount,
    newAmount: row.newAmount,
    // Solo un ajuste sin resolver bloquea la cuota de su periodo, y recien cuando el periodo empezo (L15-08, L16-23).
    blocksInstallment:
      isAdjustmentOpen(row.status) && adjustmentBlocksInstallment(row.effectivePeriod, today),
  };
}

export const paginate = <T>(
  items: T[],
  total: number,
  page: number,
  pageSize: number,
): Paginated<T> => ({
  items,
  page,
  pageSize,
  total,
  totalPages: Math.ceil(total / pageSize),
});

/** Los valores que la vista previa muestra: los de la base (resuelto) o los VIGENTES del indice (abierto). */
export interface PreviewValues {
  startIndexDate: string;
  endIndexDate: string;
  startIndexE6: bigint | null;
  endIndexE6: bigint | null;
  newAmount: number | null;
  isDecrease: boolean;
  missing: readonly MissingIndexValue[];
}

/** Factor `fin / inicio` a 6 decimales (solo para mostrar). */
export function factorOf(startIndexE6: bigint | null, endIndexE6: bigint | null): number | null {
  if (startIndexE6 === null || endIndexE6 === null) return null;
  return Number(roundHalfUp(endIndexE6 * BigInt(INDEX_VALUE_SCALE), startIndexE6));
}

/** Aviso al inquilino de un ajuste aplicado (L16-18, L16-19), deducido al leer. */
export function noticeStatusOf(row: AdjustmentRow): AdjustmentNoticeStatus | null {
  if (row.status !== "applied") return null;
  // El aviso se encola al aplicar; `noticeSentAt` lo fija el worker despues de enviarlo.
  if (!row.notifyLesseeOfAdjustments) return "disabled";
  return row.lesseeHasEmail ? "queued" : "no_email";
}

export function toDetailDto(
  row: AdjustmentRow,
  today: string,
  preview: PreviewValues,
): RentAdjustmentDetailDto {
  return {
    ...toSummaryDto(row, today),
    newAmount: preview.newAmount,
    startIndexDate: preview.startIndexDate,
    startIndexE6: preview.startIndexE6 === null ? null : Number(preview.startIndexE6),
    endIndexDate: preview.endIndexDate,
    endIndexE6: preview.endIndexE6 === null ? null : Number(preview.endIndexE6),
    factorE6: factorOf(preview.startIndexE6, preview.endIndexE6),
    isDecrease: preview.isDecrease,
    missingIndexValues: preview.missing.map((m) => ({ series: m.series, valueDate: m.valueDate })),
    skipReason: row.skipReason,
    note: row.note,
    noticeSentAt: row.noticeSentAt === null ? null : row.noticeSentAt.toISOString(),
    noticeStatus: noticeStatusOf(row),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
