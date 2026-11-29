import { DB_ROLES } from "../roles.js";
import { tenantIsolationPolicy } from "../rls.js";
import type { Migration } from "../sql.js";

/**
 * Idempotencia real del pago de una liquidacion (D47, GM5-13, O-67; modelo-datos §8.3).
 *
 * `OwnerSettlement` guarda UN solo intento de pago (`payAttempt`) y el pago se revierte a `issued`: una columna `idempotencyKey` ahi no
 * puede recordar la clave de un intento YA revertido, que es justamente la que un reintento tardio vuelve a traer. Por eso la clave
 * vive en una tabla de intentos, una fila por intento (como `Expense` y `CashTransfer`: `idempotencyKey` + `requestHash`):
 *  - `UNIQUE (tenantId, idempotencyKey)`: una clave identifica un solo intento del tenant (con otro cuerpo, 409 IDEMPOTENCY_CONFLICT);
 *  - `UNIQUE (tenantId, settlementId, attempt)`: un numero de intento por liquidacion (el del asiento D, O-57).
 * `SettlementPayAttempt` es de TENANT (RLS + FORCE, sin politica ni grant para `superadmin` ni `system`) y APPEND-ONLY para CUALQUIER rol
 * (disparadores ante UPDATE, DELETE y TRUNCATE; `app` solo tiene SELECT e INSERT). No guarda datos personales: IDs y un hash.
 *
 * Ademas relaja UNA regla de `owner_settlement_guard` (067): el documento de una liquidacion se guarda una sola vez, SALVO que el
 * guardado este `deleted` (defensa de O-68: si un PDF del sistema se borro, el nuevo lo reemplaza). El resto de la funcion no cambia.
 */

const OLD_CHECK = `IF OLD."documentId" IS NOT NULL THEN
              RAISE EXCEPTION 'el documento de una liquidacion se guarda una sola vez'`;
const NEW_CHECK = `IF OLD."documentId" IS NOT NULL AND (NEW."documentId" IS NULL OR NOT EXISTS (
              SELECT 1 FROM public."Document" od
               WHERE od."id" = OLD."documentId" AND od."tenantId" = NEW."tenantId" AND od."status" = 'deleted'
            )) THEN
              RAISE EXCEPTION 'el documento de una liquidacion se guarda una sola vez'`;

/** Reemplaza un fragmento de `owner_settlement_guard` y falla si no lo encuentra (nunca deja la funcion a medias). */
const swapGuardSnippet = (from: string, to: string): string => `
  DO $swap$
  DECLARE
    def text;
  BEGIN
    SELECT pg_get_functiondef('public.owner_settlement_guard()'::regprocedure) INTO def;
    IF position($from$${from}$from$ IN def) = 0 THEN
      RAISE EXCEPTION 'owner_settlement_guard no tiene el fragmento esperado';
    END IF;
    EXECUTE replace(def, $from$${from}$from$, $to$${to}$to$);
  END
  $swap$;
`;

export const migration: Migration = {
  name: "068-settlement-pay-attempt",

  async up(run) {
    await run(`
      CREATE TABLE "SettlementPayAttempt" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "settlementId" uuid NOT NULL,
        "attempt" smallint NOT NULL,
        "idempotencyKey" text NOT NULL,
        "requestHash" text NOT NULL,
        "createdBy" uuid,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "SettlementPayAttempt_id_tenantId_key" UNIQUE ("id", "tenantId"),
        CONSTRAINT "SettlementPayAttempt_idempotencyKey_key" UNIQUE ("tenantId", "idempotencyKey"),
        CONSTRAINT "SettlementPayAttempt_attempt_key" UNIQUE ("tenantId", "settlementId", "attempt"),
        CONSTRAINT "SettlementPayAttempt_settlement_fkey" FOREIGN KEY ("settlementId", "tenantId")
          REFERENCES "OwnerSettlement" ("id", "tenantId"),
        CONSTRAINT "SettlementPayAttempt_createdBy_fkey" FOREIGN KEY ("createdBy", "tenantId")
          REFERENCES "User" ("id", "tenantId"),
        CONSTRAINT "SettlementPayAttempt_attempt_check" CHECK ("attempt" BETWEEN 1 AND 99),
        CONSTRAINT "SettlementPayAttempt_idempotencyKey_check" CHECK (
          char_length("idempotencyKey") BETWEEN 8 AND 100 AND "idempotencyKey" ~ '^[\\x21-\\x7E]+$'
        ),
        CONSTRAINT "SettlementPayAttempt_requestHash_check" CHECK ("requestHash" ~ '^[0-9a-f]{64}$')
      );

      -- APPEND-ONLY para CUALQUIER rol (migrator incluido): la clave de un intento revertido no se olvida ni se reusa.
      CREATE TRIGGER "SettlementPayAttempt_append_only" BEFORE UPDATE OR DELETE ON "SettlementPayAttempt"
        FOR EACH ROW EXECUTE FUNCTION ledger_append_only_row_guard();
      CREATE TRIGGER "SettlementPayAttempt_no_truncate" BEFORE TRUNCATE ON "SettlementPayAttempt"
        FOR EACH STATEMENT EXECUTE FUNCTION ledger_append_only_truncate_guard();
      ALTER TABLE "SettlementPayAttempt" ENABLE ALWAYS TRIGGER "SettlementPayAttempt_append_only";
      ALTER TABLE "SettlementPayAttempt" ENABLE ALWAYS TRIGGER "SettlementPayAttempt_no_truncate";

      GRANT SELECT, INSERT ON "SettlementPayAttempt" TO ${DB_ROLES.app};
    `);
    await run(tenantIsolationPolicy("SettlementPayAttempt"));
    await run(swapGuardSnippet(OLD_CHECK, NEW_CHECK));
  },

  async down(run) {
    await run(swapGuardSnippet(NEW_CHECK, OLD_CHECK));
    await run(`DROP TABLE IF EXISTS "SettlementPayAttempt";`);
  },
};
