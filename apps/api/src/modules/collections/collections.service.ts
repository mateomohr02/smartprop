import { createHash, randomUUID } from "node:crypto";
import {
  PaymentRuleError,
  allocatePayment,
  canonicalLeasePaymentRequest,
  checkPaymentCashAccount,
  classifyOccurredOn,
  ledgerIdempotencyKey,
  type AllocatableInstallment,
  type AllocatableLine,
  type LeasePaymentCreate,
  type LeasePaymentDto,
  type LeasePaymentListDto,
  type LeasePaymentListQuery,
  type LeasePaymentReverse,
  type LedgerEntryInput,
  type UserRole,
} from "@smartprop/shared";
import type {
  NewAllocation,
  NewOwnerShare,
  OpenInstallmentRow,
  PaymentsRepository,
  PostedAllocationRow,
} from "../../db/repositories/management/payments.repository.js";
import type {
  ManagementSettingsRepository,
  ManagementSettingsRow,
} from "../../db/repositories/management/management-settings.repository.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import { forbidden, notFound } from "../../shared/http/errors.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import {
  accountInactive,
  backdateNotAllowed,
  IdempotencyConflictError,
} from "../ledger/ledger.errors.js";
import { ledgerCodeForCashAccount, type LedgerService } from "../ledger/ledger.service.js";
import { ownersRequired } from "../leases/leases.errors.js";
import { COLLECTIONS_AUDIT_ACTIONS, writeCollectionsAudit } from "./collections.audit.js";
import {
  cashAccountIssueError,
  inIssuedSettlement,
  paymentAlreadyReversed,
  paymentRuleToError,
  reversalBreaksCoverage,
} from "./collections.errors.js";
import {
  buildPaymentPosting,
  creditedByOwner,
  planPaymentShares,
  reconstructInstallmentPaid,
  replayInstallment,
  type HistoryPayment,
  type InstallmentOwnerState,
  type PostingAccount,
} from "./collections.logic.js";
import { toPaymentDto, toPaymentSummaryDto } from "./collections.mapper.js";
import { conservativeSettlementLookup, type SettlementLookup } from "./collections.settlements.js";

/** Quien actua desde el panel: sale de la sesion (nunca del body). */
export interface PaymentActor {
  userId: string;
  role: UserRole;
}

export interface CollectionsService {
  /** `created = false`: era un reintento identico (misma clave y mismo cuerpo) y se devolvio el cobro ya registrado. */
  create(
    ctx: TenancyContext,
    actor: PaymentActor,
    idempotencyKey: string,
    input: LeasePaymentCreate,
  ): Promise<{ payment: LeasePaymentDto; created: boolean }>;
  list(
    ctx: TenancyContext,
    actor: PaymentActor,
    query: LeasePaymentListQuery,
  ): Promise<LeasePaymentListDto>;
  get(ctx: TenancyContext, actor: PaymentActor, id: string): Promise<LeasePaymentDto>;
  reverse(
    ctx: TenancyContext,
    actor: PaymentActor,
    id: string,
    input: LeasePaymentReverse,
  ): Promise<LeasePaymentDto>;
}

export interface CollectionsServiceDeps {
  repository: PaymentsRepository;
  ledger: Pick<
    LedgerService,
    "ensureAccount" | "postTransaction" | "reverseTransaction" | "readThirdPartyFunds"
  >;
  /** Ajustes del modulo (`agentsCanCollect`, punto de numeracion) y la secuencia `receipt`. */
  settings: Pick<ManagementSettingsRepository, "getOrCreate" | "nextNumber">;
  /** Estado de las liquidaciones de las partes de un cobro (GM5). Por defecto: toda parte liquidada cuenta como emitida. */
  settlements?: SettlementLookup;
  clock: Clock;
}

const sha256Hex = (text: string): string => createHash("sha256").update(text).digest("hex");

const paginate = <T>(items: T[], total: number, page: number, pageSize: number) => ({
  items,
  page,
  pageSize,
  total,
  totalPages: Math.ceil(total / pageSize),
});

/** Clave estable de una cuenta del plan para ordenar su alta (dos cobros no las crean en orden opuesto). */
function accountKey(account: PostingAccount): string {
  return [
    account.code,
    "cashAccountId" in account ? account.cashAccountId : "",
    "contractId" in account ? account.contractId : "",
    "personId" in account ? account.personId : "",
  ].join("|");
}

/**
 * Cobros de alquiler (D47, L17 y L22). Todo corre en la transaccion del request: el cobro, sus imputaciones, las partes por
 * propietario, el recibo con su numero, el asiento del libro (`postTransaction`), el estado de las cuotas y el `AuditLog` se
 * confirman juntos o ninguno. El diseño no define ningun email de cobro: no hay `OutboxJob` (el aviso de liquidacion es de GM5).
 *
 * ORDEN DE BLOQUEOS (O-40), el mismo en toda la gestion y sin ciclos:
 *   1. clave de idempotencia (`pg_advisory_xact_lock`; solo `create`): dos pedidos con la misma clave se serializan y el segundo ve
 *      el cobro del primero; pedidos con otra clave no se esperan;
 *   2. contrato (`FOR UPDATE`): serializa cobros, reversas, emisiones de cuotas y la generacion del mismo contrato;
 *   3. cuotas del contrato de la mas vieja a la mas nueva (`ORDER BY periodMonth, id FOR UPDATE`);
 *   4. moneda del libro (dentro de `LedgerService`, siempre en orden alfabetico);
 *   5. fila de la secuencia `receipt` (solo `create`; se toma al final para retenerla lo menos posible).
 * Emitir una cuota (`installments`) y aplicar o revertir un ajuste toman contrato -> cuota -> ajustes: nadie toma una cuota sin
 * tener antes su contrato.
 */
export function createCollectionsService(deps: CollectionsServiceDeps): CollectionsService {
  const { repository, ledger, settings, clock } = deps;
  const settlements = deps.settlements ?? conservativeSettlementLookup;

  async function todayOf(ctx: TenancyContext): Promise<string> {
    const timezone = await repository.findTimezone(ctx);
    if (!timezone) throw notFound();
    return localDay(clock.now(), timezone);
  }

  /** L17-01: el `agent` cobra y ve cobros solo si el dueño activo `agentsCanCollect`. */
  async function assertMayCollect(actor: PaymentActor): Promise<ManagementSettingsRow> {
    const current = await settings.getOrCreate();
    if (actor.role === "agent" && !current.agentsCanCollect) throw forbidden();
    return current;
  }

  async function detailOf(
    ctx: TenancyContext,
    id: string,
    actor: PaymentActor,
  ): Promise<LeasePaymentDto> {
    const row = await repository.findPayment(ctx, id);
    if (!row) throw notFound();
    const [allocations, ownerShares] = await Promise.all([
      repository.listAllocations(ctx, [id]),
      repository.listOwnerShares(ctx, [id]),
    ]);
    // O-46: el agente ve y registra cobros pero no los honorarios.
    return toPaymentDto({
      row,
      allocations,
      ownerShares,
      includeOwnerShares: actor.role !== "agent",
    });
  }

  /** Cuotas abiertas con sus lineas, lo ya cobrado y la fecha del ultimo cobro vigente, listas para `allocatePayment`. */
  function toAllocatable(
    installments: readonly OpenInstallmentRow[],
    lines: readonly {
      id: string;
      installmentId: string;
      position: number;
      kind: AllocatableLine["kind"];
      amount: bigint;
      paidAmount: bigint;
    }[],
    posted: readonly PostedAllocationRow[],
  ): AllocatableInstallment[] {
    return installments.map((installment) => {
      const dates = posted
        .filter((a) => a.installmentId === installment.id)
        .map((a) => a.receivedOn)
        .sort();
      return {
        id: installment.id,
        periodMonth: installment.periodMonth,
        dueDate: installment.dueDate,
        interestFromDate: installment.interestFromDate,
        lateFeeUnpaid: installment.lateFeeUnpaid,
        lastPaymentOn: dates.length === 0 ? null : (dates[dates.length - 1] ?? null),
        lines: lines
          .filter((l) => l.installmentId === installment.id)
          .map((l) => ({
            id: l.id,
            position: l.position,
            kind: l.kind,
            amount: l.amount,
            paidAmount: l.paidAmount,
          })),
      };
    });
  }

  return {
    async create(ctx, actor, idempotencyKey, input) {
      const current = await assertMayCollect(actor);
      const requestHash = sha256Hex(canonicalLeasePaymentRequest(input));

      // 1. Idempotencia (L17-03, L17-04). El bloqueo de la clave va ANTES que cualquier otro: el segundo pedido espera al primero.
      await repository.lockIdempotencyKey(ctx, idempotencyKey);
      const existing = await repository.findPaymentByKey(ctx, idempotencyKey);
      if (existing) {
        if (existing.requestHash !== requestHash) throw new IdempotencyConflictError();
        return { payment: await detailOf(ctx, existing.id, actor), created: false };
      }

      // 2. Contrato y caja del tenant (404 si no se ven; un borrador no se cobra), caja activa, misma moneda y custodia de terceros.
      const contract = await repository.findContract(ctx, input.contractId, { lock: true });
      if (!contract || contract.status === "draft") throw notFound();
      const cash = await repository.findCashAccount(ctx, input.cashAccountId);
      if (!cash) throw notFound();
      if (!cash.isActive) throw accountInactive();
      const issue = checkPaymentCashAccount({
        contractCurrency: contract.currency,
        cashAccount: cash,
        method: input.method,
      });
      if (issue !== null) throw cashAccountIssueError(issue);

      // 3. Fecha (L17-08): ni futura ni a mas de 62 dias salvo el `owner`. La regla de «antes del ultimo cobro de la cuota» la
      //    aplica `allocatePayment` con las cuotas ya bloqueadas.
      const today = await todayOf(ctx);
      const dateCheck = classifyOccurredOn(input.receivedOn, today);
      if (dateCheck === "future") throw backdateNotAllowed("future");
      if (dateCheck === "too_old" && actor.role !== "owner") throw backdateNotAllowed("too_old");

      // 4. Cuotas abiertas bloqueadas de la mas vieja a la mas nueva; la API recalcula todo (O-42), nunca confia en la vista previa.
      const installments = await repository.lockOpenInstallments(ctx, contract.id);
      const installmentIds = installments.map((i) => i.id);

      // 4b. Caja `FOR SHARE` DESPUES de las cuotas y ANTES del libro (contrato -> cuotas -> caja -> moneda -> secuencia): desactivarla
      //     (`FOR UPDATE`) espera a que este cobro termine, y si ya la desactivaron se ve aca (D48 O-45).
      const lockedCash = await repository.findCashAccount(ctx, input.cashAccountId, { lock: true });
      if (!lockedCash) throw notFound();
      if (!lockedCash.isActive) throw accountInactive();

      const [lines, posted, owners, priorLineAllocations, feesWithheld] = await Promise.all([
        repository.listLinesWithPaid(ctx, installmentIds),
        repository.listPostedAllocations(ctx, installmentIds),
        repository.listContractOwners(ctx, contract.id),
        repository.listContractLineAllocations(ctx, contract.id),
        repository.listContractFeesWithheld(ctx, contract.id),
      ]);
      if (owners.length === 0) throw ownersRequired();

      let result: ReturnType<typeof allocatePayment>;
      try {
        result = allocatePayment({
          amount: BigInt(input.amount),
          receivedOn: input.receivedOn,
          today,
          canBackdateBeyondLimit: actor.role === "owner",
          currency: contract.currency,
          cashAccountCurrency: cash.currency,
          lateFeeDailyBp: contract.lateFeeDailyBp,
          installments: toAllocatable(installments, lines, posted),
        });
      } catch (error) {
        if (error instanceof PaymentRuleError) throw paymentRuleToError(error);
        throw error;
      }

      // 5. Reparto entre propietarios, honorarios acumulados y reparto por acumulado de cada cuota tocada (O-43, O-44). Lo ya repartido
      //    por cuota sale de los brutos vigentes GUARDADOS de los cobros del contrato.
      const history = await repository.listContractPaymentHistory(ctx, contract.id);
      const historyPaymentIds = [...new Set(history.map((h) => h.paymentId))];
      const storedShares = await repository.listOwnerShares(ctx, historyPaymentIds);
      const historyPayments: HistoryPayment[] = historyPaymentIds.map((paymentId) => ({
        paymentId,
        gross: new Map(
          storedShares
            .filter(
              (s) => s.paymentId === paymentId && s.kind === "collection" && s.voidedAt === null,
            )
            .map((s) => [s.ownerPersonId, s.grossAmount]),
        ),
        installments: history
          .filter((h) => h.paymentId === paymentId)
          .map((h) => ({
            installmentId: h.installmentId,
            periodMonth: h.periodMonth,
            capital: h.capital,
          })),
      }));
      const knownLines = new Set(installmentIds);
      const extraIds = [...new Set(history.map((h) => h.installmentId))].filter(
        (id) => !knownLines.has(id),
      );
      const allLines = [...lines, ...(await repository.listLinesWithPaid(ctx, extraIds))];
      const credits = new Map<string, Map<string, bigint>>();
      for (const id of new Set(allLines.map((l) => l.installmentId))) {
        credits.set(
          id,
          creditedByOwner(
            allLines.filter((l) => l.installmentId === id).map((l) => l.amount),
            owners,
          ),
        );
      }
      const paidBefore = reconstructInstallmentPaid(owners, credits, historyPayments);
      const installmentStates: InstallmentOwnerState[] = result.installments.flatMap((i) => {
        const credited = credits.get(i.installmentId);
        if (!credited) return [];
        return [
          {
            installmentId: i.installmentId,
            credited,
            paid: paidBefore.get(i.installmentId)?.paid ?? new Map<string, bigint>(),
            capitalBefore: i.paidAmountAfter - i.principalAllocated,
          },
        ];
      });
      const shares = planPaymentShares({
        allocations: result.allocations,
        owners,
        lateFeeDestination: contract.lateFeeDestination,
        feeBp: contract.adminFeeBp,
        feeBase: contract.adminFeeBase,
        priorLineAllocations,
        feesWithheld,
        installments: installmentStates,
      });

      // 6. Asiento B + G por el libro (idempotente por `lease_payment:<id>`); crea las sub-cuentas que falten en orden estable.
      const cashCode = ledgerCodeForCashAccount(cash.kind, cash.custody);
      if (cashCode !== "1.1" && cashCode !== "1.2") {
        throw cashAccountIssueError("CASH_ACCOUNT_CUSTODY_INVALID");
      }
      const plan = buildPaymentPosting({
        cash: { code: cashCode, cashAccountId: cash.id },
        contractId: contract.id,
        amount: result.amount,
        lateFeeAmount: result.lateFeeAmount,
        agencyLateFeeAmount: shares.agencyLateFeeAmount,
        owners: shares.owners,
      });
      const accountIds = new Map<string, string>();
      const distinct = new Map(plan.map((line) => [accountKey(line.account), line.account]));
      for (const key of [...distinct.keys()].sort()) {
        const account = distinct.get(key) as PostingAccount;
        const ensured = await ledger.ensureAccount(ctx, {
          code: account.code,
          currency: contract.currency,
          personId: "personId" in account ? account.personId : undefined,
          contractId: "contractId" in account ? account.contractId : undefined,
          cashAccountId: "cashAccountId" in account ? account.cashAccountId : undefined,
        });
        accountIds.set(key, ensured.accountId);
      }
      const entries: LedgerEntryInput[] = plan.map((line) => ({
        accountId: accountIds.get(accountKey(line.account)) as string,
        direction: line.direction,
        amount: line.amount,
        currency: contract.currency,
      }));
      const paymentId = randomUUID();
      const posting = await ledger.postTransaction(
        ctx,
        {
          kind: "lease_payment",
          occurredOn: input.receivedOn,
          source: { type: "lease_payment", id: paymentId },
          idempotencyKey: ledgerIdempotencyKey.leasePayment(paymentId),
          entries,
          createdBy: actor.userId,
        },
        { actorRole: actor.role },
      );

      // 7. El cobro, sus imputaciones y sus partes (los disparadores diferidos de la base verifican INV-11 al confirmar).
      await repository.insertPayment(ctx, {
        id: paymentId,
        contractId: contract.id,
        cashAccountId: cash.id,
        amount: result.amount,
        principalAmount: result.principalAmount,
        lateFeeAmount: result.lateFeeAmount,
        receivedOn: input.receivedOn,
        method: input.method,
        reference: input.reference ?? null,
        idempotencyKey,
        requestHash,
        transactionId: posting.transactionId,
        createdBy: actor.userId,
      });
      const allocations: NewAllocation[] = result.allocations.map((a) => ({
        installmentId: a.installmentId,
        installmentLineId: a.installmentLineId,
        kind: a.kind,
        amount: a.amount,
      }));
      await repository.insertAllocations(ctx, paymentId, allocations);
      const ownerShares: NewOwnerShare[] = shares.owners
        .filter((o) => o.grossAmount !== 0n || o.lateFeeAmount !== 0n || o.feeAmount !== 0n)
        .map((o) => ({
          ownerPersonId: o.personId,
          kind: "collection" as const,
          grossAmount: o.grossAmount,
          lateFeeAmount: o.lateFeeAmount,
          feeAmount: o.feeAmount,
        }));
      await repository.insertOwnerShares(ctx, paymentId, ownerShares);

      // 8. Estado derivado de cada cuota tocada (INV-10): pagada, parcial, punitorio impago y desde cuando corre el interes.
      for (const touched of result.installments) {
        await repository.applyInstallmentState(ctx, touched.installmentId, {
          status: touched.statusAfter,
          paidAmount: touched.paidAmountAfter,
          lateFeeUnpaid: touched.lateFeeUnpaidAfter,
          interestFromDate: touched.interestFromDateAfter,
        });
      }

      // 9. Recibo: numero sin saltos de `ManagementSequence('receipt')` (ultimo bloqueo), en la misma transaccion.
      const number = await settings.nextNumber(ctx, "receipt");
      const receiptId = await repository.insertReceipt(ctx, {
        paymentId,
        pointOfSale: current.receiptPointOfSale,
        number,
        issuedOn: today,
      });

      await writeCollectionsAudit({
        action: COLLECTIONS_AUDIT_ACTIONS.paymentCreated,
        userId: actor.userId,
        entityId: paymentId,
        after: {
          contractId: contract.id,
          cashAccountId: cash.id,
          currency: contract.currency,
          amount: Number(result.amount),
          principalAmount: Number(result.principalAmount),
          lateFeeAmount: Number(result.lateFeeAmount),
          receivedOn: input.receivedOn,
          method: input.method,
          transactionId: posting.transactionId,
          receiptId,
          installmentCount: result.installments.length,
        },
      });
      return { payment: await detailOf(ctx, paymentId, actor), created: true };
    },

    async list(ctx, actor, query) {
      await assertMayCollect(actor);
      const { rows, total } = await repository.listPayments(ctx, {
        contractId: query.contractId,
        from: query.from,
        to: query.to,
        status: query.status,
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      });
      return paginate(rows.map(toPaymentSummaryDto), total, query.page, query.pageSize);
    },

    async get(ctx, actor, id) {
      await assertMayCollect(actor);
      return detailOf(ctx, id, actor);
    },

    async reverse(ctx, actor, id, input) {
      // Orden de bloqueos: contrato -> cuotas tocadas -> cobro -> caja (`FOR SHARE`) -> moneda del libro -> secuencia. El cobro y sus
      // imputaciones se leen antes (sin bloquear) solo para saber de que contrato y de que cuotas es; son inmutables salvo la reversa,
      // que el bloqueo del contrato serializa.
      const found = await repository.findPayment(ctx, id);
      if (!found) throw notFound();
      const contract = await repository.findContract(ctx, found.contractId, { lock: true });
      if (!contract) throw notFound();
      const touched = await repository.listAllocations(ctx, [id]);
      const touchedIds = [...new Set(touched.map((a) => a.installmentId))];
      const installments = await repository.lockInstallments(ctx, touchedIds);
      const row = await repository.findPayment(ctx, id, { lock: true });
      if (!row) throw notFound();

      // L22-14 / L22-03: el mismo cobro con el mismo motivo es un reintento (200, una sola reversa); con otro motivo, 409.
      if (row.status === "reversed") {
        const sameRequest =
          row.reversalReasonCode === input.reasonCode &&
          (row.reversalNote ?? null) === (input.note ?? null);
        if (!sameRequest) throw paymentAlreadyReversed();
        return detailOf(ctx, id, actor);
      }

      const installmentIds = touchedIds;
      // La caja del cobro `FOR SHARE` (sin exigir que siga activa: una reversa devuelve lo asentado): frena la desactivacion.
      await repository.findCashAccount(ctx, row.cashAccountId, { lock: true });
      const shares = (await repository.listOwnerShares(ctx, [id])).filter(
        (s) => s.voidedAt === null,
      );

      // L22-06 / L22-07: una parte en una liquidacion EMITIDA frena la reversa; en una PAGADA genera una parte `reversal`.
      const settledIds = [
        ...new Set(shares.flatMap((s) => (s.settlementId === null ? [] : [s.settlementId]))),
      ];
      const states =
        settledIds.length === 0 ? new Map() : await settlements.statesOf(ctx, settledIds);
      if (settledIds.some((settlementId) => (states.get(settlementId) ?? "issued") === "issued")) {
        throw inIssuedSettlement();
      }

      // Asiento de reversa ANTES de pasar el cobro a `reversed` (lo exige el disparador diferido de la base).
      const now = clock.now();
      const reversal = await ledger.reverseTransaction(
        ctx,
        {
          transactionId: row.transactionId,
          reasonCode: input.reasonCode,
          createdBy: actor.userId,
          idempotencyKey: ledgerIdempotencyKey.leasePaymentReversal(id),
        },
        { actorRole: actor.role },
      );
      const marked = await repository.markReversed(ctx, id, {
        reversalTransactionId: reversal.transactionId,
        reasonCode: input.reasonCode,
        note: input.note ?? null,
        at: now,
      });
      if (!marked) throw paymentAlreadyReversed();
      await repository.voidReceipt(ctx, id, now);

      const reversalShares: NewOwnerShare[] = [];
      for (const share of shares) {
        if (share.kind !== "collection") continue;
        if (share.settlementId === null) {
          await repository.voidOwnerShare(ctx, share.id, now);
        } else {
          reversalShares.push({
            ownerPersonId: share.ownerPersonId,
            kind: "reversal",
            grossAmount: -share.grossAmount,
            lateFeeAmount: -share.lateFeeAmount,
            feeAmount: -share.feeAmount,
          });
        }
      }
      await repository.insertOwnerShares(ctx, id, reversalShares);

      // Las cuotas vuelven a su estado: se recomponen con los cobros vigentes que les quedan (el revertido ya no cuenta).
      const remaining = await repository.listPostedAllocations(ctx, installmentIds);
      for (const installment of installments) {
        const byPayment = new Map<
          string,
          { receivedOn: string; capital: bigint; lateFee: bigint }
        >();
        for (const a of remaining.filter((r) => r.installmentId === installment.id)) {
          const entry = byPayment.get(a.paymentId) ?? {
            receivedOn: a.receivedOn,
            capital: 0n,
            lateFee: 0n,
          };
          if (a.kind === "line") entry.capital += a.amount;
          else entry.lateFee += a.amount;
          byPayment.set(a.paymentId, entry);
        }
        const state = replayInstallment({
          dueDate: installment.dueDate,
          totalAmount: installment.totalAmount,
          lateFeeDailyBp: contract.lateFeeDailyBp,
          payments: [...byPayment.values()],
        });
        await repository.applyInstallmentState(ctx, installment.id, state);
      }

      // L22-08: si la reversa deja en negativo un propietario, los honorarios por retirar o la cobertura de terceros (INV-07), solo
      // el `owner` la hace y se levanta `coverage_deficit`. `readThirdPartyFunds` toma el bloqueo por moneda antes de leer los
      // saldos, ya con la reversa asentada.
      await ledger.readThirdPartyFunds(ctx, contract.currency, row.cashAccountId);
      const [negatives, coverage] = await Promise.all([
        repository.listNegativeLiabilities(
          ctx,
          contract.currency,
          shares.map((s) => s.ownerPersonId),
        ),
        repository.readCoverage(ctx, contract.currency),
      ]);
      const negativeShortfall = negatives.reduce((sum, n) => sum + n.shortfall, 0n);
      const coverageShortfall =
        coverage.liabilities > coverage.thirdPartyCash
          ? coverage.liabilities - coverage.thirdPartyCash
          : 0n;
      const deficit = negativeShortfall > coverageShortfall ? negativeShortfall : coverageShortfall;
      if (deficit > 0n) {
        if (actor.role !== "owner") throw reversalBreaksCoverage();
        await repository.raiseCoverageDeficit(ctx, {
          currency: contract.currency,
          deficitAmount: deficit,
          at: now,
        });
      }

      await writeCollectionsAudit({
        action: COLLECTIONS_AUDIT_ACTIONS.paymentReversed,
        userId: actor.userId,
        entityId: id,
        after: {
          contractId: contract.id,
          reasonCode: input.reasonCode,
          transactionId: row.transactionId,
          reversalTransactionId: reversal.transactionId,
          coverageDeficit: deficit > 0n,
          settledShareCount: reversalShares.length,
        },
      });
      return detailOf(ctx, id, actor);
    },
  };
}
