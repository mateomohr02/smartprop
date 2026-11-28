import type { TenancyContext } from "../../shared/tenancy/index.js";

/**
 * Estado de la liquidacion en la que entro una parte de un cobro (`PaymentOwnerShare.settlementId`). Una parte solo se marca con una
 * liquidacion al EMITirla (L18) y se libera al anularla: por eso solo hay dos estados utiles para revertir un cobro (L22-06, L22-07).
 */
export type SettlementState = "issued" | "paid";

/** Consulta el estado de liquidaciones por id. La tabla `OwnerSettlement` llega con GM5 (migracion 067). */
export interface SettlementLookup {
  statesOf(
    ctx: TenancyContext,
    settlementIds: readonly string[],
  ): Promise<ReadonlyMap<string, SettlementState>>;
}

/**
 * Hasta GM5 no hay tabla de liquidaciones donde mirar el estado: toda parte con `settlementId` cuenta como EMITIDA y la reversa del
 * cobro se rechaza (`IN_ISSUED_SETTLEMENT`). Es el lado seguro: nunca se revierte un cobro ya liquidado sin saber si se pago. GM5
 * reemplaza este objeto por una consulta real y activa la rama de la parte `reversal` (L22-07).
 */
export const conservativeSettlementLookup: SettlementLookup = {
  statesOf: () => Promise.resolve(new Map()),
};
