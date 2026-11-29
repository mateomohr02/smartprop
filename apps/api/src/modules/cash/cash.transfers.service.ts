import { createHash, randomUUID } from "node:crypto";
import {
  canCreateCashTransfer,
  canonicalCashTransferRequest,
  cashTransferReversalKey,
  checkCashTransferAccounts,
  checkCashTransferFunds,
  checkCashTransferReversal,
  computeCoverage,
  ledgerIdempotencyKey,
  planCashTransferEntries,
  type CashTransferCreate,
  type CashTransferDto,
  type CashTransferListDto,
  type CashTransferListQuery,
  type CashTransferReverse,
  type CoverageDto,
  type LedgerAccountCode,
  type LedgerEntryInput,
  type ManagementCurrency,
  type UserRole,
} from "@smartprop/shared";
import type {
  CashTransferRow,
  CashTransfersRepository,
  CoverageSnapshot,
} from "../../db/repositories/management/cash-transfers.repository.js";
import type { Clock } from "../../shared/clock/index.js";
import { forbidden, notFound } from "../../shared/http/errors.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import { accountInactive, IdempotencyConflictError } from "../ledger/ledger.errors.js";
import { ledgerCodeForCashAccount, type LedgerService } from "../ledger/ledger.service.js";
import { CASH_TRANSFER_AUDIT_ACTIONS, writeCashTransferAudit } from "./cash.transfers.audit.js";
import {
  transferAccountsIssueError,
  transferAlreadyReversed,
  transferInsufficientFunds,
  transferReversalInsufficientFunds,
} from "./cash.transfers.errors.js";
import { toCashTransferDto, toCoverageCurrencyDto } from "./cash.transfers.mapper.js";

/** Quien actua desde el panel: sale de la sesion (nunca del body). */
export interface CashTransferActor {
  userId: string;
  role: UserRole;
}

export interface CashTransfersServiceDeps {
  repository: CashTransfersRepository;
  clock: Clock;
  ledger: Pick<
    LedgerService,
    "ensureAccount" | "postTransaction" | "reverseTransaction" | "cashAccountBalances"
  >;
}

const CURRENCY_ORDER: readonly ManagementCurrency[] = ["ARS", "USD"];

const sha256Hex = (text: string): string => createHash("sha256").update(text).digest("hex");

/** Sub-cuenta del plan que un movimiento del asiento necesita (la clave ordena su alta). */
interface AccountSpec {
  code: LedgerAccountCode;
  cashAccountId?: string;
}
const specKey = (spec: AccountSpec): string => `${spec.code}|${spec.cashAccountId ?? ""}`;

/**
 * Traspasos entre cajas, retiro de fondos propios (asiento E) y cobertura de terceros (D47, GM5-05; L18-22..24 y L22-13). Todo corre en
 * la transaccion del request: el traspaso, su asiento del libro (`postTransaction`) y el `AuditLog` se confirman juntos o ninguno. El
 * diseño no define ningun email de traspaso: no hay `OutboxJob`. El `tenantId` sale del contexto.
 *
 * ORDEN DE BLOQUEOS (O-40), el de la gestion y sin ciclos:
 *   crear:   1. clave de idempotencia (advisory) -> 2. cajas `FOR SHARE` por `id` -> 3. sub-cuentas del libro que falten, en orden
 *            estable -> 4. moneda del libro (`cashAccountBalances` con `lockCurrency`) -> 5. lectura de saldos y cobertura -> asiento.
 *   revertir: 1. fila del traspaso `FOR UPDATE` -> 2. cajas `FOR SHARE` por `id` -> 3. moneda del libro -> 4. saldo de la caja destino -> reversa.
 * Dar de baja una caja (`FOR UPDATE`) y cobrar o revertir un cobro toman caja -> moneda: nadie toma una caja con la moneda ya tomada.
 *
 * Cobertura (INV-07, O-61): un retiro de fondos propios no puede dejar el excedente de terceros en negativo; con un deficit previo
 * no se retira nada, tampoco honorarios (`checkCashTransferFunds`). Los traspasos entre cajas de la misma custodia no la cambian.
 */
export function createCashTransfersService(deps: CashTransfersServiceDeps) {
  const { repository, ledger, clock } = deps;

  async function detailOf(ctx: TenancyContext, id: string): Promise<CashTransferDto> {
    const row = await repository.findTransfer(ctx, id);
    if (!row) throw notFound();
    return toCashTransferDto(row);
  }

  /** Cajas de la moneda que respaldan terceros y pasivos: lo que lee `computeCoverage`. Siempre despues de tomar la moneda. */
  function coverageOf(snapshot: CoverageSnapshot | undefined) {
    return computeCoverage({
      thirdPartyCashBalances: (snapshot?.cashAccounts ?? []).map((account) => account.balance),
      liabilityBalances: snapshot?.liabilities ?? { "2.1": [], "2.3": [], "2.4": [], "2.7": [] },
    });
  }

  return {
    /** `created = false`: era un reintento identico (misma clave y mismo cuerpo) y se devolvio el traspaso ya registrado. */
    async create(
      ctx: TenancyContext,
      actor: CashTransferActor,
      idempotencyKey: string,
      input: CashTransferCreate,
    ): Promise<{ transfer: CashTransferDto; created: boolean }> {
      // L18-25: el `agent` nunca; el retiro de fondos propios es solo del `owner` (FUN-24, SEC-40).
      if (!canCreateCashTransfer(actor.role, input.kind)) throw forbidden();
      const requestHash = sha256Hex(canonicalCashTransferRequest(input));

      // 1. Idempotencia: el bloqueo de la clave va ANTES que cualquier otro; el segundo pedido espera al primero.
      await repository.lockIdempotencyKey(ctx, idempotencyKey);
      const existing = await repository.findByKey(ctx, idempotencyKey);
      if (existing) {
        if (existing.requestHash !== requestHash) throw new IdempotencyConflictError();
        return { transfer: await detailOf(ctx, existing.id), created: false };
      }

      // 2. Cajas del tenant (404 si alguna no se ve), activas y compatibles entre si (moneda, custodia y clase).
      const locked = await repository.lockCashAccounts(ctx, [
        input.fromCashAccountId,
        input.toCashAccountId,
      ]);
      const from = locked.find((c) => c.id === input.fromCashAccountId);
      const to = locked.find((c) => c.id === input.toCashAccountId);
      if (!from || !to) throw notFound();
      if (!from.isActive || !to.isActive) throw accountInactive();
      const issue = checkCashTransferAccounts({ kind: input.kind, from, to });
      if (issue !== null) throw transferAccountsIssueError(issue);

      // 3. Sub-cuentas del plan que falten, en orden estable (dos traspasos no las crean en orden opuesto).
      const amount = BigInt(input.amount);
      const feesRecognizedAmount = BigInt(input.feesRecognizedAmount);
      const plan = planCashTransferEntries({ kind: input.kind, amount, feesRecognizedAmount });
      const specOf = (role: (typeof plan)[number]["role"]): AccountSpec => {
        if (role === "destination_cash" || role === "source_cash") {
          const cash = role === "destination_cash" ? to : from;
          const code = ledgerCodeForCashAccount(cash.kind, cash.custody);
          if (code === null) throw notFound();
          return { code, cashAccountId: cash.id };
        }
        return { code: role === "fees_payable" ? "2.7" : "4.1" };
      };
      const specs = new Map(plan.map((line) => [line.role, specOf(line.role)]));
      const accountIds = new Map<string, string>();
      const distinct = new Map([...specs.values()].map((spec) => [specKey(spec), spec]));
      for (const key of [...distinct.keys()].sort()) {
        const spec = distinct.get(key) as AccountSpec;
        const ensured = await ledger.ensureAccount(ctx, {
          code: spec.code,
          currency: from.currency,
          cashAccountId: spec.cashAccountId,
        });
        accountIds.set(key, ensured.accountId);
      }

      // 4. Fondos (L18-22, L18-23, SEC-40): se toma la moneda del libro y RECIEN despues se leen el saldo de la caja de origen y la
      //    cobertura, para que dos retiros (o un retiro y un cobro) concurrentes no lean el mismo saldo y pasen los dos.
      const balances = await ledger.cashAccountBalances(ctx, [from.id], {
        lockCurrency: from.currency,
      });
      const [snapshot] = await repository.readCoverage(ctx, from.currency);
      const funds = checkCashTransferFunds({
        kind: input.kind,
        amount,
        feesRecognizedAmount,
        fromBalance: BigInt(balances.get(from.id) ?? 0),
        coverage: coverageOf(snapshot),
      });
      if (funds !== null) throw transferInsufficientFunds();

      // 5. Asiento (idempotente por `cash_transfer:<id>`) y traspaso; la base verifica custodia y moneda de nuevo al insertar.
      const transferId = randomUUID();
      const entries: LedgerEntryInput[] = plan.map((line) => ({
        accountId: accountIds.get(specKey(specs.get(line.role) as AccountSpec)) as string,
        direction: line.direction,
        amount: line.amount,
        currency: from.currency,
      }));
      const posting = await ledger.postTransaction(
        ctx,
        {
          kind: "cash_transfer",
          occurredOn: input.occurredOn,
          source: { type: "cash_transfer", id: transferId },
          idempotencyKey: ledgerIdempotencyKey.cashTransfer(transferId),
          entries,
          createdBy: actor.userId,
        },
        { actorRole: actor.role },
      );
      await repository.insertTransfer(ctx, {
        id: transferId,
        kind: input.kind,
        fromCashAccountId: from.id,
        toCashAccountId: to.id,
        amount,
        feesRecognizedAmount,
        occurredOn: input.occurredOn,
        reference: input.reference ?? null,
        idempotencyKey,
        requestHash,
        transactionId: posting.transactionId,
        createdBy: actor.userId,
      });
      await writeCashTransferAudit({
        action:
          input.kind === "own_funds_withdrawal"
            ? CASH_TRANSFER_AUDIT_ACTIONS.ownFundsWithdrawn
            : CASH_TRANSFER_AUDIT_ACTIONS.created,
        userId: actor.userId,
        entityId: transferId,
        after: {
          kind: input.kind,
          fromCashAccountId: from.id,
          toCashAccountId: to.id,
          currency: from.currency,
          amount: input.amount,
          feesRecognizedAmount: input.feesRecognizedAmount,
          occurredOn: input.occurredOn,
          transactionId: posting.transactionId,
        },
      });
      return { transfer: await detailOf(ctx, transferId), created: true };
    },

    async list(ctx: TenancyContext, query: CashTransferListQuery): Promise<CashTransferListDto> {
      const { rows, total } = await repository.listTransfers(ctx, {
        from: query.from,
        to: query.to,
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      });
      return {
        items: rows.map(toCashTransferDto),
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      };
    },

    /**
     * Revierte un traspaso (solo `owner`, L22-13): reversa del asiento, no la borra. 404 si no es de este tenant. Ya revertido: con el
     * mismo motivo es un reintento (200, una sola reversa, L22-14); con otro, 409 `ALREADY_REVERSED` (L22-03). La caja de destino debe
     * conservar el monto (si no, 409 `INSUFFICIENT_THIRD_PARTY_FUNDS`). Revertir un retiro devuelve el dinero a terceros y reinstala `2.7`:
     * la cobertura no empeora.
     */
    async reverse(
      ctx: TenancyContext,
      actor: CashTransferActor,
      id: string,
      input: CashTransferReverse,
    ): Promise<CashTransferDto> {
      if (actor.role !== "owner") throw forbidden();
      // Fila del traspaso `FOR UPDATE` (serializa dos reversas) y despues sus cajas `FOR SHARE`: baja de caja y traspasos nuevos las
      // toman con el mismo orden relativo (caja -> moneda).
      const row: CashTransferRow | null = await repository.findTransfer(ctx, id, { lock: true });
      if (!row) throw notFound();
      const boxes = await repository.lockCashAccounts(ctx, [
        row.fromCashAccountId,
        row.toCashAccountId,
      ]);
      if (boxes.length !== 2) throw notFound();

      if (row.status === "reversed") {
        if (row.reversalReasonCode !== input.reasonCode) throw transferAlreadyReversed();
        return toCashTransferDto(row);
      }

      // La caja de destino debe conservar el monto; la moneda del libro se toma ANTES de leer el saldo.
      const balances = await ledger.cashAccountBalances(ctx, [row.toCashAccountId], {
        lockCurrency: row.currency,
      });
      const issue = checkCashTransferReversal({
        status: row.status,
        amount: row.amount,
        toBalance: BigInt(balances.get(row.toCashAccountId) ?? 0),
      });
      if (issue === "ALREADY_REVERSED") throw transferAlreadyReversed();
      if (issue !== null) throw transferReversalInsufficientFunds();

      const reversal = await ledger.reverseTransaction(
        ctx,
        {
          transactionId: row.transactionId,
          reasonCode: input.reasonCode,
          createdBy: actor.userId,
          idempotencyKey: cashTransferReversalKey(id),
        },
        { actorRole: actor.role },
      );
      const marked = await repository.markReversed(ctx, id, {
        reversalTransactionId: reversal.transactionId,
        reasonCode: input.reasonCode,
        at: clock.now(),
      });
      if (!marked) throw transferAlreadyReversed();
      await writeCashTransferAudit({
        action: CASH_TRANSFER_AUDIT_ACTIONS.reversed,
        userId: actor.userId,
        entityId: id,
        after: {
          kind: row.kind,
          currency: row.currency,
          amount: Number(row.amount),
          reasonCode: input.reasonCode,
          transactionId: row.transactionId,
          reversalTransactionId: reversal.transactionId,
        },
      });
      return detailOf(ctx, id);
    },

    /** Cobertura de terceros por moneda (INV-07): cajas de terceros, pasivos por cuenta, honorarios por retirar y fondos propios retirables. */
    async coverage(ctx: TenancyContext): Promise<CoverageDto> {
      const snapshots = await repository.readCoverage(ctx, null);
      const currencies = CURRENCY_ORDER.flatMap((currency) => {
        const snapshot = snapshots.find((s) => s.currency === currency);
        return snapshot ? [toCoverageCurrencyDto(snapshot, coverageOf(snapshot))] : [];
      });
      return { currencies };
    },
  };
}

export type CashTransfersService = ReturnType<typeof createCashTransfersService>;
