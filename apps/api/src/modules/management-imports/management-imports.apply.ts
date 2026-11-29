import {
  CashAccountCreateSchema,
  IMPORT_ROW_DATA_SCHEMAS,
  LeaseContractCreateSchema,
  emptyImportSummary,
  ledgerIdempotencyKey,
  type ImportContractData,
  type ImportCreatedEntityType,
  type ImportOpeningCashData,
  type ImportOpeningDepositData,
  type ImportOpeningLesseeData,
  type ImportOpeningOwnerData,
  type ImportPersonData,
  type ImportPropertyData,
  type ImportSheet,
  type ImportStatus,
  type ImportSummary,
  type LedgerEntryInput,
  type ManagementCurrency,
} from "@smartprop/shared";
import type {
  ImportApplyRowRecord,
  ImportsRepository,
} from "../../db/repositories/management/imports.repository.js";
import type { LeasesRepository } from "../../db/repositories/management/leases.repository.js";
import type { PeopleRepository } from "../../db/repositories/management/people.repository.js";
import { databaseErrorInfo } from "../../shared/errorlog/db-error.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import { CodedError, notFound } from "../../shared/http/errors.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import type { CashService } from "../cash/cash.service.js";
import type { InstallmentsService } from "../installments/installments.service.js";
import type { LeasesService } from "../leases/leases.service.js";
import {
  LedgerInputError,
  LedgerUnbalancedError,
  IdempotencyConflictError,
} from "../ledger/ledger.errors.js";
import { ledgerCodeForCashAccount, type LedgerService } from "../ledger/ledger.service.js";
import { MANAGEMENT_AUDIT_ACTIONS, writeManagementAudit } from "../management/management.audit.js";
import { normalizePhoneE164 } from "../leads/leads.phone.js";
import { planOpeningEntries, type OpeningAccountRef } from "./management-imports.apply-plan.js";
import { ImportApplyError } from "./management-imports.errors.js";
import { personKey, propertyTypeKey } from "./management-imports.validate.js";

/**
 * Aplicacion de una importacion confirmada (L20-13 a L20-15; O-27, O-56, O-69 a O-75). Corre DENTRO de la transaccion del tenant que abre el
 * handler del worker (`SET LOCAL app.tenant_id`): TODO o NADA. Si algo falla, lanza y la transaccion hace rollback sin escrituras parciales;
 * el handler deja el trabajo `failed` con su codigo en una transaccion aparte.
 *
 * Usa los servicios y repositorios del dominio (personas, inmuebles y titulares, contratos, cuotas, cajas y el libro): nada de SQL paralelo
 * que salte sus reglas. Orden (el de las hojas): personas -> inmuebles con sus titulares -> contratos (creados y ACTIVADOS, con el ancla
 * del ultimo ajuste conocido) -> cuotas adeudadas (cada una EMITIDA con el asiento A; no tocan `3.1`) -> cajas -> asientos de apertura por
 * moneda contra `3.1` (saldos de propietarios `2.1`, depositos `2.3` y cajas) -> cobertura de terceros (INV-07) con el criterio unico.
 *
 * La fecha de apertura (y la de cada asiento A) es el dia local de la CONFIRMACION (O-71), no el de la ejecucion: un reintento del job otro
 * dia da el mismo resultado. Todas las claves de los asientos derivan de ids (`installment:<id>:issue`, `import:<job>:opening:<moneda>:<n>`),
 * asi un reintento no duplica nada; ademas el bloqueo `FOR UPDATE` de la fila del trabajo serializa dos ejecuciones.
 */

export interface ImportActorOnApply {
  userId: string;
  /** Rol con el que se firman las operaciones: la importacion es de `owner` o `admin`; el `agent` nunca entra. */
  role: "owner" | "admin";
}

export interface ImportApplierDeps {
  repository: ImportsRepository;
  people: Pick<PeopleRepository, "insertPerson" | "findPeopleByIds" | "replaceOwners">;
  leases: Pick<LeasesService, "create" | "activate">;
  leasesRepository: Pick<LeasesRepository, "setDepositStatus">;
  installments: Pick<InstallmentsService, "issueImported">;
  cash: Pick<CashService, "create">;
  ledger: Pick<LedgerService, "ensureAccount" | "postTransaction">;
  coverage: {
    raiseDeficit(
      ctx: TenancyContext,
      input: { currency: ManagementCurrency; at: Date },
    ): Promise<bigint>;
  };
  clock: Clock;
  /**
   * Si el tenant sigue pudiendo usar la gestion (suscripcion habilitada y feature `management`) AHORA, al aplicar: la confirmacion
   * pudo ser horas antes. Sin esto una importacion confirmada seguiria escribiendo en el libro de un tenant bloqueado.
   */
  access: { isManagementAllowed(ctx: TenancyContext): Promise<boolean> };
  /** Tope de espera del bloqueo de la fila del trabajo (ms). Por defecto `IMPORT_LOCK_TIMEOUT_MS`. */
  lockTimeoutMs?: number;
}

export interface ApplyOptions {
  /** Se cancela cuando el runner da por perdida la reserva del job: la aplicacion corta y la transaccion hace rollback. */
  signal?: AbortSignal;
}

export type ApplyOutcome =
  | { outcome: "applied"; applied: number; skipped: number; openingTransactions: number }
  /** El trabajo no esta para aplicar (ya terminado, o no existe): no se hace nada. */
  | { outcome: "noop"; status: ImportStatus | "missing" };

export interface ImportApplier {
  applyJob(ctx: TenancyContext, jobId: string, options?: ApplyOptions): Promise<ApplyOutcome>;
}

interface TypedRow<D> {
  row: ImportApplyRowRecord;
  data: D;
}

/**
 * Traduce un error de un servicio del dominio al codigo con que falla la importacion (deterministico: reintentar no cambia nada), o `null` si
 * es transitorio o desconocido (el job se reintenta y, en el ultimo intento, queda `INTERNAL_ERROR`). Nunca mira ni guarda un dato.
 */
export function classifyApplyError(error: unknown): ImportApplyError["failureCode"] | null {
  if (error instanceof ImportApplyError) return error.failureCode;
  if (error instanceof LedgerUnbalancedError) return "OPENING_UNBALANCED";
  if (error instanceof LedgerInputError) return "ROW_NOT_APPLICABLE";
  if (error instanceof CodedError) {
    if (error.code === "AMOUNT_LIMIT_EXCEEDED") return "AMOUNT_LIMIT_EXCEEDED";
    if (error instanceof IdempotencyConflictError) return "STATE_CHANGED";
    if (
      error.statusCode === 404 ||
      error.code === "PERSON_DUPLICATE" ||
      error.code === "CONTRACT_OVERLAP" ||
      error.code === "CONFLICT" ||
      error.code === "INVALID_TRANSITION"
    ) {
      return "STATE_CHANGED";
    }
    return error.statusCode >= 400 && error.statusCode < 500 ? "ROW_NOT_APPLICABLE" : null;
  }
  // Datos fuera de rango e integridad (clases SQLSTATE 22 y 23) son deterministicos; deadlocks y cortes (40xxx, 08xxx, 57xxx) se reintentan.
  const sqlState = databaseErrorInfo(error)?.sqlState;
  if (sqlState?.startsWith("22") || sqlState?.startsWith("23")) return "ROW_NOT_APPLICABLE";
  return null;
}

export function createImportApplier(deps: ImportApplierDeps): ImportApplier {
  const {
    repository,
    people,
    leases,
    leasesRepository,
    installments,
    cash,
    ledger,
    coverage,
    clock,
    access,
  } = deps;

  /** Corre `fn` y, si falla de una forma conocida, la rotula con la hoja y el numero de fila (solo para el log). */
  async function inRow<T>(row: ImportApplyRowRecord, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof ImportApplyError && error.where === undefined) {
        throw new ImportApplyError(
          error.failureCode,
          { sheet: row.sheet, rowNo: row.rowNo },
          { cause: error },
        );
      }
      const code = error instanceof ImportApplyError ? null : classifyApplyError(error);
      if (code !== null) {
        throw new ImportApplyError(code, { sheet: row.sheet, rowNo: row.rowNo }, { cause: error });
      }
      throw error;
    }
  }

  /** El dato normalizado de una fila `valid`, vuelto a validar contra su schema (viene de un jsonb: no se confia). */
  function dataOf<S extends ImportSheet, D>(row: ImportApplyRowRecord, sheet: S): D {
    const parsed = IMPORT_ROW_DATA_SCHEMAS[sheet].safeParse(row.data);
    if (!parsed.success) {
      throw new ImportApplyError("ROW_NOT_APPLICABLE", { sheet: row.sheet, rowNo: row.rowNo });
    }
    return parsed.data as D;
  }

  function typed<D>(rows: readonly ImportApplyRowRecord[], sheet: ImportSheet): TypedRow<D>[] {
    return rows
      .filter((r) => r.sheet === sheet)
      .map((row) => ({ row, data: dataOf<ImportSheet, D>(row, sheet) }));
  }

  return {
    async applyJob(ctx, jobId, options = {}) {
      const { signal } = options;
      /** Cada fila (y cada asiento de apertura) mira antes la cancelacion del runner: sin esto una aplicacion abandonada seguiria. */
      const guarded = <T>(row: ImportApplyRowRecord, fn: () => Promise<T>): Promise<T> => {
        signal?.throwIfAborted();
        return inRow(row, fn);
      };
      const job = await repository.lockJobForApply(ctx, jobId, deps.lockTimeoutMs);
      if (!job) return { outcome: "noop", status: "missing" };
      // Solo una importacion `confirmed` se aplica. Una ya terminada (reintento tras un commit) o en otro estado no se toca.
      if (job.status !== "confirmed") return { outcome: "noop", status: job.status };
      if (job.confirmedBy === null || job.confirmedAt === null) {
        throw new ImportApplyError("STATE_CHANGED");
      }
      // La gestion tiene que seguir disponible AHORA (suscripcion y feature): si se perdio, no se escribe nada y queda `failed`.
      if (!(await access.isManagementAllowed(ctx))) throw new ImportApplyError("STATE_CHANGED");
      const now = clock.now();
      if (!(await repository.markRunning(ctx, jobId, now))) {
        throw new ImportApplyError("STATE_CHANGED");
      }
      const timezone = await repository.findTimezone(ctx);
      if (timezone === null) throw notFound();
      // O-71: el dia de apertura es el dia local de la CONFIRMACION.
      const openingDay = localDay(job.confirmedAt, timezone);
      const actor: ImportActorOnApply = { userId: job.confirmedBy, role: "admin" };

      const allRows = await repository.readRowsForApply(ctx, jobId);
      if (!job.skipInvalidRows && allRows.some((r) => r.status === "error")) {
        throw new ImportApplyError("STATE_CHANGED");
      }
      const rows = allRows.filter((r) => r.status === "valid");
      const created = new Map<
        string,
        { type: ImportCreatedEntityType | null; id: string | null }
      >();
      const note = (
        row: ImportApplyRowRecord,
        type: ImportCreatedEntityType | null,
        id: string | null,
      ) => created.set(row.id, { type, id });

      // ---- personas ---------------------------------------------------------------------------------------------------
      const personIds = new Map<string, string>();
      for (const { row, data } of typed<ImportPersonData>(rows, "people")) {
        await guarded(row, async () => {
          let phoneE164: string | null = null;
          if (data.phone !== null) {
            phoneE164 = normalizePhoneE164(data.phone);
            if (phoneE164 === null) throw new ImportApplyError("ROW_NOT_APPLICABLE");
          }
          const result = await people.insertPerson(ctx, {
            kind: data.kind,
            name: data.name,
            roles: data.roles,
            documentType: data.documentType,
            documentNumber: data.documentNumber,
            emailNorm: data.email,
            phoneE164,
            address: data.address,
            cbu: data.cbu,
            cbuAlias: data.cbuAlias,
            contactId: null,
          });
          // Otra persona con ese documento aparecio despues de la vista previa.
          if ("duplicateOf" in result) throw new ImportApplyError("STATE_CHANGED");
          personIds.set(personKey(data.documentType, data.documentNumber), result.id);
          note(row, "person", result.id);
        });
      }

      // Personas que el archivo menciona sin crearlas: tienen que seguir existiendo y estar disponibles.
      const properties = typed<ImportPropertyData>(rows, "properties");
      const contracts = typed<ImportContractData>(rows, "contracts");
      const openingOwners = typed<ImportOpeningOwnerData>(rows, "opening_owner");
      const wanted = new Set<string>();
      for (const { data } of properties) {
        for (const o of data.owners) wanted.add(personKey(o.documentType, o.documentNumber));
      }
      for (const { data } of contracts) {
        wanted.add(personKey(data.lesseeDocumentType, data.lesseeDocumentNumber));
      }
      for (const { data } of openingOwners) {
        wanted.add(personKey(data.ownerDocumentType, data.ownerDocumentNumber));
      }
      const missing = [...wanted].filter((key) => !personIds.has(key));
      if (missing.length > 0) {
        const found = await repository.findPeopleByDocuments(
          ctx,
          missing.map((key) => {
            const at = key.indexOf(":");
            return { documentType: key.slice(0, at), documentNumber: key.slice(at + 1) };
          }),
        );
        for (const person of found) {
          if (person.usable) {
            personIds.set(personKey(person.documentType, person.documentNumber), person.id);
          }
        }
        if (missing.some((key) => !personIds.has(key))) throw new ImportApplyError("STATE_CHANGED");
      }
      const personOf = (type: string, number: string): string => {
        const id = personIds.get(personKey(type, number));
        if (id === undefined) throw new ImportApplyError("STATE_CHANGED");
        return id;
      };

      // ---- inmuebles minimos con sus propietarios --------------------------------------------------------------------
      const propertyIds = new Map<string, string>();
      if (properties.length > 0) {
        const types = new Map<string, string>();
        for (const type of await repository.listPropertyTypes(ctx)) {
          for (const key of [type.slug, type.name, type.id]) {
            const normalized = propertyTypeKey(key);
            if (!types.has(normalized)) types.set(normalized, type.id);
          }
        }
        const owners = await people.findPeopleByIds(ctx, [...new Set(personIds.values())]);
        const usable = new Set(
          owners.filter((p) => p.archivedAt === null && p.anonymizedAt === null).map((p) => p.id),
        );
        for (const { row, data } of properties) {
          await guarded(row, async () => {
            const propertyTypeId = types.get(propertyTypeKey(data.propertyType));
            if (propertyTypeId === undefined) throw new ImportApplyError("STATE_CHANGED");
            const ownerShares = data.owners.map((o) => ({
              personId: personOf(o.documentType, o.documentNumber),
              shareBp: o.shareBp,
            }));
            if (ownerShares.some((o) => !usable.has(o.personId))) {
              throw new ImportApplyError("STATE_CHANGED");
            }
            const propertyId = await repository.insertMinimalProperty(ctx, {
              propertyTypeId,
              address: data.address,
            });
            await people.replaceOwners(ctx, propertyId, ownerShares);
            propertyIds.set(data.ref, propertyId);
            note(row, "property", propertyId);
          });
        }
        // `replaceOwners` valida los titulares en el acto con `SET CONSTRAINTS ALL IMMEDIATE`: se vuelve a diferir hasta el commit.
        await repository.deferConstraints(ctx);
      }

      // ---- contratos activos ------------------------------------------------------------------------------------------
      const contractIds = new Map<
        string,
        { id: string; currency: ManagementCurrency; depositAmount: number }
      >();
      for (const { row, data } of contracts) {
        await guarded(row, async () => {
          const propertyId = propertyIds.get(data.propertyRef);
          if (propertyId === undefined) throw new ImportApplyError("ROW_NOT_APPLICABLE");
          const input = LeaseContractCreateSchema.safeParse({
            propertyId,
            lesseeId: personOf(data.lesseeDocumentType, data.lesseeDocumentNumber),
            regime: data.regime,
            startDate: data.startDate,
            endDate: data.endDate,
            currency: data.currency,
            baseRentAmount: data.baseRentAmount,
            indexType: data.indexType,
            adjustEveryMonths: data.adjustEveryMonths,
            dueDay: data.dueDay,
            lateFeeDailyBp: data.lateFeeDailyBp,
            ...(data.lateFeeDestination !== null
              ? { lateFeeDestination: data.lateFeeDestination }
              : {}),
            adminFeeBp: data.adminFeeBp,
            adminFeeBase: data.adminFeeBase,
            depositAmount: data.depositAmount,
          });
          if (!input.success) throw new ImportApplyError("ROW_NOT_APPLICABLE");
          // Los titulares al firmar se copian del inmueble recien creado (O-27); el contrato nace borrador y se activa en el acto.
          const draft = await leases.create(ctx, actor, input.data);
          await leases.activate(
            ctx,
            actor,
            draft.id,
            data.firstInstallmentPeriod !== null
              ? { firstInstallmentPeriod: data.firstInstallmentPeriod }
              : {},
            data.lastAdjustmentOn !== null ? { adjustmentAnchor: data.lastAdjustmentOn } : {},
          );
          contractIds.set(data.ref, {
            id: draft.id,
            currency: data.currency,
            depositAmount: data.depositAmount,
          });
          note(row, "lease_contract", draft.id);
        });
      }
      const contractOf = (row: ImportApplyRowRecord, ref: string) => {
        const found = contractIds.get(ref);
        if (found === undefined) {
          throw new ImportApplyError("ROW_NOT_APPLICABLE", { sheet: row.sheet, rowNo: row.rowNo });
        }
        return found;
      };

      // ---- cuotas adeudadas: nacen emitidas con el asiento A (O-70), sin tocar 3.1 ---------------------------------
      const lesseeRows = typed<ImportOpeningLesseeData>(rows, "opening_lessee");
      for (const { row, data } of lesseeRows) {
        await guarded(row, async () => {
          const contract = contractOf(row, data.contractRef);
          const issued = await installments.issueImported(ctx, actor, {
            contractId: contract.id,
            periodMonth: data.periodMonth,
            dueDate: data.dueDate,
            amount: data.amount,
            today: openingDay,
          });
          note(row, "installment", issued.installmentId);
        });
      }

      // ---- cajas y bancos ------------------------------------------------------------------------------------------------
      const cashRows = typed<ImportOpeningCashData>(rows, "opening_cash");
      const cashAccounts: Array<{
        currency: ManagementCurrency;
        custody: ImportOpeningCashData["custody"];
        ledgerCode: "1.1" | "1.2" | "1.3";
        cashAccountId: string;
        amount: number;
      }> = [];
      for (const { row, data } of cashRows) {
        await guarded(row, async () => {
          const input = CashAccountCreateSchema.safeParse({
            name: data.name,
            kind: data.kind,
            custody: data.custody,
            currency: data.currency,
            ...(data.bankName !== null ? { bankName: data.bankName } : {}),
            ...(data.accountLast4 !== null ? { accountLast4: data.accountLast4 } : {}),
          });
          if (!input.success) throw new ImportApplyError("ROW_NOT_APPLICABLE");
          const account = await cash.create(ctx, { userId: actor.userId }, input.data);
          const ledgerCode = ledgerCodeForCashAccount(data.kind, data.custody);
          if (ledgerCode !== "1.1" && ledgerCode !== "1.2" && ledgerCode !== "1.3") {
            throw new ImportApplyError("ROW_NOT_APPLICABLE");
          }
          cashAccounts.push({
            currency: data.currency,
            custody: data.custody,
            ledgerCode,
            cashAccountId: account.id,
            amount: data.amount,
          });
          note(row, "cash_account", account.id);
        });
      }

      // ---- saldos de propietarios y depositos (no crean entidad: solo suman al asiento de apertura) -----------------
      const depositRows = typed<ImportOpeningDepositData>(rows, "opening_deposit");
      for (const { row } of [...openingOwners, ...depositRows]) note(row, null, null);
      const plans = planOpeningEntries({
        installments: lesseeRows.map(({ row, data }) => ({
          currency: contractOf(row, data.contractRef).currency,
          amount: data.amount,
        })),
        owners: openingOwners.map(({ data }) => ({
          currency: data.currency,
          personId: personOf(data.ownerDocumentType, data.ownerDocumentNumber),
          amount: data.amount,
        })),
        deposits: depositRows.map(({ row, data }) => {
          const contract = contractOf(row, data.contractRef);
          return { currency: contract.currency, contractId: contract.id, amount: data.amount };
        }),
        cash: cashAccounts,
      });

      // O-77: la apertura de cada moneda va en uno o mas asientos de hasta 100 movimientos, todos en esta misma transaccion (todo o nada).
      let openingTransactions = 0;
      for (const plan of plans) {
        for (const [index, lines] of plan.transactions.entries()) {
          signal?.throwIfAborted();
          const entries: LedgerEntryInput[] = [];
          for (const line of lines) {
            entries.push({
              accountId: await accountFor(ctx, line.account, plan.currency),
              direction: line.direction,
              amount: line.amount,
              currency: plan.currency,
            });
          }
          await ledger.postTransaction(ctx, {
            kind: "opening_balance",
            occurredOn: openingDay,
            source: { type: "import_job", id: jobId },
            idempotencyKey: ledgerIdempotencyKey.importOpening(jobId, plan.currency, index + 1),
            entries,
            createdBy: actor.userId,
          });
          openingTransactions += 1;
        }
      }
      // El deposito importado ya esta asentado (`2.3`): el contrato lo tiene retenido.
      for (const { row, data } of depositRows) {
        await leasesRepository.setDepositStatus(ctx, contractOf(row, data.contractRef).id, "held");
      }
      // INV-07: la cobertura de fondos de terceros queda coherente; si la apertura deja faltante, se levanta `coverage_deficit` con el
      // criterio unico (O-75), como la reversa y el gasto reconocido. Sin faltante no escribe nada.
      for (const plan of plans) {
        if (plan.lines.length > 0)
          await coverage.raiseDeficit(ctx, { currency: plan.currency, at: now });
      }

      // ---- cierre: filas aplicadas u omitidas, conteos y estado --------------------------------------------------------
      const appliedItems = rows.map((row) => ({
        id: row.id,
        entityType: created.get(row.id)?.type ?? null,
        entityId: created.get(row.id)?.id ?? null,
      }));
      if ((await repository.markRowsApplied(ctx, jobId, appliedItems, now)) !== rows.length) {
        throw new ImportApplyError("STATE_CHANGED");
      }
      const skipped = await repository.markErrorRowsSkipped(ctx, jobId, now);
      const summary = finalSummary(job.summary, allRows);
      if (!(await repository.markCompleted(ctx, jobId, { summary, now }))) {
        throw new ImportApplyError("STATE_CHANGED");
      }
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.importCompleted,
        userId: actor.userId,
        entity: "ImportJob",
        entityId: jobId,
        before: { status: "confirmed" },
        after: {
          status: "completed",
          applied: rows.length,
          skipped,
          openingTransactions,
          sheets: Object.fromEntries(
            Object.entries(summary.sheets).map(([sheet, c]) => [
              sheet,
              { applied: c.applied, skipped: c.skipped },
            ]),
          ),
        },
      });
      return { outcome: "applied", applied: rows.length, skipped, openingTransactions };
    },
  };

  /** La cuenta del libro de un movimiento de apertura (la crea si no existe: `ensureAccount` es idempotente). */
  async function accountFor(
    ctx: TenancyContext,
    ref: OpeningAccountRef,
    currency: ManagementCurrency,
  ): Promise<string> {
    switch (ref.code) {
      case "2.1":
        return (await ledger.ensureAccount(ctx, { code: "2.1", currency, personId: ref.personId }))
          .accountId;
      case "2.3":
        return (
          await ledger.ensureAccount(ctx, { code: "2.3", currency, contractId: ref.contractId })
        ).accountId;
      case "3.1":
        return (await ledger.ensureAccount(ctx, { code: "3.1", currency })).accountId;
      default:
        return (
          await ledger.ensureAccount(ctx, {
            code: ref.code,
            currency,
            cashAccountId: ref.cashAccountId,
          })
        ).accountId;
    }
  }
}

/** Conteos por hoja al terminar: las `valid` pasan a `applied` y las `error` a `skipped`. Solo conteos. */
function finalSummary(base: ImportSummary, rows: readonly ImportApplyRowRecord[]): ImportSummary {
  const summary = emptyImportSummary();
  for (const sheet of Object.keys(summary.sheets) as ImportSheet[]) {
    summary.sheets[sheet].total = base.sheets[sheet].total;
  }
  for (const row of rows) {
    const counts = summary.sheets[row.sheet];
    if (row.status === "valid") counts.applied += 1;
    else if (row.status === "error") counts.skipped += 1;
  }
  return summary;
}
