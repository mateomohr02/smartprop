import {
  LEASE_PAYMENT_STATUSES,
  MANAGEMENT_SEQUENCE_MAX_VALUE,
  MANAGEMENT_SETTINGS_LIMITS,
  MAX_MANAGEMENT_AMOUNT,
  OWNER_SHARE_KINDS,
  PAYMENT_ALLOCATION_KINDS,
  PAYMENT_METHODS,
  PAYMENT_REFERENCE_MAX,
  PAYMENT_REVERSAL_NOTE_MAX,
  REVERSAL_REASON_CODES,
} from "@smartprop/shared";
import { DB_ROLES } from "../roles.js";
import { tenantIsolationCondition, tenantIsolationPolicy } from "../rls.js";
import { type Migration, sqlList } from "../sql.js";

/**
 * Gestion inmobiliaria v1 (D47, D48), hito GM4-02: cobros, imputaciones, partes por propietario y recibos (modelo-datos §8.3.6, §8.5,
 * §8.6 y §8.9; L17, L22; INV-02, INV-10, INV-11; SEC-20, SEC-21, SEC-22).
 *
 * Tablas de TENANT (`tenantId NOT NULL`, indices que empiezan por `tenantId`, `ENABLE` + `FORCE` RLS, sin politica ni grant para
 * `superadmin` ni `system`; D20, D47.5): `LeasePayment`, `PaymentAllocation`, `PaymentOwnerShare` y `Receipt`. Todo hijo referencia a su
 * padre con FK COMPUESTA `(parentId, tenantId)` (un cobro de A no usa una caja, un contrato ni una cuota de B aunque se conozca el UUID:
 * 23503, SEC-21). Montos `bigint` en la unidad minima de la moneda del contrato (la moneda no se repite aca: es la del contrato y la de
 * su caja, y un disparador exige que coincidan, CO-05).
 *
 * Sin funciones SECURITY DEFINER: los disparadores son SECURITY INVOKER con `search_path` fijo y corren como el rol que escribe (bajo
 * RLS, solo ven su tenant). Todos quedan en `ENABLE ALWAYS`. El `migrator` pasa los guardas de UPDATE (siembra y arreglos), no los
 * de INSERT ni los diferidos ni los de inmutabilidad total.
 *
 * Reglas que viven en la base (si el servicio falla, esto frena):
 *  - `PaymentAllocation` es APPEND-ONLY (INV-02, SEC-22) en cuatro capas, como el libro: `app` solo `SELECT` e `INSERT` (42501);
 *    politicas RLS solo de `SELECT` e `INSERT`; disparadores `BEFORE UPDATE OR DELETE` y `BEFORE TRUNCATE` que lanzan para CUALQUIER
 *    rol, `migrator` incluido (reusan las funciones de la 063); y `ENABLE ALWAYS`. Un guarda de INSERT exige que la cuota sea del
 *    contrato del cobro y este emitida; un `CHECK` ata `late_fee` a «sin linea» y la FK `(linea, cuota, tenant)` ata la linea a su cuota.
 *  - INV-11: un disparador DIFERIDO (al COMMIT) sobre `LeasePayment` y `PaymentAllocation` exige Σ imputaciones `line` = `principalAmount`
 *    y Σ `late_fee` = `lateFeeAmount` (por lo tanto Σ = `amount`). Un cobro sin imputaciones, o una imputacion agregada despues, no se
 *    puede confirmar.
 *  - `LeasePayment`: nace `posted` (con `app`) y solo admite `posted → reversed` junto con sus campos de reversa (todo lo demas es
 *    inmutable). Una reversa apunta a una transaccion `reversal` del libro que revierte la del cobro (L22-05). La clave de idempotencia
 *    es unica por tenant.
 *  - `PaymentOwnerShare`: solo cambian `settlementId` y `voidedAt` (este ultimo una vez, sin volver a nulo). Nace sin liquidacion.
 *    Un propietario tiene a lo sumo una parte `collection` y una `reversal` por cobro.
 *  - `Receipt`: un recibo por cobro; el numero sale de `ManagementSequence('receipt')` SIN SALTOS (disparador diferido: no supera el
 *    ultimo valor entregado y su antecesor existe); un recibo emitido solo cambia `voidedAt` y `documentId` (una vez cada uno) y
 *    NUNCA se borra: el numero de uno anulado no se reutiliza. `voidedAt` esta fijado si y solo si el cobro esta `reversed`.
 */

const AMOUNT_MAX = String(MAX_MANAGEMENT_AMOUNT);
const OWNER = DB_ROLES.migrator;
const POS = MANAGEMENT_SETTINGS_LIMITS.receiptPointOfSale;

/** Tablas en orden de borrado (las que referencian a otras, primero). */
const TABLES_DOWN = ["Receipt", "PaymentOwnerShare", "PaymentAllocation", "LeasePayment"] as const;

/** Funciones propias de la 066 (los guardas append-only se reusan de la 063 y NO se borran aca). */
const FUNCTIONS = [
  "lease_payment_guard",
  "lease_payment_complete_check",
  "payment_allocation_guard",
  "payment_owner_share_guard",
  "receipt_guard",
  "receipt_complete_check",
] as const;

/** Disparadores del archivo: todos quedan en `ENABLE ALWAYS` (ver `up`). */
const ALWAYS_TRIGGERS: readonly (readonly [table: string, trigger: string])[] = [
  ["LeasePayment", "LeasePayment_guard"],
  ["LeasePayment", "LeasePayment_complete"],
  ["PaymentAllocation", "PaymentAllocation_guard"],
  ["PaymentAllocation", "PaymentAllocation_complete"],
  ["PaymentAllocation", "PaymentAllocation_append_only"],
  ["PaymentAllocation", "PaymentAllocation_no_truncate"],
  ["PaymentOwnerShare", "PaymentOwnerShare_guard"],
  ["Receipt", "Receipt_guard"],
  ["Receipt", "Receipt_complete"],
  ["Receipt", "Receipt_no_delete"],
  ["Receipt", "Receipt_no_truncate"],
];

export const migration: Migration = {
  name: "066-management-payments",

  async up(run) {
    // ---------------------------------------------------------------------------------------------------------------
    // Claves que las FK compuestas nuevas necesitan: la linea de una cuota se identifica con (id, cuota, tenant), asi una imputacion
    // no apunta a la linea de OTRA cuota; y el contrato con (id, tenant) ya existe (064).
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      ALTER TABLE "InstallmentLine"
        ADD CONSTRAINT "InstallmentLine_installment_id_tenantId_key" UNIQUE ("id", "installmentId", "tenantId");
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // LeasePayment: el cobro de un alquiler. `idempotencyKey` (unica por tenant) y `requestHash` (SHA-256 del cuerpo canonico) hacen que
    // un reintento devuelva el mismo cobro. La nota de la reversa vive aca (no en el libro ni en `AuditLog`). Sin datos personales.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "LeasePayment" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "contractId" uuid NOT NULL,
        "cashAccountId" uuid NOT NULL,
        "amount" bigint NOT NULL,
        "principalAmount" bigint NOT NULL,
        "lateFeeAmount" bigint NOT NULL,
        "receivedOn" date NOT NULL,
        "method" text NOT NULL,
        "reference" text,
        "idempotencyKey" text NOT NULL,
        "requestHash" text NOT NULL,
        "status" text NOT NULL DEFAULT 'posted',
        "transactionId" uuid NOT NULL,
        "reversalTransactionId" uuid,
        "reversedAt" timestamptz,
        "reversalReasonCode" text,
        "reversalNote" text,
        "createdBy" uuid,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "LeasePayment_id_tenantId_key" UNIQUE ("id", "tenantId"),
        CONSTRAINT "LeasePayment_idempotencyKey_key" UNIQUE ("tenantId", "idempotencyKey"),
        -- Un asiento B por cobro.
        CONSTRAINT "LeasePayment_transactionId_key" UNIQUE ("tenantId", "transactionId"),
        CONSTRAINT "LeasePayment_contract_fkey" FOREIGN KEY ("contractId", "tenantId")
          REFERENCES "LeaseContract" ("id", "tenantId"),
        CONSTRAINT "LeasePayment_cashAccount_fkey" FOREIGN KEY ("cashAccountId", "tenantId")
          REFERENCES "CashAccount" ("id", "tenantId"),
        CONSTRAINT "LeasePayment_transaction_fkey" FOREIGN KEY ("transactionId", "tenantId")
          REFERENCES "LedgerTransaction" ("id", "tenantId"),
        CONSTRAINT "LeasePayment_reversalTransaction_fkey" FOREIGN KEY ("reversalTransactionId", "tenantId")
          REFERENCES "LedgerTransaction" ("id", "tenantId"),
        CONSTRAINT "LeasePayment_createdBy_fkey" FOREIGN KEY ("createdBy", "tenantId")
          REFERENCES "User" ("id", "tenantId"),
        CONSTRAINT "LeasePayment_amount_check" CHECK ("amount" >= 1 AND "amount" <= ${AMOUNT_MAX}),
        CONSTRAINT "LeasePayment_parts_check" CHECK (
          "principalAmount" >= 0 AND "lateFeeAmount" >= 0 AND "principalAmount" <= ${AMOUNT_MAX} AND "lateFeeAmount" <= ${AMOUNT_MAX}
          AND "principalAmount" + "lateFeeAmount" = "amount"
        ),
        CONSTRAINT "LeasePayment_method_check" CHECK ("method" IN (${sqlList(PAYMENT_METHODS)})),
        CONSTRAINT "LeasePayment_reference_check" CHECK (
          "reference" IS NULL
          OR (char_length("reference") BETWEEN 1 AND ${String(PAYMENT_REFERENCE_MAX)} AND "reference" !~ '[[:cntrl:]]')
        ),
        -- Obligatoria, de 8 a 100 caracteres ASCII visibles (el header \`Idempotency-Key\`).
        CONSTRAINT "LeasePayment_idempotencyKey_check" CHECK (
          char_length("idempotencyKey") BETWEEN 8 AND 100 AND "idempotencyKey" ~ '^[\\x21-\\x7E]+$'
        ),
        CONSTRAINT "LeasePayment_requestHash_check" CHECK ("requestHash" ~ '^[0-9a-f]{64}$'),
        CONSTRAINT "LeasePayment_status_check" CHECK ("status" IN (${sqlList(LEASE_PAYMENT_STATUSES)})),
        -- Los campos de reversa existen si y solo si el cobro esta revertido; la nota es opcional.
        CONSTRAINT "LeasePayment_reversal_check" CHECK (
          ("status" = 'reversed') = ("reversedAt" IS NOT NULL)
          AND ("status" = 'reversed') = ("reversalTransactionId" IS NOT NULL)
          AND ("status" = 'reversed') = ("reversalReasonCode" IS NOT NULL)
          AND ("reversalNote" IS NULL OR "status" = 'reversed')
        ),
        CONSTRAINT "LeasePayment_reversalTransaction_distinct_check" CHECK (
          "reversalTransactionId" IS DISTINCT FROM "transactionId"
        ),
        CONSTRAINT "LeasePayment_reversalReasonCode_check" CHECK (
          "reversalReasonCode" IS NULL OR "reversalReasonCode" IN (${sqlList(REVERSAL_REASON_CODES)})
        ),
        CONSTRAINT "LeasePayment_reversalNote_check" CHECK (
          "reversalNote" IS NULL
          OR (char_length("reversalNote") BETWEEN 1 AND ${String(PAYMENT_REVERSAL_NOTE_MAX)} AND "reversalNote" !~ '[[:cntrl:]]')
        )
      );
      CREATE INDEX "LeasePayment_tenant_contract_receivedOn_idx"
        ON "LeasePayment" ("tenantId", "contractId", "receivedOn" DESC);
      CREATE INDEX "LeasePayment_tenant_cashAccount_receivedOn_idx"
        ON "LeasePayment" ("tenantId", "cashAccountId", "receivedOn" DESC);
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // PaymentAllocation (APPEND-ONLY): a que linea de que cuota (o a los punitorios de que cuota) fue cada parte del cobro.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "PaymentAllocation" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "paymentId" uuid NOT NULL,
        "installmentId" uuid NOT NULL,
        "installmentLineId" uuid,
        "kind" text NOT NULL,
        "amount" bigint NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PaymentAllocation_id_tenantId_key" UNIQUE ("id", "tenantId"),
        CONSTRAINT "PaymentAllocation_payment_fkey" FOREIGN KEY ("paymentId", "tenantId")
          REFERENCES "LeasePayment" ("id", "tenantId"),
        CONSTRAINT "PaymentAllocation_installment_fkey" FOREIGN KEY ("installmentId", "tenantId")
          REFERENCES "Installment" ("id", "tenantId"),
        -- La linea es de LA MISMA cuota (con la linea nula, la FK no se evalua: un punitorio no lleva linea).
        CONSTRAINT "PaymentAllocation_line_fkey" FOREIGN KEY ("installmentLineId", "installmentId", "tenantId")
          REFERENCES "InstallmentLine" ("id", "installmentId", "tenantId"),
        CONSTRAINT "PaymentAllocation_kind_check" CHECK ("kind" IN (${sqlList(PAYMENT_ALLOCATION_KINDS)})),
        CONSTRAINT "PaymentAllocation_kind_line_check" CHECK (("kind" = 'late_fee') = ("installmentLineId" IS NULL)),
        CONSTRAINT "PaymentAllocation_amount_check" CHECK ("amount" >= 1 AND "amount" <= ${AMOUNT_MAX})
      );
      CREATE INDEX "PaymentAllocation_tenant_payment_idx" ON "PaymentAllocation" ("tenantId", "paymentId");
      CREATE INDEX "PaymentAllocation_tenant_installment_idx" ON "PaymentAllocation" ("tenantId", "installmentId");
      CREATE INDEX "PaymentAllocation_tenant_line_idx" ON "PaymentAllocation" ("tenantId", "installmentLineId")
        WHERE "installmentLineId" IS NOT NULL;
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // PaymentOwnerShare: lo que le toca a cada propietario de un cobro, y la unidad que luego entra a una liquidacion. Un cobro `collection`
    // lleva importes >= 0; una `reversal` (L22-07), <= 0. Neto = bruto + punitorios - honorarios (se calcula al leer, no se guarda).
    // `settlementId` no lleva FK todavia: `OwnerSettlement` nace en la 067 (GM5), que la agrega con ALTER TABLE.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "PaymentOwnerShare" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "paymentId" uuid NOT NULL,
        "ownerPersonId" uuid NOT NULL,
        "kind" text NOT NULL,
        "grossAmount" bigint NOT NULL,
        "lateFeeAmount" bigint NOT NULL,
        "feeAmount" bigint NOT NULL,
        "settlementId" uuid,
        "voidedAt" timestamptz,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PaymentOwnerShare_id_tenantId_key" UNIQUE ("id", "tenantId"),
        -- Una parte por propietario, cobro y tipo (el punitorio del propietario se reparte UNA vez por cobro, O-44).
        CONSTRAINT "PaymentOwnerShare_payment_owner_kind_key" UNIQUE ("tenantId", "paymentId", "ownerPersonId", "kind"),
        CONSTRAINT "PaymentOwnerShare_payment_fkey" FOREIGN KEY ("paymentId", "tenantId")
          REFERENCES "LeasePayment" ("id", "tenantId"),
        CONSTRAINT "PaymentOwnerShare_owner_fkey" FOREIGN KEY ("ownerPersonId", "tenantId")
          REFERENCES "Person" ("id", "tenantId"),
        CONSTRAINT "PaymentOwnerShare_kind_check" CHECK ("kind" IN (${sqlList(OWNER_SHARE_KINDS)})),
        CONSTRAINT "PaymentOwnerShare_amounts_check" CHECK (
          "grossAmount" BETWEEN -${AMOUNT_MAX} AND ${AMOUNT_MAX}
          AND "lateFeeAmount" BETWEEN -${AMOUNT_MAX} AND ${AMOUNT_MAX}
          AND "feeAmount" BETWEEN -${AMOUNT_MAX} AND ${AMOUNT_MAX}
        ),
        CONSTRAINT "PaymentOwnerShare_sign_check" CHECK (
          ("kind" = 'collection' AND "grossAmount" >= 0 AND "lateFeeAmount" >= 0 AND "feeAmount" >= 0)
          OR ("kind" = 'reversal' AND "grossAmount" <= 0 AND "lateFeeAmount" <= 0 AND "feeAmount" <= 0)
        )
      );
      CREATE INDEX "PaymentOwnerShare_tenant_payment_idx" ON "PaymentOwnerShare" ("tenantId", "paymentId");
      -- «Lo pendiente de liquidar» de un propietario.
      CREATE INDEX "PaymentOwnerShare_tenant_owner_pending_idx" ON "PaymentOwnerShare" ("tenantId", "ownerPersonId")
        WHERE "settlementId" IS NULL AND "voidedAt" IS NULL;
      CREATE INDEX "PaymentOwnerShare_tenant_settlement_idx" ON "PaymentOwnerShare" ("tenantId", "settlementId")
        WHERE "settlementId" IS NOT NULL;
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // Receipt: el recibo de un cobro. Numero y punto de venta de `ManagementSequence('receipt')`/`ManagementSettings`, sin saltos.
    // El PDF vive en `Document` (`documentId`, `kind = receipt`); aca solo van numero, fecha y anulacion.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "Receipt" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "paymentId" uuid NOT NULL,
        "pointOfSale" smallint NOT NULL,
        "number" integer NOT NULL,
        "issuedOn" date NOT NULL,
        "voidedAt" timestamptz,
        "documentId" uuid,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "Receipt_id_tenantId_key" UNIQUE ("id", "tenantId"),
        -- Un recibo por cobro.
        CONSTRAINT "Receipt_paymentId_key" UNIQUE ("tenantId", "paymentId"),
        CONSTRAINT "Receipt_tenant_pointOfSale_number_key" UNIQUE ("tenantId", "pointOfSale", "number"),
        CONSTRAINT "Receipt_payment_fkey" FOREIGN KEY ("paymentId", "tenantId")
          REFERENCES "LeasePayment" ("id", "tenantId"),
        CONSTRAINT "Receipt_document_fkey" FOREIGN KEY ("documentId", "tenantId")
          REFERENCES "Document" ("id", "tenantId"),
        CONSTRAINT "Receipt_pointOfSale_check" CHECK ("pointOfSale" BETWEEN ${String(POS.min)} AND ${String(POS.max)}),
        CONSTRAINT "Receipt_number_check" CHECK ("number" BETWEEN 1 AND ${String(MANAGEMENT_SEQUENCE_MAX_VALUE)})
      );
      CREATE INDEX "Receipt_tenant_issuedOn_idx" ON "Receipt" ("tenantId", "issuedOn" DESC);
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // Disparadores. Todos SECURITY INVOKER con search_path fijo; el migrator pasa los guardas de UPDATE (siembra y arreglos).
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      -- LeasePayment, INSERT: la caja y el contrato son de la misma moneda (CO-05: sin cobros en otra moneda en la v1) y un cobro en
      -- efectivo va a una caja de efectivo (O-45). Con el padre inexistente o de otro tenant no opina: lo frena la FK compuesta (23503).
      -- UPDATE (solo \`app\`): unicamente posted -> reversed con sus campos de reversa; el resto del cobro es inmutable.
      CREATE FUNCTION lease_payment_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          contract_currency text;
          cash_currency text;
          cash_kind text;
        BEGIN
          IF TG_OP = 'INSERT' THEN
            IF current_user <> '${OWNER}' AND NEW."status" <> 'posted' THEN
              RAISE EXCEPTION 'un cobro nace posted'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'LeasePayment_status_insert_check';
            END IF;
            SELECT c."currency" INTO contract_currency FROM public."LeaseContract" c
             WHERE c."id" = NEW."contractId" AND c."tenantId" = NEW."tenantId";
            SELECT a."currency", a."kind" INTO cash_currency, cash_kind FROM public."CashAccount" a
             WHERE a."id" = NEW."cashAccountId" AND a."tenantId" = NEW."tenantId";
            IF contract_currency IS NULL OR cash_currency IS NULL THEN
              RETURN NEW;
            END IF;
            IF contract_currency <> cash_currency THEN
              RAISE EXCEPTION 'la caja y el contrato deben ser de la misma moneda'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'LeasePayment_currency_check';
            END IF;
            IF NEW."method" = 'cash' AND cash_kind <> 'cash' THEN
              RAISE EXCEPTION 'un cobro en efectivo va a una caja de efectivo'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'LeasePayment_method_cash_check';
            END IF;
            RETURN NEW;
          END IF;
          IF current_user = '${OWNER}' THEN
            RETURN NEW;
          END IF;
          IF OLD."status" <> 'posted' OR NEW."status" <> 'reversed' THEN
            RAISE EXCEPTION 'un cobro solo pasa de posted a reversed'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'LeasePayment_status_transition_check';
          END IF;
          IF NEW."id" IS DISTINCT FROM OLD."id"
             OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             OR NEW."contractId" IS DISTINCT FROM OLD."contractId"
             OR NEW."cashAccountId" IS DISTINCT FROM OLD."cashAccountId"
             OR NEW."amount" IS DISTINCT FROM OLD."amount"
             OR NEW."principalAmount" IS DISTINCT FROM OLD."principalAmount"
             OR NEW."lateFeeAmount" IS DISTINCT FROM OLD."lateFeeAmount"
             OR NEW."receivedOn" IS DISTINCT FROM OLD."receivedOn"
             OR NEW."method" IS DISTINCT FROM OLD."method"
             OR NEW."reference" IS DISTINCT FROM OLD."reference"
             OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
             OR NEW."requestHash" IS DISTINCT FROM OLD."requestHash"
             OR NEW."transactionId" IS DISTINCT FROM OLD."transactionId"
             OR NEW."createdBy" IS DISTINCT FROM OLD."createdBy"
             OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
            RAISE EXCEPTION 'de un cobro solo cambian el estado y los campos de reversa'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'LeasePayment_immutable_columns_check';
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "LeasePayment_guard" BEFORE INSERT OR UPDATE ON "LeasePayment"
        FOR EACH ROW EXECUTE FUNCTION lease_payment_guard();

      -- Diferido (al COMMIT) sobre LeasePayment y PaymentAllocation, SIN excepcion del migrator:
      --  - INV-11: Σ imputaciones \`line\` = principalAmount y Σ \`late_fee\` = lateFeeAmount (por lo tanto Σ = amount);
      --  - L22-05: un cobro revertido apunta a una transaccion \`reversal\` del libro que revierte la del cobro;
      --  - su recibo, si existe, esta anulado si y solo si el cobro esta revertido.
      -- Mira el cobro ACTUAL: puede haber cambiado despues del evento que disparo la verificacion.
      CREATE FUNCTION lease_payment_complete_check() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          pid uuid;
          tid uuid := NEW."tenantId";
          pay record;
          line_total numeric;
          late_total numeric;
        BEGIN
          IF TG_TABLE_NAME = 'LeasePayment' THEN
            pid := NEW."id";
          ELSE
            pid := NEW."paymentId";
          END IF;
          SELECT p."status", p."principalAmount", p."lateFeeAmount", p."transactionId", p."reversalTransactionId" INTO pay
            FROM public."LeasePayment" p WHERE p."id" = pid AND p."tenantId" = tid;
          IF NOT FOUND THEN
            RETURN NULL;
          END IF;
          SELECT COALESCE(sum(a."amount") FILTER (WHERE a."kind" = 'line'), 0),
                 COALESCE(sum(a."amount") FILTER (WHERE a."kind" = 'late_fee'), 0)
            INTO line_total, late_total FROM public."PaymentAllocation" a
           WHERE a."paymentId" = pid AND a."tenantId" = tid;
          IF line_total <> pay."principalAmount" OR late_total <> pay."lateFeeAmount" THEN
            RAISE EXCEPTION 'las imputaciones del cobro deben sumar su capital (%) y sus punitorios (%)', line_total, late_total
              USING ERRCODE = 'check_violation', CONSTRAINT = 'LeasePayment_allocations_sum_check';
          END IF;
          IF pay."status" = 'reversed' AND NOT EXISTS (
            SELECT 1 FROM public."LedgerTransaction" t
             WHERE t."id" = pay."reversalTransactionId" AND t."tenantId" = tid
               AND t."kind" = 'reversal' AND t."reversesTransactionId" = pay."transactionId"
          ) THEN
            RAISE EXCEPTION 'la reversa de un cobro es la reversa del asiento del cobro'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'LeasePayment_reversal_transaction_check';
          END IF;
          IF EXISTS (
            SELECT 1 FROM public."Receipt" r
             WHERE r."paymentId" = pid AND r."tenantId" = tid AND (r."voidedAt" IS NOT NULL) <> (pay."status" = 'reversed')
          ) THEN
            RAISE EXCEPTION 'el recibo esta anulado si y solo si el cobro esta revertido'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Receipt_void_check';
          END IF;
          RETURN NULL;
        END;
        $fn$;
      CREATE CONSTRAINT TRIGGER "LeasePayment_complete" AFTER INSERT OR UPDATE ON "LeasePayment"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lease_payment_complete_check();
      CREATE CONSTRAINT TRIGGER "PaymentAllocation_complete" AFTER INSERT ON "PaymentAllocation"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lease_payment_complete_check();

      -- PaymentAllocation, INSERT (todos los roles): la cuota es del contrato del cobro y ya esta emitida. Con un padre inexistente o de
      -- otro tenant no opina (23503 de la FK).
      CREATE FUNCTION payment_allocation_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          inst_contract uuid;
          inst_status text;
          pay_contract uuid;
        BEGIN
          SELECT i."contractId", i."status" INTO inst_contract, inst_status FROM public."Installment" i
           WHERE i."id" = NEW."installmentId" AND i."tenantId" = NEW."tenantId";
          SELECT p."contractId" INTO pay_contract FROM public."LeasePayment" p
           WHERE p."id" = NEW."paymentId" AND p."tenantId" = NEW."tenantId";
          IF inst_contract IS NULL OR pay_contract IS NULL THEN
            RETURN NEW;
          END IF;
          IF inst_contract <> pay_contract THEN
            RAISE EXCEPTION 'la cuota imputada debe ser del contrato del cobro'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'PaymentAllocation_contract_check';
          END IF;
          IF inst_status NOT IN ('issued', 'partial', 'paid') THEN
            RAISE EXCEPTION 'solo se imputa a una cuota emitida (esta %)', inst_status
              USING ERRCODE = 'check_violation', CONSTRAINT = 'PaymentAllocation_installment_status_check';
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "PaymentAllocation_guard" BEFORE INSERT ON "PaymentAllocation"
        FOR EACH ROW EXECUTE FUNCTION payment_allocation_guard();

      -- PaymentAllocation es APPEND-ONLY (capa 3 de §8.6): ni UPDATE ni DELETE ni TRUNCATE, para CUALQUIER rol (incluido migrator).
      -- Reusa los guardas de la 063.
      CREATE TRIGGER "PaymentAllocation_append_only" BEFORE UPDATE OR DELETE ON "PaymentAllocation"
        FOR EACH ROW EXECUTE FUNCTION ledger_append_only_row_guard();
      CREATE TRIGGER "PaymentAllocation_no_truncate" BEFORE TRUNCATE ON "PaymentAllocation"
        FOR EACH STATEMENT EXECUTE FUNCTION ledger_append_only_truncate_guard();

      -- PaymentOwnerShare (solo \`app\`): nace sin liquidar y sin anular; despues solo cambian \`settlementId\` y \`voidedAt\`, y este
      -- ultimo se fija una vez (una parte anulada no se des-anula).
      CREATE FUNCTION payment_owner_share_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        BEGIN
          IF current_user = '${OWNER}' THEN
            RETURN NEW;
          END IF;
          IF TG_OP = 'INSERT' THEN
            IF NEW."settlementId" IS NOT NULL OR NEW."voidedAt" IS NOT NULL THEN
              RAISE EXCEPTION 'una parte nace sin liquidar y sin anular'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'PaymentOwnerShare_insert_check';
            END IF;
            RETURN NEW;
          END IF;
          IF NEW."id" IS DISTINCT FROM OLD."id"
             OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             OR NEW."paymentId" IS DISTINCT FROM OLD."paymentId"
             OR NEW."ownerPersonId" IS DISTINCT FROM OLD."ownerPersonId"
             OR NEW."kind" IS DISTINCT FROM OLD."kind"
             OR NEW."grossAmount" IS DISTINCT FROM OLD."grossAmount"
             OR NEW."lateFeeAmount" IS DISTINCT FROM OLD."lateFeeAmount"
             OR NEW."feeAmount" IS DISTINCT FROM OLD."feeAmount"
             OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
            RAISE EXCEPTION 'de una parte solo cambian la liquidacion y la anulacion'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'PaymentOwnerShare_immutable_columns_check';
          END IF;
          IF OLD."voidedAt" IS NOT NULL AND NEW."voidedAt" IS DISTINCT FROM OLD."voidedAt" THEN
            RAISE EXCEPTION 'una parte anulada no se modifica'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'PaymentOwnerShare_voidedAt_check';
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "PaymentOwnerShare_guard" BEFORE INSERT OR UPDATE ON "PaymentOwnerShare"
        FOR EACH ROW EXECUTE FUNCTION payment_owner_share_guard();

      -- Receipt, UPDATE (solo \`app\`): un recibo emitido solo cambia \`voidedAt\` y \`documentId\`, cada uno una vez (de nulo a un valor);
      -- el documento es un PDF de recibo (\`Document.kind = receipt\`).
      CREATE FUNCTION receipt_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          doc_kind text;
        BEGIN
          IF current_user = '${OWNER}' THEN
            RETURN NEW;
          END IF;
          IF NEW."id" IS DISTINCT FROM OLD."id"
             OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             OR NEW."paymentId" IS DISTINCT FROM OLD."paymentId"
             OR NEW."pointOfSale" IS DISTINCT FROM OLD."pointOfSale"
             OR NEW."number" IS DISTINCT FROM OLD."number"
             OR NEW."issuedOn" IS DISTINCT FROM OLD."issuedOn"
             OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
            RAISE EXCEPTION 'de un recibo emitido solo cambian la anulacion y el documento'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Receipt_immutable_columns_check';
          END IF;
          IF OLD."voidedAt" IS NOT NULL AND NEW."voidedAt" IS DISTINCT FROM OLD."voidedAt" THEN
            RAISE EXCEPTION 'un recibo anulado no se modifica'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Receipt_voidedAt_check';
          END IF;
          IF OLD."documentId" IS NOT NULL AND NEW."documentId" IS DISTINCT FROM OLD."documentId" THEN
            RAISE EXCEPTION 'el documento de un recibo se guarda una sola vez'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Receipt_documentId_check';
          END IF;
          IF NEW."documentId" IS NOT NULL AND NEW."documentId" IS DISTINCT FROM OLD."documentId" THEN
            SELECT d."kind" INTO doc_kind FROM public."Document" d
             WHERE d."id" = NEW."documentId" AND d."tenantId" = NEW."tenantId";
            IF doc_kind IS NOT NULL AND doc_kind <> 'receipt' THEN
              RAISE EXCEPTION 'el documento de un recibo es un PDF de recibo'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'Receipt_document_kind_check';
            END IF;
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "Receipt_guard" BEFORE UPDATE ON "Receipt"
        FOR EACH ROW EXECUTE FUNCTION receipt_guard();

      -- Receipt, diferido y SIN excepcion del migrator:
      --  - numero SIN SALTOS: no supera el ultimo valor entregado por ManagementSequence('receipt') (que avanza en la misma transaccion)
      --    y su antecesor existe (la secuencia es una por tenant, no por punto de venta);
      --  - \`voidedAt\` esta fijado si y solo si el cobro esta revertido.
      CREATE FUNCTION receipt_complete_check() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          cur record;
          pay_status text;
          last_value integer;
        BEGIN
          SELECT r."number", r."voidedAt", r."paymentId" INTO cur FROM public."Receipt" r
           WHERE r."id" = NEW."id" AND r."tenantId" = NEW."tenantId";
          IF NOT FOUND THEN
            RETURN NULL;
          END IF;
          SELECT p."status" INTO pay_status FROM public."LeasePayment" p
           WHERE p."id" = cur."paymentId" AND p."tenantId" = NEW."tenantId";
          IF FOUND AND (cur."voidedAt" IS NOT NULL) <> (pay_status = 'reversed') THEN
            RAISE EXCEPTION 'el recibo esta anulado si y solo si el cobro esta revertido'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Receipt_void_check';
          END IF;
          IF TG_OP = 'INSERT' THEN
            SELECT s."lastValue" INTO last_value FROM public."ManagementSequence" s
             WHERE s."tenantId" = NEW."tenantId" AND s."name" = 'receipt';
            IF last_value IS NULL OR cur."number" > last_value THEN
              RAISE EXCEPTION 'el numero de recibo sale de la secuencia receipt'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'Receipt_sequence_check';
            END IF;
            IF cur."number" > 1 AND NOT EXISTS (
              SELECT 1 FROM public."Receipt" r WHERE r."tenantId" = NEW."tenantId" AND r."number" = cur."number" - 1
            ) THEN
              RAISE EXCEPTION 'la numeracion de recibos no admite saltos'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'Receipt_gapless_check';
            END IF;
          END IF;
          RETURN NULL;
        END;
        $fn$;
      CREATE CONSTRAINT TRIGGER "Receipt_complete" AFTER INSERT OR UPDATE ON "Receipt"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION receipt_complete_check();

      -- Un recibo NUNCA se borra ni se trunca (para CUALQUIER rol): el numero de uno anulado no se reutiliza, la numeracion no tiene saltos.
      CREATE TRIGGER "Receipt_no_delete" BEFORE DELETE ON "Receipt"
        FOR EACH ROW EXECUTE FUNCTION ledger_append_only_row_guard();
      CREATE TRIGGER "Receipt_no_truncate" BEFORE TRUNCATE ON "Receipt"
        FOR EACH STATEMENT EXECUTE FUNCTION ledger_append_only_truncate_guard();
    `);

    // Los disparadores son parte del contrato de seguridad: `ENABLE ALWAYS` los mantiene activos aun con
    // `session_replication_role = replica`; apagarlos exige ser dueño de la tabla, que `app` no es (42501).
    for (const [table, trigger] of ALWAYS_TRIGGERS) {
      await run(`ALTER TABLE "${table}" ENABLE ALWAYS TRIGGER "${trigger}";`);
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Privilegios minimos y explicitos para `app` y RLS con FORCE. Sin DELETE en ninguna tabla. `PaymentAllocation`, append-only:
    // solo SELECT e INSERT y politicas solo de SELECT e INSERT (capas 1 y 2 de §8.6).
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      GRANT SELECT, INSERT, UPDATE ON "LeasePayment", "PaymentOwnerShare", "Receipt" TO ${DB_ROLES.app};
      GRANT SELECT, INSERT ON "PaymentAllocation" TO ${DB_ROLES.app};
    `);
    for (const table of ["LeasePayment", "PaymentOwnerShare", "Receipt"] as const) {
      await run(tenantIsolationPolicy(table));
    }
    await run(`
      ALTER TABLE "PaymentAllocation" ENABLE ROW LEVEL SECURITY;
      ALTER TABLE "PaymentAllocation" FORCE ROW LEVEL SECURITY;
      CREATE POLICY tenant_isolation_select ON "PaymentAllocation" FOR SELECT
        USING (${tenantIsolationCondition()});
      CREATE POLICY tenant_isolation_insert ON "PaymentAllocation" FOR INSERT
        WITH CHECK (${tenantIsolationCondition()});
    `);
  },

  async down(run) {
    for (const table of TABLES_DOWN) await run(`DROP TABLE IF EXISTS "${table}";`);
    await run(
      `ALTER TABLE "InstallmentLine" DROP CONSTRAINT IF EXISTS "InstallmentLine_installment_id_tenantId_key";`,
    );
    for (const fn of FUNCTIONS) await run(`DROP FUNCTION IF EXISTS ${fn}();`);
  },
};
