import {
  addMonthsToLocalDay,
  adjustmentLevelsChanged,
  canTransitionAdjustment,
  findUnresolvedEarlierAdjustment,
  isAdjustmentOpen,
  isManualAdjustmentApply,
  rentAdjustmentNoticeIdempotencyKey,
  type AdjustmentApply,
  type AdjustmentListQuery,
  type AdjustmentSkip,
  type Paginated,
  type RentAdjustmentDetailDto,
  type RentAdjustmentSummaryDto,
  type UserRole,
} from "@smartprop/shared";
import type {
  AdjustmentRow,
  RentAdjustmentsRepository,
} from "../../db/repositories/management/rent-adjustments.repository.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import { notFound } from "../../shared/http/errors.js";
import { enqueue } from "../../shared/outbox/index.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import { MANAGEMENT_AUDIT_ACTIONS, writeManagementAudit } from "../management/management.audit.js";
import { levelsFor, tryCompute, windowFor } from "./rent-adjustments.calc.js";
import {
  adjustmentFieldInvalid,
  adjustmentOrder,
  adjustmentPeriodIssued,
  decreaseNotAcknowledged,
  indexChanged,
  indexMissing,
  invalidAdjustmentTransition,
} from "./rent-adjustments.errors.js";
import {
  paginate,
  toDetailDto,
  toSummaryDto,
  type PreviewValues,
} from "./rent-adjustments.mapper.js";

/** Quien actua: sale de la sesion (nunca del body). */
export interface AdjustmentActor {
  userId: string;
  role: UserRole;
}

export interface RentAdjustmentsService {
  list(
    ctx: TenancyContext,
    query: AdjustmentListQuery,
  ): Promise<Paginated<RentAdjustmentSummaryDto>>;
  /** Detalle y VISTA PREVIA: para un ajuste sin resolver, los niveles y el monto salen del indice vigente (no de la propuesta). */
  get(ctx: TenancyContext, id: string): Promise<RentAdjustmentDetailDto>;
  apply(
    ctx: TenancyContext,
    actor: AdjustmentActor,
    id: string,
    input: AdjustmentApply,
  ): Promise<RentAdjustmentDetailDto>;
  skip(
    ctx: TenancyContext,
    actor: AdjustmentActor,
    id: string,
    input: AdjustmentSkip,
  ): Promise<RentAdjustmentDetailDto>;
  revert(ctx: TenancyContext, actor: AdjustmentActor, id: string): Promise<RentAdjustmentDetailDto>;
}

export interface RentAdjustmentsServiceDeps {
  repository: RentAdjustmentsRepository;
  clock: Clock;
}

export function createRentAdjustmentsService(
  deps: RentAdjustmentsServiceDeps,
): RentAdjustmentsService {
  const { repository, clock } = deps;

  async function todayOf(ctx: TenancyContext): Promise<string> {
    const timezone = await repository.findTimezone(ctx);
    if (timezone === null) throw notFound();
    return localDay(clock.now(), timezone);
  }

  /**
   * H3: un contrato activo admite resolver sus ajustes; uno rescindido, solo los de periodos hasta su mes de rescision (el job
   * genera cuotas hasta ese mes y un ajuste abierto las bloquea: no puede quedar sin salida). El resto no admite ninguno.
   */
  function contractAllowsResolution(row: AdjustmentRow): boolean {
    if (row.contractStatus === "active") return true;
    return (
      row.contractStatus === "terminated" &&
      row.contractTerminatedOn !== null &&
      row.effectivePeriod <= row.contractTerminatedOn
    );
  }

  async function requireAdjustment(
    ctx: TenancyContext,
    id: string,
    lock = false,
  ): Promise<AdjustmentRow> {
    const row = await repository.find(ctx, id, { lock });
    if (!row) throw notFound();
    return row;
  }

  /**
   * Lo que muestra la vista previa. Un ajuste sin resolver se calcula con el indice VIGENTE (el superadmin puede haberlo corregido
   * despues de la propuesta); uno resuelto, con la copia que guardo. Sin indice completo no hay monto: no se inventa.
   */
  async function previewOf(ctx: TenancyContext, row: AdjustmentRow): Promise<PreviewValues> {
    if (!isAdjustmentOpen(row.status)) {
      return {
        startIndexDate: row.startIndexDate,
        endIndexDate: row.endIndexDate,
        startIndexE6: row.startIndexE6,
        endIndexE6: row.endIndexE6,
        newAmount: row.newAmount,
        isDecrease:
          (row.startIndexE6 !== null &&
            row.endIndexE6 !== null &&
            row.endIndexE6 < row.startIndexE6) ||
          (row.newAmount !== null && row.newAmount < row.previousAmount),
        missing: [],
      };
    }
    const window =
      row.adjustmentAnchor === null
        ? null
        : windowFor(row, row.effectivePeriod, row.adjustmentAnchor);
    const base = {
      startIndexDate: window?.startDate ?? row.startIndexDate,
      endIndexDate: window?.endDate ?? row.endIndexDate,
      startIndexE6: null,
      endIndexE6: null,
      newAmount: null,
      isDecrease: false,
      missing: [],
    } satisfies PreviewValues;
    if (window === null) return base;
    const levels = await levelsFor(repository, ctx, window);
    if (!levels.complete) return { ...base, missing: levels.missing };
    const result = tryCompute(row.previousAmount, levels);
    return {
      ...base,
      startIndexE6: levels.startIndexE6,
      endIndexE6: levels.endIndexE6,
      newAmount: result === null ? null : Number(result.newAmount),
      isDecrease: result?.isDecrease ?? false,
    };
  }

  async function detailOf(
    ctx: TenancyContext,
    id: string,
    today: string,
  ): Promise<RentAdjustmentDetailDto> {
    const row = await requireAdjustment(ctx, id);
    return toDetailDto(row, today, await previewOf(ctx, row));
  }

  return {
    async list(ctx, query) {
      const today = await todayOf(ctx);
      const { rows, total } = await repository.list(ctx, {
        status: query.status,
        contractId: query.contractId,
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      });
      return paginate(
        rows.map((row) => toSummaryDto(row, today)),
        total,
        query.page,
        query.pageSize,
      );
    },

    async get(ctx, id) {
      return detailOf(ctx, id, await todayOf(ctx));
    },

    async apply(ctx, actor, id, input) {
      const row = await requireAdjustment(ctx, id, true);
      if (!canTransitionAdjustment(row.status, "applied")) {
        throw invalidAdjustmentTransition("not_open");
      }
      if (!contractAllowsResolution(row)) {
        throw adjustmentFieldInvalid("contract", "El contrato ya no está activo");
      }
      const all = await repository.listForContract(ctx, row.contractId);
      if (findUnresolvedEarlierAdjustment(all, row.effectivePeriod) !== null) {
        throw adjustmentOrder("earlier_open");
      }
      if (await repository.installmentIssued(ctx, row.contractId, row.effectivePeriod)) {
        throw adjustmentPeriodIssued();
      }

      // El alquiler vigente (con el contrato bloqueado) es la base del calculo: por la regla de orden coincide con el `previousAmount`.
      const previousAmount = row.currentRentAmount;
      let newAmount: number;
      let isDecrease: boolean;
      let startIndexE6: bigint | null = null;
      let endIndexE6: bigint | null = null;
      let startIndexDate = row.startIndexDate;
      let endIndexDate = row.endIndexDate;
      let note: string | null = null;

      if (isManualAdjustmentApply(input)) {
        newAmount = input.manualAmount;
        note = input.note;
        isDecrease = newAmount < previousAmount;
      } else {
        const window =
          row.adjustmentAnchor === null
            ? null
            : windowFor(row, row.effectivePeriod, row.adjustmentAnchor);
        if (window === null) throw indexMissing();
        const levels = await levelsFor(repository, ctx, window);
        if (!levels.complete) throw indexMissing();
        if (adjustmentLevelsChanged(levels, input)) throw indexChanged();
        const result = tryCompute(previousAmount, levels);
        if (result === null) {
          throw adjustmentFieldInvalid(
            "expectedEndIndexE6",
            "El alquiler ajustado no es un monto válido: ingresá un monto manual",
          );
        }
        newAmount = Number(result.newAmount);
        isDecrease = result.isDecrease;
        startIndexE6 = levels.startIndexE6;
        endIndexE6 = levels.endIndexE6;
        startIndexDate = window.startDate;
        endIndexDate = window.endDate;
      }
      if (isDecrease && input.acknowledgeDecrease !== true) throw decreaseNotAcknowledged();

      // Aviso al inquilino (L16-18): solo si el contrato lo pide y la persona tiene email. El outbox guarda SOLO el id del ajuste.
      const notify = row.notifyLesseeOfAdjustments && row.lesseeHasEmail;
      // `noticeSentAt` NO se marca aca: lo fija el handler del aviso DESPUES de enviarlo (y omite el envio si ya esta puesto).
      const applied = await repository.markApplied(ctx, id, {
        source: isManualAdjustmentApply(input) ? "manual" : "index",
        previousAmount,
        newAmount,
        startIndexDate,
        startIndexE6,
        endIndexDate,
        endIndexE6,
        note,
      });
      if (!applied.ok) {
        // Otro cliente se adelanto (estado) o la base rechazo el orden o la cuota emitida: la regla del diseno, no un error propio.
        if (applied.rejection === "order") throw adjustmentOrder("earlier_open");
        if (applied.rejection === "period_issued") throw adjustmentPeriodIssued();
        throw invalidAdjustmentTransition("not_open");
      }
      await repository.updateContractRent(ctx, row.contractId, {
        currentRentAmount: newAmount,
        currentRentFrom: row.effectivePeriod,
        adjustmentAnchor: row.effectivePeriod,
      });
      if (notify) {
        await enqueue(
          {
            type: "email",
            idempotencyKey: rentAdjustmentNoticeIdempotencyKey(id),
            payload: { template: "rent_adjustment_notice", adjustmentId: id },
          },
          clock,
        );
      }
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.adjustmentApplied,
        userId: actor.userId,
        entity: "RentAdjustment",
        entityId: id,
        // Solo IDs, montos y fechas tecnicas. `before` guarda el estado del contrato que `revert` necesita para volver atras.
        before: {
          currentRentAmount: row.currentRentAmount,
          currentRentFrom: row.currentRentFrom,
          adjustmentAnchor: row.adjustmentAnchor,
        },
        after: {
          contractId: row.contractId,
          effectivePeriod: row.effectivePeriod,
          source: isManualAdjustmentApply(input) ? "manual" : "index",
          previousAmount,
          newAmount,
          startIndexE6: startIndexE6 === null ? null : Number(startIndexE6),
          endIndexE6: endIndexE6 === null ? null : Number(endIndexE6),
          acknowledgedDecrease: isDecrease,
          noticeQueued: notify,
        },
      });
      return detailOf(ctx, id, await todayOf(ctx));
    },

    async skip(ctx, actor, id, input) {
      const row = await requireAdjustment(ctx, id, true);
      if (!canTransitionAdjustment(row.status, "skipped")) {
        throw invalidAdjustmentTransition("not_open");
      }
      if (row.contractStatus === "terminated" && !contractAllowsResolution(row)) {
        throw adjustmentFieldInvalid("contract", "El contrato ya fue rescindido en ese período");
      }
      const all = await repository.listForContract(ctx, row.contractId);
      if (findUnresolvedEarlierAdjustment(all, row.effectivePeriod) !== null) {
        throw adjustmentOrder("earlier_open");
      }
      const done = await repository.markSkipped(ctx, id, input.reason, input.note ?? null);
      if (!done) throw invalidAdjustmentTransition("not_open");
      // O-32: omitir tambien avanza el ancla (cada ventana cubre un solo periodo); el alquiler no cambia.
      await repository.updateContractAnchor(ctx, row.contractId, row.effectivePeriod);
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.adjustmentSkipped,
        userId: actor.userId,
        entity: "RentAdjustment",
        entityId: id,
        after: {
          contractId: row.contractId,
          effectivePeriod: row.effectivePeriod,
          skipReason: input.reason,
        },
      });
      return detailOf(ctx, id, await todayOf(ctx));
    },

    async revert(ctx, actor, id) {
      const row = await requireAdjustment(ctx, id, true);
      if (row.status !== "applied") throw invalidAdjustmentTransition("not_applied");
      // O-40: la cuota de este periodo o de uno posterior ya salio de borrador: lleva (o encadena) el monto del ajuste.
      if (await repository.installmentIssuedFrom(ctx, row.contractId, row.effectivePeriod)) {
        throw adjustmentPeriodIssued();
      }
      const all = await repository.listForContract(ctx, row.contractId);
      const later = all.filter((a) => a.effectivePeriod > row.effectivePeriod);
      // Un ajuste posterior ya aplicado u omitido se calculo sobre este monto y movio el ancla: no se revierte por debajo.
      if (later.some((a) => a.status === "applied" || a.status === "skipped")) {
        throw adjustmentOrder("later_resolved");
      }

      // Estado del contrato antes de aplicar: lo guardo el AuditLog. Sin registro, se reconstruye con los ajustes anteriores.
      const earlierResolved = all
        .filter((a) => a.effectivePeriod < row.effectivePeriod && a.id !== row.id)
        .filter((a) => a.status === "applied" || a.status === "skipped");
      const saved = await repository.findApplyAuditBefore(
        ctx,
        id,
        MANAGEMENT_AUDIT_ACTIONS.adjustmentApplied,
      );
      const lastApplied = [...earlierResolved].reverse().find((a) => a.status === "applied");
      const restoredAnchor =
        saved?.adjustmentAnchor ??
        earlierResolved.at(-1)?.effectivePeriod ??
        addMonthsToLocalDay(row.effectivePeriod, -(row.adjustEveryMonths ?? 1));
      const restoredFrom = saved ? saved.currentRentFrom : (lastApplied?.effectivePeriod ?? null);

      const reverted = await repository.markReverted(ctx, id);
      if (!reverted.ok) {
        if (reverted.rejection === "period_issued") throw adjustmentPeriodIssued();
        if (reverted.rejection === "order") throw adjustmentOrder("later_resolved");
        throw invalidAdjustmentTransition("not_applied");
      }

      // Los ajustes posteriores aun abiertos se calcularon sobre el monto y el ancla que se restauran: se recalculan.
      for (const next of later.filter((a) => isAdjustmentOpen(a.status))) {
        const window = windowFor(row, next.effectivePeriod, restoredAnchor);
        const levels = window === null ? null : await levelsFor(repository, ctx, window);
        const result = levels?.complete ? tryCompute(row.previousAmount, levels) : null;
        let values: {
          newAmount: number | null;
          startIndexE6: bigint | null;
          endIndexE6: bigint | null;
        } = { newAmount: null, startIndexE6: null, endIndexE6: null };
        if (next.status === "proposed") {
          // Una propuesta necesita sus dos niveles y un monto valido; si ya no los tiene, no se puede dejar a medias.
          if (!levels?.complete || result === null) throw adjustmentOrder("later_proposed");
          values = {
            newAmount: Number(result.newAmount),
            startIndexE6: levels.startIndexE6,
            endIndexE6: levels.endIndexE6,
          };
        }
        await repository.rebaseOpen(ctx, next.id, {
          previousAmount: row.previousAmount,
          startIndexDate: window?.startDate ?? row.startIndexDate,
          endIndexDate: window?.endDate ?? row.endIndexDate,
          ...values,
        });
      }

      await repository.updateContractRent(ctx, row.contractId, {
        currentRentAmount: row.previousAmount,
        currentRentFrom: restoredFrom,
        adjustmentAnchor: restoredAnchor,
      });
      // O-40: los borradores de este periodo en adelante llevan el alquiler del ajuste que se revierte: se descartan (sin asiento) y
      // el job los regenera con el monto correcto. Con el contrato bloqueado, ninguna emision se cuela entre el chequeo y esto.
      const discarded = await repository.voidDraftsFrom(
        ctx,
        row.contractId,
        row.effectivePeriod,
        clock.now(),
      );
      for (const draft of discarded) {
        await writeManagementAudit({
          action: MANAGEMENT_AUDIT_ACTIONS.installmentVoided,
          userId: actor.userId,
          entity: "Installment",
          entityId: draft.id,
          after: {
            contractId: row.contractId,
            periodMonth: draft.periodMonth,
            reason: "adjustment_reverted",
            wasDraft: true,
          },
        });
      }
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.adjustmentReverted,
        userId: actor.userId,
        entity: "RentAdjustment",
        entityId: id,
        after: {
          contractId: row.contractId,
          effectivePeriod: row.effectivePeriod,
          restoredRentAmount: row.previousAmount,
          adjustmentAnchor: restoredAnchor,
          discardedDrafts: discarded.length,
        },
      });
      return {
        ...(await detailOf(ctx, id, await todayOf(ctx))),
        discardedDrafts: discarded.length,
      };
    },
  };
}
