import {
  CASH_ACCOUNT_KINDS,
  CASH_CUSTODIES,
  LEDGER_ACCOUNT_CODES,
  LEDGER_ACCOUNT_META,
  LEDGER_DIRECTIONS,
  LEDGER_SOURCE_TYPES,
  LEDGER_TRANSACTION_KINDS,
  MANAGEMENT_CURRENCIES,
  MANAGEMENT_SEQUENCE_MAX_VALUE,
  MANAGEMENT_SEQUENCE_NAMES,
  MANAGEMENT_SETTINGS_LIMITS,
  MAX_MANAGEMENT_AMOUNT,
  REVERSAL_REASON_CODES,
  type LedgerAccountCode,
  type LedgerAccountScope,
} from "@smartprop/shared";
import { DB_ROLES } from "../roles.js";
import { tenantIsolationCondition, tenantIsolationPolicy } from "../rls.js";
import { type Migration, sqlList } from "../sql.js";

/**
 * Gestion inmobiliaria v1 (D47), hito GM1: el libro de partida doble y la caja (modelo-datos §8.3.1 y §8.6).
 *
 * Tablas (todas de tenant: `tenantId NOT NULL`, indices que empiezan por `tenantId`, `ENABLE` + `FORCE` RLS, sin politica ni
 * grant para `superadmin` ni `system`; D20, D47.5): `CashAccount`, `LedgerAccount`, `LedgerTransaction`, `LedgerEntry`,
 * `ManagementSettings` y `ManagementSequence`, mas la vista `LedgerBalance` (`security_invoker`: hereda RLS). Sin funciones
 * SECURITY DEFINER: los disparadores corren como el rol que escribe y la RLS ya limita lo que ven a SU tenant.
 *
 * Append-only (`LedgerTransaction`, `LedgerEntry`), en cuatro capas (§8.6):
 *  1. privilegios: `app` solo `SELECT` e `INSERT` (un `UPDATE`/`DELETE`/`TRUNCATE` falla con 42501, SEC-22);
 *  2. RLS: solo politicas de `SELECT` e `INSERT` (como `AuditLog`): aun con el privilegio no habria filas modificables;
 *  3. disparadores `BEFORE UPDATE OR DELETE` (por fila) y `BEFORE TRUNCATE` que lanzan para CUALQUIER rol, `migrator` incluido
 *     (un cambio estructural legitimo debe deshabilitarlos de forma explicita dentro de la propia migracion);
 *  4. integridad del asiento: `ledger_entry_seal` (BEFORE INSERT de un movimiento: su asiento debe haberse creado en la MISMA
 *     transaccion de base de datos, `LedgerTransaction.txid = txid_current()`; nadie agrega movimientos a un asiento ya
 *     confirmado, aunque quede balanceado) y `ledger_transaction_balance` (CONSTRAINT TRIGGER diferido: al COMMIT, por
 *     asiento y por moneda, `Σ debitos = Σ creditos`, un debito y un credito como minimo, y al menos dos movimientos; SEC-23).
 *
 *  5. reversa (INV-03, revision de seguridad de GM1): `ledger_reversal_check` (CONSTRAINT TRIGGER diferido sobre las reversas):
 *     no se revierte a si misma, tiene el mismo origen que la original, no es anterior a ella y sus movimientos son, como
 *     multiconjunto (cuenta, moneda, monto, lado), exactamente los de la original con el lado invertido.
 *  6. `ENABLE ALWAYS TRIGGER` en TODOS los disparadores de este archivo: siguen disparando con `session_replication_role =
 *     replica` (que de todos modos exige superusuario) y apagarlos con `ALTER TABLE ... DISABLE TRIGGER` exige ser dueño de
 *     la tabla: `app` no lo es (42501).
 *
 * Decisiones de implementacion (ver el reporte de GM1-02):
 *  - El balance diferido cuelga de `LedgerTransaction` y no de `LedgerEntry`: un asiento SIN movimientos tambien se rechaza
 *    (un disparador de fila sobre `LedgerEntry` nunca se dispararia). El resultado para un asiento con movimientos es el mismo.
 *  - `LedgerAccount.personId` y `contractId` no llevan FK todavia: `Person` y `LeaseContract` nacen en la 064 (GM2), que agrega
 *    las FK compuestas `(…, tenantId)` con `ALTER TABLE`. Hasta entonces el `CHECK` de alcance exige la columna segun el codigo.
 *  - `LedgerAccount` -> `CashAccount` usa la FK `(cashAccountId, currency, tenantId)`: la cuenta contable tiene la moneda de su caja.
 */

const AMOUNT_MAX = String(MAX_MANAGEMENT_AMOUNT);
const OWNER = DB_ROLES.migrator;

function quoteList(values: readonly string[]): string {
  return values.map((value) => `'${value.replace(/'/g, "''")}'`).join(", ");
}

const codesOfScope = (scope: LedgerAccountScope): LedgerAccountCode[] =>
  LEDGER_ACCOUNT_CODES.filter((code) => LEDGER_ACCOUNT_META[code].scope === scope);

/** `CHECK` de alcance: cada codigo exige (o prohibe) la sub-cuenta que su alcance dice. */
function scopeCheck(): string {
  const person = quoteList(codesOfScope("person"));
  const contract = quoteList(codesOfScope("contract"));
  const cash = quoteList(codesOfScope("cash"));
  const none = quoteList(codesOfScope("none"));
  return `(
          ("code" IN (${person}) AND "personId" IS NOT NULL AND "contractId" IS NULL AND "cashAccountId" IS NULL)
       OR ("code" IN (${contract}) AND "contractId" IS NOT NULL AND "personId" IS NULL AND "cashAccountId" IS NULL)
       OR ("code" IN (${cash}) AND "cashAccountId" IS NOT NULL AND "personId" IS NULL AND "contractId" IS NULL)
       OR ("code" IN (${none}) AND "personId" IS NULL AND "contractId" IS NULL AND "cashAccountId" IS NULL)
      )`;
}

/** `CHECK` cruzado codigo -> tipo (el prefijo del codigo fija el tipo del plan de cuentas). */
function typeCheck(): string {
  return LEDGER_ACCOUNT_CODES.map(
    (code) => `("code" = '${code}' AND "type" = '${LEDGER_ACCOUNT_META[code].type}')`,
  ).join("\n       OR ");
}

const TABLES_DOWN = [
  "LedgerEntry",
  "LedgerTransaction",
  "LedgerAccount",
  "CashAccount",
  "ManagementSequence",
  "ManagementSettings",
] as const;

const FUNCTIONS = [
  "ledger_append_only_row_guard",
  "ledger_append_only_truncate_guard",
  "ledger_transaction_before_insert",
  "ledger_transaction_balance_check",
  "ledger_entry_seal",
  "ledger_reversal_check",
  "ledger_account_guard",
  "cash_account_guard",
  "management_sequence_guard",
] as const;

/** Disparadores del archivo: todos quedan en `ENABLE ALWAYS` (ver `up`). */
const ALWAYS_TRIGGERS: readonly (readonly [table: string, trigger: string])[] = [
  ["LedgerTransaction", "LedgerTransaction_append_only"],
  ["LedgerTransaction", "LedgerTransaction_no_truncate"],
  ["LedgerTransaction", "LedgerTransaction_before_insert"],
  ["LedgerTransaction", "LedgerTransaction_balance"],
  ["LedgerTransaction", "LedgerTransaction_reversal"],
  ["LedgerEntry", "LedgerEntry_append_only"],
  ["LedgerEntry", "LedgerEntry_no_truncate"],
  ["LedgerEntry", "LedgerEntry_seal"],
  ["LedgerAccount", "LedgerAccount_guard"],
  ["CashAccount", "CashAccount_guard"],
  ["ManagementSequence", "ManagementSequence_guard"],
];

export const migration: Migration = {
  name: "063-management-ledger",

  async up(run) {
    // ---------------------------------------------------------------------------------------------------------------
    // CashAccount (I10): cajas y bancos. Nunca se guarda el CBU completo de la inmobiliaria (solo `accountLast4`).
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "CashAccount" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "name" text NOT NULL,
        "kind" text NOT NULL,
        "custody" text NOT NULL,
        "currency" text NOT NULL,
        "bankName" text,
        "accountLast4" text,
        "isActive" boolean NOT NULL DEFAULT true,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "CashAccount_id_tenantId_key" UNIQUE ("id", "tenantId"),
        CONSTRAINT "CashAccount_id_currency_tenantId_key" UNIQUE ("id", "currency", "tenantId"),
        CONSTRAINT "CashAccount_name_check" CHECK (char_length("name") BETWEEN 1 AND 80),
        CONSTRAINT "CashAccount_kind_check" CHECK ("kind" IN (${sqlList(CASH_ACCOUNT_KINDS)})),
        CONSTRAINT "CashAccount_custody_check" CHECK ("custody" IN (${sqlList(CASH_CUSTODIES)})),
        CONSTRAINT "CashAccount_currency_check" CHECK ("currency" IN (${sqlList(MANAGEMENT_CURRENCIES)})),
        CONSTRAINT "CashAccount_bankName_check" CHECK ("bankName" IS NULL OR char_length("bankName") BETWEEN 1 AND 80),
        CONSTRAINT "CashAccount_accountLast4_check" CHECK ("accountLast4" IS NULL OR "accountLast4" ~ '^[0-9]{4}$')
      );
      -- El nombre es unico por tenant entre las cajas activas.
      CREATE UNIQUE INDEX "CashAccount_tenant_name_active_key"
        ON "CashAccount" ("tenantId", "name") WHERE "isActive";
      CREATE INDEX "CashAccount_tenantId_idx" ON "CashAccount" ("tenantId", "isActive");
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // LedgerAccount: plan de cuentas por tenant. Una cuenta = un codigo + una moneda + la sub-cuenta que el codigo exige.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "LedgerAccount" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "code" text NOT NULL,
        "type" text NOT NULL,
        "normalBalance" text NOT NULL,
        "currency" text NOT NULL,
        "personId" uuid,
        "contractId" uuid,
        "cashAccountId" uuid,
        "isActive" boolean NOT NULL DEFAULT true,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "LedgerAccount_id_tenantId_key" UNIQUE ("id", "tenantId"),
        -- Un movimiento tiene la moneda de su cuenta: la FK de LedgerEntry apunta a (id, currency, tenantId).
        CONSTRAINT "LedgerAccount_id_currency_tenantId_key" UNIQUE ("id", "currency", "tenantId"),
        CONSTRAINT "LedgerAccount_cashAccount_fkey" FOREIGN KEY ("cashAccountId", "currency", "tenantId")
          REFERENCES "CashAccount" ("id", "currency", "tenantId"),
        CONSTRAINT "LedgerAccount_code_check" CHECK ("code" IN (${quoteList(LEDGER_ACCOUNT_CODES)})),
        CONSTRAINT "LedgerAccount_type_check" CHECK (
          "type" IN ('asset', 'liability', 'income', 'expense', 'equity')
        ),
        CONSTRAINT "LedgerAccount_normalBalance_check" CHECK (
          ("type" IN ('asset', 'expense') AND "normalBalance" = 'debit')
          OR ("type" IN ('liability', 'income', 'equity') AND "normalBalance" = 'credit')
        ),
        CONSTRAINT "LedgerAccount_code_type_check" CHECK (
          ${typeCheck()}
        ),
        CONSTRAINT "LedgerAccount_currency_check" CHECK ("currency" IN (${sqlList(MANAGEMENT_CURRENCIES)})),
        CONSTRAINT "LedgerAccount_scope_check" CHECK ${scopeCheck()}
      );
      -- \`ensureAccount\` es idempotente: una sola cuenta por codigo, moneda y sub-cuenta (los nulos cuentan como iguales).
      CREATE UNIQUE INDEX "LedgerAccount_tenant_code_key"
        ON "LedgerAccount" ("tenantId", "code", "currency", "personId", "contractId", "cashAccountId") NULLS NOT DISTINCT;
      CREATE INDEX "LedgerAccount_tenant_person_idx"
        ON "LedgerAccount" ("tenantId", "personId") WHERE "personId" IS NOT NULL;
      CREATE INDEX "LedgerAccount_tenant_contract_idx"
        ON "LedgerAccount" ("tenantId", "contractId") WHERE "contractId" IS NOT NULL;
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // LedgerTransaction (append-only): el asiento. `txid` lo fija la base (el disparador pisa cualquier valor).
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "LedgerTransaction" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "kind" text NOT NULL,
        "occurredOn" date NOT NULL,
        "sourceType" text NOT NULL,
        "sourceId" uuid NOT NULL,
        "idempotencyKey" text NOT NULL,
        "reversesTransactionId" uuid,
        "reasonCode" text,
        "createdBy" uuid,
        "txid" bigint NOT NULL DEFAULT txid_current(),
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "LedgerTransaction_id_tenantId_key" UNIQUE ("id", "tenantId"),
        CONSTRAINT "LedgerTransaction_idempotencyKey_key" UNIQUE ("tenantId", "idempotencyKey"),
        CONSTRAINT "LedgerTransaction_reverses_fkey" FOREIGN KEY ("reversesTransactionId", "tenantId")
          REFERENCES "LedgerTransaction" ("id", "tenantId"),
        CONSTRAINT "LedgerTransaction_createdBy_fkey" FOREIGN KEY ("createdBy", "tenantId")
          REFERENCES "User" ("id", "tenantId"),
        CONSTRAINT "LedgerTransaction_kind_check" CHECK ("kind" IN (${sqlList(LEDGER_TRANSACTION_KINDS)})),
        CONSTRAINT "LedgerTransaction_sourceType_check" CHECK ("sourceType" IN (${sqlList(LEDGER_SOURCE_TYPES)})),
        CONSTRAINT "LedgerTransaction_idempotencyKey_check" CHECK (
          char_length("idempotencyKey") BETWEEN 1 AND 200 AND "idempotencyKey" ~ '^[\\x21-\\x7E]+$'
        ),
        CONSTRAINT "LedgerTransaction_reversal_check" CHECK (("kind" = 'reversal') = ("reversesTransactionId" IS NOT NULL)),
        CONSTRAINT "LedgerTransaction_reasonCode_check" CHECK (
          ("kind" = 'reversal') = ("reasonCode" IS NOT NULL)
          AND ("reasonCode" IS NULL OR "reasonCode" IN (${sqlList(REVERSAL_REASON_CODES)}))
        )
      );
      CREATE INDEX "LedgerTransaction_tenant_day_idx" ON "LedgerTransaction" ("tenantId", "occurredOn" DESC, "createdAt" DESC);
      CREATE INDEX "LedgerTransaction_tenant_source_idx" ON "LedgerTransaction" ("tenantId", "sourceType", "sourceId");
      -- Una sola reversa por transaccion (INV-03).
      CREATE UNIQUE INDEX "LedgerTransaction_reverses_key"
        ON "LedgerTransaction" ("tenantId", "reversesTransactionId") WHERE "reversesTransactionId" IS NOT NULL;
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // LedgerEntry (append-only): los movimientos. `occurredOn` lo completa el disparador de sellado desde el asiento.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "LedgerEntry" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "transactionId" uuid NOT NULL,
        "lineNo" smallint NOT NULL,
        "accountId" uuid NOT NULL,
        "direction" text NOT NULL,
        "amount" bigint NOT NULL,
        "currency" text NOT NULL,
        "occurredOn" date NOT NULL,
        CONSTRAINT "LedgerEntry_transaction_fkey" FOREIGN KEY ("transactionId", "tenantId")
          REFERENCES "LedgerTransaction" ("id", "tenantId"),
        CONSTRAINT "LedgerEntry_account_fkey" FOREIGN KEY ("accountId", "currency", "tenantId")
          REFERENCES "LedgerAccount" ("id", "currency", "tenantId"),
        CONSTRAINT "LedgerEntry_lineNo_check" CHECK ("lineNo" >= 1),
        CONSTRAINT "LedgerEntry_direction_check" CHECK ("direction" IN (${sqlList(LEDGER_DIRECTIONS)})),
        CONSTRAINT "LedgerEntry_amount_check" CHECK ("amount" > 0 AND "amount" <= ${AMOUNT_MAX}),
        CONSTRAINT "LedgerEntry_currency_check" CHECK ("currency" IN (${sqlList(MANAGEMENT_CURRENCIES)}))
      );
      -- Tambien sirve a \`(tenantId, transactionId)\`: los movimientos de un asiento y el balance diferido.
      CREATE UNIQUE INDEX "LedgerEntry_tenant_transaction_line_key"
        ON "LedgerEntry" ("tenantId", "transactionId", "lineNo");
      CREATE INDEX "LedgerEntry_tenant_account_day_idx" ON "LedgerEntry" ("tenantId", "accountId", "occurredOn");
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // ManagementSettings (una fila por tenant) y ManagementSequence (numeracion sin saltos).
    // ---------------------------------------------------------------------------------------------------------------
    const limits = MANAGEMENT_SETTINGS_LIMITS;
    await run(`
      CREATE TABLE "ManagementSettings" (
        "tenantId" uuid PRIMARY KEY REFERENCES "Tenant" ("id"),
        "receiptPointOfSale" smallint NOT NULL DEFAULT 1,
        "agentsCanCollect" boolean NOT NULL DEFAULT false,
        "unsettledOwnerAlertDays" integer NOT NULL DEFAULT 40,
        "contractEndAlertDays" integer NOT NULL DEFAULT 90,
        "adjustmentLeadDays" integer NOT NULL DEFAULT 30,
        "alertDigestEnabled" boolean NOT NULL DEFAULT true,
        "alertsLastRunOn" date,
        "adjustmentsLastRunOn" date,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "ManagementSettings_receiptPointOfSale_check"
          CHECK ("receiptPointOfSale" BETWEEN ${limits.receiptPointOfSale.min} AND ${limits.receiptPointOfSale.max}),
        CONSTRAINT "ManagementSettings_unsettledOwnerAlertDays_check"
          CHECK ("unsettledOwnerAlertDays" BETWEEN ${limits.unsettledOwnerAlertDays.min} AND ${limits.unsettledOwnerAlertDays.max}),
        CONSTRAINT "ManagementSettings_contractEndAlertDays_check"
          CHECK ("contractEndAlertDays" BETWEEN ${limits.contractEndAlertDays.min} AND ${limits.contractEndAlertDays.max}),
        CONSTRAINT "ManagementSettings_adjustmentLeadDays_check"
          CHECK ("adjustmentLeadDays" BETWEEN ${limits.adjustmentLeadDays.min} AND ${limits.adjustmentLeadDays.max})
      );
      CREATE TABLE "ManagementSequence" (
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "name" text NOT NULL,
        "lastValue" integer NOT NULL DEFAULT 0,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("tenantId", "name"),
        CONSTRAINT "ManagementSequence_name_check" CHECK ("name" IN (${sqlList(MANAGEMENT_SEQUENCE_NAMES)})),
        CONSTRAINT "ManagementSequence_lastValue_check"
          CHECK ("lastValue" >= 0 AND "lastValue" <= ${String(MANAGEMENT_SEQUENCE_MAX_VALUE)})
      );
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // Disparadores. Sin SECURITY DEFINER: corren como quien escribe (RLS ya lo limita a su tenant). `search_path` fijo.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      -- Capa 3 (§8.6): ni UPDATE ni DELETE ni TRUNCATE, para CUALQUIER rol (incluido migrator).
      CREATE FUNCTION ledger_append_only_row_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        BEGIN
          RAISE EXCEPTION '% es append-only: no admite % (corregi con una reversa)', TG_TABLE_NAME, TG_OP
            USING ERRCODE = 'restrict_violation', CONSTRAINT = TG_TABLE_NAME || '_append_only';
        END;
        $fn$;
      CREATE FUNCTION ledger_append_only_truncate_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        BEGIN
          RAISE EXCEPTION '% es append-only: no admite TRUNCATE', TG_TABLE_NAME
            USING ERRCODE = 'restrict_violation', CONSTRAINT = TG_TABLE_NAME || '_append_only';
        END;
        $fn$;

      CREATE TRIGGER "LedgerTransaction_append_only" BEFORE UPDATE OR DELETE ON "LedgerTransaction"
        FOR EACH ROW EXECUTE FUNCTION ledger_append_only_row_guard();
      CREATE TRIGGER "LedgerTransaction_no_truncate" BEFORE TRUNCATE ON "LedgerTransaction"
        FOR EACH STATEMENT EXECUTE FUNCTION ledger_append_only_truncate_guard();
      CREATE TRIGGER "LedgerEntry_append_only" BEFORE UPDATE OR DELETE ON "LedgerEntry"
        FOR EACH ROW EXECUTE FUNCTION ledger_append_only_row_guard();
      CREATE TRIGGER "LedgerEntry_no_truncate" BEFORE TRUNCATE ON "LedgerEntry"
        FOR EACH STATEMENT EXECUTE FUNCTION ledger_append_only_truncate_guard();

      -- Asiento: el \`txid\` lo fija la base (si no, alguien podria insertar un asiento con un txid viejo y despues agregarle
      -- movimientos) y una reversa no puede revertir a otra reversa (la correccion es una transaccion nueva).
      CREATE FUNCTION ledger_transaction_before_insert() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          original_kind text;
        BEGIN
          NEW."txid" := txid_current();
          IF NEW."kind" = 'reversal' THEN
            SELECT t."kind" INTO original_kind FROM public."LedgerTransaction" t
             WHERE t."id" = NEW."reversesTransactionId" AND t."tenantId" = NEW."tenantId";
            IF original_kind = 'reversal' THEN
              RAISE EXCEPTION 'una reversa no se revierte: registra la transaccion correcta nueva'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'LedgerTransaction_reversal_of_reversal_check';
            END IF;
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "LedgerTransaction_before_insert" BEFORE INSERT ON "LedgerTransaction"
        FOR EACH ROW EXECUTE FUNCTION ledger_transaction_before_insert();

      -- Sellado (capa 4): el asiento de un movimiento se creo en esta misma transaccion de base de datos. Completa \`occurredOn\`.
      CREATE FUNCTION ledger_entry_seal() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          header_txid bigint;
          header_day date;
        BEGIN
          SELECT t."txid", t."occurredOn" INTO header_txid, header_day FROM public."LedgerTransaction" t
           WHERE t."id" = NEW."transactionId" AND t."tenantId" = NEW."tenantId";
          IF NOT FOUND OR header_txid <> txid_current() THEN
            RAISE EXCEPTION 'no se pueden agregar movimientos a un asiento ya confirmado'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'LedgerEntry_sealed_check';
          END IF;
          NEW."occurredOn" := header_day;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "LedgerEntry_seal" BEFORE INSERT ON "LedgerEntry"
        FOR EACH ROW EXECUTE FUNCTION ledger_entry_seal();

      -- Balance diferido (capa 4, SEC-23): al COMMIT, por asiento y por moneda, creditos = debitos con un lado de cada uno, y
      -- al menos dos movimientos. La suma "total" de ARS + USD no cuenta: cada moneda balancea por separado (INV-01).
      CREATE FUNCTION ledger_transaction_balance_check() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          entries_count integer;
          bad record;
        BEGIN
          SELECT count(*) INTO entries_count FROM public."LedgerEntry" e
           WHERE e."transactionId" = NEW."id" AND e."tenantId" = NEW."tenantId";
          IF entries_count < 2 THEN
            RAISE EXCEPTION 'el asiento necesita al menos dos movimientos'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'LedgerTransaction_balance_check';
          END IF;
          SELECT e."currency",
                 count(*) FILTER (WHERE e."direction" = 'debit') AS debit_count,
                 count(*) FILTER (WHERE e."direction" = 'credit') AS credit_count,
                 COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'debit'), 0) AS debits,
                 COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'credit'), 0) AS credits
            INTO bad
            FROM public."LedgerEntry" e
           WHERE e."transactionId" = NEW."id" AND e."tenantId" = NEW."tenantId"
           GROUP BY e."currency"
          HAVING count(*) FILTER (WHERE e."direction" = 'debit') = 0
              OR count(*) FILTER (WHERE e."direction" = 'credit') = 0
              OR sum(e."amount") FILTER (WHERE e."direction" = 'debit')
                 IS DISTINCT FROM sum(e."amount") FILTER (WHERE e."direction" = 'credit')
           LIMIT 1;
          IF FOUND THEN
            RAISE EXCEPTION 'el asiento no balancea en %: debitos % y creditos %', bad."currency", bad.debits, bad.credits
              USING ERRCODE = 'check_violation', CONSTRAINT = 'LedgerTransaction_balance_check';
          END IF;
          RETURN NULL;
        END;
        $fn$;
      CREATE CONSTRAINT TRIGGER "LedgerTransaction_balance" AFTER INSERT ON "LedgerTransaction"
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION ledger_transaction_balance_check();

      -- Reversa (capa 5, INV-03): al COMMIT, la reversa invierte EXACTAMENTE a su original. Se compara como multiconjunto
      -- (EXCEPT ALL en ambos sentidos) de (cuenta, moneda, monto, lado): una reversa parcial, con otra cuenta o con otro monto
      -- falla. Mismo origen (tipo e id) y fecha no anterior a la de la original. La FK ya garantiza que la original existe
      -- en el tenant; que no sea ella misma una reversa lo valida \`ledger_transaction_before_insert\`.
      CREATE FUNCTION ledger_reversal_check() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          original record;
          difference integer;
        BEGIN
          IF NEW."kind" <> 'reversal' THEN
            RETURN NULL;
          END IF;
          IF NEW."reversesTransactionId" = NEW."id" THEN
            RAISE EXCEPTION 'una reversa no puede revertirse a si misma'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'LedgerTransaction_reversal_self_check';
          END IF;
          SELECT t."sourceType", t."sourceId", t."occurredOn" INTO original FROM public."LedgerTransaction" t
           WHERE t."id" = NEW."reversesTransactionId" AND t."tenantId" = NEW."tenantId";
          IF NOT FOUND THEN
            RAISE EXCEPTION 'la transaccion a revertir no existe'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'LedgerTransaction_reversal_original_check';
          END IF;
          IF original."sourceType" <> NEW."sourceType" OR original."sourceId" <> NEW."sourceId" THEN
            RAISE EXCEPTION 'la reversa debe tener el mismo origen que la original'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'LedgerTransaction_reversal_source_check';
          END IF;
          IF NEW."occurredOn" < original."occurredOn" THEN
            RAISE EXCEPTION 'la reversa no puede ser anterior a la original'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'LedgerTransaction_reversal_date_check';
          END IF;
          SELECT count(*) INTO difference FROM (
            (SELECT e."accountId", e."currency", e."amount", e."direction" FROM public."LedgerEntry" e
              WHERE e."transactionId" = NEW."id" AND e."tenantId" = NEW."tenantId"
             EXCEPT ALL
             SELECT e."accountId", e."currency", e."amount",
                    CASE e."direction" WHEN 'debit' THEN 'credit' ELSE 'debit' END
               FROM public."LedgerEntry" e
              WHERE e."transactionId" = NEW."reversesTransactionId" AND e."tenantId" = NEW."tenantId")
            UNION ALL
            (SELECT e."accountId", e."currency", e."amount",
                    CASE e."direction" WHEN 'debit' THEN 'credit' ELSE 'debit' END
               FROM public."LedgerEntry" e
              WHERE e."transactionId" = NEW."reversesTransactionId" AND e."tenantId" = NEW."tenantId"
             EXCEPT ALL
             SELECT e."accountId", e."currency", e."amount", e."direction" FROM public."LedgerEntry" e
              WHERE e."transactionId" = NEW."id" AND e."tenantId" = NEW."tenantId")
          ) AS d;
          IF difference > 0 THEN
            RAISE EXCEPTION 'la reversa debe invertir exactamente los movimientos de la original'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'LedgerTransaction_reversal_entries_check';
          END IF;
          RETURN NULL;
        END;
        $fn$;
      CREATE CONSTRAINT TRIGGER "LedgerTransaction_reversal" AFTER INSERT ON "LedgerTransaction"
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION ledger_reversal_check();

      -- LedgerAccount: solo \`isActive\` cambia; una cuenta de caja es coherente con su caja (1.1 efectivo; 1.2 banco de
      -- terceros; 1.3 banco propio, modelo-datos §8.3.1). El migrator pasa (arreglos y siembra), como en \`charge_guard\`.
      CREATE FUNCTION ledger_account_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          cash_kind text;
          cash_custody text;
        BEGIN
          IF current_user = '${OWNER}' THEN
            RETURN NEW;
          END IF;
          IF TG_OP = 'INSERT' THEN
            IF NEW."cashAccountId" IS NOT NULL THEN
              SELECT c."kind", c."custody" INTO cash_kind, cash_custody FROM public."CashAccount" c
               WHERE c."id" = NEW."cashAccountId" AND c."tenantId" = NEW."tenantId";
              IF NOT (
                (NEW."code" = '1.1' AND cash_kind = 'cash')
                OR (NEW."code" = '1.2' AND cash_kind = 'bank' AND cash_custody = 'third_party')
                OR (NEW."code" = '1.3' AND cash_kind = 'bank' AND cash_custody = 'own')
              ) THEN
                RAISE EXCEPTION 'el codigo de la cuenta no corresponde a la clase y la custodia de la caja'
                  USING ERRCODE = 'check_violation', CONSTRAINT = 'LedgerAccount_cash_kind_check';
              END IF;
            END IF;
            RETURN NEW;
          END IF;
          IF NEW."id" IS DISTINCT FROM OLD."id"
             OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             OR NEW."code" IS DISTINCT FROM OLD."code"
             OR NEW."type" IS DISTINCT FROM OLD."type"
             OR NEW."normalBalance" IS DISTINCT FROM OLD."normalBalance"
             OR NEW."currency" IS DISTINCT FROM OLD."currency"
             OR NEW."personId" IS DISTINCT FROM OLD."personId"
             OR NEW."contractId" IS DISTINCT FROM OLD."contractId"
             OR NEW."cashAccountId" IS DISTINCT FROM OLD."cashAccountId"
             OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
            RAISE EXCEPTION 'de una cuenta del libro solo cambia isActive'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'LedgerAccount_immutable_columns_check';
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "LedgerAccount_guard" BEFORE INSERT OR UPDATE ON "LedgerAccount"
        FOR EACH ROW EXECUTE FUNCTION ledger_account_guard();

      -- CashAccount: solo \`name\` e \`isActive\` cambian (la moneda, la clase y la custodia no).
      CREATE FUNCTION cash_account_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        BEGIN
          IF current_user = '${OWNER}' THEN
            RETURN NEW;
          END IF;
          IF NEW."id" IS DISTINCT FROM OLD."id"
             OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             OR NEW."kind" IS DISTINCT FROM OLD."kind"
             OR NEW."custody" IS DISTINCT FROM OLD."custody"
             OR NEW."currency" IS DISTINCT FROM OLD."currency"
             OR NEW."bankName" IS DISTINCT FROM OLD."bankName"
             OR NEW."accountLast4" IS DISTINCT FROM OLD."accountLast4"
             OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
            RAISE EXCEPTION 'de una caja solo cambian el nombre y si esta activa'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'CashAccount_immutable_columns_check';
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "CashAccount_guard" BEFORE UPDATE ON "CashAccount"
        FOR EACH ROW EXECUTE FUNCTION cash_account_guard();

      -- ManagementSequence: la numeracion avanza de a UNO (sin saltos ni retrocesos, ni siquiera con el rol app). Dispara
      -- DESPUES de los CHECK: un valor fuera de rango sigue fallando por \`ManagementSequence_lastValue_check\`.
      CREATE FUNCTION management_sequence_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        BEGIN
          IF current_user = '${OWNER}' THEN
            RETURN NULL;
          END IF;
          IF TG_OP = 'INSERT' THEN
            IF NEW."lastValue" <> 1 THEN
              RAISE EXCEPTION 'la numeracion arranca en 1'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'ManagementSequence_start_check';
            END IF;
          ELSIF NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             OR NEW."name" IS DISTINCT FROM OLD."name"
             OR NEW."lastValue" <> OLD."lastValue" + 1 THEN
            RAISE EXCEPTION 'la numeracion solo avanza de a uno'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'ManagementSequence_step_check';
          END IF;
          RETURN NULL;
        END;
        $fn$;
      CREATE TRIGGER "ManagementSequence_guard" AFTER INSERT OR UPDATE ON "ManagementSequence"
        FOR EACH ROW EXECUTE FUNCTION management_sequence_guard();
    `);

    // Los disparadores son parte del contrato de seguridad (§8.6): \`ENABLE ALWAYS\` los mantiene activos aun con
    // \`session_replication_role = replica\`. Apagarlos exige ser dueño de la tabla, que \`app\` no es.
    for (const [table, trigger] of ALWAYS_TRIGGERS) {
      await run(`ALTER TABLE "${table}" ENABLE ALWAYS TRIGGER "${trigger}";`);
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Vista de saldos (INV-04): suma de movimientos, nunca guardada. `security_invoker` = hereda RLS del que consulta.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE VIEW "LedgerBalance" WITH (security_invoker = true) AS
        SELECT a."tenantId",
               a."id" AS "accountId",
               a."currency",
               COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'debit'), 0)::bigint AS "debitTotal",
               COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'credit'), 0)::bigint AS "creditTotal",
               (CASE WHEN a."normalBalance" = 'debit'
                     THEN COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'debit'), 0)
                        - COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'credit'), 0)
                     ELSE COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'credit'), 0)
                        - COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'debit'), 0)
                END)::bigint AS "balance"
          FROM "LedgerAccount" a
          LEFT JOIN "LedgerEntry" e ON e."accountId" = a."id" AND e."tenantId" = a."tenantId"
         GROUP BY a."tenantId", a."id", a."currency", a."normalBalance";
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // Privilegios minimos y explicitos para `app` (sin DELETE, TRUNCATE, REFERENCES ni TRIGGER) y RLS con FORCE.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      GRANT SELECT, INSERT, UPDATE ON "CashAccount", "LedgerAccount", "ManagementSettings", "ManagementSequence" TO ${DB_ROLES.app};
      GRANT SELECT, INSERT ON "LedgerTransaction", "LedgerEntry" TO ${DB_ROLES.app};
      GRANT SELECT ON "LedgerBalance" TO ${DB_ROLES.app};
    `);
    for (const table of [
      "CashAccount",
      "LedgerAccount",
      "ManagementSettings",
      "ManagementSequence",
    ] as const) {
      await run(tenantIsolationPolicy(table));
    }
    // Append-only (capa 2): politicas solo de SELECT e INSERT; no hay politica de UPDATE ni de DELETE.
    for (const table of ["LedgerTransaction", "LedgerEntry"] as const) {
      await run(`
        ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
        ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation_select ON "${table}" FOR SELECT
          USING (${tenantIsolationCondition()});
        CREATE POLICY tenant_isolation_insert ON "${table}" FOR INSERT
          WITH CHECK (${tenantIsolationCondition()});
      `);
    }
  },

  async down(run) {
    await run(`DROP VIEW IF EXISTS "LedgerBalance";`);
    for (const table of TABLES_DOWN) await run(`DROP TABLE IF EXISTS "${table}";`);
    for (const fn of FUNCTIONS) await run(`DROP FUNCTION IF EXISTS ${fn}();`);
  },
};
