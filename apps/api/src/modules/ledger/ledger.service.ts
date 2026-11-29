import { CodedError } from "../../shared/http/errors.js";
import {
  checkLedgerEntries,
  classifyOccurredOn,
  entryEffectOnBalance,
  LEDGER_ACCOUNT_META,
  LEDGER_V1_ACCOUNT_CODES,
  localDaysBetween,
  MAX_MANAGEMENT_AMOUNT_BIGINT,
  PostTransactionInputSchema,
  trialBalanceColumns,
  type AccountStatementDto,
  type AccountStatementLineDto,
  type AccountStatementSectionDto,
  type CashAccountKind,
  type CashCustody,
  type LedgerAccountCode,
  type LedgerAccountDto,
  type LedgerBalanceDto,
  type LedgerLineListDto,
  type LedgerMovementsQuery,
  type LedgerTransactionDto,
  type LedgerTransactionListDto,
  type LedgerTransactionListQuery,
  type ManagementCurrency,
  type PostTransactionInput,
  type PostTransactionResult,
  type ReversalReasonCode,
  type TrialBalanceCurrencyDto,
  type TrialBalanceDto,
  type UserRole,
} from "@smartprop/shared";
import type {
  AccountTotalsRow,
  LedgerAccountRow,
  LedgerLineRow,
  LedgerRepository,
  LedgerTransactionRow,
} from "../../db/repositories/management/ledger.repository.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import { databaseErrorInfo } from "../../shared/errorlog/db-error.js";
import { notFound } from "../../shared/http/errors.js";
import { TenancyError, type TenancyContext } from "../../shared/tenancy/index.js";
import { writeAudit } from "../auth/audit.js";
import {
  accountInactive,
  alreadyReversed,
  amountLimitExceeded,
  backdateNotAllowed,
  currencyMismatch,
  IdempotencyConflictError,
  LedgerInputError,
  LedgerUnbalancedError,
  reversalNotAllowed,
} from "./ledger.errors.js";
import {
  invertEntries,
  sameContent,
  type ContentShape,
  type EntryShape,
} from "./ledger.content.js";
import {
  toAccountDto,
  toDtoAmount,
  toLineDto,
  toTransactionDto,
  type SubjectLabels,
} from "./ledger.mapper.js";

/** Accion de `AuditLog` cuando el `owner` registra un asiento mas viejo que 62 dias (D48 O-15). Solo IDs y fechas. */
export const LEDGER_BACKDATED_AUDIT_ACTION = "management.ledger.backdated";

/**
 * Resuelve el texto de las sub-cuentas de persona y de contrato («García», «Contrato 12»). Se arma al LEER, uniendo `Person` y
 * `LeaseContract` bajo RLS; esas tablas nacen en GM2 y las conecta esa tarea. Sin resolutor, solo se nombran las cajas.
 */
export type SubjectLabelResolver = (
  ctx: TenancyContext,
  accounts: readonly LedgerAccountRow[],
) => Promise<SubjectLabels>;

export interface LedgerServiceDeps {
  repository: LedgerRepository;
  clock: Clock;
  /** Texto de las sub-cuentas de persona y contrato (GM2). Opcional. */
  subjectLabels?: SubjectLabelResolver;
}

export interface PostTransactionOptions {
  /**
   * Rol de quien origina el asiento (de la sesion; nunca del body). Solo el `owner` puede fechar mas de 62 dias hacia atras
   * (y queda en `AuditLog`). Un job no lleva rol: nunca fecha asi.
   */
  actorRole?: UserRole | undefined;
}

export interface EnsureAccountInput {
  code: LedgerAccountCode;
  currency: ManagementCurrency;
  personId?: string | undefined;
  contractId?: string | undefined;
  cashAccountId?: string | undefined;
}

export interface ReverseTransactionInput {
  transactionId: string;
  reasonCode: ReversalReasonCode;
  createdBy: string | null;
  /**
   * Clave del asiento de la reversa. Reintentar la misma devuelve la reversa existente (L22-14). Por defecto
   * `ledger:<transactionId>:reversal`; los modulos de negocio pasan la suya (`lease_payment:<id>:reversal`).
   */
  idempotencyKey?: string | undefined;
  /** Dia de la reversa; por defecto, hoy en el `Tenant.timezone`. */
  occurredOn?: string | undefined;
}

export interface StatementRange {
  from?: string | undefined;
  to?: string | undefined;
}

/** Codigo de cuenta del plan que corresponde a una caja (modelo-datos §8.3.1): `1.1` efectivo, `1.2` banco de terceros, `1.3` banco propio. */
export function ledgerCodeForCashAccount(
  kind: CashAccountKind,
  custody: CashCustody,
): LedgerAccountCode | null {
  if (kind === "cash") return "1.1";
  return custody === "third_party" ? "1.2" : "1.3";
}

/**
 * Tope del volumen acumulado de debitos (sin reversas) por moneda y tenant: la mitad de `MAX_MANAGEMENT_AMOUNT` (4.500.000.000.000.000
 * unidades minimas). Con las reversas (a lo sumo el mismo volumen) el total nunca pasa de `MAX_MANAGEMENT_AMOUNT`, que cabe en un
 * entero seguro de JavaScript.
 */
export const LEDGER_VOLUME_LIMIT = MAX_MANAGEMENT_AMOUNT_BIGINT / 2n;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const V1_CODES: ReadonlySet<string> = new Set(LEDGER_V1_ACCOUNT_CODES);
const CURRENCY_ORDER: readonly ManagementCurrency[] = ["ARS", "USD"];

/** El contexto del libro es siempre el de UN tenant, con su transaccion ya abierta por el llamador. */
function tenantContext(ctx: TenancyContext): TenancyContext {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("El libro solo se usa desde el contexto de un tenant");
  }
  return ctx;
}

/**
 * Lo que se sabe MIENTRAS DURA UNA TRANSACCION de base de datos (la del request o la del job): una importacion o un job que asienta
 * miles de movimientos en una sola transaccion no repite, por cada asiento, la zona horaria, la busqueda de la misma sub-cuenta ni la
 * suma de TODO el libro (O(n) por asiento: 1,7 ms con 2.000 asientos y 6,8 ms con 10.000). Vive en una `WeakMap` por la transaccion y
 * NO por la instancia del servicio: dos instancias que comparten una transaccion comparten lo que saben. Al confirmar o revertir se
 * descarta con ella y nunca cruza transacciones.
 *  - `volume`: debitos acumulados de la moneda (los asientos que no son reversa). Valido porque `lockCurrency` se toma ANTES de leerlo
 *    y dura hasta el fin de la transaccion: nadie mas puede asentar en esa moneda entre dos asientos de esta transaccion, y todo
 *    asiento de esta transaccion pasa por `postTransaction`, que suma lo suyo al terminar.
 *  - `accounts`: las sub-cuentas nunca se borran ni cambian de identidad; solo las de persona, contrato o plan (las de caja
 *    revalidan la caja en cada llamada).
 * Supone que no hay `ROLLBACK TO SAVEPOINT` entre asientos de una misma transaccion: un rollback parcial liberaria el advisory lock y
 * dejaria aca datos revertidos. Hoy ningun savepoint (personas, ajustes) llama al libro; quien asiente dentro de uno debe descartar
 * la entrada de esta transaccion al volver al savepoint (revision GM6-11).
 */
interface TransactionMemo {
  timezone?: string;
  volume: Map<ManagementCurrency, bigint>;
  accounts: Map<string, string>;
}
const transactionMemos = new WeakMap<object, TransactionMemo>();
function memoOf(ctx: TenancyContext): TransactionMemo {
  const key: unknown = ctx.transaction;
  const fresh = (): TransactionMemo => ({ volume: new Map(), accounts: new Map() });
  if (typeof key !== "object" || key === null) return fresh();
  let memo = transactionMemos.get(key);
  if (!memo) {
    memo = fresh();
    transactionMemos.set(key, memo);
  }
  return memo;
}

function entriesOf(
  rows: readonly {
    accountId: string;
    direction: "debit" | "credit";
    amount: string;
    currency: ManagementCurrency;
  }[],
): EntryShape[] {
  return rows.map((row) => ({
    accountId: row.accountId,
    direction: row.direction,
    amount: BigInt(row.amount),
    currency: row.currency,
  }));
}

function pageOf<T>(items: T[], total: number, page: number, pageSize: number) {
  return { items, page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
}

/**
 * Servicio del libro (D47, D48). Es el UNICO camino hacia `LedgerTransaction` y `LedgerEntry`: ningun otro modulo inserta
 * movimientos ni toca saldos. NUNCA abre una transaccion de base de datos: corre dentro de la del llamador (la del request o la
 * del job, ya con `SET LOCAL app.tenant_id`), de modo que la operacion de negocio, su asiento, el `AuditLog` y el `OutboxJob`
 * se confirman juntos o ninguno. El tenant sale del contexto; nada del body. Un recurso de otro tenant no se ve (RLS +
 * `tenantId` explicito): responde 404. El reloj se inyecta (`Clock`); «hoy» es el dia local del `Tenant.timezone`.
 */
export function createLedgerService({ repository, clock, subjectLabels }: LedgerServiceDeps) {
  async function todayOf(ctx: TenancyContext): Promise<string> {
    const memo = memoOf(ctx);
    if (memo.timezone === undefined) {
      const timezone = await repository.findTimezone(ctx);
      if (!timezone) throw notFound();
      memo.timezone = timezone;
    }
    return localDay(clock.now(), memo.timezone);
  }

  async function labelsFor(
    ctx: TenancyContext,
    accounts: readonly LedgerAccountRow[],
  ): Promise<SubjectLabels> {
    const labels = new Map<string, string>();
    const cashIds = [
      ...new Set(accounts.flatMap((a) => (a.cashAccountId ? [a.cashAccountId] : []))),
    ];
    const cashNames = await repository.findCashAccountNames(ctx, cashIds);
    for (const account of accounts) {
      const name = account.cashAccountId ? cashNames.get(account.cashAccountId) : undefined;
      if (name) labels.set(account.id, name);
    }
    if (subjectLabels) {
      for (const [id, label] of await subjectLabels(ctx, accounts)) labels.set(id, label);
    }
    return labels;
  }

  async function accountDtos(
    ctx: TenancyContext,
    rows: readonly LedgerAccountRow[],
  ): Promise<Map<string, LedgerAccountDto>> {
    const labels = await labelsFor(ctx, rows);
    return new Map(rows.map((row) => [row.id, toAccountDto(row, labels)]));
  }

  /** Encabezados + movimientos + cuentas -> DTOs de asiento (en el orden de `rows`). */
  async function transactionDtos(
    ctx: TenancyContext,
    rows: Awaited<ReturnType<LedgerRepository["listTransactions"]>>["rows"],
  ): Promise<LedgerTransactionDto[]> {
    const ids = rows.map((row) => row.id);
    const [entries, reversals] = await Promise.all([
      repository.findEntries(ctx, ids),
      repository.findReversalIds(ctx, ids),
    ]);
    const accounts = await accountDtos(
      ctx,
      await repository.findAccountsByIds(ctx, [...new Set(entries.map((e) => e.accountId))]),
    );
    return rows.map((row) =>
      toTransactionDto({
        row,
        entries: entries.filter((entry) => entry.transactionId === row.id),
        accounts,
        reversedByTransactionId: reversals.get(row.id) ?? null,
      }),
    );
  }

  /** Asiento ya registrado con esa clave: mismo contenido -> repeticion; otro contenido -> 409. */
  async function replayOrConflict(
    ctx: TenancyContext,
    row: LedgerTransactionRow,
    requested: ContentShape,
  ): Promise<PostTransactionResult> {
    const stored = entriesOf(await repository.findEntries(ctx, [row.id]));
    const existing: ContentShape = {
      kind: row.kind,
      sourceType: row.sourceType,
      sourceId: row.sourceId,
      reversesTransactionId: row.reversesTransactionId,
      reasonCode: row.reasonCode,
      entries: stored,
    };
    if (!sameContent(existing, requested)) throw new IdempotencyConflictError();
    return { transactionId: row.id, replayed: true };
  }

  /**
   * Reglas de una reversa que escribe el llamador directamente: la original existe en este tenant (404 si no), no es ella misma
   * una reversa y no tiene ya la suya; y los movimientos son EXACTAMENTE los de la original con el lado invertido (INV-03).
   */
  async function assertValidReversal(
    ctx: TenancyContext,
    input: PostTransactionInput,
    requested: readonly EntryShape[],
  ): Promise<void> {
    const original = await repository.findTransactionById(ctx, input.reversesTransactionId ?? "");
    if (!original) throw notFound();
    if (original.kind === "reversal") throw reversalNotAllowed();
    if (input.occurredOn < original.occurredOn) throw backdateNotAllowed("before_original");
    if (await repository.findReversalOf(ctx, original.id)) throw alreadyReversed();
    const expected = invertEntries(entriesOf(await repository.findEntries(ctx, [original.id])));
    const asContent = (entries: readonly EntryShape[]): ContentShape => ({
      kind: "reversal",
      sourceType: original.sourceType,
      sourceId: original.sourceId,
      reversesTransactionId: original.id,
      reasonCode: input.reasonCode ?? null,
      entries,
    });
    if (
      input.source.type !== original.sourceType ||
      input.source.id !== original.sourceId ||
      !sameContent(asContent(expected), asContent(requested))
    ) {
      throw new LedgerInputError(
        "la reversa no invierte exactamente los movimientos de la original",
      );
    }
  }

  const service = {
    /**
     * El unico camino hacia el libro. Valida ANTES de insertar (movimientos balanceados por moneda, cuentas del tenant con la
     * moneda del movimiento, fecha), es idempotente por clave y corre en la transaccion del llamador.
     *  - misma clave y mismo contenido -> `{ replayed: true }` con el asiento existente (sin fecha ni cuentas que revalidar);
     *  - misma clave y otro contenido -> `IdempotencyConflictError` (409);
     *  - dos llamadas en paralelo con la misma clave -> un solo asiento (la perdedora espera y devuelve `replayed`).
     * La base lo vuelve a verificar al confirmar (trigger diferido, §8.6): servicio y base nunca discrepan.
     */
    async postTransaction(
      rawCtx: TenancyContext,
      input: PostTransactionInput,
      options: PostTransactionOptions = {},
    ): Promise<PostTransactionResult> {
      const ctx = tenantContext(rawCtx);

      const issues = checkLedgerEntries(input.entries);
      if (issues.length > 0) {
        throw new LedgerUnbalancedError(
          issues.map((issue) =>
            "currency" in issue ? `${issue.code}:${issue.currency}` : issue.code,
          ),
        );
      }
      const parsed = PostTransactionInputSchema.safeParse(input);
      if (!parsed.success) {
        throw new LedgerInputError(
          parsed.error.issues.map((issue) => issue.path.join(".") || "(raiz)").join(", "),
        );
      }
      const post = parsed.data;
      const requested: ContentShape = {
        kind: post.kind,
        sourceType: post.source.type,
        sourceId: post.source.id,
        reversesTransactionId: post.reversesTransactionId ?? null,
        reasonCode: post.reasonCode ?? null,
        entries: post.entries,
      };

      // 1. Idempotencia: una clave ya usada se resuelve ANTES de revalidar fecha o cuentas.
      const existing = await repository.findTransactionByKey(ctx, post.idempotencyKey);
      if (existing) return replayOrConflict(ctx, existing, requested);

      // 2. Fecha (D48 O-15): nunca futura; mas de 62 dias atras solo el `owner`.
      const today = await todayOf(ctx);
      const dateCheck = classifyOccurredOn(post.occurredOn, today);
      if (dateCheck === "future") throw backdateNotAllowed("future");
      if (dateCheck === "too_old" && options.actorRole !== "owner") {
        throw backdateNotAllowed("too_old");
      }

      // 3. Cuentas: del tenant (404 si no se ven) y con la moneda de cada movimiento. Una cuenta o una caja inactiva solo se
      //    mueve con una reversa (revierte algo ya asentado); cualquier otro asiento es 422.
      const accountIds = [...new Set(post.entries.map((entry) => entry.accountId))];
      const accounts = new Map(
        (await repository.findAccountsByIds(ctx, accountIds)).map((row) => [row.id, row]),
      );
      for (const entry of post.entries) {
        const account = accounts.get(entry.accountId);
        if (!account) throw notFound();
        if (account.currency !== entry.currency) throw currencyMismatch();
      }
      if (post.kind !== "reversal") {
        const cashIds = [...accounts.values()].flatMap((a) =>
          a.cashAccountId ? [a.cashAccountId] : [],
        );
        const inactiveCash = await repository.findInactiveCashAccountIds(ctx, cashIds);
        for (const account of accounts.values()) {
          if (
            !account.isActive ||
            (account.cashAccountId && inactiveCash.has(account.cashAccountId))
          ) {
            throw accountInactive();
          }
        }
      }

      // 4. Reversa: la original existe, no es reversa, no esta revertida, no es anterior a ella y se invierte exactamente.
      //    Carrera con la MISMA clave: si otra transaccion confirmo la reversa con esta clave entre el paso 1 y este, la
      //    validacion la ve como "ya revertida"; se resuelve como repeticion (o 409 si el contenido difiere), no como error.
      if (post.kind === "reversal") {
        try {
          await assertValidReversal(ctx, post, post.entries);
        } catch (error) {
          if (error instanceof CodedError && error.code === "ALREADY_REVERSED") {
            const winner = await repository.findTransactionByKey(ctx, post.idempotencyKey);
            if (winner) return replayOrConflict(ctx, winner, requested);
          }
          throw error;
        }
      }

      // 5. Tope acumulado (revision de seguridad de GM1). El volumen de debitos de los asientos que NO son reversa, por moneda
      //    y tenant (= el de creditos, INV-01), no pasa de `LEDGER_VOLUME_LIMIT` (la mitad del tope de la gestion). Cada reversa
      //    espeja exactamente a UNA original (INV-03, la base lo exige), asi que sumar las reversas duplica el volumen como
      //    mucho: todo saldo, total o balance de comprobacion queda <= `MAX_MANAGEMENT_AMOUNT` < `Number.MAX_SAFE_INTEGER`, y
      //    las lecturas nunca dan un 500 permanente. Las reversas NO cuentan contra el tope: corregir nunca se bloquea. El
      //    bloqueo por moneda serializa los asientos concurrentes (el chequeo y la escritura ven el mismo volumen). Las monedas
      //    se bloquean siempre en el mismo orden (alfabetico): dos asientos con ARS y USD en orden opuesto no se interbloquean.
      const memo = memoOf(ctx);
      const incomingVolume = new Map<ManagementCurrency, bigint>();
      if (post.kind !== "reversal") {
        const currencies = [...new Set(post.entries.map((entry) => entry.currency))].sort();
        for (const currency of currencies) {
          const incoming = post.entries
            .filter((entry) => entry.currency === currency && entry.direction === "debit")
            .reduce((sum, entry) => sum + entry.amount, 0n);
          let current = memo.volume.get(currency);
          if (current === undefined) {
            await repository.lockCurrency(ctx, currency);
            current = BigInt(await repository.debitVolume(ctx, currency));
            memo.volume.set(currency, current);
          }
          if (current + incoming > LEDGER_VOLUME_LIMIT) throw amountLimitExceeded();
          incomingVolume.set(currency, incoming);
        }
      }

      // 6. Escritura. `null` = otra transaccion registro la misma clave mientras tanto: se resuelve como repeticion.
      let transactionId: string | null;
      try {
        transactionId = await repository.insertTransaction(ctx, {
          kind: post.kind,
          occurredOn: post.occurredOn,
          sourceType: post.source.type,
          sourceId: post.source.id,
          idempotencyKey: post.idempotencyKey,
          reversesTransactionId: post.reversesTransactionId ?? null,
          reasonCode: post.reasonCode ?? null,
          createdBy: post.createdBy,
        });
      } catch (error) {
        // Dos reversas de la misma transaccion con claves distintas: gana una; la otra viola el unico parcial.
        if (databaseErrorInfo(error)?.constraint === "LedgerTransaction_reverses_key") {
          throw alreadyReversed();
        }
        throw error;
      }
      if (transactionId === null) {
        // Choque con la misma clave (repeticion o 409) o, sin la clave, con la reversa que otra transaccion ya confirmo.
        const winner = await repository.findTransactionByKey(ctx, post.idempotencyKey);
        if (winner) return replayOrConflict(ctx, winner, requested);
        if (post.kind === "reversal") throw alreadyReversed();
        throw new LedgerInputError("la clave en conflicto no se encuentra");
      }
      await repository.insertEntries(ctx, transactionId, post.entries);
      for (const [currency, incoming] of incomingVolume) {
        memo.volume.set(currency, (memo.volume.get(currency) ?? 0n) + incoming);
      }

      if (dateCheck === "too_old") {
        await writeAudit({
          userId: post.createdBy,
          entity: "LedgerTransaction",
          entityId: transactionId,
          action: LEDGER_BACKDATED_AUDIT_ACTION,
          after: {
            occurredOn: post.occurredOn,
            daysBack: localDaysBetween(post.occurredOn, today),
          },
        });
      }
      return { transactionId, replayed: false };
    },

    /**
     * Crea o devuelve la sub-cuenta del plan (idempotente por el indice unico `NULLS NOT DISTINCT`, tambien con dos llamadas en
     * paralelo). Solo codigos de la v1; la sub-cuenta exigida por el codigo (persona, contrato o caja) y ninguna otra. Una
     * cuenta de caja debe ser la de su clase y custodia, y de la moneda de la caja.
     */
    async ensureAccount(
      rawCtx: TenancyContext,
      input: EnsureAccountInput,
    ): Promise<{ accountId: string; created: boolean }> {
      const ctx = tenantContext(rawCtx);
      if (!V1_CODES.has(input.code)) {
        throw new LedgerInputError(`el codigo ${input.code} no se usa en la v1`);
      }
      const meta = LEDGER_ACCOUNT_META[input.code];
      const personId = input.personId ?? null;
      const contractId = input.contractId ?? null;
      const cashAccountId = input.cashAccountId ?? null;
      const provided = { person: personId, contract: contractId, cash: cashAccountId };
      for (const [scope, value] of Object.entries(provided)) {
        const required = scope === meta.scope;
        if (required && value === null) {
          throw new LedgerInputError(`la cuenta ${input.code} exige ${scope}`);
        }
        if (!required && value !== null) {
          throw new LedgerInputError(`la cuenta ${input.code} no admite ${scope}`);
        }
        if (value !== null && !UUID.test(value))
          throw new LedgerInputError(`${scope} no es un UUID`);
      }

      if (cashAccountId !== null) {
        const cash = await repository.findCashAccount(ctx, cashAccountId);
        if (!cash) throw notFound();
        if (cash.currency !== input.currency) throw currencyMismatch();
        // Una caja inactiva no suma sub-cuentas nuevas; las que ya tiene se devuelven (una reversa las necesita).
        if (
          !cash.isActive &&
          !(await repository.findAccount(ctx, {
            code: input.code,
            currency: input.currency,
            personId,
            contractId,
            cashAccountId,
          }))
        ) {
          throw accountInactive();
        }
        if (ledgerCodeForCashAccount(cash.kind, cash.custody) !== input.code) {
          throw new LedgerInputError(
            "el codigo de la cuenta no corresponde a la clase y la custodia de la caja",
          );
        }
      }

      const key = {
        code: input.code,
        currency: input.currency,
        personId,
        contractId,
        cashAccountId,
      };
      const memo = memoOf(ctx);
      const memoKey =
        cashAccountId === null
          ? `${input.code}|${input.currency}|${personId ?? ""}|${contractId ?? ""}`
          : null;
      const known = memoKey === null ? undefined : memo.accounts.get(memoKey);
      if (known !== undefined) return { accountId: known, created: false };
      const remember = (accountId: string): void => {
        if (memoKey !== null) memo.accounts.set(memoKey, accountId);
      };
      const found = await repository.findAccount(ctx, key);
      if (found) {
        remember(found.id);
        return { accountId: found.id, created: false };
      }
      const createdId = await repository.insertAccount(ctx, {
        ...key,
        type: meta.type,
        normalBalance: meta.type === "asset" || meta.type === "expense" ? "debit" : "credit",
      });
      if (createdId) {
        remember(createdId);
        return { accountId: createdId, created: true };
      }
      // Otra transaccion la creo a la vez: la insercion esperó su commit y no hizo nada; ahora se ve.
      const winner = await repository.findAccount(ctx, key);
      if (!winner) throw new LedgerInputError("la cuenta en conflicto no se encuentra");
      remember(winner.id);
      return { accountId: winner.id, created: false };
    },

    /**
     * Revierte una transaccion (L22): inserta una `reversal` con los mismos movimientos al reves y `reversesTransactionId`
     * apuntando a la original; la original no se toca. 404 si no existe o es de otro tenant; `ALREADY_REVERSED` si ya tiene
     * reversa; `REVERSAL_NOT_ALLOWED` si es ella misma una reversa. Reintentar con la misma clave devuelve la reversa
     * existente. Las reglas de negocio de cada operacion (cobro liquidado, caja sin cobertura) las valida el modulo que llama.
     */
    async reverseTransaction(
      rawCtx: TenancyContext,
      input: ReverseTransactionInput,
      options: PostTransactionOptions = {},
    ): Promise<PostTransactionResult> {
      const ctx = tenantContext(rawCtx);
      const original = await repository.findTransactionById(ctx, input.transactionId);
      if (!original) throw notFound();
      const entries = entriesOf(await repository.findEntries(ctx, [original.id]));
      const occurredOn = input.occurredOn ?? (await todayOf(ctx));
      return service.postTransaction(
        ctx,
        {
          kind: "reversal",
          occurredOn,
          source: { type: original.sourceType, id: original.sourceId },
          idempotencyKey: input.idempotencyKey ?? `ledger:${original.id}:reversal`,
          entries: invertEntries(entries),
          reversesTransactionId: original.id,
          reasonCode: input.reasonCode,
          createdBy: input.createdBy,
        },
        options,
      );
    },

    // --- lectura ------------------------------------------------------------------------------------------------------

    /** Libro diario (`GET /ledger/transactions`). */
    async listTransactions(
      rawCtx: TenancyContext,
      query: LedgerTransactionListQuery,
    ): Promise<LedgerTransactionListDto> {
      const ctx = tenantContext(rawCtx);
      const { rows, total } = await repository.listTransactions(ctx, {
        from: query.from,
        to: query.to,
        kind: query.kind,
        order: query.order,
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      });
      return pageOf(await transactionDtos(ctx, rows), total, query.page, query.pageSize);
    },

    /** Un asiento con sus movimientos (`GET /ledger/transactions/:id`); 404 si no existe o es de otro tenant. */
    async getTransaction(rawCtx: TenancyContext, id: string): Promise<LedgerTransactionDto> {
      const ctx = tenantContext(rawCtx);
      const row = await repository.findTransactionById(ctx, id);
      if (!row) throw notFound();
      const [dto] = await transactionDtos(ctx, [row]);
      if (!dto) throw notFound();
      return dto;
    },

    /**
     * Toma el bloqueo por moneda del libro (el mismo que `postTransaction`, reentrante dentro de la transaccion). Quien
     * chequea fondos de terceros (saldo de una caja) y luego postea DEBE llamarlo ANTES de leer el saldo: si no, dos
     * devoluciones concurrentes leen el mismo saldo y las dos pasan (revision de seguridad de GM2, H1).
     */
    async lockCurrency(rawCtx: TenancyContext, currency: ManagementCurrency): Promise<void> {
      await repository.lockCurrency(tenantContext(rawCtx), currency);
    },

    /**
     * UNICA via para leer el saldo de una caja que respalda fondos de TERCEROS antes de postear una salida (N3): toma el
     * bloqueo por moneda y recien despues lee. Sin el bloqueo, dos salidas concurrentes leen el mismo saldo y las dos pasan
     * (H1 de la revision de GM2); por eso ningun modulo fuera de `ledger` llama a `lockCurrency` ni a `balances` (prueba de
     * arquitectura). Devuelve el saldo (0 si la cuenta no tiene movimientos), en la unidad minima.
     *
     * `cashLedgerAccountId` es el id de la CUENTA DEL LIBRO de la caja (`ensureAccount(...).accountId`, `LedgerAccount.id`), NO el
     * de la caja (`CashAccount.id`): la vista `LedgerBalance` se indexa por cuenta del libro. Con un id de caja devuelve 0 (GM5-X1).
     */
    async readThirdPartyFunds(
      rawCtx: TenancyContext,
      currency: ManagementCurrency,
      cashLedgerAccountId: string,
    ): Promise<number> {
      const ctx = tenantContext(rawCtx);
      await repository.lockCurrency(ctx, currency);
      const [row] = await repository.balances(ctx, [cashLedgerAccountId]);
      return row ? toDtoAmount(row.balance) : 0;
    },

    /** Saldos actuales de las cuentas para REPORTES (vista `LedgerBalance`, INV-04), por cuenta y moneda. Sin ids, todas. */
    async balances(
      rawCtx: TenancyContext,
      accountIds?: readonly string[],
    ): Promise<LedgerBalanceDto[]> {
      const ctx = tenantContext(rawCtx);
      const rows = await repository.balances(ctx, accountIds);
      return rows.map((row) => ({
        accountId: row.accountId,
        currency: row.currency,
        debitTotal: toDtoAmount(row.debitTotal),
        creditTotal: toDtoAmount(row.creditTotal),
        balance: toDtoAmount(row.balance),
      }));
    },

    /**
     * Saldo actual de cada caja de `cashAccountIds` (suma de los movimientos de su cuenta del libro, INV-04; 0 si no tiene).
     * Con `lockCurrency` toma antes el bloqueo por moneda del libro (el de `postTransaction`): quien decide con el saldo
     * (desactivar una caja) y escribe despues lo usa para que ningun asiento concurrente se cuele entre la lectura y la escritura.
     */
    async cashAccountBalances(
      rawCtx: TenancyContext,
      cashAccountIds: readonly string[],
      options: { lockCurrency?: ManagementCurrency } = {},
    ): Promise<Map<string, number>> {
      const ctx = tenantContext(rawCtx);
      if (options.lockCurrency) await repository.lockCurrency(ctx, options.lockCurrency);
      const rows = await repository.balancesByCashAccount(ctx, cashAccountIds);
      return new Map(rows.map((row) => [row.cashAccountId, toDtoAmount(row.balance)]));
    },

    /** Movimientos de una caja (su cuenta del libro), paginados. 404 si la caja no es de este tenant; sin cuenta, pagina vacia. */
    async cashAccountMovements(
      rawCtx: TenancyContext,
      cashAccountId: string,
      query: LedgerMovementsQuery,
    ): Promise<LedgerLineListDto> {
      const ctx = tenantContext(rawCtx);
      if (!(await repository.findCashAccount(ctx, cashAccountId))) throw notFound();
      const [accountId] = await repository.findLedgerAccountIdsOfCash(ctx, cashAccountId);
      if (!accountId) return pageOf([], 0, query.page, query.pageSize);
      const { rows, total } = await repository.listAccountLines(ctx, accountId, {
        from: query.from,
        to: query.to,
        order: query.order,
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      });
      return pageOf(rows.map(toLineDto), total, query.page, query.pageSize);
    },

    /** Movimientos de una cuenta del libro, paginados (extracto de una caja). 404 si la cuenta no es de este tenant. */
    async accountMovements(
      rawCtx: TenancyContext,
      accountId: string,
      query: LedgerMovementsQuery,
    ): Promise<LedgerLineListDto> {
      const ctx = tenantContext(rawCtx);
      const [account] = await repository.findAccountsByIds(ctx, [accountId]);
      if (!account) throw notFound();
      const { rows, total } = await repository.listAccountLines(ctx, accountId, {
        from: query.from,
        to: query.to,
        order: query.order,
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      });
      return pageOf(rows.map(toLineDto), total, query.page, query.pageSize);
    },

    /**
     * Cuenta corriente del inquilino: la cuenta `1.4` del contrato. `null` si el contrato todavia no tiene cuenta (no se emitio
     * ninguna cuota): la ruta, que valida el contrato, decide la respuesta. Sin `from`, desde el primer movimiento.
     */
    async lesseeStatement(
      rawCtx: TenancyContext,
      contractId: string,
      range: StatementRange = {},
    ): Promise<AccountStatementDto | null> {
      const ctx = tenantContext(rawCtx);
      const accounts = await repository.findAccountsBySubject(
        ctx,
        { contractId },
        { codes: ["1.4"] },
      );
      const currency = accounts[0]?.currency;
      if (!currency) return null;
      return buildStatement(ctx, accounts, currency, range);
    },

    /** Cuenta corriente del propietario en una moneda: `2.1` y `2.2`. Una persona sin cuentas devuelve el extracto vacio. */
    async ownerStatement(
      rawCtx: TenancyContext,
      personId: string,
      query: StatementRange & { currency: ManagementCurrency },
    ): Promise<AccountStatementDto> {
      const ctx = tenantContext(rawCtx);
      const accounts = await repository.findAccountsBySubject(
        ctx,
        { personId },
        { codes: ["2.1", "2.2"], currency: query.currency },
      );
      return buildStatement(ctx, accounts, query.currency, query);
    },

    /**
     * Balance de comprobacion al cierre de `asOf` (por defecto, hoy en el tenant): el saldo neto de cada cuenta con movimientos,
     * en la columna del lado en que quedo, por moneda. En un libro balanceado las dos columnas suman lo mismo (INV-01).
     */
    async trialBalance(
      rawCtx: TenancyContext,
      query: { asOf?: string | undefined } = {},
    ): Promise<TrialBalanceDto> {
      const ctx = tenantContext(rawCtx);
      const asOf = query.asOf ?? (await todayOf(ctx));
      const accounts = await repository.findAccountsWithMovements(ctx, asOf);
      const totals = new Map(
        (
          await repository.totalsUntil(
            ctx,
            { asOf },
            { accountIds: accounts.map((a) => a.id), onlyWithMovements: true },
          )
        ).map((row) => [row.accountId, row]),
      );
      const dtos = await accountDtos(ctx, accounts);
      const byCurrency = new Map<ManagementCurrency, TrialBalanceCurrencyDto>();
      for (const account of accounts) {
        const row = totals.get(account.id);
        const dto = dtos.get(account.id);
        if (!row || !dto) continue;
        const debitTotal = BigInt(row.debitTotal);
        const creditTotal = BigInt(row.creditTotal);
        const columns = trialBalanceColumns(debitTotal, creditTotal);
        const section = byCurrency.get(account.currency) ?? {
          currency: account.currency,
          rows: [],
          totalDebitBalance: 0,
          totalCreditBalance: 0,
          balanced: true,
        };
        section.rows.push({
          account: dto,
          debitTotal: toDtoAmount(debitTotal),
          creditTotal: toDtoAmount(creditTotal),
          debitBalance: toDtoAmount(columns.debitBalance),
          creditBalance: toDtoAmount(columns.creditBalance),
        });
        byCurrency.set(account.currency, section);
      }
      const currencies = CURRENCY_ORDER.flatMap((currency) => {
        const section = byCurrency.get(currency);
        if (!section) return [];
        const debit = section.rows.reduce((sum, r) => sum + BigInt(r.debitBalance), 0n);
        const credit = section.rows.reduce((sum, r) => sum + BigInt(r.creditBalance), 0n);
        return [
          {
            ...section,
            totalDebitBalance: toDtoAmount(debit),
            totalCreditBalance: toDtoAmount(credit),
            balanced: debit === credit,
          },
        ];
      });
      return { asOf, currencies };
    },
  };

  /** Una seccion por cuenta: saldo inicial (antes de `from`), movimientos con su saldo posterior, y saldo final. */
  async function buildStatement(
    ctx: TenancyContext,
    accounts: readonly LedgerAccountRow[],
    currency: ManagementCurrency,
    range: StatementRange,
  ): Promise<AccountStatementDto> {
    const to = range.to ?? (await todayOf(ctx));
    const ids = accounts.map((a) => a.id);
    const first = range.from ?? (await repository.firstMovementDay(ctx, ids)) ?? to;
    const from = first > to ? to : first;

    const [openings, lines, dtos] = await Promise.all([
      repository.totalsUntil(ctx, { before: from }, { accountIds: ids }),
      repository.linesOf(ctx, ids, { from, to }),
      accountDtos(ctx, accounts),
    ]);
    const openingBy = new Map<string, AccountTotalsRow>(
      openings.map((row) => [row.accountId, row]),
    );
    const linesBy = new Map<string, LedgerLineRow[]>();
    for (const line of lines)
      linesBy.set(line.accountId, [...(linesBy.get(line.accountId) ?? []), line]);

    const sections = accounts.map((account): AccountStatementSectionDto => {
      const dto = dtos.get(account.id);
      if (!dto) throw new LedgerInputError("cuenta sin DTO");
      const opening = BigInt(openingBy.get(account.id)?.balance ?? "0");
      let running = opening;
      let totalDebit = 0n;
      let totalCredit = 0n;
      const statementLines = (linesBy.get(account.id) ?? []).map(
        (line): AccountStatementLineDto => {
          const amount = BigInt(line.amount);
          running += entryEffectOnBalance(account.normalBalance, line.direction, amount);
          if (line.direction === "debit") totalDebit += amount;
          else totalCredit += amount;
          return { ...toLineDto(line), balanceAfter: toDtoAmount(running) };
        },
      );
      return {
        account: dto,
        openingBalance: toDtoAmount(opening),
        totalDebit: toDtoAmount(totalDebit),
        totalCredit: toDtoAmount(totalCredit),
        closingBalance: toDtoAmount(running),
        lines: statementLines,
      };
    });
    return { from, to, currency, sections };
  }

  return service;
}

export type LedgerService = ReturnType<typeof createLedgerService>;
