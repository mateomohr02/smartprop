import { DB_ROLES } from "../roles.js";
import { tenantIsolationPolicy } from "../rls.js";
import type { Migration } from "../sql.js";
import { ownerSettlementGuardSql067 } from "./067-management-settlements-cash.js";

/**
 * Idempotencia real del pago de una liquidacion (D47, GM5-13, O-67; modelo-datos §8.3).
 *
 * `OwnerSettlement` guarda UN solo intento de pago (`payAttempt`) y el pago se revierte a `issued`: una columna `idempotencyKey` ahi no
 * puede recordar la clave de un intento YA revertido, que es justamente la que un reintento tardio vuelve a traer. Por eso la clave
 * vive en una tabla con UNA FILA POR CLAVE (como `Expense` y `CashTransfer`: `idempotencyKey` + `requestHash`):
 *  - `UNIQUE (tenantId, idempotencyKey)`: una clave identifica un solo intento del tenant (con otro cuerpo, 409 IDEMPOTENCY_CONFLICT);
 *  - `attempt` NO es unico: un mismo intento puede tener mas de una clave. Un reintento con una clave nueva y el mismo cuerpo sobre
 *    un pago vigente responde 200 y REGISTRA esa clave contra el intento vigente (O-67): si luego se revierte el pago, esa clave
 *    tambien da 409 `ALREADY_REVERSED` y no abre un pago nuevo. El numero de intento lo ordenan `OwnerSettlement.payAttempt` (avanza
 *    de a uno, por el disparador de 067) y la clave del asiento D (`settlementPayKey`, O-57), que si es unica en el libro.
 * `SettlementPayAttempt` es de TENANT (RLS + FORCE, sin politica ni grant para `superadmin` ni `system`) y APPEND-ONLY para CUALQUIER rol
 * (disparadores ante UPDATE, DELETE y TRUNCATE; `app` solo tiene SELECT e INSERT). No guarda datos personales: IDs y un hash.
 *
 * Ademas reemplaza `owner_settlement_guard` (067) con un `CREATE OR REPLACE FUNCTION` explicito (mismo SECURITY INVOKER, `search_path`,
 * dueno y privilegios; el disparador sigue atado) que cambia DOS reglas del PDF de la liquidacion:
 *  - se guarda una sola vez, SALVO que el guardado este `deleted` (O-68: si un PDF del sistema se borro, el nuevo lo reemplaza);
 *  - el documento nuevo es de ESTA liquidacion (`ownerType = 'owner_settlement'` y `ownerId` = la liquidacion): no se puede repuntar a
 *    otro PDF del mismo tenant.
 * El `down` restaura la funcion de la 067 con el mismo texto que la crea.
 */

const OWNER = DB_ROLES.migrator;

/** `owner_settlement_guard` con las reglas de la 068. Todo lo demas es identico a la 067. */
const OWNER_SETTLEMENT_GUARD_SQL_068 = `CREATE OR REPLACE FUNCTION owner_settlement_guard() RETURNS trigger
        LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          owner_roles text[];
          cash_currency text;
          cash_custody text;
          doc_kind text;
          doc_owner_type text;
          doc_owner_id uuid;
        BEGIN
          IF TG_OP = 'INSERT' THEN
            SELECT p."roles" INTO owner_roles FROM public."Person" p
             WHERE p."id" = NEW."ownerPersonId" AND p."tenantId" = NEW."tenantId";
            IF FOUND AND NOT ('owner' = ANY (owner_roles)) THEN
              RAISE EXCEPTION 'la liquidacion es de una persona con el rol owner'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_owner_role_check';
            END IF;
            IF current_user <> '${OWNER}' AND NEW."status" <> 'draft' THEN
              RAISE EXCEPTION 'una liquidacion nace en borrador'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_status_insert_check';
            END IF;
            RETURN NEW;
          END IF;
          IF current_user = '${OWNER}' THEN
            RETURN NEW;
          END IF;
          IF NEW."id" IS DISTINCT FROM OLD."id"
             OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             OR NEW."ownerPersonId" IS DISTINCT FROM OLD."ownerPersonId"
             OR NEW."currency" IS DISTINCT FROM OLD."currency"
             OR NEW."createdBy" IS DISTINCT FROM OLD."createdBy"
             OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
            RAISE EXCEPTION 'de una liquidacion no cambian el propietario ni la moneda'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_immutable_columns_check';
          END IF;
          IF OLD."status" = 'void' THEN
            RAISE EXCEPTION 'una liquidacion anulada no se modifica'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_void_immutable_check';
          END IF;
          IF NOT (
            (OLD."status" = 'draft' AND NEW."status" IN ('draft', 'issued', 'void'))
            OR (OLD."status" = 'issued' AND NEW."status" IN ('issued', 'paid', 'void'))
            OR (OLD."status" = 'paid' AND NEW."status" IN ('paid', 'issued'))
          ) THEN
            RAISE EXCEPTION 'transicion de estado no permitida (% a %)', OLD."status", NEW."status"
              USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_status_transition_check';
          END IF;
          IF OLD."status" <> 'draft' AND (
            NEW."cutoffDate" IS DISTINCT FROM OLD."cutoffDate"
            OR NEW."number" IS DISTINCT FROM OLD."number"
            OR NEW."issuedOn" IS DISTINCT FROM OLD."issuedOn"
            OR NEW."issuedBy" IS DISTINCT FROM OLD."issuedBy"
            OR NEW."excludedItems" IS DISTINCT FROM OLD."excludedItems"
            OR NEW."grossAmount" IS DISTINCT FROM OLD."grossAmount"
            OR NEW."lateFeeAmount" IS DISTINCT FROM OLD."lateFeeAmount"
            OR NEW."feeAmount" IS DISTINCT FROM OLD."feeAmount"
            OR NEW."expenseAmount" IS DISTINCT FROM OLD."expenseAmount"
            OR NEW."carryoverAmount" IS DISTINCT FROM OLD."carryoverAmount"
            OR NEW."netAmount" IS DISTINCT FROM OLD."netAmount"
          ) THEN
            RAISE EXCEPTION 'una liquidacion emitida no cambia su corte, su numero, sus exclusiones ni sus totales'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_issued_immutable_check';
          END IF;
          -- Pago: solo al pagar (issued -> paid) y al revertirlo (paid -> issued).
          IF OLD."status" = 'issued' AND NEW."status" = 'paid' THEN
            IF NEW."payAttempt" <> OLD."payAttempt" + 1 THEN
              RAISE EXCEPTION 'el intento de pago avanza de a uno'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_payAttempt_check';
            END IF;
            IF NEW."paidCashAccountId" IS NOT NULL THEN
              SELECT a."currency", a."custody" INTO cash_currency, cash_custody FROM public."CashAccount" a
               WHERE a."id" = NEW."paidCashAccountId" AND a."tenantId" = NEW."tenantId";
              IF FOUND THEN
                IF cash_currency <> NEW."currency" THEN
                  RAISE EXCEPTION 'la caja y la liquidacion deben ser de la misma moneda'
                    USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_cash_currency_check';
                END IF;
                IF cash_custody <> 'third_party' THEN
                  RAISE EXCEPTION 'la liquidacion se paga desde una caja de terceros'
                    USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_cash_custody_check';
                END IF;
              END IF;
            END IF;
          ELSIF OLD."status" = 'paid' AND NEW."status" = 'issued' THEN
            IF NEW."payAttempt" <> OLD."payAttempt" THEN
              RAISE EXCEPTION 'revertir el pago conserva el intento de pago'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_payAttempt_check';
            END IF;
            IF OLD."carriedIntoSettlementId" IS NOT NULL THEN
              RAISE EXCEPTION 'el resultado de la liquidacion ya se arrastro a otra: no se revierte su pago'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_carried_check';
            END IF;
          ELSIF NEW."paidOn" IS DISTINCT FROM OLD."paidOn"
             OR NEW."paidBy" IS DISTINCT FROM OLD."paidBy"
             OR NEW."paidCashAccountId" IS DISTINCT FROM OLD."paidCashAccountId"
             OR NEW."paymentReference" IS DISTINCT FROM OLD."paymentReference"
             OR NEW."payTransactionId" IS DISTINCT FROM OLD."payTransactionId"
             OR NEW."payAttempt" IS DISTINCT FROM OLD."payAttempt" THEN
            RAISE EXCEPTION 'el pago de una liquidacion solo cambia al pagar o al revertir el pago'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_pay_columns_check';
          END IF;
          -- Arrastre: solo en una cerrada (paid -> paid), de nulo a una liquidacion y de vuelta a nulo, sin saltar de una a otra.
          IF NEW."carriedIntoSettlementId" IS DISTINCT FROM OLD."carriedIntoSettlementId" THEN
            IF NOT (OLD."status" = 'paid' AND NEW."status" = 'paid') THEN
              RAISE EXCEPTION 'el arrastre solo cambia en una liquidacion cerrada'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_carried_check';
            END IF;
            IF NEW."carriedIntoSettlementId" IS NOT NULL AND OLD."carriedIntoSettlementId" IS NOT NULL THEN
              RAISE EXCEPTION 'el resultado ya se arrastro a otra liquidacion: se libera antes'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_carried_check';
            END IF;
            IF NEW."carriedIntoSettlementId" IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM public."OwnerSettlement" t
               WHERE t."id" = NEW."carriedIntoSettlementId" AND t."tenantId" = NEW."tenantId"
                 AND t."ownerPersonId" = NEW."ownerPersonId" AND t."currency" = NEW."currency"
            ) THEN
              RAISE EXCEPTION 'el arrastre es a otra liquidacion del mismo propietario y moneda'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_carried_target_check';
            END IF;
          END IF;
          -- PDF: se guarda una vez (salvo que el vigente este borrado: O-68), es un documento de liquidacion y de ESTA liquidacion.
          IF NEW."documentId" IS DISTINCT FROM OLD."documentId" THEN
            IF OLD."documentId" IS NOT NULL AND (NEW."documentId" IS NULL OR NOT EXISTS (
              SELECT 1 FROM public."Document" od
               WHERE od."id" = OLD."documentId" AND od."tenantId" = NEW."tenantId" AND od."status" = 'deleted'
            )) THEN
              RAISE EXCEPTION 'el documento de una liquidacion se guarda una sola vez'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_documentId_check';
            END IF;
            SELECT d."kind", d."ownerType", d."ownerId" INTO doc_kind, doc_owner_type, doc_owner_id
              FROM public."Document" d
             WHERE d."id" = NEW."documentId" AND d."tenantId" = NEW."tenantId";
            IF doc_kind IS NOT NULL AND doc_kind <> 'settlement' THEN
              RAISE EXCEPTION 'el documento de una liquidacion es un PDF de liquidacion'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_document_kind_check';
            END IF;
            IF doc_kind IS NOT NULL AND (doc_owner_type <> 'owner_settlement' OR doc_owner_id <> NEW."id") THEN
              RAISE EXCEPTION 'el documento de una liquidacion es de esa liquidacion'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_document_owner_check';
            END IF;
          END IF;
          IF NEW."emailedAt" IS DISTINCT FROM OLD."emailedAt" AND OLD."status" = 'draft' THEN
            RAISE EXCEPTION 'el email se registra en una liquidacion emitida'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_emailedAt_check';
          END IF;
          IF NEW."voidedAt" IS DISTINCT FROM OLD."voidedAt" AND NEW."status" <> 'void' THEN
            RAISE EXCEPTION 'solo una liquidacion anulada tiene fecha de anulacion'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_voidedAt_check';
          END IF;
          RETURN NEW;
        END;
        $fn$;`;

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
      -- Las claves de un intento de una liquidacion (no es unico: un intento puede tener varias claves).
      CREATE INDEX "SettlementPayAttempt_settlement_attempt_idx"
        ON "SettlementPayAttempt" ("tenantId", "settlementId", "attempt");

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
    await run(OWNER_SETTLEMENT_GUARD_SQL_068);
  },

  async down(run) {
    await run(ownerSettlementGuardSql067("CREATE OR REPLACE FUNCTION"));
    await run(`DROP TABLE IF EXISTS "SettlementPayAttempt";`);
  },
};
