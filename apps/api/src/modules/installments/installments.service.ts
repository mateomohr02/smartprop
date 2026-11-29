import {
  MAX_MANAGEMENT_AMOUNT,
  computeInstallmentTotal,
  installmentPeriodsDue,
  ledgerIdempotencyKey,
  periodMonthOf,
  splitInstallmentByOwners,
  type InstallmentDetailDto,
  type InstallmentLinesReplace,
  type InstallmentListQuery,
  type InstallmentReviewReason,
  type InstallmentSummaryDto,
  type LedgerEntryInput,
  type ManagementCurrency,
  type Paginated,
  type Reversal,
  type UserRole,
} from "@smartprop/shared";
import type {
  InstallmentRow,
  InstallmentsRepository,
} from "../../db/repositories/management/installments.repository.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import { CodedError, notFound } from "../../shared/http/errors.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import { amountLimitExceeded } from "../ledger/ledger.errors.js";
import type { LedgerService } from "../ledger/ledger.service.js";
import { ownersRequired } from "../leases/leases.errors.js";
import { MANAGEMENT_AUDIT_ACTIONS } from "../management/management.audit.js";
import { writeInstallmentAudit } from "./installments.audit.js";
import {
  installmentAdjustmentOpen,
  installmentLineReferenceInvalid,
  installmentNotIssuable,
  invalidInstallmentTransition,
} from "./installments.errors.js";
import {
  adjustmentBlocksPeriod,
  isOpenAdjustment,
  planInstallmentDraft,
  rentAmountForPeriod,
  templatesForPlan,
} from "./installments.generation.js";
import { toInstallmentDetailDto, toInstallmentSummaryDto } from "./installments.mapper.js";

/** Quien actua desde el panel: sale de la sesion (nunca del body). */
export interface InstallmentActor {
  userId: string;
  role: UserRole;
}

/** Que paso al intentar generar el siguiente periodo de un contrato (L15). */
export type GenerationOutcome =
  | { kind: "issued"; installmentId: string; periodMonth: string }
  | {
      kind: "draft";
      installmentId: string;
      periodMonth: string;
      reviewReason: InstallmentReviewReason;
    }
  /** Un ajuste sin resolver impide generar el periodo (L15-08): el contrato espera. */
  | { kind: "blocked"; periodMonth: string }
  /** Otra corrida ya creo la cuota de ese periodo (la unicidad de la base). */
  | { kind: "exists"; periodMonth: string }
  /** No hay nada por generar. */
  | { kind: "none" };

// --- GM6-04 ---
export interface ImportedInstallmentInput {
  contractId: string;
  /** Primer dia del mes (`AAAA-MM-01`). */
  periodMonth: string;
  dueDate: string;
  /** Importe en la unidad minima, en la moneda del contrato (>= 1). */
  amount: number;
  /** Dia local del asiento A (el de la confirmacion de la importacion). */
  today: string;
}
// --- fin GM6-04 ---

export interface FinishContractResult {
  /** Borradores de periodos posteriores a la rescision que se descartaron (L15-16). */
  discarded: number;
  /** El contrato paso a `ended` (L15-12). */
  ended: boolean;
}

export interface InstallmentsService {
  list(ctx: TenancyContext, query: InstallmentListQuery): Promise<Paginated<InstallmentSummaryDto>>;
  get(ctx: TenancyContext, id: string): Promise<InstallmentDetailDto>;
  replaceLines(
    ctx: TenancyContext,
    actor: InstallmentActor,
    id: string,
    input: InstallmentLinesReplace,
  ): Promise<InstallmentDetailDto>;
  issue(ctx: TenancyContext, actor: InstallmentActor, id: string): Promise<InstallmentDetailDto>;
  /** Descarta un borrador (`draft → void`, sin asiento). Anular una cuota emitida lo agrega GM4-06 (L22). */
  voidDraft(
    ctx: TenancyContext,
    actor: InstallmentActor,
    id: string,
    input: Reversal,
  ): Promise<InstallmentDetailDto>;
  // --- GM6-04 ---
  /**
   * Importacion (L20, O-70): una cuota adeudada al comenzar a usar el sistema. Nace y se EMITE en la misma transaccion con una unica
   * linea de alquiler por el monto adeudado y el asiento A (Debe `1.4` del contrato, Haber `2.2` de cada propietario al firmar); no toca
   * `3.1`. Idempotente por la clave del asiento (`installment:<id>:issue`) y por la unicidad `(contrato, periodo)`: un periodo que ya tiene
   * cuota es 409 `CONFLICT`. Bloquea el contrato como el job.
   */
  issueImported(
    ctx: TenancyContext,
    actor: InstallmentActor,
    input: ImportedInstallmentInput,
  ): Promise<{ installmentId: string }>;
  // --- fin GM6-04 ---
  /** Job L15: genera (y emite, si esta completa) la cuota del primer periodo pendiente del contrato. UNA cuota por llamada. */
  generateNext(ctx: TenancyContext, contractId: string, today: string): Promise<GenerationOutcome>;
  /** Job L15: descarta borradores posteriores a la rescision y pasa a `ended` el contrato que ya cumplio su plazo. */
  finishContract(
    ctx: TenancyContext,
    contractId: string,
    today: string,
  ): Promise<FinishContractResult>;
}

export interface InstallmentsServiceDeps {
  repository: InstallmentsRepository;
  ledger: Pick<LedgerService, "ensureAccount" | "postTransaction">;
  clock: Clock;
}

const paginate = <T>(items: T[], total: number, page: number, pageSize: number): Paginated<T> => ({
  items,
  page,
  pageSize,
  total,
  totalPages: Math.ceil(total / pageSize),
});

export function createInstallmentsService(deps: InstallmentsServiceDeps): InstallmentsService {
  const { repository, ledger, clock } = deps;

  async function todayOf(ctx: TenancyContext): Promise<string> {
    const timezone = await repository.findTimezone(ctx);
    if (!timezone) throw notFound();
    return localDay(clock.now(), timezone);
  }

  async function requireInstallment(
    ctx: TenancyContext,
    id: string,
    lock = false,
  ): Promise<InstallmentRow> {
    const row = await repository.findInstallment(ctx, id, { lock });
    if (!row) throw notFound();
    return row;
  }

  async function detailOf(ctx: TenancyContext, id: string): Promise<InstallmentDetailDto> {
    const row = await requireInstallment(ctx, id);
    const [lines, today] = await Promise.all([repository.listLines(ctx, id), todayOf(ctx)]);
    return toInstallmentDetailDto(row, lines, today);
  }

  /** Suma de las lineas con monto, acotada al maximo de la gestion (la base lo exige: 422 en vez de un 500). */
  function totalOf(lines: readonly { amount: number | null }[]): bigint {
    const total = computeInstallmentTotal(
      lines.filter((l) => l.amount !== null).map((l) => ({ amount: l.amount as number })),
    );
    const max = BigInt(MAX_MANAGEMENT_AMOUNT);
    if (total > max || total < -max) throw amountLimitExceeded();
    return total;
  }

  /**
   * Asiento A (devengamiento): Debe `1.4` del contrato por el total; Haber `2.2` de cada propietario por su parte, repartida POR
   * LINEA con `splitInstallmentByOwners` (la suma es exactamente el total: sin centavos sueltos). Una parte en cero se omite (un
   * movimiento es >= 1); una parte negativa (un descuento mayor que su parte del alquiler) va al Debe de su `2.2`. Clave
   * `installment:<id>:issue`: reintentar devuelve el asiento existente.
   */
  async function postIssue(
    ctx: TenancyContext,
    row: { id: string; contractId: string; currency: ManagementCurrency },
    lines: readonly { amount: number | null }[],
    total: bigint,
    today: string,
    actor: InstallmentActor | null,
  ): Promise<string> {
    const owners = await repository.listContractOwners(ctx, row.contractId);
    if (owners.length === 0) throw ownersRequired();
    const credits = splitInstallmentByOwners(lines, owners);
    const contractAccount = await ledger.ensureAccount(ctx, {
      code: "1.4",
      currency: row.currency,
      contractId: row.contractId,
    });
    const entries: LedgerEntryInput[] = [
      {
        accountId: contractAccount.accountId,
        direction: "debit",
        amount: total,
        currency: row.currency,
      },
    ];
    for (const credit of credits) {
      if (credit.amount === 0n) continue;
      const account = await ledger.ensureAccount(ctx, {
        code: "2.2",
        currency: row.currency,
        personId: credit.personId,
      });
      entries.push({
        accountId: account.accountId,
        direction: credit.amount > 0n ? "credit" : "debit",
        amount: credit.amount > 0n ? credit.amount : -credit.amount,
        currency: row.currency,
      });
    }
    const posted = await ledger.postTransaction(
      ctx,
      {
        kind: "installment_issue",
        occurredOn: today,
        source: { type: "installment", id: row.id },
        idempotencyKey: ledgerIdempotencyKey.installmentIssue(row.id),
        entries,
        createdBy: actor?.userId ?? null,
      },
      { actorRole: actor?.role },
    );
    return posted.transactionId;
  }

  /**
   * Emite un borrador: lineas completas y total >= 1 (si no, 422), asiento A y `draft → issued` como ULTIMA escritura (los
   * disparadores diferidos de la base revisan lineas y total al confirmar). Lo comparten el endpoint y el job.
   */
  async function issueDraft(
    ctx: TenancyContext,
    row: Pick<InstallmentRow, "id" | "contractId" | "currency" | "periodMonth">,
    lines: readonly { amount: number | null }[],
    today: string,
    actor: InstallmentActor | null,
  ): Promise<void> {
    if (lines.length === 0 || lines.some((line) => line.amount === null)) {
      throw installmentNotIssuable(
        "Completá el monto de todas las líneas antes de emitir la cuota",
      );
    }
    const total = totalOf(lines);
    if (total < 1n) {
      throw installmentNotIssuable("El total de la cuota debe ser mayor a cero para emitirla");
    }
    const transactionId = await postIssue(ctx, row, lines, total, today, actor);
    const issued = await repository.markIssued(ctx, row.id, {
      totalAmount: Number(total),
      issueTransactionId: transactionId,
      issuedAt: clock.now(),
    });
    if (!issued) throw invalidInstallmentTransition("not_draft");
    await writeInstallmentAudit({
      action: MANAGEMENT_AUDIT_ACTIONS.installmentIssued,
      userId: actor?.userId ?? null,
      entity: "Installment",
      entityId: row.id,
      after: {
        contractId: row.contractId,
        periodMonth: row.periodMonth,
        totalAmount: Number(total),
        lineCount: lines.length,
        transactionId,
        source: actor === null ? "job" : "user",
      },
    });
  }

  return {
    async list(ctx, query) {
      const today = await todayOf(ctx);
      const { rows, total } = await repository.listInstallments(ctx, {
        contractId: query.contractId,
        status: query.status,
        period: query.period,
        overdue: query.overdue,
        today,
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      });
      return paginate(
        rows.map((row) => toInstallmentSummaryDto(row, today)),
        total,
        query.page,
        query.pageSize,
      );
    },

    async get(ctx, id) {
      return detailOf(ctx, id);
    },

    async replaceLines(ctx, actor, id, input) {
      const row = await requireInstallment(ctx, id, true);
      if (row.status !== "draft") throw invalidInstallmentTransition("not_draft");
      // `templateId`: solo cargos programados de ESTE contrato; `reimbursesExpenseId`: solo los que la cuota ya traia (el cliente
      // los devuelve tal como los recibio; el gasto real lo vincula GM5).
      const [templateIds, current] = await Promise.all([
        repository.listContractTemplateIds(ctx, row.contractId),
        repository.listLines(ctx, id),
      ]);
      const knownTemplates = new Set(templateIds);
      const knownExpenses = new Set(
        current.flatMap((line) =>
          line.reimbursesExpenseId === null ? [] : [line.reimbursesExpenseId],
        ),
      );
      input.lines.forEach((line, index) => {
        const templateId = line.templateId ?? null;
        if (templateId !== null && !knownTemplates.has(templateId)) {
          throw installmentLineReferenceInvalid(index, "templateId");
        }
        const expenseId = line.reimbursesExpenseId ?? null;
        if (expenseId !== null && !knownExpenses.has(expenseId)) {
          throw installmentLineReferenceInvalid(index, "reimbursesExpenseId");
        }
      });
      const total = totalOf(input.lines);
      await repository.replaceLines(
        ctx,
        id,
        input.lines.map((line) => ({
          kind: line.kind,
          description: line.description,
          amount: line.amount,
          templateId: line.templateId ?? null,
          reimbursesExpenseId: line.reimbursesExpenseId ?? null,
        })),
      );
      await repository.setDraftTotal(ctx, id, Number(total));
      await writeInstallmentAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.installmentLinesReplaced,
        userId: actor.userId,
        entity: "Installment",
        entityId: id,
        // Lo que habia antes: total y cantidad de lineas (nunca descripciones ni nombres).
        before: { totalAmount: row.totalAmount, lineCount: current.length },
        after: {
          contractId: row.contractId,
          periodMonth: row.periodMonth,
          lineCount: input.lines.length,
          totalAmount: Number(total),
        },
      });
      return detailOf(ctx, id);
    },

    async issue(ctx, actor, id) {
      // Mismo orden de bloqueo que `generateNext` y que aplicar/revertir un ajuste: contrato -> cuota -> ajustes. Sin el contrato
      // bloqueado, un `revert` concurrente podria cambiar los ajustes entre la lectura de abajo y la emision (cuota emitida con el
      // monto de un ajuste ya revertido). La cuota se lee antes (sin bloquear) solo para saber de que contrato es.
      const found = await requireInstallment(ctx, id);
      await repository.lockContractForGeneration(ctx, found.contractId);
      const row = await requireInstallment(ctx, id, true);
      if (row.status !== "draft") throw invalidInstallmentTransition("not_draft");
      // L15-08 / O-34: con un ajuste abierto en este periodo o en uno anterior la cuota llevaria el alquiler viejo; el job ya la
      // espera y la emision manual tampoco la saltea.
      const adjustments = await repository.listAdjustmentStates(ctx, row.contractId);
      if (
        adjustments.some((a) => a.effectivePeriod <= row.periodMonth && isOpenAdjustment(a.status))
      ) {
        throw installmentAdjustmentOpen();
      }
      const [lines, today] = await Promise.all([repository.listLines(ctx, id), todayOf(ctx)]);
      await issueDraft(ctx, row, lines, today, actor);
      return detailOf(ctx, id);
    },

    async voidDraft(ctx, actor, id, input) {
      const row = await requireInstallment(ctx, id, true);
      if (row.status !== "draft") throw invalidInstallmentTransition("not_draft");
      const voided = await repository.markDraftVoid(ctx, id, clock.now());
      if (!voided) throw invalidInstallmentTransition("not_draft");
      await writeInstallmentAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.installmentVoided,
        userId: actor.userId,
        entity: "Installment",
        entityId: id,
        after: {
          contractId: row.contractId,
          periodMonth: row.periodMonth,
          reasonCode: input.reasonCode,
          wasDraft: true,
        },
      });
      return detailOf(ctx, id);
    },

    // --- GM6-04 ---
    async issueImported(ctx, actor, input) {
      const contract = await repository.lockContractForGeneration(ctx, input.contractId);
      if (!contract) throw notFound();
      const total = totalOf([{ amount: input.amount }]);
      const installmentId = await repository.insertDraft(ctx, {
        contractId: input.contractId,
        periodMonth: input.periodMonth,
        dueDate: input.dueDate,
        reviewReason: null,
        totalAmount: Number(total),
      });
      if (installmentId === null) {
        throw new CodedError("Ya existe una cuota de ese período", 409, "CONFLICT");
      }
      // Un borrador recien insertado no tiene lineas que borrar ni hace falta releerlo: se emite con lo que se acaba de escribir
      // (la moneda es la del contrato que se bloqueo arriba). Evita 3 sentencias por cuota (una de ellas, con 4 joins).
      await repository.insertLines(ctx, installmentId, [
        {
          kind: "rent",
          description: "Saldo adeudado al inicio",
          amount: Number(total),
          templateId: null,
          reimbursesExpenseId: null,
        },
      ]);
      await issueDraft(
        ctx,
        {
          id: installmentId,
          contractId: input.contractId,
          currency: contract.currency,
          periodMonth: input.periodMonth,
        },
        [{ amount: Number(total) }],
        input.today,
        actor,
      );
      return { installmentId };
    },
    // --- fin GM6-04 ---

    async generateNext(ctx, contractId, today) {
      // El contrato queda bloqueado hasta confirmar: dos corridas (o dos replicas) del mismo contrato se serializan y la segunda ve
      // la cuota de la primera. La unicidad `(contractId, periodMonth)` de la base es la ultima defensa.
      const contract = await repository.lockContractForGeneration(ctx, contractId);
      if (
        !contract ||
        (contract.status !== "active" && contract.status !== "terminated") ||
        contract.firstInstallmentPeriod === null
      ) {
        return { kind: "none" };
      }
      const existingPeriods = await repository.listExistingPeriods(ctx, contractId);
      const [period] = installmentPeriodsDue({
        firstInstallmentPeriod: contract.firstInstallmentPeriod,
        endDate: contract.endDate,
        terminatedOn: contract.terminatedOn,
        today,
        existingPeriods,
        maxPeriods: 1,
      });
      if (period === undefined) return { kind: "none" };

      const adjustments = await repository.listAdjustmentStates(ctx, contractId);
      if (
        adjustmentBlocksPeriod(period, adjustments, {
          indexType: contract.indexType,
          adjustEveryMonths: contract.adjustEveryMonths,
          adjustmentAnchor: contract.adjustmentAnchor,
          firstInstallmentPeriod: contract.firstInstallmentPeriod,
          endDate: contract.endDate,
          terminatedOn: contract.terminatedOn,
        })
      ) {
        return { kind: "blocked", periodMonth: period };
      }

      const templates = await repository.listGenerationTemplates(ctx, contractId);
      const plan = planInstallmentDraft(
        {
          periodMonth: period,
          dueDay: contract.dueDay,
          rentAmount: rentAmountForPeriod(period, contract.baseRentAmount, adjustments),
          startDate: contract.startDate,
          endDate: contract.endDate,
          terminatedOn: contract.terminatedOn,
          templates: templatesForPlan(templates),
        },
        new Map(templates.map((t) => [t.id, t.reimbursesExpenseId])),
      );

      const installmentId = await repository.insertDraft(ctx, {
        contractId,
        periodMonth: period,
        dueDate: plan.dueDate,
        reviewReason: plan.reviewReason,
        totalAmount: plan.totalAmount,
      });
      if (installmentId === null) return { kind: "exists", periodMonth: period };
      await repository.replaceLines(
        ctx,
        installmentId,
        plan.lines.map((line, index) => ({
          kind: line.kind,
          description: line.description,
          amount: line.amount,
          templateId: line.templateId,
          reimbursesExpenseId: plan.reimbursements[index] ?? null,
        })),
      );

      if (plan.status === "draft") {
        await writeInstallmentAudit({
          action: MANAGEMENT_AUDIT_ACTIONS.installmentDraftCreated,
          userId: null,
          entity: "Installment",
          entityId: installmentId,
          after: {
            contractId,
            periodMonth: period,
            reviewReason: plan.reviewReason,
            lineCount: plan.lines.length,
          },
        });
        return {
          kind: "draft",
          installmentId,
          periodMonth: period,
          // `planInstallmentDraft` siempre da un motivo cuando la cuota no se puede emitir.
          reviewReason: plan.reviewReason ?? "variable_amount",
        };
      }

      const row = await requireInstallment(ctx, installmentId);
      const lines = await repository.listLines(ctx, installmentId);
      await issueDraft(ctx, row, lines, today, null);
      return { kind: "issued", installmentId, periodMonth: period };
    },

    async finishContract(ctx, contractId, today) {
      const result: FinishContractResult = { discarded: 0, ended: false };
      const contract = await repository.lockContractForGeneration(ctx, contractId);
      if (!contract) return result;

      // L15-16: un contrato rescindido no tiene cuotas desde el mes siguiente a la rescision: sus borradores se descartan (sin
      // asiento; una cuota ya emitida sigue cobrable y se anula, si hace falta, por L22).
      if (contract.status === "terminated" && contract.terminatedOn !== null) {
        const voided = await repository.discardDraftsAfter(
          ctx,
          contractId,
          periodMonthOf(contract.terminatedOn),
          clock.now(),
        );
        for (const installmentId of voided) {
          await writeInstallmentAudit({
            action: MANAGEMENT_AUDIT_ACTIONS.installmentVoided,
            userId: null,
            entity: "Installment",
            entityId: installmentId,
            after: { contractId, reason: "terminated", wasDraft: true },
          });
        }
        result.discarded = voided.length;
      }

      // L15-12: el contrato que ya cumplio su plazo y tiene TODAS sus cuotas generadas pasa a `ended` (las deudas siguen cobrables).
      if (
        contract.status === "active" &&
        contract.firstInstallmentPeriod !== null &&
        today > contract.endDate
      ) {
        const pending = installmentPeriodsDue({
          firstInstallmentPeriod: contract.firstInstallmentPeriod,
          endDate: contract.endDate,
          terminatedOn: contract.terminatedOn,
          today,
          existingPeriods: await repository.listExistingPeriods(ctx, contractId),
          maxPeriods: 1,
        });
        if (pending.length === 0 && (await repository.markContractEnded(ctx, contractId))) {
          await writeInstallmentAudit({
            action: MANAGEMENT_AUDIT_ACTIONS.leaseEnded,
            userId: null,
            entity: "LeaseContract",
            entityId: contractId,
            after: { endDate: contract.endDate },
          });
          result.ended = true;
        }
      }
      return result;
    },
  };
}
