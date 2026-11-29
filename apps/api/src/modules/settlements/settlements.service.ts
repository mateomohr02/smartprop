import { createHash, randomUUID } from "node:crypto";
import {
  DOCUMENT_LINK_TTL_SECONDS,
  checkSettlementPayment,
  checkSettlementPaymentReversal,
  checkSettlementTransition,
  classifyOccurredOn,
  documentStorageKey,
  groupSettlementLinesByProperty,
  settlementIssuedEmailIdempotencyKey,
  settlementPayKey,
  settlementPayReversalKey,
  settlementPaymentKind,
  settlementResendEmailIdempotencyKey,
  type LedgerEntryInput,
  type OwnerPendingDto,
  type OwnerPendingQuery,
  type SettlementCreate,
  type SettlementDetailDto,
  type SettlementExclusions,
  type SettlementListDto,
  type SettlementListQuery,
  type SettlementPay,
  type SettlementPdfLinkDto,
  type SettlementResendEmailDto,
  type SettlementReversePayment,
  type UserRole,
} from "@smartprop/shared";
import type { Sequelize } from "sequelize";
import {
  createDocumentsRepository,
  type DocumentsRepository,
} from "../../db/repositories/management/documents.repository.js";
import type { ManagementSettingsRepository } from "../../db/repositories/management/management-settings.repository.js";
import type {
  SettlementRow,
  SettlementsRepository,
} from "../../db/repositories/management/settlements.repository.js";
import type { DocumentStorage } from "../../integrations/document-storage/index.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import { notFound } from "../../shared/http/errors.js";
import { renderSettlement, type SettlementPdfData } from "../../shared/pdf/index.js";
import { enqueue } from "../../shared/outbox/index.js";
import {
  runOutsideContext,
  withTenantContext,
  type TenancyContext,
} from "../../shared/tenancy/index.js";
import { documentNotAvailable, translateStorageError } from "../documents/documents.errors.js";
import { accountInactive, backdateNotAllowed } from "../ledger/ledger.errors.js";
import { ledgerCodeForCashAccount, type LedgerService } from "../ledger/ledger.service.js";
import { SETTLEMENTS_AUDIT_ACTIONS, writeSettlementsAudit } from "./settlements.audit.js";
import {
  exclusionNotPending,
  invalidSettlementTransition,
  nothingToLiquidate,
  ownerWithoutEmail,
  paymentIssueError,
  settlementCashRequired,
  settlementItemsTaken,
  settlementNoTransferFields,
  settlementPaymentAlreadyReversed,
} from "./settlements.errors.js";
import { IdempotencyConflictError } from "../ledger/ledger.errors.js";
import { computeFor, sameLines, toNewLines } from "./settlements.logic.js";
import {
  settlementFileName,
  toDetailDto,
  toExcludedItemDtos,
  toPendingCarryoverDto,
  toPendingExpenseDto,
  toPendingPaymentDto,
  toSummaryDto,
} from "./settlements.mapper.js";

/** Quien actua desde el panel: sale de la sesion (nunca del body). */
export interface SettlementsActor {
  userId: string;
  role: UserRole;
}

/** SHA-256 del pedido de pago (liquidacion y cuerpo), para detectar la misma clave con otro contenido (O-67). */
function payRequestHash(settlementId: string, input: SettlementPay): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        settlementId,
        input.paidOn,
        input.cashAccountId ?? null,
        input.reference ?? null,
      ]),
    )
    .digest("hex");
}

export interface SettlementsService {
  pending(
    ctx: TenancyContext,
    personId: string,
    query: OwnerPendingQuery,
  ): Promise<OwnerPendingDto>;
  list(ctx: TenancyContext, query: SettlementListQuery): Promise<SettlementListDto>;
  /** `created = false`: ya habia un borrador del propietario y la moneda y se devolvio ese (recalculado). */
  create(
    ctx: TenancyContext,
    actor: SettlementsActor,
    input: SettlementCreate,
  ): Promise<{ settlement: SettlementDetailDto; created: boolean }>;
  get(ctx: TenancyContext, id: string): Promise<SettlementDetailDto>;
  setExclusions(
    ctx: TenancyContext,
    actor: SettlementsActor,
    id: string,
    input: SettlementExclusions,
  ): Promise<SettlementDetailDto>;
  issue(ctx: TenancyContext, actor: SettlementsActor, id: string): Promise<SettlementDetailDto>;
  pay(
    ctx: TenancyContext,
    actor: SettlementsActor,
    id: string,
    idempotencyKey: string,
    input: SettlementPay,
  ): Promise<SettlementDetailDto>;
  /** Anula un borrador o una emitida (libera los items); una pagada se revierte primero. */
  cancel(ctx: TenancyContext, actor: SettlementsActor, id: string): Promise<SettlementDetailDto>;
  reversePayment(
    ctx: TenancyContext,
    actor: SettlementsActor,
    id: string,
    input: SettlementReversePayment,
  ): Promise<SettlementDetailDto>;
  resendEmail(
    ctx: TenancyContext,
    actor: SettlementsActor,
    id: string,
  ): Promise<SettlementResendEmailDto>;
  pdfLink(ctx: TenancyContext, actor: SettlementsActor, id: string): Promise<SettlementPdfLinkDto>;
}

export interface SettlementsServiceDeps {
  /** Conexion del rol `app`: el `Document` `pending` se confirma en una transaccion propia (ver `generatePdf`). */
  sequelize: Sequelize;
  repository: SettlementsRepository;
  ledger: Pick<
    LedgerService,
    "ensureAccount" | "postTransaction" | "reverseTransaction" | "readThirdPartyFunds"
  >;
  /** La secuencia `settlement` (sin saltos). */
  settings: Pick<ManagementSettingsRepository, "nextNumber">;
  storage: DocumentStorage;
  clock: Clock;
  documents?: DocumentsRepository;
}

const paginate = <T>(items: T[], total: number, page: number, pageSize: number) => ({
  items,
  page,
  pageSize,
  total,
  totalPages: Math.ceil(total / pageSize),
});

/**
 * Liquidaciones a propietarios (D47, L18). Todo corre en la transaccion del request: el borrador, sus lineas, el numero, las marcas de
 * las partes, el asiento D, el `AuditLog` y el `OutboxJob` del email se confirman juntos o ninguno. El outbox lleva solo el id.
 *
 * ORDEN DE BLOQUEOS (O-40), el mismo en toda la gestion y sin ciclos (el detalle esta en `settlements.repository.ts`):
 *   0. clave advisory del propietario y moneda (solo `create`, que aun no tiene liquidacion que bloquear);
 *   1. la liquidacion (`FOR UPDATE`): serializa emitir, pagar, anular y revertir el pago de la misma liquidacion;
 *   2. los cobros que aportan partes (`FOR SHARE`) y sus partes (`FOR UPDATE`, por id): una reversa de cobro espera a que termine la
 *      emision y al reves; los gastos con sus partes; y las liquidaciones anteriores que se arrastran;
 *   3. la caja (`FOR SHARE`, solo `pay`) -> 4. la moneda del libro (dentro de `LedgerService`) -> 5. la fila de la secuencia
 *      `settlement` (solo `issue`, se toma al final para retenerla lo menos posible).
 * Un cobro se revierte tomando contrato -> cuotas -> cobro -> liquidaciones de sus partes (`FOR SHARE`) -> caja -> moneda: nadie toma
 * una parte sin tener antes su cobro o su liquidacion.
 */
export function createSettlementsService(deps: SettlementsServiceDeps): SettlementsService {
  const { sequelize, repository, ledger, settings, storage, clock } = deps;
  const documents = deps.documents ?? createDocumentsRepository();

  async function tenantOf(ctx: TenancyContext) {
    const tenant = await repository.findTenant(ctx);
    if (!tenant) throw notFound();
    return tenant;
  }

  async function detailOf(ctx: TenancyContext, row: SettlementRow): Promise<SettlementDetailDto> {
    const lines = await repository.listLines(ctx, row.id);
    let excluded: ReturnType<typeof toExcludedItemDtos> = [];
    if (row.status === "draft" && row.excludedItems.length > 0) {
      const items = await repository.loadItemsByIds(ctx, row.ownerPersonId, row.currency, {
        paymentShareIds: row.excludedItems
          .filter((e) => e.referenceType === "payment_owner_share")
          .map((e) => e.referenceId),
        expenseShareIds: row.excludedItems
          .filter((e) => e.referenceType === "expense_owner_share")
          .map((e) => e.referenceId),
      });
      excluded = toExcludedItemDtos(items.payments, items.expenses);
    }
    return toDetailDto(row, lines, excluded);
  }

  async function reload(ctx: TenancyContext, id: string): Promise<SettlementRow> {
    const row = await repository.findById(ctx, id);
    if (!row) throw notFound();
    return row;
  }

  /**
   * Recalcula el borrador con lo pendiente (tomando los bloqueos del orden documentado) y regenera sus lineas y totales. Devuelve el
   * calculo para quien necesite saber si hay algo para liquidar.
   */
  async function recompute(
    ctx: TenancyContext,
    row: SettlementRow,
    options: {
      excluded?: SettlementRow["excludedItems"];
      requirePending?: boolean;
    } = {},
  ) {
    const items = await repository.loadPendingItems(ctx, row.ownerPersonId, row.currency, {
      lock: true,
    });
    const excluded = options.excluded ?? row.excludedItems;
    if (options.excluded) {
      const free = new Set([
        ...items.payments.map((p) => `payment_owner_share:${p.id}`),
        ...items.expenses.map((e) => `expense_owner_share:${e.id}`),
      ]);
      if (excluded.some((e) => !free.has(`${e.referenceType}:${e.referenceId}`))) {
        throw exclusionNotPending();
      }
    }
    const computation = computeFor(row.currency, row.cutoffDate, items, excluded);
    if (options.requirePending && !computation.hasItems) throw nothingToLiquidate();
    await repository.replaceDraft(ctx, row.id, {
      cutoffDate: row.cutoffDate,
      excluded,
      lines: toNewLines(computation.lines),
      totals: computation.totals,
    });
    return computation;
  }

  /**
   * Renderiza y guarda el PDF de la liquidacion. Mismo orden que la subida de `documents` y los recibos (nunca un objeto sin fila):
   * fila `pending` en una transaccion INDEPENDIENTE (sobrevive a un rollback del request y la limpia el barrido si el almacen cae) ->
   * objeto -> `available` en la transaccion del request.
   */
  async function generatePdf(
    ctx: TenancyContext,
    actor: SettlementsActor,
    row: SettlementRow,
    voided: boolean,
    fileName: string,
  ): Promise<{ id: string; storageKey: string; mimeType: string }> {
    if (row.number === null || row.issuedOn === null) throw documentNotAvailable();
    const tenant = await tenantOf(ctx);
    const lines = await repository.listLines(ctx, row.id);
    const groups = groupSettlementLinesByProperty(lines).map((group) => ({
      propertyAddress: group.lines[0]?.propertyAddress ?? null,
      subtotal: Number(group.subtotal),
      lines: group.lines.map((line) => ({
        kind: line.kind,
        periodMonth: line.periodMonth,
        contractNumber: line.contractNumber,
        detail:
          line.kind === "expense"
            ? line.expenseDescription
            : line.kind === "carryover"
              ? line.carriedNumber === null
                ? "una liquidación anterior"
                : `la liquidación ${String(line.carriedNumber)}`
              : null,
        amount: Number(line.amount),
      })),
    }));
    const data: SettlementPdfData = {
      agencyName: tenant.agencyName,
      agencyCuit: tenant.agencyCuit,
      number: row.number,
      issuedOn: row.issuedOn,
      // El instante del documento sale de los datos (dia de emision o anulacion), no del reloj: mismo dato, mismo PDF.
      documentCreatedAt:
        voided && row.voidedAt ? row.voidedAt.toISOString() : `${row.issuedOn}T12:00:00.000Z`,
      voided,
      voidedOn: voided && row.voidedAt ? localDay(row.voidedAt, tenant.timezone) : null,
      ownerName: row.ownerName,
      currency: row.currency,
      cutoffDate: row.cutoffDate,
      groups,
      totals: {
        grossAmount: Number(row.grossAmount),
        lateFeeAmount: Number(row.lateFeeAmount),
        feeAmount: Number(row.feeAmount),
        expenseAmount: Number(row.expenseAmount),
        carryoverAmount: Number(row.carryoverAmount),
        netAmount: Number(row.netAmount),
      },
    };
    const pdf = await renderSettlement(data);

    const tenantId = ctx.tenantId;
    if (!tenantId) throw notFound();
    const id = randomUUID();
    const storageKey = documentStorageKey(tenantId, id);
    const mimeType = "application/pdf" as const;
    await runOutsideContext(() =>
      withTenantContext(sequelize, tenantId, () =>
        documents.insertPending({
          id,
          storageKey,
          kind: "settlement",
          ownerType: "owner_settlement",
          ownerId: row.id,
          fileName,
          mimeType,
          sizeBytes: pdf.length,
          sha256: createHash("sha256").update(pdf).digest("hex"),
          uploadedBy: actor.userId,
          createdAt: clock.now(),
        }),
      ),
    );
    try {
      await storage.put(tenantId, { key: storageKey, body: pdf, contentType: mimeType });
    } catch (error) {
      throw translateStorageError(error);
    }
    if (!(await documents.markAvailable(id))) throw documentNotAvailable();
    // El primer documento de la liquidacion queda como `documentId` (una sola vez: lo impone la migracion 067). La version anulada de
    // una liquidacion que ya tenia su PDF vigente NO cambia el puntero: se distingue por el nombre.
    await repository.setDocumentIfEmpty(ctx, row.id, id, { replaceDeleted: !voided });
    return { id, storageKey, mimeType };
  }

  return {
    async pending(ctx, personId, query) {
      const owner = await repository.findOwner(ctx, personId);
      if (!owner) throw notFound();
      const tenant = await tenantOf(ctx);
      const cutoffDate = query.cutoffDate ?? localDay(clock.now(), tenant.timezone);
      const items = await repository.loadPendingItems(ctx, personId, query.currency);
      const computation = computeFor(query.currency, cutoffDate, items, []);
      const [payableBalance, feesToWithdraw, draft] = await Promise.all([
        repository.readOwnerPayable(ctx, personId, query.currency),
        repository.readFeesToWithdraw(ctx, query.currency),
        repository.findDraft(ctx, personId, query.currency),
      ]);
      return {
        owner: { id: owner.id, name: owner.name },
        currency: query.currency,
        cutoffDate,
        payments: items.payments.map((p) => toPendingPaymentDto(p, cutoffDate)),
        expenses: items.expenses.map((e) => toPendingExpenseDto(e, cutoffDate)),
        carryovers: items.carryovers.map(toPendingCarryoverDto),
        estimatedNet: Number(computation.totals.netAmount),
        payableBalance: Number(payableBalance),
        feesToWithdraw: Number(feesToWithdraw),
        draftSettlementId: draft?.id ?? null,
      };
    },

    async list(ctx, query) {
      const { rows, total } = await repository.list(ctx, {
        ownerPersonId: query.ownerPersonId,
        status: query.status,
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      });
      return paginate(rows.map(toSummaryDto), total, query.page, query.pageSize);
    },

    async create(ctx, actor, input) {
      // La persona debe existir en el tenant y tener el rol `owner` (un id ajeno o de otro rol es 404, igual que uno inexistente).
      const owner = await repository.findOwner(ctx, input.ownerPersonId);
      if (!owner || !owner.roles.includes("owner")) throw notFound();

      // 0. Un solo borrador por propietario y moneda (L18-01): los pedidos concurrentes se serializan por esta clave.
      await repository.lockOwnerCurrency(ctx, input.ownerPersonId, input.currency);
      const existing = await repository.findDraft(ctx, input.ownerPersonId, input.currency, {
        lock: true,
      });
      if (existing) {
        await recompute(ctx, existing);
        return { settlement: await detailOf(ctx, await reload(ctx, existing.id)), created: false };
      }

      // 2. Lo pendiente, con sus bloqueos; si no hay nada, 422 y no se crea nada (L18-02).
      const items = await repository.loadPendingItems(ctx, input.ownerPersonId, input.currency, {
        lock: true,
      });
      const computation = computeFor(input.currency, input.cutoffDate, items, []);
      if (!computation.hasItems) throw nothingToLiquidate();

      const id = await repository.insertDraft(ctx, {
        ownerPersonId: input.ownerPersonId,
        currency: input.currency,
        cutoffDate: input.cutoffDate,
        createdBy: actor.userId,
      });
      if (id === null) {
        // Otro pedido creo el borrador entre la lectura y el alta (no deberia, por la clave advisory): se abre ese.
        const winner = await repository.findDraft(ctx, input.ownerPersonId, input.currency);
        if (!winner) throw invalidSettlementTransition();
        return { settlement: await detailOf(ctx, winner), created: false };
      }
      await repository.replaceDraft(ctx, id, {
        cutoffDate: input.cutoffDate,
        excluded: [],
        lines: toNewLines(computation.lines),
        totals: computation.totals,
      });
      await writeSettlementsAudit({
        action: SETTLEMENTS_AUDIT_ACTIONS.created,
        userId: actor.userId,
        entityId: id,
        after: {
          ownerPersonId: input.ownerPersonId,
          currency: input.currency,
          cutoffDate: input.cutoffDate,
          lineCount: computation.lines.length,
          netAmount: Number(computation.totals.netAmount),
        },
      });
      return { settlement: await detailOf(ctx, await reload(ctx, id)), created: true };
    },

    async get(ctx, id) {
      return detailOf(ctx, await reload(ctx, id));
    },

    async setExclusions(ctx, actor, id, input) {
      const row = await repository.findById(ctx, id, { lock: true });
      if (!row) throw notFound();
      if (checkSettlementTransition("exclude", row.status) !== null) {
        throw invalidSettlementTransition();
      }
      await recompute(ctx, row, { excluded: input.excluded });
      await writeSettlementsAudit({
        action: SETTLEMENTS_AUDIT_ACTIONS.exclusionsReplaced,
        userId: actor.userId,
        entityId: id,
        after: { excludedCount: input.excluded.length },
      });
      return detailOf(ctx, await reload(ctx, id));
    },

    async issue(ctx, actor, id) {
      // 1. La liquidacion (404 si no se ve) y su estado.
      const row = await repository.findById(ctx, id, { lock: true });
      if (!row) throw notFound();
      if (checkSettlementTransition("issue", row.status) !== null) {
        throw invalidSettlementTransition();
      }

      // 2. Lo pendiente de verdad, con sus bloqueos; debe ser exactamente lo que el usuario vio en la vista previa (L18-08).
      const items = await repository.loadPendingItems(ctx, row.ownerPersonId, row.currency, {
        lock: true,
      });
      const computation = computeFor(row.currency, row.cutoffDate, items, row.excludedItems);
      if (!computation.hasItems) throw nothingToLiquidate();
      const preview = await repository.listLines(ctx, row.id);
      if (!sameLines(preview, computation.lines)) throw settlementItemsTaken();

      // 3. Numero sin saltos (ultimo bloqueo). O-62: PRIMERO la liquidacion pasa a `issued` y DESPUES se marcan las partes.
      const today = localDay(clock.now(), (await tenantOf(ctx)).timezone);
      const number = await settings.nextNumber(ctx, "settlement");
      if (
        !(await repository.markIssued(ctx, id, { number, issuedOn: today, issuedBy: actor.userId }))
      ) {
        throw invalidSettlementTransition();
      }
      const markedPayments = await repository.markPaymentShares(
        ctx,
        id,
        computation.included.paymentShareIds,
      );
      const markedExpenses = await repository.markExpenseShares(
        ctx,
        id,
        computation.included.expenseShareIds,
      );
      const markedCarried = await repository.markCarried(ctx, id, computation.carriedSettlementIds);
      if (
        markedPayments !== computation.included.paymentShareIds.length ||
        markedExpenses !== computation.included.expenseShareIds.length ||
        markedCarried !== computation.carriedSettlementIds.length
      ) {
        // Estan bloqueadas y libres: no deberia pasar. Si pasa, no se emite (rollback).
        throw settlementItemsTaken();
      }

      // 4. PDF en el almacen y su `Document`; el email al propietario con direccion (solo el id, L18-10/11).
      const issued = await reload(ctx, id);
      await generatePdf(ctx, actor, issued, false, settlementFileName(number, false));
      if (issued.ownerHasEmail) {
        await enqueue(
          {
            type: "email",
            idempotencyKey: settlementIssuedEmailIdempotencyKey(id),
            payload: { template: "settlement_issued", settlementId: id },
          },
          clock,
        );
      }
      await writeSettlementsAudit({
        action: SETTLEMENTS_AUDIT_ACTIONS.issued,
        userId: actor.userId,
        entityId: id,
        after: {
          number,
          currency: row.currency,
          netAmount: Number(computation.totals.netAmount),
          paymentShareCount: computation.included.paymentShareIds.length,
          expenseShareCount: computation.included.expenseShareIds.length,
          carriedCount: computation.carriedSettlementIds.length,
          emailQueued: issued.ownerHasEmail,
        },
      });
      return detailOf(ctx, await reload(ctx, id));
    },

    async pay(ctx, actor, id, idempotencyKey, input) {
      // 1. Idempotencia (O-67). El bloqueo de la clave va ANTES que cualquier otro: el segundo pedido espera al primero.
      const requestHash = payRequestHash(id, input);
      await repository.lockPayKey(ctx, idempotencyKey);
      const known = await repository.findPayAttemptByKey(ctx, idempotencyKey);
      if (known && (known.settlementId !== id || known.requestHash !== requestHash)) {
        throw new IdempotencyConflictError();
      }

      const row = await repository.findById(ctx, id, { lock: true });
      if (!row) throw notFound();

      if (known) {
        // La clave de un intento que sigue vigente (pagada, o pagada y ya cerrada): mismo resultado, sin pagar otra vez. La de un
        // intento revertido (la liquidacion volvio a `issued`, o ya esta en otro intento): 409, sin asiento ni escrituras.
        if (row.status === "paid" && row.payAttempt === known.attempt) return detailOf(ctx, row);
        throw settlementPaymentAlreadyReversed();
      }

      // Reintento identico de un pago que ya se hizo con otra clave o antes de la 068: 200 con la liquidacion, sin pagar otra vez. La
      // clave nueva se registra contra el intento VIGENTE (O-67): si luego se revierte el pago y llega otra vez, es 409 `ALREADY_REVERSED`
      // y no abre un pago nuevo.
      if (
        row.status === "paid" &&
        row.paidOn === input.paidOn &&
        row.paidCashAccountId === (input.cashAccountId ?? null) &&
        row.paymentReference === (input.reference ?? null)
      ) {
        await repository.insertPayAttempt(ctx, {
          settlementId: id,
          attempt: row.payAttempt,
          idempotencyKey,
          requestHash,
          createdBy: actor.userId,
        });
        return detailOf(ctx, row);
      }
      if (checkSettlementTransition("pay", row.status) !== null) {
        throw invalidSettlementTransition();
      }

      // Con neto positivo hace falta la caja; con neto cero o negativo se cierra sin transferencia, sin caja ni referencia (O-58).
      const kind = settlementPaymentKind(row.netAmount);
      if (kind === "transfer" && !input.cashAccountId) throw settlementCashRequired();
      if (kind === "close" && input.cashAccountId)
        throw settlementNoTransferFields("cashAccountId");
      if (kind === "close" && input.reference) throw settlementNoTransferFields("reference");

      // Fecha (mismas reglas que el libro, L17-08): ni futura ni a mas de 62 dias salvo el `owner`.
      const tenant = await tenantOf(ctx);
      const dateCheck = classifyOccurredOn(input.paidOn, localDay(clock.now(), tenant.timezone));
      if (dateCheck === "future") throw backdateNotAllowed("future");
      if (dateCheck === "too_old" && actor.role !== "owner") throw backdateNotAllowed("too_old");

      const attempt = row.payAttempt + 1;
      let transactionId: string | null = null;
      let cashAccountId: string | null = null;

      if (kind === "transfer" && input.cashAccountId) {
        // Caja del tenant (404 si no se ve) `FOR SHARE`: desactivarla espera a que este pago termine.
        const cash = await repository.findCashAccount(ctx, input.cashAccountId, { lock: true });
        if (!cash) throw notFound();
        if (!cash.isActive) throw accountInactive();
        // Estado, moneda y custodia primero (con los saldos al tope no se rechaza por saldo).
        const early = checkSettlementPayment({
          status: row.status,
          currency: row.currency,
          netAmount: row.netAmount,
          cashAccount: cash,
          cashBalance: row.netAmount,
          ownerPayableBalance: row.netAmount,
        });
        if (early !== null) throw paymentIssueError(early);

        // Cuentas del libro: `2.1` del propietario y la de la caja (la caja de terceros es `1.1` o `1.2`).
        const cashCode = ledgerCodeForCashAccount(cash.kind, cash.custody);
        if (cashCode !== "1.1" && cashCode !== "1.2") {
          throw paymentIssueError("CASH_ACCOUNT_CUSTODY_INVALID");
        }
        const payable = await ledger.ensureAccount(ctx, {
          code: "2.1",
          currency: row.currency,
          personId: row.ownerPersonId,
        });
        const cashAccount = await ledger.ensureAccount(ctx, {
          code: cashCode,
          currency: row.currency,
          cashAccountId: cash.id,
        });

        // Saldos DESPUES del bloqueo por moneda (`readThirdPartyFunds` lo toma): dos pagos o un retiro concurrente no leen lo mismo.
        const cashBalance = BigInt(
          await ledger.readThirdPartyFunds(ctx, row.currency, cashAccount.accountId),
        );
        const ownerPayableBalance = await repository.readOwnerPayable(
          ctx,
          row.ownerPersonId,
          row.currency,
        );
        const issue = checkSettlementPayment({
          status: row.status,
          currency: row.currency,
          netAmount: row.netAmount,
          cashAccount: cash,
          cashBalance,
          ownerPayableBalance,
        });
        if (issue !== null) throw paymentIssueError(issue);

        // Asiento D: Debe 2.1 del propietario, Haber caja de terceros, por el neto. Clave con el intento (O-57).
        const entries: LedgerEntryInput[] = [
          {
            accountId: payable.accountId,
            direction: "debit",
            amount: row.netAmount,
            currency: row.currency,
          },
          {
            accountId: cashAccount.accountId,
            direction: "credit",
            amount: row.netAmount,
            currency: row.currency,
          },
        ];
        const posting = await ledger.postTransaction(
          ctx,
          {
            kind: "settlement_payment",
            occurredOn: input.paidOn,
            source: { type: "owner_settlement", id },
            idempotencyKey: settlementPayKey(id, attempt),
            entries,
            createdBy: actor.userId,
          },
          { actorRole: actor.role },
        );
        transactionId = posting.transactionId;
        cashAccountId = cash.id;
      }

      await repository.insertPayAttempt(ctx, {
        settlementId: id,
        attempt,
        idempotencyKey,
        requestHash,
        createdBy: actor.userId,
      });
      if (
        !(await repository.markPaid(ctx, id, {
          paidOn: input.paidOn,
          paidBy: actor.userId,
          cashAccountId,
          reference: kind === "transfer" ? (input.reference ?? null) : null,
          transactionId,
          payAttempt: attempt,
        }))
      ) {
        throw invalidSettlementTransition();
      }
      await writeSettlementsAudit({
        action: SETTLEMENTS_AUDIT_ACTIONS.paid,
        userId: actor.userId,
        entityId: id,
        after: {
          number: row.number,
          currency: row.currency,
          netAmount: Number(row.netAmount),
          paidOn: input.paidOn,
          attempt,
          cashAccountId,
          transactionId,
          closedWithoutTransfer: kind === "close",
        },
      });
      return detailOf(ctx, await reload(ctx, id));
    },

    async cancel(ctx, actor, id) {
      const row = await repository.findById(ctx, id, { lock: true });
      if (!row) throw notFound();
      // Una pagada no se anula (L18-20): se revierte primero el pago.
      if (checkSettlementTransition("void", row.status) !== null) {
        throw invalidSettlementTransition();
      }
      // O-62: PRIMERO la liquidacion pasa a `void`; DESPUES se liberan las partes y los arrastres, en la misma transaccion.
      if (!(await repository.markVoid(ctx, id, clock.now()))) throw invalidSettlementTransition();
      await repository.releaseMarks(ctx, id);
      await writeSettlementsAudit({
        action: SETTLEMENTS_AUDIT_ACTIONS.voided,
        userId: actor.userId,
        entityId: id,
        after: { number: row.number, wasStatus: row.status },
      });
      return detailOf(ctx, await reload(ctx, id));
    },

    async reversePayment(ctx, actor, id, input) {
      const row = await repository.findById(ctx, id, { lock: true });
      if (!row) throw notFound();
      // Ya revertido (volvio a `issued` despues de haberse pagado): 409 ALREADY_REVERSED, no una transicion invalida.
      if (row.status === "issued" && row.payAttempt >= 1) throw settlementPaymentAlreadyReversed();
      if (
        checkSettlementPaymentReversal({
          status: row.status,
          carriedIntoSettlementId: row.carriedIntoSettlementId,
        }) !== null
      ) {
        throw invalidSettlementTransition();
      }
      // Con transferencia, reversa del asiento D (clave con el intento, O-57); una cerrada sin transferencia no tiene asiento.
      let reversalTransactionId: string | null = null;
      if (row.payTransactionId !== null) {
        const reversal = await ledger.reverseTransaction(
          ctx,
          {
            transactionId: row.payTransactionId,
            reasonCode: input.reasonCode,
            createdBy: actor.userId,
            idempotencyKey: settlementPayReversalKey(id, row.payAttempt),
          },
          { actorRole: actor.role },
        );
        reversalTransactionId = reversal.transactionId;
      }
      if (!(await repository.markPaymentReverted(ctx, id))) throw invalidSettlementTransition();
      await writeSettlementsAudit({
        action: SETTLEMENTS_AUDIT_ACTIONS.paymentReversed,
        userId: actor.userId,
        entityId: id,
        after: {
          number: row.number,
          reasonCode: input.reasonCode,
          attempt: row.payAttempt,
          transactionId: row.payTransactionId,
          reversalTransactionId,
        },
      });
      return detailOf(ctx, await reload(ctx, id));
    },

    async resendEmail(ctx, actor, id) {
      const row = await repository.findById(ctx, id, { lock: true });
      if (!row) throw notFound();
      if (row.status !== "issued" && row.status !== "paid") throw invalidSettlementTransition();
      if (!row.ownerHasEmail) throw ownerWithoutEmail();
      // Otro job con otra clave (L18-13): el id del pedido hace unico a cada reenvio.
      await enqueue(
        {
          type: "email",
          idempotencyKey: settlementResendEmailIdempotencyKey(id, randomUUID()),
          payload: { template: "settlement_issued", settlementId: id },
        },
        clock,
      );
      await writeSettlementsAudit({
        action: SETTLEMENTS_AUDIT_ACTIONS.emailResent,
        userId: actor.userId,
        entityId: id,
        after: { number: row.number },
      });
      return { queued: true };
    },

    /**
     * `GET /settlements/:id/pdf`: URL firmada de 5 minutos. Un borrador (o una anulada antes de emitirse) no tiene PDF. El de una
     * anulada con numero es OTRO `Document` («anulada», con la marca); el vigente sigue en el almacen pero ya no se entrega.
     * La liquidacion se bloquea (`FOR UPDATE`): dos pedidos simultaneos se serializan y el segundo encuentra el documento del primero.
     */
    async pdfLink(ctx, actor, id) {
      const row = await repository.findById(ctx, id, { lock: true });
      if (!row) throw notFound();
      if (row.number === null || row.status === "draft") throw documentNotAvailable();
      const voided = row.status === "void";
      const fileName = settlementFileName(row.number, voided);
      const existing = await repository.findAvailableDocument(ctx, id, fileName);
      const document = existing ?? (await generatePdf(ctx, actor, row, voided, fileName));

      const expiresAt = new Date(clock.now().getTime() + DOCUMENT_LINK_TTL_SECONDS * 1000);
      let url: string;
      try {
        url = await storage.signedDownloadUrl(ctx.tenantId ?? "", document.storageKey, expiresAt, {
          fileName,
          contentType: document.mimeType,
        });
      } catch (error) {
        throw translateStorageError(error);
      }
      // Solo IDs y banderas: ni el nombre del propietario, ni la clave del objeto ni la URL.
      await writeSettlementsAudit({
        action: SETTLEMENTS_AUDIT_ACTIONS.pdfLinkIssued,
        userId: actor.userId,
        entityId: id,
        after: { documentId: document.id, voided, generated: existing === null },
      });
      return { url, expiresAt: expiresAt.toISOString() };
    },
  };
}
