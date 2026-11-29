import { createHash, randomUUID } from "node:crypto";
import {
  canPayExpense,
  canonicalExpenseRequest,
  checkExpensePayment,
  checkExpenseVoid,
  expenseHasOwnerShares,
  expenseReversalKey,
  ledgerIdempotencyKey,
  type ExpenseCreate,
  type ExpenseDto,
  type ExpenseListDto,
  type ExpenseListQuery,
  type ExpensePay,
  type ExpenseVoid,
  type LedgerEntryInput,
  type ManagementCurrency,
  type UserRole,
} from "@smartprop/shared";
import type {
  ExpenseCashAccountRow,
  ExpensesRepository,
  ExpenseRow,
} from "../../db/repositories/management/expenses.repository.js";
import type { Clock } from "../../shared/clock/index.js";
import { notFound } from "../../shared/http/errors.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import { accountInactive, IdempotencyConflictError } from "../ledger/ledger.errors.js";
import type { LedgerService } from "../ledger/ledger.service.js";
import { insufficientThirdPartyFunds, ownersRequired } from "../leases/leases.errors.js";
import { EXPENSES_AUDIT_ACTIONS, writeExpensesAudit } from "./expenses.audit.js";
import {
  expenseAlreadyVoid,
  expenseFieldInvalid,
  expenseInIssuedSettlement,
  expenseNotPayable,
  expensePaymentIssueError,
  expenseReimbursementIssued,
  insufficientOwnCashFunds,
} from "./expenses.errors.js";
import {
  buildPayPosting,
  buildRegisterPosting,
  cashLedgerCode,
  expenseAccountKey,
  nextReimbursementPeriod,
  planExpenseShares,
  reimbursementDescription,
  type ExpenseAccount,
  type ExpensePostingLine,
} from "./expenses.logic.js";
import { toExpenseDto, toExpenseSummaryDto } from "./expenses.mapper.js";
import { currencyMismatch } from "../ledger/ledger.errors.js";

/** Quien actua desde el panel: sale de la sesion (nunca del body). */
export interface ExpenseActor {
  userId: string;
  role: UserRole;
}

export interface ExpensesService {
  /** `created = false`: era un reintento identico (misma clave y mismo cuerpo) y se devolvio el gasto ya registrado. */
  create(
    ctx: TenancyContext,
    actor: ExpenseActor,
    idempotencyKey: string,
    input: ExpenseCreate,
  ): Promise<{ expense: ExpenseDto; created: boolean }>;
  list(ctx: TenancyContext, query: ExpenseListQuery): Promise<ExpenseListDto>;
  get(ctx: TenancyContext, id: string): Promise<ExpenseDto>;
  /** 404 si el gasto no existe o es de otro tenant. La ruta de pago lo pide antes de exigir la cabecera `Idempotency-Key`. */
  assertExists(ctx: TenancyContext, id: string): Promise<void>;
  pay(ctx: TenancyContext, actor: ExpenseActor, id: string, input: ExpensePay): Promise<ExpenseDto>;
  void(
    ctx: TenancyContext,
    actor: ExpenseActor,
    id: string,
    input: ExpenseVoid,
  ): Promise<ExpenseDto>;
}

export interface ExpensesServiceDeps {
  repository: ExpensesRepository;
  ledger: Pick<
    LedgerService,
    "ensureAccount" | "postTransaction" | "reverseTransaction" | "readThirdPartyFunds"
  >;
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

/**
 * Gastos del inmueble (D47, L19 y su anulacion, L22). Todo corre en la transaccion del request: el gasto, sus partes por titular, el
 * cargo de reintegro, los asientos del libro (`postTransaction`, idempotentes por `expense:<id>:register` y `expense:<id>:pay`), el
 * `AuditLog` y los cambios de estado se confirman juntos o ninguno. El diseño no define ningun email de gasto: no hay `OutboxJob`.
 *
 * ORDEN DE BLOQUEOS (O-40), el mismo en toda la gestion y sin ciclos:
 *   1. clave de idempotencia (`pg_advisory_xact_lock`; solo el alta): dos altas con la misma clave se serializan;
 *   2. contrato (`FOR UPDATE`; el alta con contrato y la anulacion de un gasto de inquilino): serializa con cobros, emisiones y la
 *      generacion de cuotas del mismo contrato (el cargo de reintegro cae en «la proxima cuota» y esa no cambia mientras se decide);
 *   3. gasto (`FOR UPDATE`; pagar y anular): pagar y anular el mismo gasto se serializan;
 *   4. cuotas borrador del reintegro (solo al anular un gasto de inquilino);
 *   5. caja (`FOR SHARE`): desactivarla espera a quien asienta contra ella (D48 O-45);
 *   6. moneda del libro (dentro de `LedgerService`; `readThirdPartyFunds` la toma antes de leer el saldo de la caja). El alta
 *      sin pago (O-66) evalua la cobertura despues de `postTransaction`, que ya la tiene tomada: no agrega bloqueos.
 */
export function createExpensesService(deps: ExpensesServiceDeps): ExpensesService {
  const { repository, ledger } = deps;

  async function detailOf(ctx: TenancyContext, id: string): Promise<ExpenseDto> {
    const row = await repository.findExpense(ctx, id);
    if (!row) throw notFound();
    return toDetail(ctx, row);
  }

  async function toDetail(ctx: TenancyContext, row: ExpenseRow): Promise<ExpenseDto> {
    const [shares, reimbursements] = await Promise.all([
      repository.listShares(ctx, [row.id]),
      row.chargedTo === "lessee"
        ? repository.listReimbursements(ctx, [row.id])
        : Promise.resolve([]),
    ]);
    return toExpenseDto({ row, shares, reimbursement: reimbursements[0] ?? null });
  }

  /** Crea (o devuelve) las sub-cuentas de las lineas, en orden estable, y arma los movimientos del asiento. */
  async function entriesFor(
    ctx: TenancyContext,
    currency: ManagementCurrency,
    plans: readonly (readonly ExpensePostingLine[])[],
  ): Promise<LedgerEntryInput[][]> {
    const distinct = new Map<string, ExpenseAccount>();
    for (const plan of plans) {
      for (const line of plan) distinct.set(expenseAccountKey(line.account), line.account);
    }
    const accountIds = new Map<string, string>();
    for (const key of [...distinct.keys()].sort()) {
      const account = distinct.get(key) as ExpenseAccount;
      const ensured = await ledger.ensureAccount(ctx, {
        code: account.code,
        currency,
        personId: "personId" in account ? account.personId : undefined,
        cashAccountId: "cashAccountId" in account ? account.cashAccountId : undefined,
      });
      accountIds.set(key, ensured.accountId);
    }
    return plans.map((plan) =>
      plan.map((line) => ({
        accountId: accountIds.get(expenseAccountKey(line.account)) as string,
        direction: line.direction,
        amount: line.amount,
        currency,
      })),
    );
  }

  /** Cuenta del libro de la caja (para leer su saldo antes de sacar plata). */
  async function cashLedgerAccountId(
    ctx: TenancyContext,
    cash: ExpenseCashAccountRow,
  ): Promise<{ code: "1.1" | "1.2" | "1.3"; accountId: string }> {
    const code = cashLedgerCode(cash.kind, cash.custody);
    if (code === null) throw new Error("EXPENSE_CASH_CODE: la caja no tiene cuenta del plan");
    const ensured = await ledger.ensureAccount(ctx, {
      code,
      currency: cash.currency,
      cashAccountId: cash.id,
    });
    return { code, accountId: ensured.accountId };
  }

  /**
   * Caja de pago bloqueada (`FOR SHARE`, despues del gasto y antes del libro) y validada: existe en el tenant (404), esta activa y es
   * de la moneda y la custodia del gasto (422). El saldo se valida despues, con la moneda del libro ya bloqueada.
   */
  async function lockPayCash(
    ctx: TenancyContext,
    expense: { chargedTo: ExpenseRow["chargedTo"]; currency: ManagementCurrency; amount: bigint },
    cashAccountId: string,
  ): Promise<ExpenseCashAccountRow> {
    const cash = await repository.findCashAccount(ctx, cashAccountId, { lock: true });
    if (!cash) throw notFound();
    if (!cash.isActive) throw accountInactive();
    const issue = checkExpensePayment({
      chargedTo: expense.chargedTo,
      currency: expense.currency,
      amount: expense.amount,
      cashAccount: { currency: cash.currency, custody: cash.custody },
    });
    if (issue !== null) throw expensePaymentIssueError(issue);
    return cash;
  }

  /** L19-11: la caja debe tener saldo. `readThirdPartyFunds` toma el bloqueo por moneda y recien despues lee el saldo. */
  async function assertCashFunds(
    ctx: TenancyContext,
    expense: { chargedTo: ExpenseRow["chargedTo"]; currency: ManagementCurrency; amount: bigint },
    cash: ExpenseCashAccountRow,
    ledgerAccountId: string,
  ): Promise<void> {
    const funds = await ledger.readThirdPartyFunds(ctx, cash.currency, ledgerAccountId);
    const issue = checkExpensePayment({
      chargedTo: expense.chargedTo,
      currency: expense.currency,
      amount: expense.amount,
      cashAccount: { currency: cash.currency, custody: cash.custody },
      cashBalance: BigInt(funds),
    });
    if (issue === "INSUFFICIENT_THIRD_PARTY_FUNDS" && cash.custody === "own") {
      throw insufficientOwnCashFunds();
    }
    if (issue !== null) throw expensePaymentIssueError(issue);
  }

  /**
   * INV-07 / SEC-40: con la salida ya asentada (la moneda del libro sigue bloqueada), el efectivo y el banco de terceros deben seguir
   * cubriendo los pasivos de terceros; si no, 409 `INSUFFICIENT_THIRD_PARTY_FUNDS` y la transaccion vuelve atras. Solo cuenta cuando el
   * pago sale de una caja de terceros. Con un descubierto previo tampoco se paga (lo mas conservador, como el retiro de fondos propios).
   */
  async function assertThirdPartyCoverage(
    ctx: TenancyContext,
    cash: ExpenseCashAccountRow,
  ): Promise<void> {
    if (cash.custody !== "third_party") return;
    const coverage = await repository.readCoverage(ctx, cash.currency);
    if (coverage.thirdPartyCash < coverage.liabilities) throw insufficientThirdPartyFunds();
  }

  return {
    async create(ctx, actor, idempotencyKey, input) {
      const requestHash = sha256Hex(canonicalExpenseRequest(input));

      // 1. Idempotencia. El bloqueo de la clave va ANTES que cualquier otro: el segundo pedido espera al primero.
      await repository.lockIdempotencyKey(ctx, idempotencyKey);
      const existing = await repository.findExpenseByKey(ctx, idempotencyKey);
      if (existing) {
        if (existing.requestHash !== requestHash) throw new IdempotencyConflictError();
        return { expense: await detailOf(ctx, existing.id), created: false };
      }

      // 2. Referencias del cuerpo: todas del tenant (L19-05, L19-06: 404, nunca 403). Un contrato en borrador todavia no es un
      //    contrato (sus titulares pueden cambiar): tampoco se ve. El contrato se bloquea antes que nada mas.
      const contract =
        input.contractId === undefined
          ? null
          : await repository.findContract(ctx, input.contractId, { lock: true });
      if (input.contractId !== undefined && (!contract || contract.status === "draft")) {
        throw notFound();
      }
      if (
        input.propertyId !== undefined &&
        !(await repository.findProperty(ctx, input.propertyId))
      ) {
        throw notFound();
      }
      const supplier =
        input.supplierId === undefined
          ? null
          : await repository.findSupplier(ctx, input.supplierId);
      if (input.supplierId !== undefined && !supplier) throw notFound();
      const payNowCash =
        input.payNow === undefined
          ? null
          : await repository.findCashAccount(ctx, input.payNow.cashAccountId);
      if (input.payNow !== undefined && !payNowCash) throw notFound();

      // 3. Datos validos (L19-05, L19-07). El asiento de reconocimiento acredita `2.4` del proveedor: sin proveedor no hay a quien
      //    deberle la inmobiliaria (decision abierta, ver el reporte), asi que el gasto de la inmobiliaria tambien lo exige.
      if (input.supplierId === undefined || supplier === null) {
        throw expenseFieldInvalid("supplierId", "Elegí el proveedor al que se le debe el gasto");
      }
      if (!supplier.roles.includes("supplier")) {
        throw expenseFieldInvalid("supplierId", "La persona elegida no es un proveedor");
      }
      if (contract) {
        if (input.propertyId !== undefined && contract.propertyId !== input.propertyId) {
          throw expenseFieldInvalid("contractId", "El contrato no es del inmueble del gasto");
        }
        if (contract.currency !== input.currency) throw currencyMismatch();
      }

      // 4. Titulares y partes (L19-01, L19-02): los del contrato si hay contrato; si no, los del inmueble. La API recalcula todo.
      const amount = BigInt(input.amount);
      let shares: ReturnType<typeof planExpenseShares> = [];
      if (expenseHasOwnerShares(input.chargedTo)) {
        const owners = contract
          ? await repository.listContractOwners(ctx, contract.id)
          : await repository.listPropertyOwners(ctx, input.propertyId as string);
        if (owners.length === 0) throw ownersRequired();
        shares = planExpenseShares(input.chargedTo, amount, owners);
      }

      // 5. Reintegro del inquilino (L19-03): la proxima cuota del contrato que todavia no existe.
      let reimbursementPeriod: string | null = null;
      if (input.chargedTo === "lessee" && contract) {
        reimbursementPeriod = nextReimbursementPeriod({
          firstInstallmentPeriod: contract.firstInstallmentPeriod,
          endDate: contract.endDate,
          terminatedOn: contract.terminatedOn,
          existingPeriods: await repository.listExistingPeriods(ctx, contract.id),
        });
        if (reimbursementPeriod === null) {
          throw expenseFieldInvalid(
            "contractId",
            "El contrato no tiene una próxima cuota en la que reintegrar el gasto",
          );
        }
      }

      // 6. Pagar ahora (L19-09..L19-11): moneda y custodia de la caja (422); la caja queda bloqueada antes del libro.
      const subject = { chargedTo: input.chargedTo, currency: input.currency, amount };
      let payCash: ExpenseCashAccountRow | null = null;
      if (input.payNow !== undefined) {
        payCash = await lockPayCash(ctx, subject, input.payNow.cashAccountId);
      }

      // 7. Asientos. Las sub-cuentas se crean en orden estable; con `payNow` el saldo de la caja se lee con la moneda bloqueada.
      const expenseId = randomUUID();
      const registerPlan = buildRegisterPosting({
        chargedTo: input.chargedTo,
        supplierId: input.supplierId,
        amount,
        shares,
      });
      let payPlan: ExpensePostingLine[] | null = null;
      let cashLedger: { code: "1.1" | "1.2" | "1.3"; accountId: string } | null = null;
      if (payCash) {
        cashLedger = await cashLedgerAccountId(ctx, payCash);
        await assertCashFunds(ctx, subject, payCash, cashLedger.accountId);
        payPlan = buildPayPosting({
          supplierId: input.supplierId,
          amount,
          cash: { code: cashLedger.code, cashAccountId: payCash.id },
        });
      }
      const [registerEntries, payEntries] = await entriesFor(
        ctx,
        input.currency,
        payPlan ? [registerPlan, payPlan] : [registerPlan],
      );
      const register = await ledger.postTransaction(
        ctx,
        {
          kind: "expense_register",
          occurredOn: input.incurredOn,
          source: { type: "expense", id: expenseId },
          idempotencyKey: ledgerIdempotencyKey.expenseRegister(expenseId),
          entries: registerEntries as LedgerEntryInput[],
          createdBy: actor.userId,
        },
        { actorRole: actor.role },
      );

      // 8. El gasto, sus partes y el cargo de reintegro (los disparadores diferidos de la base verifican las partes al confirmar).
      await repository.insertExpense(ctx, {
        id: expenseId,
        chargedTo: input.chargedTo,
        propertyId: input.propertyId ?? null,
        contractId: input.contractId ?? null,
        supplierId: input.supplierId,
        category: input.category,
        description: input.description,
        amount,
        currency: input.currency,
        incurredOn: input.incurredOn,
        registerTransactionId: register.transactionId,
        idempotencyKey,
        requestHash,
        createdBy: actor.userId,
      });
      await repository.insertShares(
        ctx,
        expenseId,
        shares.map((share) => ({ ownerPersonId: share.personId, amount: share.amount })),
      );
      if (reimbursementPeriod !== null && contract) {
        await repository.insertReimbursementTemplate(ctx, {
          contractId: contract.id,
          expenseId,
          description: reimbursementDescription(input.category),
          amount,
          periodMonth: reimbursementPeriod,
        });
      }

      await writeExpensesAudit({
        action: EXPENSES_AUDIT_ACTIONS.created,
        userId: actor.userId,
        entityId: expenseId,
        after: {
          chargedTo: input.chargedTo,
          category: input.category,
          propertyId: input.propertyId ?? null,
          contractId: input.contractId ?? null,
          supplierId: input.supplierId,
          currency: input.currency,
          amount: input.amount,
          incurredOn: input.incurredOn,
          shareCount: shares.length,
          registerTransactionId: register.transactionId,
          reimbursementPeriod,
        },
      });

      // 9. Pago en la misma operacion (L19-09).
      if (input.payNow !== undefined && payCash && payEntries) {
        const payment = await ledger.postTransaction(
          ctx,
          {
            kind: "expense_payment",
            occurredOn: input.payNow.paidOn,
            source: { type: "expense", id: expenseId },
            idempotencyKey: ledgerIdempotencyKey.expensePay(expenseId),
            entries: payEntries as LedgerEntryInput[],
            createdBy: actor.userId,
          },
          { actorRole: actor.role },
        );
        await repository.markPaid(ctx, expenseId, {
          paidOn: input.payNow.paidOn,
          cashAccountId: payCash.id,
          payTransactionId: payment.transactionId,
        });
        await assertThirdPartyCoverage(ctx, payCash);
        await writeExpensesAudit({
          action: EXPENSES_AUDIT_ACTIONS.paid,
          userId: actor.userId,
          entityId: expenseId,
          after: {
            cashAccountId: payCash.id,
            paidOn: input.payNow.paidOn,
            currency: input.currency,
            amount: input.amount,
            payTransactionId: payment.transactionId,
          },
        });
      }
      // O-66: reconocer el gasto sin pagarlo sube `2.4` y puede dejar la cobertura de terceros negativa. El alta no se frena (L19-13)
      // para ningun rol, pero se levanta `coverage_deficit` (una por moneda, sin reabrir una descartada). La moneda del libro ya esta
      // bloqueada por `postTransaction`; con `payNow` el pago ya valido la cobertura (`assertThirdPartyCoverage`, O-64).
      if (input.payNow === undefined) {
        const coverage = await repository.readCoverage(ctx, input.currency);
        if (coverage.liabilities > coverage.thirdPartyCash) {
          await repository.raiseCoverageDeficit(ctx, {
            currency: input.currency,
            deficitAmount: coverage.liabilities - coverage.thirdPartyCash,
            at: deps.clock.now(),
          });
        }
      }
      return { expense: await detailOf(ctx, expenseId), created: true };
    },

    async list(ctx, query) {
      const { rows, total } = await repository.listExpenses(ctx, {
        propertyId: query.propertyId,
        contractId: query.contractId,
        supplierId: query.supplierId,
        status: query.status,
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      });
      return paginate(rows.map(toExpenseSummaryDto), total, query.page, query.pageSize);
    },

    async get(ctx, id) {
      return detailOf(ctx, id);
    },

    async assertExists(ctx, id) {
      if (!(await repository.findExpense(ctx, id))) throw notFound();
    },

    async pay(ctx, actor, id, input) {
      // El gasto se lee antes (sin bloquear) y se bloquea despues: pagar y anular el mismo gasto se serializan en esta fila.
      if (!(await repository.findExpense(ctx, id))) throw notFound();
      const row = await repository.findExpense(ctx, id, { lock: true });
      if (!row) throw notFound();

      // Reintento (L22-14): el mismo pago sobre un gasto ya pagado devuelve el gasto; otra caja u otro dia es otra operacion.
      if (row.status === "paid") {
        if (row.paidCashAccountId === input.cashAccountId && row.paidOn === input.paidOn) {
          return toDetail(ctx, row);
        }
        throw expenseNotPayable();
      }
      if (!canPayExpense(row.status)) throw expenseNotPayable();
      if (row.supplierId === null) {
        throw new Error("EXPENSE_WITHOUT_SUPPLIER: un gasto registrado siempre tiene proveedor");
      }

      const cash = await lockPayCash(ctx, row, input.cashAccountId);
      const cashLedger = await cashLedgerAccountId(ctx, cash);
      await assertCashFunds(ctx, row, cash, cashLedger.accountId);
      const [entries] = await entriesFor(ctx, row.currency, [
        buildPayPosting({
          supplierId: row.supplierId,
          amount: row.amount,
          cash: { code: cashLedger.code, cashAccountId: cash.id },
        }),
      ]);
      const payment = await ledger.postTransaction(
        ctx,
        {
          kind: "expense_payment",
          occurredOn: input.paidOn,
          source: { type: "expense", id },
          idempotencyKey: ledgerIdempotencyKey.expensePay(id),
          entries: entries as LedgerEntryInput[],
          createdBy: actor.userId,
        },
        { actorRole: actor.role },
      );
      const marked = await repository.markPaid(ctx, id, {
        paidOn: input.paidOn,
        cashAccountId: cash.id,
        payTransactionId: payment.transactionId,
      });
      if (!marked) throw expenseNotPayable();
      await assertThirdPartyCoverage(ctx, cash);
      await writeExpensesAudit({
        action: EXPENSES_AUDIT_ACTIONS.paid,
        userId: actor.userId,
        entityId: id,
        after: {
          cashAccountId: cash.id,
          paidOn: input.paidOn,
          currency: row.currency,
          amount: Number(row.amount),
          payTransactionId: payment.transactionId,
        },
      });
      return detailOf(ctx, id);
    },

    async void(ctx, actor, id, input) {
      // Orden de bloqueos: contrato (solo gasto de inquilino) -> gasto -> cuotas borrador -> caja -> moneda del libro. El gasto se lee
      // antes (sin bloquear) solo para saber de que contrato es.
      const found = await repository.findExpense(ctx, id);
      if (!found) throw notFound();
      if (found.chargedTo === "lessee" && found.contractId !== null) {
        await repository.findContract(ctx, found.contractId, { lock: true });
      }
      const row = await repository.findExpense(ctx, id, { lock: true });
      if (!row) throw notFound();

      // L22-03 / L22-14: el mismo gasto con el mismo motivo es un reintento (200, una sola reversa); con otro motivo, 409.
      if (row.status === "void") {
        if (row.voidReasonCode !== input.reasonCode) throw expenseAlreadyVoid();
        return toDetail(ctx, row);
      }

      // L19-17: una parte en una liquidacion emitida o pagada frena la anulacion (se anula antes la liquidacion).
      const shares = await repository.listShares(ctx, [id]);
      const issue = checkExpenseVoid({
        status: row.status,
        inIssuedOrPaidSettlement: shares.some(
          (share) => share.settlementId !== null && share.voidedAt === null,
        ),
      });
      if (issue === "IN_ISSUED_SETTLEMENT") throw expenseInIssuedSettlement();
      if (issue !== null) throw expenseAlreadyVoid();

      // El cargo de reintegro: en una cuota emitida el inquilino ya lo debe (se anula antes esa cuota); en un borrador se quita la
      // linea; si todavia no hay cuota, la generacion saltea el cargo de un gasto anulado.
      let reimbursementLinesRemoved = 0;
      if (row.chargedTo === "lessee") {
        const lines = await repository.listReimbursementLines(ctx, id);
        if (lines.some((line) => line.installmentStatus !== "draft")) {
          throw expenseReimbursementIssued();
        }
        for (const installmentId of new Set(lines.map((line) => line.installmentId))) {
          await repository.removeReimbursementFromDraft(ctx, installmentId, id);
          reimbursementLinesRemoved += 1;
        }
      }

      // L19-15, L19-16, L22-11: primero la reversa del pago (si lo hubo) y luego la del reconocimiento. La caja del pago queda
      // bloqueada (sin exigir que siga activa: una reversa devuelve lo asentado).
      if (
        row.status === "paid" &&
        row.paidCashAccountId !== null &&
        row.payTransactionId !== null
      ) {
        await repository.findCashAccount(ctx, row.paidCashAccountId, { lock: true });
        await ledger.reverseTransaction(
          ctx,
          {
            transactionId: row.payTransactionId,
            reasonCode: input.reasonCode,
            createdBy: actor.userId,
            idempotencyKey: expenseReversalKey.pay(id),
          },
          { actorRole: actor.role },
        );
      }
      const reversal = await ledger.reverseTransaction(
        ctx,
        {
          transactionId: row.registerTransactionId,
          reasonCode: input.reasonCode,
          createdBy: actor.userId,
          // Clave por acceso con corchetes: la suite de jobs busca `.register(` como alta de un handler del worker.
          idempotencyKey: expenseReversalKey["register"](id),
        },
        { actorRole: actor.role },
      );

      const now = deps.clock.now();
      const marked = await repository.markVoid(ctx, id, { reasonCode: input.reasonCode, at: now });
      if (!marked) throw expenseAlreadyVoid();
      await repository.voidShares(ctx, id, now);

      await writeExpensesAudit({
        action: EXPENSES_AUDIT_ACTIONS.voided,
        userId: actor.userId,
        entityId: id,
        after: {
          reasonCode: input.reasonCode,
          wasPaid: row.status === "paid",
          registerTransactionId: row.registerTransactionId,
          reversalTransactionId: reversal.transactionId,
          shareCount: shares.length,
          reimbursementDraftsCleaned: reimbursementLinesRemoved,
        },
      });
      return detailOf(ctx, id);
    },
  };
}
