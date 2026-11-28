import {
  computeAdjustment,
  computeAdjustmentWindow,
  resolveWindowLevels,
  type AdjustmentResult,
  type AdjustmentWindow,
  type LeaseIndexType,
  type WindowLevels,
} from "@smartprop/shared";
import type { RentAdjustmentsRepository } from "../../db/repositories/management/rent-adjustments.repository.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";

/**
 * Calculo de la ventana y del monto de un ajuste (L16). Una sola implementacion para el API (vista previa, aplicar, revertir) y el
 * job `adjustments-prepare`: la ventana y el monto salen SIEMPRE de `packages/shared` (`computeAdjustmentWindow`,
 * `resolveWindowLevels`, `computeAdjustment`); aca solo se arma la entrada y se lee `IndexValue`.
 */

export interface WindowContract {
  indexType: LeaseIndexType;
  adjustEveryMonths: number | null;
  indexLagMonths: number;
  indexLagDays: number;
}

/**
 * Ventana del ajuste de `effectivePeriod` segun el contrato y su ancla, o `null` si no tiene (sin indice, sin periodicidad o una
 * ventana invalida: el ICL con el inicio no anterior al fin). Nunca lanza: un contrato mal armado no frena a los demas.
 */
export function windowFor(
  contract: WindowContract,
  effectivePeriod: string,
  adjustmentAnchor: string,
): AdjustmentWindow | null {
  if (contract.indexType === "none" || contract.adjustEveryMonths === null) return null;
  try {
    return computeAdjustmentWindow({
      series: contract.indexType,
      effectivePeriod,
      adjustEveryMonths: contract.adjustEveryMonths,
      indexLagMonths: contract.indexLagMonths,
      indexLagDays: contract.indexLagDays,
      adjustmentAnchor,
    });
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/** Niveles de las DOS fechas de la ventana, por fecha exacta: si falta uno no se inventa (`complete: false`). */
export async function levelsFor(
  repository: Pick<RentAdjustmentsRepository, "indexPoints">,
  ctx: TenancyContext,
  window: AdjustmentWindow,
): Promise<WindowLevels> {
  const points = await repository.indexPoints(ctx, window.series, [
    window.startDate,
    window.endDate,
  ]);
  return resolveWindowLevels(window, points);
}

/**
 * Monto nuevo con los niveles completos, o `null` si no se puede expresar como alquiler (cero o por encima del tope de la
 * gestion): un ajuste asi no se propone ni se aplica por indice; se carga a mano.
 */
export function tryCompute(
  previousAmount: number,
  levels: Extract<WindowLevels, { complete: true }>,
): AdjustmentResult | null {
  try {
    return computeAdjustment({
      previousAmount: BigInt(previousAmount),
      startIndexE6: levels.startIndexE6,
      endIndexE6: levels.endIndexE6,
    });
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}
