import { adjustmentPeriodsDue, isAdjustmentOpen } from "@smartprop/shared";
import type {
  IndexedContractRow,
  RentAdjustmentsRepository,
} from "../../db/repositories/management/rent-adjustments.repository.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import { levelsFor, tryCompute, windowFor } from "./rent-adjustments.calc.js";

/**
 * Preparacion de los ajustes de UN tenant (L16-07..10; el job `adjustments-prepare` la corre una vez por dia local y tenant, en la
 * transaccion del tenant). Por cada contrato activo con indice:
 *
 *  - si ya hay un ajuste sin resolver (O-34) NO se propone el siguiente; solo los `pending_index` pasan a `proposed` cuando ya estan
 *    los dos niveles de la ventana (L16-09);
 *  - si no, crea el ajuste del PROXIMO periodo dentro de la anticipacion configurada (`adjustmentLeadDays`) y no anterior al primer
 *    periodo con cuota (`notBefore`, O-33): `pending_index` sin monto si falta algun nivel (nunca se inventa, L16-08) o `proposed`
 *    con el monto calculado (L16-10).
 *
 * IDEMPOTENTE: `UNIQUE (contractId, effectivePeriod)` + `ON CONFLICT DO NOTHING`; una segunda corrida no crea ni cambia nada. Cada
 * contrato se procesa dentro de un SAVEPOINT: uno que falla se deshace y el resto del tenant sigue. Sin datos personales.
 */

export interface PrepareTenantResult {
  /** Contratos activos con indice recorridos. */
  contracts: number;
  /** Ajustes creados (`pending_index` o `proposed`). */
  created: number;
  /** `pending_index` que pasaron a `proposed` porque aparecio el indice. */
  promoted: number;
  /** Contratos que fallaron (se deshicieron y se reintentan en la proxima corrida). */
  contractErrors: number;
  /** Ids de los contratos que fallaron (solo IDs, para el log). */
  failedContractIds: string[];
}

export interface AdjustmentsPrepareDeps {
  repository: RentAdjustmentsRepository;
}

export function createAdjustmentsPrepare(deps: AdjustmentsPrepareDeps) {
  const { repository } = deps;

  async function promotePending(
    ctx: TenancyContext,
    contract: IndexedContractRow,
    adjustment: { id: string; effectivePeriod: string; previousAmount: number },
  ): Promise<boolean> {
    const window = windowFor(contract, adjustment.effectivePeriod, contract.adjustmentAnchor);
    if (window === null) return false;
    const levels = await levelsFor(repository, ctx, window);
    if (!levels.complete) return false;
    const result = tryCompute(adjustment.previousAmount, levels);
    if (result === null) return false;
    return repository.promoteToProposed(ctx, adjustment.id, {
      newAmount: Number(result.newAmount),
      startIndexDate: window.startDate,
      startIndexE6: levels.startIndexE6,
      endIndexDate: window.endDate,
      endIndexE6: levels.endIndexE6,
    });
  }

  async function prepareContract(
    ctx: TenancyContext,
    contract: IndexedContractRow,
    today: string,
    leadDays: number,
  ): Promise<{ created: number; promoted: number }> {
    const existing = await repository.listForContract(ctx, contract.id);
    const open = existing.filter((a) => isAdjustmentOpen(a.status));
    if (open.length > 0) {
      // O-34: nada nuevo hasta resolver el abierto; solo se completa el que esperaba un indice.
      let promoted = 0;
      for (const adjustment of open.filter((a) => a.status === "pending_index")) {
        if (await promotePending(ctx, contract, adjustment)) promoted += 1;
      }
      return { created: 0, promoted };
    }

    const [period] = adjustmentPeriodsDue({
      adjustmentAnchor: contract.adjustmentAnchor,
      adjustEveryMonths: contract.adjustEveryMonths,
      endDate: contract.endDate,
      terminatedOn: contract.terminatedOn,
      today,
      leadDays,
      existingPeriods: existing.map((a) => a.effectivePeriod),
      notBefore: contract.firstInstallmentPeriod ?? undefined,
    });
    if (period === undefined) return { created: 0, promoted: 0 };

    const window = windowFor(contract, period, contract.adjustmentAnchor);
    if (window === null) throw new RangeError("La ventana del ajuste no es valida");
    const levels = await levelsFor(repository, ctx, window);
    const result = levels.complete ? tryCompute(contract.currentRentAmount, levels) : null;
    if (levels.complete && result === null) {
      // Con los dos niveles pero un monto que no es un alquiler valido (cero o sobre el tope): no se propone, se informa.
      throw new RangeError("El alquiler ajustado no es un monto valido");
    }
    const created = await repository.insertIfAbsent(ctx, {
      contractId: contract.id,
      effectivePeriod: period,
      status: result === null ? "pending_index" : "proposed",
      previousAmount: contract.currentRentAmount,
      newAmount: result === null ? null : Number(result.newAmount),
      startIndexDate: window.startDate,
      startIndexE6: result === null ? null : result.startIndexE6,
      endIndexDate: window.endDate,
      endIndexE6: result === null ? null : result.endIndexE6,
    });
    return { created: created ? 1 : 0, promoted: 0 };
  }

  return {
    async prepareTenant(
      ctx: TenancyContext,
      today: string,
      leadDays: number,
    ): Promise<PrepareTenantResult> {
      const contracts = await repository.listIndexedContracts(ctx);
      const result: PrepareTenantResult = {
        contracts: contracts.length,
        created: 0,
        promoted: 0,
        contractErrors: 0,
        failedContractIds: [],
      };
      for (const contract of contracts) {
        await repository.savepoint(ctx);
        try {
          const done = await prepareContract(ctx, contract, today, leadDays);
          await repository.release(ctx);
          result.created += done.created;
          result.promoted += done.promoted;
        } catch {
          // Un contrato mal armado o un error de base se deshace solo y no frena a los demas (L15-13). Sin mensaje: puede traer datos.
          await repository.rollbackTo(ctx);
          result.contractErrors += 1;
          result.failedContractIds.push(contract.id);
        }
      }
      return result;
    },
  };
}

export type AdjustmentsPrepare = ReturnType<typeof createAdjustmentsPrepare>;
