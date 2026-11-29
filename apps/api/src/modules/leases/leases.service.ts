import {
  checkOwnerShares,
  depositReturnSplitMatches,
  ledgerIdempotencyKey,
  ownerSharesMessage,
  periodMonthOf,
  resolveIndexLag,
  splitByShares,
  validateLeaseTerms,
  type ContractActivate,
  type ContractGuarantorsReplace,
  type ContractLineTemplateInput,
  type ContractLineTemplatesReplace,
  type ContractTerminate,
  type DepositReceive,
  type DepositReturn,
  type LeaseContractCreate,
  type LeaseContractDetailDto,
  type LeaseContractListQuery,
  type LeaseContractSummaryDto,
  type LeaseContractUpdate,
  type LedgerEntryInput,
  type ManagementCurrency,
  type OwnerShareInput,
  type Paginated,
  type PersonRole,
  type UserRole,
} from "@smartprop/shared";
import type {
  CashAccountStateRow,
  LeaseChanges,
  LeaseRow,
  LeaseTemplateRow,
  LeasesRepository,
  NewLeaseTemplate,
} from "../../db/repositories/management/leases.repository.js";
import type { ManagementSettingsRepository } from "../../db/repositories/management/management-settings.repository.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import { forbidden, notFound, validationError } from "../../shared/http/errors.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import { accountInactive, currencyMismatch } from "../ledger/ledger.errors.js";
import { ledgerCodeForCashAccount, type LedgerService } from "../ledger/ledger.service.js";
import { MANAGEMENT_AUDIT_ACTIONS, writeManagementAudit } from "../management/management.audit.js";
import {
  cashAccountCustodyInvalid,
  contractOverlap,
  insufficientThirdPartyFunds,
  invalidLeaseTransition,
  leaseFieldInvalid,
  leaseRegimeMismatch,
  ownerSharesInvalid,
  ownersRequired,
} from "./leases.errors.js";
import { toLeaseDetailDto, toLeaseSummaryDto } from "./leases.mapper.js";

/** Quien actua: sale de la sesion (nunca del body). El rol decide si puede tocar un contrato que ya no es borrador. */
export interface LeaseActor {
  userId: string;
  role: UserRole;
}

export interface LeasesService {
  list(
    ctx: TenancyContext,
    query: LeaseContractListQuery,
  ): Promise<Paginated<LeaseContractSummaryDto>>;
  get(ctx: TenancyContext, id: string): Promise<LeaseContractDetailDto>;
  create(
    ctx: TenancyContext,
    actor: LeaseActor,
    input: LeaseContractCreate,
  ): Promise<LeaseContractDetailDto>;
  update(
    ctx: TenancyContext,
    actor: LeaseActor,
    id: string,
    input: LeaseContractUpdate,
  ): Promise<LeaseContractDetailDto>;
  remove(ctx: TenancyContext, actor: LeaseActor, id: string): Promise<void>;
  replaceOwners(
    ctx: TenancyContext,
    actor: LeaseActor,
    id: string,
    owners: readonly OwnerShareInput[],
  ): Promise<LeaseContractDetailDto>;
  replaceGuarantors(
    ctx: TenancyContext,
    actor: LeaseActor,
    id: string,
    input: ContractGuarantorsReplace,
  ): Promise<LeaseContractDetailDto>;
  replaceLineTemplates(
    ctx: TenancyContext,
    actor: LeaseActor,
    id: string,
    input: ContractLineTemplatesReplace,
  ): Promise<LeaseContractDetailDto>;
  activate(
    ctx: TenancyContext,
    actor: LeaseActor,
    id: string,
    input: ContractActivate,
    // --- GM6-04 ---
    /** Solo la importacion (L20): el ancla del ajuste de un contrato importado es el ultimo ajuste conocido (modelo-datos). */
    options?: { adjustmentAnchor?: string },
    // --- fin GM6-04 ---
  ): Promise<LeaseContractDetailDto>;
  terminate(
    ctx: TenancyContext,
    actor: LeaseActor,
    id: string,
    input: ContractTerminate,
  ): Promise<LeaseContractDetailDto>;
  receiveDeposit(
    ctx: TenancyContext,
    actor: LeaseActor,
    id: string,
    input: DepositReceive,
  ): Promise<LeaseContractDetailDto>;
  returnDeposit(
    ctx: TenancyContext,
    actor: LeaseActor,
    id: string,
    input: DepositReturn,
  ): Promise<LeaseContractDetailDto>;
}

export interface LeasesServiceDeps {
  repository: LeasesRepository;
  /** Solo `nextNumber`: la numeracion `contract` sin saltos. */
  numbering: Pick<ManagementSettingsRepository, "nextNumber">;
  ledger: LedgerService;
  clock: Clock;
}

const paginate = <T>(items: T[], total: number, page: number, pageSize: number): Paginated<T> => ({
  items,
  page,
  pageSize,
  total,
  totalPages: Math.ceil(total / pageSize),
});

const sameTemplate = (old: LeaseTemplateRow, next: NewLeaseTemplate): boolean =>
  old.kind === next.kind &&
  old.description === next.description &&
  old.amount === next.amount &&
  old.fromPeriod === next.fromPeriod &&
  old.toPeriod === next.toPeriod;

export function createLeasesService(deps: LeasesServiceDeps): LeasesService {
  const { repository, numbering, ledger, clock } = deps;

  async function requireLease(ctx: TenancyContext, id: string, lock = false): Promise<LeaseRow> {
    const row = await repository.findLease(ctx, id, { lock });
    if (!row) throw notFound();
    return row;
  }

  async function detailOf(ctx: TenancyContext, id: string): Promise<LeaseContractDetailDto> {
    const row = await requireLease(ctx, id);
    const [owners, guarantors, templates] = await Promise.all([
      repository.listOwners(ctx, id),
      repository.listGuarantors(ctx, id),
      repository.listTemplates(ctx, id),
    ]);
    return toLeaseDetailDto(row, owners, guarantors, templates);
  }

  async function todayOf(ctx: TenancyContext): Promise<string> {
    const timezone = await repository.findTimezone(ctx);
    if (!timezone) throw notFound();
    return localDay(clock.now(), timezone);
  }

  /** Un `agent` solo toca borradores: lo demas es de owner y admin (403, no 404: el contrato ya es visible para el). */
  function assertAgentOnlyDraft(actor: LeaseActor, row: LeaseRow): void {
    if (actor.role === "agent" && row.status !== "draft") throw forbidden();
  }

  /**
   * Personas de `ids` del tenant (404 si alguna no se ve: inexistente o de otro tenant, L14-18) y que se puedan asignar (no
   * archivadas ni anonimizadas: 422 por `field`). Les suma `role` en la misma transaccion.
   */
  async function assignPeople(
    ctx: TenancyContext,
    ids: readonly string[],
    role: PersonRole,
    field: string,
  ): Promise<void> {
    const unique = [...new Set(ids)];
    const people = await repository.findPeople(ctx, unique);
    if (people.length !== unique.length) throw notFound();
    if (people.some((p) => p.archivedAt !== null || p.anonymizedAt !== null)) {
      throw leaseFieldInvalid(field, "No se puede asignar una persona archivada o anonimizada");
    }
    await repository.addRole(ctx, unique, role);
  }

  /** `previousContractId` (renovacion): del tenant (404) y del mismo inmueble (422). */
  async function assertPrevious(
    ctx: TenancyContext,
    propertyId: string,
    previousId: string,
  ): Promise<void> {
    const previousProperty = await repository.findLeaseProperty(ctx, previousId);
    if (previousProperty === null) throw notFound();
    if (previousProperty !== propertyId) {
      throw leaseFieldInvalid(
        "previousContractId",
        "El contrato anterior debe ser del mismo inmueble",
      );
    }
  }

  /** Reglas cruzadas del contrato COMPLETO (`validateLeaseTerms`): 422 `LEASE_REGIME_MISMATCH` o 422 por campo. */
  function assertTerms(terms: Parameters<typeof validateLeaseTerms>[0]): void {
    const issues = validateLeaseTerms(terms);
    const regime = issues.find((issue) => issue.code === "LEASE_REGIME_MISMATCH");
    if (regime) throw leaseRegimeMismatch(regime.path, regime.message);
    if (issues.length > 0) {
      throw validationError(issues.map((issue) => ({ field: issue.path, message: issue.message })));
    }
  }

  function toNewTemplates(templates: readonly ContractLineTemplateInput[]): NewLeaseTemplate[] {
    return templates.map((t) => ({
      kind: t.kind,
      description: t.description,
      amount: t.amount,
      fromPeriod: t.fromPeriod,
      toPeriod: t.toPeriod,
    }));
  }

  /** Caja de terceros de la moneda del contrato, `FOR SHARE` tras el contrato y antes del libro (404 si no se ve; 422 `CASH_ACCOUNT_CUSTODY_INVALID` / `CURRENCY_MISMATCH`). */
  async function requireThirdPartyCash(
    ctx: TenancyContext,
    cashAccountId: string,
    currency: ManagementCurrency,
    options: { requireActive?: boolean } = {},
  ): Promise<CashAccountStateRow> {
    const cash = await repository.findCashAccount(ctx, cashAccountId, { lock: true });
    if (!cash) throw notFound();
    if (cash.custody !== "third_party") throw cashAccountCustodyInvalid();
    if (cash.currency !== currency) throw currencyMismatch();
    // Recibir plata nueva exige caja activa (D48 O-45); devolver lo asentado desde una inactiva se permite (como la reversa).
    if (options.requireActive && !cash.isActive) throw accountInactive();
    return cash;
  }

  /** Cuenta del plan que corresponde a la caja (`1.1` efectivo o `1.2` banco de terceros). */
  async function cashLedgerAccount(
    ctx: TenancyContext,
    cash: CashAccountStateRow,
  ): Promise<string> {
    const code = ledgerCodeForCashAccount(cash.kind, cash.custody);
    if (code === null) throw cashAccountCustodyInvalid();
    return (
      await ledger.ensureAccount(ctx, {
        code,
        currency: cash.currency,
        cashAccountId: cash.id,
      })
    ).accountId;
  }

  /**
   * Asiento F de la recepcion del deposito: Debe la caja de terceros, Haber `2.3` del contrato (CO-05). Clave
   * `deposit:<contrato>:received`: repetir la misma operacion devuelve el asiento existente (`replayed`); con otro contenido, 409
   * `IDEMPOTENCY_CONFLICT`.
   */
  async function postDepositReceived(
    ctx: TenancyContext,
    actor: LeaseActor,
    row: LeaseRow,
    input: DepositReceive,
  ): Promise<{ transactionId: string; replayed: boolean }> {
    // Una repeticion (el deposito ya recibido) devuelve el asiento original aunque la caja se haya dado de baja despues.
    const cash = await requireThirdPartyCash(ctx, input.cashAccountId, row.currency, {
      requireActive: row.depositStatus === "pending",
    });
    const cashAccountId = await cashLedgerAccount(ctx, cash);
    const depositAccountId = (
      await ledger.ensureAccount(ctx, {
        code: "2.3",
        currency: row.currency,
        contractId: row.id,
      })
    ).accountId;
    const amount = BigInt(row.depositAmount);
    return ledger.postTransaction(
      ctx,
      {
        kind: "deposit_received",
        occurredOn: input.receivedOn,
        source: { type: "lease_contract", id: row.id },
        idempotencyKey: ledgerIdempotencyKey.depositReceived(row.id),
        entries: [
          { accountId: cashAccountId, direction: "debit", amount, currency: row.currency },
          { accountId: depositAccountId, direction: "credit", amount, currency: row.currency },
        ],
        createdBy: actor.userId,
      },
      { actorRole: actor.role },
    );
  }

  return {
    async list(ctx, query) {
      const { rows, total } = await repository.listLeases(ctx, {
        q: query.q,
        status: query.status,
        propertyId: query.propertyId,
        lesseeId: query.lesseeId,
        endingBefore: query.endingBefore,
        order: query.order,
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      });
      return paginate(rows.map(toLeaseSummaryDto), total, query.page, query.pageSize);
    },

    async get(ctx, id) {
      return detailOf(ctx, id);
    },

    async create(ctx, actor, input) {
      // Inmueble, inquilino, garantes y contrato anterior: del tenant o 404 (L14-18), nunca 403.
      if (!(await repository.propertyExists(ctx, input.propertyId))) throw notFound();
      const guarantorIds = input.guarantorIds ?? [];
      await assignPeople(ctx, [input.lesseeId], "lessee", "lesseeId");
      await assignPeople(ctx, guarantorIds, "guarantor", "guarantorIds");
      if (input.previousContractId !== undefined) {
        await assertPrevious(ctx, input.propertyId, input.previousContractId);
      }
      // Los propietarios al firmar se copian del inmueble: sin ellos no hay contrato (L14-01).
      const propertyOwners = await repository.listPropertyOwners(ctx, input.propertyId);
      if (propertyOwners.length === 0) throw ownersRequired();

      const number = await numbering.nextNumber(ctx, "contract");
      const id = await repository.insertLease(ctx, {
        propertyId: input.propertyId,
        lesseeId: input.lesseeId,
        number,
        regime: input.regime,
        startDate: input.startDate,
        endDate: input.endDate,
        currency: input.currency,
        baseRentAmount: input.baseRentAmount,
        indexType: input.indexType,
        adjustEveryMonths: input.adjustEveryMonths,
        indexLagMonths: input.indexLagMonths,
        indexLagDays: input.indexLagDays,
        dueDay: input.dueDay,
        lateFeeDailyBp: input.lateFeeDailyBp,
        lateFeeDestination: input.lateFeeDestination,
        adminFeeBp: input.adminFeeBp,
        adminFeeBase: input.adminFeeBase,
        depositAmount: input.depositAmount,
        depositStatus: input.depositAmount > 0 ? "pending" : "none",
        notifyLesseeOfAdjustments: input.notifyLesseeOfAdjustments,
        previousContractId: input.previousContractId ?? null,
      });
      await repository.replaceOwners(ctx, id, propertyOwners);
      await repository.replaceGuarantors(ctx, id, guarantorIds);
      await repository.insertTemplates(ctx, id, toNewTemplates(input.lineTemplates ?? []));
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.leaseCreated,
        userId: actor.userId,
        entity: "LeaseContract",
        entityId: id,
        // Solo IDs y valores tecnicos: nada de nombres.
        after: {
          number,
          propertyId: input.propertyId,
          lesseeId: input.lesseeId,
          regime: input.regime,
          currency: input.currency,
          guarantors: guarantorIds.length,
          lineTemplates: (input.lineTemplates ?? []).length,
        },
      });
      return detailOf(ctx, id);
    },

    async update(ctx, actor, id, input) {
      const row = await requireLease(ctx, id, true);
      assertAgentOnlyDraft(actor, row);

      if (row.status === "active") {
        // Activo: solo el aviso al inquilino (lo demas es lo firmado).
        const keys = Object.entries(input)
          .filter(([, value]) => value !== undefined)
          .map(([key]) => key);
        if (keys.some((key) => key !== "notifyLesseeOfAdjustments")) {
          throw invalidLeaseTransition("active_edit_scope");
        }
        await repository.updateLease(ctx, id, {
          ...(input.notifyLesseeOfAdjustments !== undefined
            ? { notifyLesseeOfAdjustments: input.notifyLesseeOfAdjustments }
            : {}),
        });
        await writeManagementAudit({
          action: MANAGEMENT_AUDIT_ACTIONS.leaseUpdated,
          userId: actor.userId,
          entity: "LeaseContract",
          entityId: id,
          after: { fields: keys },
        });
        return detailOf(ctx, id);
      }
      if (row.status !== "draft") throw invalidLeaseTransition("closed");

      // La moneda no cambia (la base lo impide: el asiento y las cuentas nacen con ella).
      if (input.currency !== undefined && input.currency !== row.currency) {
        throw leaseFieldInvalid("currency", "La moneda de un contrato no se puede cambiar");
      }
      const indexType = input.indexType ?? row.indexType;
      if (input.indexLagMonths !== undefined && indexType !== "ipc") {
        throw leaseFieldInvalid("indexLagMonths", "El desfase en meses solo aplica al IPC");
      }
      if (input.indexLagDays !== undefined && indexType !== "icl") {
        throw leaseFieldInvalid("indexLagDays", "El desfase en días solo aplica al ICL");
      }

      // Las reglas cruzadas corren sobre el contrato ya fusionado (el schema de la edicion no ve lo que no se envio).
      const merged = {
        regime: input.regime ?? row.regime,
        startDate: input.startDate ?? row.startDate,
        endDate: input.endDate ?? row.endDate,
        indexType,
        adjustEveryMonths:
          input.adjustEveryMonths !== undefined ? input.adjustEveryMonths : row.adjustEveryMonths,
        lateFeeDailyBp: input.lateFeeDailyBp ?? row.lateFeeDailyBp,
      };
      assertTerms(merged);

      if (input.lesseeId !== undefined && input.lesseeId !== row.lesseeId) {
        await assignPeople(ctx, [input.lesseeId], "lessee", "lesseeId");
      }
      if (input.previousContractId !== undefined && input.previousContractId !== null) {
        await assertPrevious(ctx, row.propertyId, input.previousContractId);
      }

      const changes: LeaseChanges = {};
      if (input.lesseeId !== undefined) changes.lesseeId = input.lesseeId;
      if (input.regime !== undefined) changes.regime = input.regime;
      if (input.startDate !== undefined) changes.startDate = input.startDate;
      if (input.endDate !== undefined) changes.endDate = input.endDate;
      if (input.baseRentAmount !== undefined) changes.baseRentAmount = input.baseRentAmount;
      if (input.indexType !== undefined) changes.indexType = input.indexType;
      if (input.adjustEveryMonths !== undefined)
        changes.adjustEveryMonths = input.adjustEveryMonths;
      if (input.dueDay !== undefined) changes.dueDay = input.dueDay;
      if (input.lateFeeDailyBp !== undefined) changes.lateFeeDailyBp = input.lateFeeDailyBp;
      if (input.lateFeeDestination !== undefined) {
        changes.lateFeeDestination = input.lateFeeDestination;
      }
      if (input.adminFeeBp !== undefined) changes.adminFeeBp = input.adminFeeBp;
      if (input.adminFeeBase !== undefined) changes.adminFeeBase = input.adminFeeBase;
      if (input.notifyLesseeOfAdjustments !== undefined) {
        changes.notifyLesseeOfAdjustments = input.notifyLesseeOfAdjustments;
      }
      if (input.previousContractId !== undefined) {
        changes.previousContractId = input.previousContractId;
      }
      if (input.depositAmount !== undefined) {
        changes.depositAmount = input.depositAmount;
        changes.depositStatus = input.depositAmount > 0 ? "pending" : "none";
      }
      // El desfase de la ventana depende del indice: si cambia el indice sin dar el desfase, vuelve el valor por defecto.
      if (
        input.indexType !== undefined ||
        input.indexLagMonths !== undefined ||
        input.indexLagDays !== undefined
      ) {
        const typeChanged = input.indexType !== undefined && input.indexType !== row.indexType;
        const lag = resolveIndexLag(indexType, {
          indexLagMonths: input.indexLagMonths ?? (typeChanged ? undefined : row.indexLagMonths),
          indexLagDays: input.indexLagDays ?? (typeChanged ? undefined : row.indexLagDays),
        });
        changes.indexLagMonths = lag.indexLagMonths;
        changes.indexLagDays = lag.indexLagDays;
      }
      await repository.updateLease(ctx, id, changes);
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.leaseUpdated,
        userId: actor.userId,
        entity: "LeaseContract",
        entityId: id,
        // Solo los NOMBRES de los campos enviados: nunca los valores.
        after: {
          fields: Object.entries(input)
            .filter(([, value]) => value !== undefined)
            .map(([key]) => key),
        },
      });
      return detailOf(ctx, id);
    },

    async remove(ctx, actor, id) {
      const row = await requireLease(ctx, id, true);
      if (row.status !== "draft") throw invalidLeaseTransition("not_draft");
      // Los documentos del borrador se marcan `deleted` en la misma transaccion (si no, quedarian `available` sin dueño).
      const deletedDocuments = await repository.markContractDocumentsDeleted(ctx, id, clock.now());
      await repository.deleteLease(ctx, id);
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.leaseDeleted,
        userId: actor.userId,
        entity: "LeaseContract",
        entityId: id,
        before: { number: row.number, propertyId: row.propertyId },
      });
      for (const documentId of deletedDocuments) {
        await writeManagementAudit({
          action: MANAGEMENT_AUDIT_ACTIONS.documentDeleted,
          userId: actor.userId,
          entity: "Document",
          entityId: documentId,
          // Solo IDs.
          after: { leaseId: id },
        });
      }
    },

    async replaceOwners(ctx, actor, id, owners) {
      const row = await requireLease(ctx, id, true);
      // Los propietarios al firmar solo se editan en borrador; activado es inmutable (O-8: se rescinde y se firma otro).
      if (row.status !== "draft") throw invalidLeaseTransition("owners_immutable");
      await assignPeople(
        ctx,
        owners.map((o) => o.personId),
        "owner",
        "owners",
      );
      const before = await repository.listOwners(ctx, id);
      await repository.replaceOwners(ctx, id, owners);
      await repository.checkOwnersNow(ctx);
      const after = await repository.listOwners(ctx, id);
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.leaseOwnersReplaced,
        userId: actor.userId,
        entity: "LeaseContract",
        entityId: id,
        // Solo ids y porcentajes: nada de nombres.
        before: { owners: before.map((o) => ({ personId: o.personId, shareBp: o.shareBp })) },
        after: { owners: after.map((o) => ({ personId: o.personId, shareBp: o.shareBp })) },
      });
      return detailOf(ctx, id);
    },

    async replaceGuarantors(ctx, actor, id, input) {
      const row = await requireLease(ctx, id, true);
      assertAgentOnlyDraft(actor, row);
      if (row.status !== "draft" && row.status !== "active") {
        throw invalidLeaseTransition("closed");
      }
      const ids = input.guarantors.map((g) => g.personId);
      await assignPeople(ctx, ids, "guarantor", "guarantors");
      const before = await repository.listGuarantors(ctx, id);
      await repository.replaceGuarantors(ctx, id, ids);
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.leaseGuarantorsReplaced,
        userId: actor.userId,
        entity: "LeaseContract",
        entityId: id,
        before: { personIds: before.map((g) => g.personId) },
        after: { personIds: ids },
      });
      return detailOf(ctx, id);
    },

    async replaceLineTemplates(ctx, actor, id, input) {
      const row = await requireLease(ctx, id, true);
      assertAgentOnlyDraft(actor, row);
      if (row.status !== "draft" && row.status !== "active") {
        throw invalidLeaseTransition("closed");
      }
      // Los cargos que nacieron del reintegro de un gasto (GM5) no son parte del conjunto que edita el usuario.
      const existing = (await repository.listTemplates(ctx, id)).filter(
        (t) => t.reimbursesExpenseId === null,
      );
      const next = toNewTemplates(input.lineTemplates);
      if (row.status === "draft") {
        await repository.deleteTemplates(
          ctx,
          existing.map((t) => t.id),
        );
        await repository.insertTemplates(ctx, id, next);
      } else {
        // Activo: la base no borra cargos (las cuotas ya emitidas los referencian). Se conservan los que no cambian, los que
        // cambian reutilizan la fila (primero del mismo tipo, despues por orden) y los nuevos se agregan. Quitar un cargo es 409.
        const keepNew = [...next];
        const keepOld = [...existing];
        for (const old of [...keepOld]) {
          const at = keepNew.findIndex((n) => sameTemplate(old, n));
          if (at < 0) continue;
          keepNew.splice(at, 1);
          keepOld.splice(keepOld.indexOf(old), 1);
        }
        for (const old of [...keepOld]) {
          const at = keepNew.findIndex((n) => n.kind === old.kind);
          if (at < 0) continue;
          await repository.updateTemplate(ctx, old.id, keepNew[at]!);
          keepNew.splice(at, 1);
          keepOld.splice(keepOld.indexOf(old), 1);
        }
        while (keepOld.length > 0 && keepNew.length > 0) {
          await repository.updateTemplate(ctx, keepOld.shift()!.id, keepNew.shift()!);
        }
        if (keepOld.length > 0) throw invalidLeaseTransition("template_removal");
        await repository.insertTemplates(ctx, id, keepNew);
      }
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.leaseLineTemplatesReplaced,
        userId: actor.userId,
        entity: "LeaseContract",
        entityId: id,
        before: { count: existing.length },
        after: { count: next.length },
      });
      return detailOf(ctx, id);
    },

    async activate(ctx, actor, id, input, options = {}) {
      const row = await requireLease(ctx, id, true);
      if (row.status !== "draft") throw invalidLeaseTransition("not_draft");
      if (input.deposit !== undefined && row.depositAmount === 0) {
        throw leaseFieldInvalid("deposit", "El contrato no tiene depósito en garantía");
      }

      // Propietarios al firmar: los del borrador (copiados del inmueble al crearlo); si no hay, se copian ahora.
      let owners = await repository.listOwners(ctx, id);
      if (owners.length === 0) {
        const fromProperty = await repository.listPropertyOwners(ctx, row.propertyId);
        if (fromProperty.length === 0) throw ownersRequired();
        await repository.replaceOwners(ctx, id, fromProperty);
        owners = await repository.listOwners(ctx, id);
      }
      const sharesIssue = checkOwnerShares(owners);
      if (sharesIssue !== null) throw ownerSharesInvalid(ownerSharesMessage(sharesIssue));

      const startMonth = periodMonthOf(row.startDate);
      const today = await todayOf(ctx);
      const firstInstallmentPeriod =
        input.firstInstallmentPeriod ??
        (periodMonthOf(today) > startMonth ? periodMonthOf(today) : startMonth);
      if (firstInstallmentPeriod < startMonth) {
        throw leaseFieldInvalid(
          "firstInstallmentPeriod",
          "El primer período no puede ser anterior al mes de inicio",
        );
      }

      const activated = await repository.activate(ctx, id, {
        userId: actor.userId,
        firstInstallmentPeriod,
        // --- GM6-04 ---
        adjustmentAnchor: options.adjustmentAnchor ?? row.startDate,
        // --- fin GM6-04 ---
      });
      if (!activated) throw contractOverlap();

      let depositTransactionId: string | null = null;
      if (input.deposit !== undefined) {
        const posted = await postDepositReceived(ctx, actor, row, input.deposit);
        depositTransactionId = posted.transactionId;
        await repository.setDepositStatus(ctx, id, "held");
      }
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.leaseActivated,
        userId: actor.userId,
        entity: "LeaseContract",
        entityId: id,
        after: {
          number: row.number,
          firstInstallmentPeriod,
          depositReceived: depositTransactionId !== null,
        },
      });
      return detailOf(ctx, id);
    },

    async terminate(ctx, actor, id, input) {
      const row = await requireLease(ctx, id, true);
      if (row.status !== "active") throw invalidLeaseTransition("not_active");
      if (input.terminatedOn < row.startDate) {
        throw leaseFieldInvalid(
          "terminatedOn",
          "La rescisión no puede ser anterior al inicio del contrato",
        );
      }
      const done = await repository.terminate(ctx, id, {
        terminatedOn: input.terminatedOn,
        reason: input.reason,
      });
      if (!done) throw contractOverlap();
      // Los ajustes abiertos de periodos posteriores a la rescision ya no tienen cuota que ajustar: se omiten en la misma transaccion.
      const skipped = await repository.skipOpenAdjustmentsAfter(ctx, id, input.terminatedOn);
      for (const adjustmentId of skipped) {
        await writeManagementAudit({
          action: MANAGEMENT_AUDIT_ACTIONS.adjustmentSkipped,
          userId: actor.userId,
          entity: "RentAdjustment",
          entityId: adjustmentId,
          after: { contractId: id, skipReason: "contract_ending", source: "contract_terminated" },
        });
      }
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.leaseTerminated,
        userId: actor.userId,
        entity: "LeaseContract",
        entityId: id,
        after: { number: row.number, terminatedOn: input.terminatedOn, reason: input.reason },
      });
      return detailOf(ctx, id);
    },

    async receiveDeposit(ctx, actor, id, input) {
      const row = await requireLease(ctx, id, true);
      if (row.depositStatus === "none") throw invalidLeaseTransition("no_deposit");
      if (row.depositStatus === "pending") {
        if (row.status !== "active") throw invalidLeaseTransition("not_active");
      }
      // `held` o `returned`: ya se recibio. Repetir la MISMA operacion es una repeticion (devuelve el asiento original);
      // con otra caja, otro dia u otro contenido, la clave del asiento da 409 `IDEMPOTENCY_CONFLICT`.
      const posted = await postDepositReceived(ctx, actor, row, input);
      if (row.depositStatus === "pending") {
        await repository.setDepositStatus(ctx, id, "held");
        await writeManagementAudit({
          action: MANAGEMENT_AUDIT_ACTIONS.leaseDepositReceived,
          userId: actor.userId,
          entity: "LeaseContract",
          entityId: id,
          after: {
            transactionId: posted.transactionId,
            cashAccountId: input.cashAccountId,
            amount: row.depositAmount,
            currency: row.currency,
          },
        });
      }
      return detailOf(ctx, id);
    },

    async returnDeposit(ctx, actor, id, input) {
      const row = await requireLease(ctx, id, true);
      if (row.depositStatus === "none") throw invalidLeaseTransition("no_deposit");
      if (row.depositStatus === "pending") throw invalidLeaseTransition("deposit_not_held");
      if (!depositReturnSplitMatches(row.depositAmount, input)) {
        throw leaseFieldInvalid(
          "toOwnersAmount",
          "Lo devuelto al inquilino y a los propietarios debe sumar el depósito",
        );
      }

      const cash = await requireThirdPartyCash(ctx, input.cashAccountId, row.currency);
      const cashAccountId = await cashLedgerAccount(ctx, cash);
      const depositAccountId = (
        await ledger.ensureAccount(ctx, { code: "2.3", currency: row.currency, contractId: id })
      ).accountId;
      const owners = await repository.listOwners(ctx, id);
      const shares = splitByShares(
        BigInt(input.toOwnersAmount),
        owners.map((o) => ({ id: o.personId, shareBp: o.shareBp })),
      ).filter((part) => part.amount > 0n);

      const currency = row.currency;
      const entries: LedgerEntryInput[] = [
        {
          accountId: depositAccountId,
          direction: "debit",
          amount: BigInt(row.depositAmount),
          currency,
        },
      ];
      if (input.toLesseeAmount > 0) {
        entries.push({
          accountId: cashAccountId,
          direction: "credit",
          amount: BigInt(input.toLesseeAmount),
          currency,
        });
      }
      for (const part of shares) {
        const ownerAccountId = (
          await ledger.ensureAccount(ctx, { code: "2.1", currency, personId: part.id })
        ).accountId;
        entries.push({
          accountId: ownerAccountId,
          direction: "credit",
          amount: part.amount,
          currency,
        });
      }

      if (row.depositStatus === "held") {
        // La caja debe tener los fondos de terceros que salen hacia el inquilino (409). Una repeticion no lo vuelve a pedir:
        // esos fondos ya salieron.
        if (input.toLesseeAmount > 0) {
          // Bloquea la moneda y lee el saldo en un solo paso: dos devoluciones concurrentes contra la misma caja se serializan.
          const funds = await ledger.readThirdPartyFunds(ctx, currency, cashAccountId);
          if (funds < input.toLesseeAmount) throw insufficientThirdPartyFunds();
        }
      }
      const posted = await ledger.postTransaction(
        ctx,
        {
          kind: "deposit_returned",
          occurredOn: input.returnedOn,
          source: { type: "lease_contract", id },
          idempotencyKey: ledgerIdempotencyKey.depositReturned(id),
          entries,
          createdBy: actor.userId,
        },
        { actorRole: actor.role },
      );
      if (row.depositStatus === "held") {
        await repository.setDepositStatus(ctx, id, "returned");
        await writeManagementAudit({
          action: MANAGEMENT_AUDIT_ACTIONS.leaseDepositReturned,
          userId: actor.userId,
          entity: "LeaseContract",
          entityId: id,
          after: {
            transactionId: posted.transactionId,
            cashAccountId: input.cashAccountId,
            toLesseeAmount: input.toLesseeAmount,
            toOwnersAmount: input.toOwnersAmount,
            currency,
          },
        });
      }
      return detailOf(ctx, id);
    },
  };
}
