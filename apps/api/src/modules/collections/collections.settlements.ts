import type { SettlementsRepository } from "../../db/repositories/management/settlements.repository.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";

/**
 * Estado de la liquidacion en la que entro una parte de un cobro (`PaymentOwnerShare.settlementId`). Una parte solo se marca con una
 * liquidacion al EMITirla (L18) y se libera al anularla: por eso solo hay dos estados utiles para revertir un cobro (L22-06, L22-07).
 */
export type SettlementState = "issued" | "paid";

/** Consulta el estado de liquidaciones por id. */
export interface SettlementLookup {
  /**
   * Devuelve el estado de las liquidaciones `issued` o `paid` entre `settlementIds`. Una liquidacion que no aparece (anulada, borrador
   * o inexistente) no tiene el cobro adentro: quien llama la trata como emitida (el lado seguro, `IN_ISSUED_SETTLEMENT`).
   */
  statesOf(
    ctx: TenancyContext,
    settlementIds: readonly string[],
  ): Promise<ReadonlyMap<string, SettlementState>>;
}

/**
 * Consulta REAL de las liquidaciones (GM5-04): una parte en una liquidacion emitida o pagada frena la reversa del cobro (L22-06,
 * `IN_ISSUED_SETTLEMENT`); una parte en una PAGADA genera la parte `reversal` negativa para la proxima liquidacion (L22-07). Lee con
 * `FOR SHARE` (por id): la reversa del cobro espera a que termine quien paga, anula o revierte el pago de esa liquidacion, y al
 * reves. Un cobro cuyas partes ya no estan en ninguna liquidacion (se anulo, y sus partes quedaron libres) se revierte normalmente.
 */
export function createSettlementLookup(
  repository: Pick<SettlementsRepository, "lockStatesOf">,
): SettlementLookup {
  return {
    async statesOf(ctx, settlementIds) {
      const rows = await repository.lockStatesOf(ctx, settlementIds);
      return new Map(rows.map((row) => [row.id, row.status] as const));
    },
  };
}
