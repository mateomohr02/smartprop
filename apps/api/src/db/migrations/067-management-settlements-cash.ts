import {
  CASH_TRANSFER_KINDS,
  CASH_TRANSFER_REFERENCE_MAX,
  CASH_TRANSFER_STATUSES,
  EXPENSE_CATEGORIES,
  EXPENSE_CHARGED_TO,
  EXPENSE_DESCRIPTION_MAX,
  EXPENSE_STATUSES,
  MANAGEMENT_CURRENCIES,
  MANAGEMENT_SEQUENCE_MAX_VALUE,
  MAX_MANAGEMENT_AMOUNT,
  MAX_SETTLEMENT_EXCLUSIONS,
  PAYMENT_REVERSAL_NOTE_MAX,
  REVERSAL_REASON_CODES,
  SETTLEMENT_EXCLUDABLE_REFERENCE_TYPES,
  SETTLEMENT_LINE_KINDS,
  SETTLEMENT_LINE_REFERENCE_TYPES,
  SETTLEMENT_PAYMENT_REFERENCE_MAX,
  SETTLEMENT_STATUSES,
} from "@smartprop/shared";
import { DB_ROLES } from "../roles.js";
import { tenantIsolationCondition, tenantIsolationPolicy } from "../rls.js";
import { type Migration, sqlList } from "../sql.js";

/**
 * Gestion inmobiliaria v1 (D47, D48), hito GM5-02: gastos, partes de gasto por propietario, liquidaciones a propietarios, sus lineas y
 * traspasos entre cajas (modelo-datos §8.3.1, §8.3.7, §8.5, §8.6 y §8.9; L18, L19, L22; INV-07, INV-12; SEC-20, SEC-21, SEC-22).
 *
 * Tablas de TENANT (`tenantId NOT NULL`, indices que empiezan por `tenantId`, `ENABLE` + `FORCE` RLS, sin politica ni grant para
 * `superadmin` ni `system`; D20, D47.5): `Expense`, `ExpenseOwnerShare`, `OwnerSettlement`, `SettlementLine` y `CashTransfer`. Todo hijo
 * referencia a su padre con FK COMPUESTA `(parentId, tenantId)` (SEC-21). Montos `bigint` en la unidad minima, con su moneda.
 *
 * Esta migracion cierra tres FK que las anteriores dejaron abiertas porque la tabla destino no existia: `PaymentOwnerShare.settlementId`
 * (066) y `ContractLineTemplate.reimbursesExpenseId` / `InstallmentLine.reimbursesExpenseId` (064, 065).
 *
 * Sin funciones SECURITY DEFINER: los disparadores son SECURITY INVOKER con `search_path` fijo y corren como el rol que escribe (bajo RLS,
 * solo ven su tenant). Todos quedan en `ENABLE ALWAYS`. El `migrator` pasa los guardas de UPDATE (siembra y arreglos), no los de INSERT
 * de integridad, ni los diferidos, ni los de inmutabilidad total.
 *
 * Reglas que viven en la base (si el servicio falla, esto frena):
 *  - `Expense`: nace `registered`; solo pasa a `paid` (con caja de la custodia que corresponde y de su moneda, EXPENSE_CUSTODY_MISMATCH) o
 *    a `void` (desde `registered` o `paid`); un gasto anulado es inmutable; no se anula con partes dentro de una liquidacion emitida o
 *    pagada (IN_ISSUED_SETTLEMENT). Diferido: un gasto de propietario o inquilino tiene partes que suman su monto y estan anuladas si y solo
 *    si el gasto lo esta; uno de la inmobiliaria no tiene partes. Los titulares de las partes salen del contrato o del inmueble.
 *  - `OwnerSettlement` (L18): maquina de estados por disparador (`draft → issued → paid`, `void` desde draft o issued, `paid → issued` por
 *    la reversa del pago; una `void` es inmutable; lo emitido es inmutable salvo el pago, el arrastre, el envio y el PDF). Una sola
 *    liquidacion `draft` por propietario y moneda. El numero (sin saltos) sale de `ManagementSequence('settlement')` al emitir. El
 *    intento de pago (O-57) solo avanza de a uno al pagar. Un neto positivo se paga con asiento y caja de terceros; uno cero o negativo
 *    se cierra sin transferencia y se arrastra (una sola vez) a la proxima (O-58, O-59).
 *  - INV-12: un item (parte de cobro o de gasto) esta en A LO SUMO UNA liquidacion no anulada. Las partes se marcan con `settlementId` al
 *    EMITIR (un borrador no marca nada: es una vista previa) y se liberan al anular la liquidacion. Un disparador DIFERIDO (al COMMIT) exige,
 *    para toda liquidacion `issued` o `paid`, que sus lineas y las partes marcadas con ella sean exactamente las mismas (una parte
 *    marcada sin linea solo si todos sus importes son cero) y que el resultado arrastrado coincida con sus lineas `carryover`; para una
 *    `draft` o `void`, que no tenga nada marcado. Una parte no se anula ni se marca si esta en una liquidacion (se anula antes esta).
 *  - `SettlementLine` es una FOTO: append-only desde que se emite (INV-02, SEC-22). `app` solo tiene `SELECT`, `INSERT` y `DELETE`;
 *    politicas RLS solo de esas tres; disparadores que lanzan para CUALQUIER rol (migrator incluido) ante un UPDATE, ante un INSERT o
 *    DELETE con la liquidacion fuera de `draft` y ante un TRUNCATE. Cada linea referencia a un item del mismo propietario y moneda, con
 *    su importe exacto (collection = bruto, late_fee = punitorios, fee = honorarios en negativo, expense = parte en negativo, carryover =
 *    neto de la liquidacion anterior); los totales de la liquidacion salen de sus lineas (diferido).
 *  - `CashTransfer`: nace `posted` y solo pasa a `reversed` con sus campos de reversa; las cajas son de la misma moneda y su custodia y
 *    clase dependen de la clase de traspaso. Una reversa apunta a una transaccion `reversal` del libro que revierte la del traspaso.
 *  - `OwnerSettlement` no se borra ni se trunca (para CUALQUIER rol): el numero de una anulada no se reutiliza.
 */

const AMOUNT_MAX = String(MAX_MANAGEMENT_AMOUNT);
const OWNER = DB_ROLES.migrator;
const EXCLUSION_TYPES_FILTER = SETTLEMENT_EXCLUDABLE_REFERENCE_TYPES.map(
  (type) => `@.referenceType == "${type}"`,
).join(" || ");

/** Tablas en orden de borrado (las que referencian a otras, primero). */
const TABLES_DOWN = [
  "CashTransfer",
  "SettlementLine",
  "ExpenseOwnerShare",
  "OwnerSettlement",
  "Expense",
] as const;

/** Funciones propias de la 067 (los guardas append-only de la 063 se reusan y NO se borran aca). */
const FUNCTIONS = [
  "expense_guard",
  "expense_owner_share_guard",
  "expense_complete_check",
  "owner_share_mark_guard",
  "owner_settlement_guard",
  "owner_settlement_number_check",
  "owner_settlement_complete_check",
  "owner_settlement_coherent",
  "settlement_line_guard",
  "cash_transfer_guard",
  "cash_transfer_complete_check",
] as const;

/** Disparadores propios (tablas nuevas y los sumados a `PaymentOwnerShare`): todos quedan en `ENABLE ALWAYS` (ver `up`). */
const ALWAYS_TRIGGERS: readonly (readonly [table: string, trigger: string])[] = [
  ["Expense", "Expense_guard"],
  ["Expense", "Expense_complete"],
  ["ExpenseOwnerShare", "ExpenseOwnerShare_guard"],
  ["ExpenseOwnerShare", "ExpenseOwnerShare_mark_guard"],
  ["ExpenseOwnerShare", "ExpenseOwnerShare_complete"],
  ["ExpenseOwnerShare", "ExpenseOwnerShare_settlement_complete"],
  ["OwnerSettlement", "OwnerSettlement_guard"],
  ["OwnerSettlement", "OwnerSettlement_number"],
  ["OwnerSettlement", "OwnerSettlement_complete"],
  ["OwnerSettlement", "OwnerSettlement_no_delete"],
  ["OwnerSettlement", "OwnerSettlement_no_truncate"],
  ["SettlementLine", "SettlementLine_guard"],
  ["SettlementLine", "SettlementLine_complete"],
  ["SettlementLine", "SettlementLine_no_truncate"],
  ["CashTransfer", "CashTransfer_guard"],
  ["CashTransfer", "CashTransfer_complete"],
  ["PaymentOwnerShare", "PaymentOwnerShare_mark_guard"],
  ["PaymentOwnerShare", "PaymentOwnerShare_settlement_complete"],
];

/**
 * Funcion `owner_settlement_guard` tal como la deja la 067. Se exporta para que el `down` de la 068 la restaure EXACTAMENTE (con
 * `CREATE OR REPLACE`, que conserva dueno, privilegios y el disparador `OwnerSettlement_guard`); aca se crea con `CREATE FUNCTION`.
 */
export const ownerSettlementGuardSql067 = (
  head: "CREATE FUNCTION" | "CREATE OR REPLACE FUNCTION",
): string => `${head} owner_settlement_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          owner_roles text[];
          cash_currency text;
          cash_custody text;
          doc_kind text;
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
          -- PDF: se guarda una vez, es un documento de liquidacion y solo existe desde que se emite.
          IF NEW."documentId" IS DISTINCT FROM OLD."documentId" THEN
            IF OLD."documentId" IS NOT NULL THEN
              RAISE EXCEPTION 'el documento de una liquidacion se guarda una sola vez'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_documentId_check';
            END IF;
            SELECT d."kind" INTO doc_kind FROM public."Document" d
             WHERE d."id" = NEW."documentId" AND d."tenantId" = NEW."tenantId";
            IF doc_kind IS NOT NULL AND doc_kind <> 'settlement' THEN
              RAISE EXCEPTION 'el documento de una liquidacion es un PDF de liquidacion'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_document_kind_check';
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
  name: "067-management-settlements-cash",

  async up(run) {
    // ---------------------------------------------------------------------------------------------------------------
    // Expense (I11): un gasto de un inmueble. `chargedTo` decide quien lo soporta: owner y lessee (partes por titular, cuenta 2.1) o
    // agency (gasto propio, 5.2). `idempotencyKey` (unica por tenant) y `requestHash` (SHA-256 del cuerpo canonico) hacen que un
    // reintento devuelva el mismo gasto. El motivo de la anulacion y su nota viven aca (nunca en el libro ni en AuditLog). Sin datos
    // personales: el proveedor es una referencia a Person.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "Expense" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "chargedTo" text NOT NULL,
        "propertyId" uuid,
        "contractId" uuid,
        "supplierId" uuid,
        "category" text NOT NULL,
        "description" text NOT NULL,
        "amount" bigint NOT NULL,
        "currency" text NOT NULL,
        "incurredOn" date NOT NULL,
        "status" text NOT NULL DEFAULT 'registered',
        "paidOn" date,
        "paidCashAccountId" uuid,
        "registerTransactionId" uuid NOT NULL,
        "payTransactionId" uuid,
        "idempotencyKey" text NOT NULL,
        "requestHash" text NOT NULL,
        "voidedAt" timestamptz,
        "voidReasonCode" text,
        "voidNote" text,
        "createdBy" uuid,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "Expense_id_tenantId_key" UNIQUE ("id", "tenantId"),
        CONSTRAINT "Expense_idempotencyKey_key" UNIQUE ("tenantId", "idempotencyKey"),
        -- Un asiento de reconocimiento por gasto.
        CONSTRAINT "Expense_registerTransactionId_key" UNIQUE ("tenantId", "registerTransactionId"),
        CONSTRAINT "Expense_property_fkey" FOREIGN KEY ("propertyId", "tenantId")
          REFERENCES "Property" ("id", "tenantId"),
        CONSTRAINT "Expense_contract_fkey" FOREIGN KEY ("contractId", "tenantId")
          REFERENCES "LeaseContract" ("id", "tenantId"),
        CONSTRAINT "Expense_supplier_fkey" FOREIGN KEY ("supplierId", "tenantId")
          REFERENCES "Person" ("id", "tenantId"),
        CONSTRAINT "Expense_paidCashAccount_fkey" FOREIGN KEY ("paidCashAccountId", "tenantId")
          REFERENCES "CashAccount" ("id", "tenantId"),
        CONSTRAINT "Expense_registerTransaction_fkey" FOREIGN KEY ("registerTransactionId", "tenantId")
          REFERENCES "LedgerTransaction" ("id", "tenantId"),
        CONSTRAINT "Expense_payTransaction_fkey" FOREIGN KEY ("payTransactionId", "tenantId")
          REFERENCES "LedgerTransaction" ("id", "tenantId"),
        CONSTRAINT "Expense_createdBy_fkey" FOREIGN KEY ("createdBy", "tenantId")
          REFERENCES "User" ("id", "tenantId"),
        CONSTRAINT "Expense_chargedTo_check" CHECK ("chargedTo" IN (${sqlList(EXPENSE_CHARGED_TO)})),
        CONSTRAINT "Expense_category_check" CHECK ("category" IN (${sqlList(EXPENSE_CATEGORIES)})),
        CONSTRAINT "Expense_status_check" CHECK ("status" IN (${sqlList(EXPENSE_STATUSES)})),
        CONSTRAINT "Expense_currency_check" CHECK ("currency" IN (${sqlList(MANAGEMENT_CURRENCIES)})),
        CONSTRAINT "Expense_amount_check" CHECK ("amount" >= 1 AND "amount" <= ${AMOUNT_MAX}),
        CONSTRAINT "Expense_description_check" CHECK (
          char_length("description") BETWEEN 1 AND ${String(EXPENSE_DESCRIPTION_MAX)} AND "description" !~ '[[:cntrl:]]'
        ),
        -- owner y lessee exigen inmueble y proveedor; lessee exige ademas contrato. agency: todo opcional.
        CONSTRAINT "Expense_chargedTo_shape_check" CHECK (
          "chargedTo" = 'agency'
          OR ("propertyId" IS NOT NULL AND "supplierId" IS NOT NULL AND ("chargedTo" = 'owner' OR "contractId" IS NOT NULL))
        ),
        -- Pago: los tres campos van juntos; un gasto registrado no los tiene y uno pagado si. Uno anulado conserva los de su pago.
        CONSTRAINT "Expense_paid_fields_check" CHECK (
          ("paidOn" IS NULL) = ("paidCashAccountId" IS NULL) AND ("paidOn" IS NULL) = ("payTransactionId" IS NULL)
        ),
        CONSTRAINT "Expense_status_shape_check" CHECK (
          ("status" <> 'registered' OR "paidOn" IS NULL)
          AND ("status" <> 'paid' OR "paidOn" IS NOT NULL)
        ),
        CONSTRAINT "Expense_payTransaction_distinct_check" CHECK (
          "payTransactionId" IS DISTINCT FROM "registerTransactionId"
        ),
        -- Los campos de la anulacion existen si y solo si el gasto esta anulado; la nota es opcional.
        CONSTRAINT "Expense_void_check" CHECK (
          ("status" = 'void') = ("voidedAt" IS NOT NULL)
          AND ("status" = 'void') = ("voidReasonCode" IS NOT NULL)
          AND ("voidNote" IS NULL OR "status" = 'void')
        ),
        CONSTRAINT "Expense_voidReasonCode_check" CHECK (
          "voidReasonCode" IS NULL OR "voidReasonCode" IN (${sqlList(REVERSAL_REASON_CODES)})
        ),
        CONSTRAINT "Expense_voidNote_check" CHECK (
          "voidNote" IS NULL
          OR (char_length("voidNote") BETWEEN 1 AND ${String(PAYMENT_REVERSAL_NOTE_MAX)} AND "voidNote" !~ '[[:cntrl:]]')
        ),
        -- Obligatoria, de 8 a 100 caracteres ASCII visibles (el header Idempotency-Key).
        CONSTRAINT "Expense_idempotencyKey_check" CHECK (
          char_length("idempotencyKey") BETWEEN 8 AND 100 AND "idempotencyKey" ~ '^[\\x21-\\x7E]+$'
        ),
        CONSTRAINT "Expense_requestHash_check" CHECK ("requestHash" ~ '^[0-9a-f]{64}$')
      );
      CREATE UNIQUE INDEX "Expense_payTransactionId_key" ON "Expense" ("tenantId", "payTransactionId")
        WHERE "payTransactionId" IS NOT NULL;
      CREATE INDEX "Expense_tenant_status_incurredOn_idx" ON "Expense" ("tenantId", "status", "incurredOn" DESC);
      CREATE INDEX "Expense_tenant_property_idx" ON "Expense" ("tenantId", "propertyId") WHERE "propertyId" IS NOT NULL;
      CREATE INDEX "Expense_tenant_contract_idx" ON "Expense" ("tenantId", "contractId") WHERE "contractId" IS NOT NULL;
      CREATE INDEX "Expense_tenant_supplier_idx" ON "Expense" ("tenantId", "supplierId") WHERE "supplierId" IS NOT NULL;
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // OwnerSettlement (I9): una liquidacion por propietario y moneda. Los totales salen de las lineas (disparador diferido). El texto
    // de lo que se excluyo del borrador son solo IDs de partes. Sin datos personales: el PDF resuelve los nombres al renderizar.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "OwnerSettlement" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "ownerPersonId" uuid NOT NULL,
        "currency" text NOT NULL,
        "status" text NOT NULL DEFAULT 'draft',
        "cutoffDate" date NOT NULL,
        "number" integer,
        "excludedItems" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "grossAmount" bigint NOT NULL DEFAULT 0,
        "lateFeeAmount" bigint NOT NULL DEFAULT 0,
        "feeAmount" bigint NOT NULL DEFAULT 0,
        "expenseAmount" bigint NOT NULL DEFAULT 0,
        "carryoverAmount" bigint NOT NULL DEFAULT 0,
        "netAmount" bigint NOT NULL DEFAULT 0,
        "carriedIntoSettlementId" uuid,
        "emailedAt" timestamptz,
        "issuedOn" date,
        "issuedBy" uuid,
        "paidOn" date,
        "paidBy" uuid,
        "paidCashAccountId" uuid,
        "paymentReference" text,
        "payTransactionId" uuid,
        "payAttempt" smallint NOT NULL DEFAULT 0,
        "documentId" uuid,
        "voidedAt" timestamptz,
        "createdBy" uuid,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "OwnerSettlement_id_tenantId_key" UNIQUE ("id", "tenantId"),
        CONSTRAINT "OwnerSettlement_number_key" UNIQUE ("tenantId", "number"),
        CONSTRAINT "OwnerSettlement_owner_fkey" FOREIGN KEY ("ownerPersonId", "tenantId")
          REFERENCES "Person" ("id", "tenantId"),
        CONSTRAINT "OwnerSettlement_carriedInto_fkey" FOREIGN KEY ("carriedIntoSettlementId", "tenantId")
          REFERENCES "OwnerSettlement" ("id", "tenantId"),
        CONSTRAINT "OwnerSettlement_paidCashAccount_fkey" FOREIGN KEY ("paidCashAccountId", "tenantId")
          REFERENCES "CashAccount" ("id", "tenantId"),
        CONSTRAINT "OwnerSettlement_payTransaction_fkey" FOREIGN KEY ("payTransactionId", "tenantId")
          REFERENCES "LedgerTransaction" ("id", "tenantId"),
        CONSTRAINT "OwnerSettlement_document_fkey" FOREIGN KEY ("documentId", "tenantId")
          REFERENCES "Document" ("id", "tenantId"),
        CONSTRAINT "OwnerSettlement_issuedBy_fkey" FOREIGN KEY ("issuedBy", "tenantId")
          REFERENCES "User" ("id", "tenantId"),
        CONSTRAINT "OwnerSettlement_paidBy_fkey" FOREIGN KEY ("paidBy", "tenantId")
          REFERENCES "User" ("id", "tenantId"),
        CONSTRAINT "OwnerSettlement_createdBy_fkey" FOREIGN KEY ("createdBy", "tenantId")
          REFERENCES "User" ("id", "tenantId"),
        CONSTRAINT "OwnerSettlement_status_check" CHECK ("status" IN (${sqlList(SETTLEMENT_STATUSES)})),
        CONSTRAINT "OwnerSettlement_currency_check" CHECK ("currency" IN (${sqlList(MANAGEMENT_CURRENCIES)})),
        CONSTRAINT "OwnerSettlement_number_check" CHECK (
          "number" IS NULL OR "number" BETWEEN 1 AND ${String(MANAGEMENT_SEQUENCE_MAX_VALUE)}
        ),
        -- El numero y la fecha de emision van juntos (una anulada que nunca se emitio no tiene ninguno).
        CONSTRAINT "OwnerSettlement_issued_pair_check" CHECK (("number" IS NULL) = ("issuedOn" IS NULL)),
        -- Totales: bruto, punitorios y honorarios pueden ser de cualquier signo (reversas); los gastos restan (>= 0) y el arrastre es
        -- una deuda (<= 0). El neto es la suma con signo y puede ser negativo.
        CONSTRAINT "OwnerSettlement_amounts_check" CHECK (
          "grossAmount" BETWEEN -${AMOUNT_MAX} AND ${AMOUNT_MAX}
          AND "lateFeeAmount" BETWEEN -${AMOUNT_MAX} AND ${AMOUNT_MAX}
          AND "feeAmount" BETWEEN -${AMOUNT_MAX} AND ${AMOUNT_MAX}
          AND "expenseAmount" BETWEEN 0 AND ${AMOUNT_MAX}
          AND "carryoverAmount" BETWEEN -${AMOUNT_MAX} AND 0
        ),
        CONSTRAINT "OwnerSettlement_net_check" CHECK (
          "netAmount" = "grossAmount" + "lateFeeAmount" - "feeAmount" - "expenseAmount" + "carryoverAmount"
        ),
        CONSTRAINT "OwnerSettlement_payAttempt_check" CHECK ("payAttempt" BETWEEN 0 AND 99),
        CONSTRAINT "OwnerSettlement_carriedInto_distinct_check" CHECK ("carriedIntoSettlementId" IS DISTINCT FROM "id"),
        CONSTRAINT "OwnerSettlement_paymentReference_check" CHECK (
          "paymentReference" IS NULL
          OR (char_length("paymentReference") BETWEEN 1 AND ${String(SETTLEMENT_PAYMENT_REFERENCE_MAX)}
              AND "paymentReference" !~ '[[:cntrl:]]')
        ),
        -- Solo IDs de partes (nada personal), a lo sumo MAX_SETTLEMENT_EXCLUSIONS, cada una con su tipo y su uuid.
        CONSTRAINT "OwnerSettlement_excludedItems_check" CHECK (
          jsonb_typeof("excludedItems") = 'array'
          AND jsonb_array_length("excludedItems") <= ${String(MAX_SETTLEMENT_EXCLUSIONS)}
          AND jsonb_array_length("excludedItems") = jsonb_array_length(jsonb_path_query_array(
            "excludedItems",
            '$[*] ? (${EXCLUSION_TYPES_FILTER}) ? (@.referenceId like_regex "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")'
          ))
        ),
        -- Forma de cada estado (L18): lo que existe en cada uno.
        CONSTRAINT "OwnerSettlement_status_shape_check" CHECK (
          CASE "status"
            WHEN 'draft' THEN
              "number" IS NULL AND "issuedBy" IS NULL AND "paidOn" IS NULL AND "paidBy" IS NULL AND "paidCashAccountId" IS NULL
              AND "paymentReference" IS NULL AND "payTransactionId" IS NULL AND "documentId" IS NULL AND "emailedAt" IS NULL
              AND "carriedIntoSettlementId" IS NULL AND "voidedAt" IS NULL AND "payAttempt" = 0
            WHEN 'issued' THEN
              "number" IS NOT NULL AND "paidOn" IS NULL AND "paidBy" IS NULL AND "paidCashAccountId" IS NULL
              AND "paymentReference" IS NULL AND "payTransactionId" IS NULL AND "carriedIntoSettlementId" IS NULL
              AND "voidedAt" IS NULL
            WHEN 'paid' THEN
              "number" IS NOT NULL AND "paidOn" IS NOT NULL AND "payAttempt" >= 1 AND "voidedAt" IS NULL
              AND ("netAmount" > 0) = ("paidCashAccountId" IS NOT NULL)
              AND ("netAmount" > 0) = ("payTransactionId" IS NOT NULL)
              AND ("netAmount" > 0 OR "paymentReference" IS NULL)
              AND ("netAmount" <= 0 OR "carriedIntoSettlementId" IS NULL)
            WHEN 'void' THEN
              "voidedAt" IS NOT NULL AND "paidOn" IS NULL AND "paidBy" IS NULL AND "paidCashAccountId" IS NULL
              AND "paymentReference" IS NULL AND "payTransactionId" IS NULL AND "carriedIntoSettlementId" IS NULL
            ELSE false
          END
        )
      );
      -- Un solo borrador por propietario y moneda (L18-01).
      CREATE UNIQUE INDEX "OwnerSettlement_one_draft_key" ON "OwnerSettlement" ("tenantId", "ownerPersonId", "currency")
        WHERE "status" = 'draft';
      CREATE UNIQUE INDEX "OwnerSettlement_payTransactionId_key" ON "OwnerSettlement" ("tenantId", "payTransactionId")
        WHERE "payTransactionId" IS NOT NULL;
      CREATE INDEX "OwnerSettlement_tenant_owner_status_idx" ON "OwnerSettlement" ("tenantId", "ownerPersonId", "status");
      CREATE INDEX "OwnerSettlement_tenant_carriedInto_idx" ON "OwnerSettlement" ("tenantId", "carriedIntoSettlementId")
        WHERE "carriedIntoSettlementId" IS NOT NULL;
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // ExpenseOwnerShare: lo que le toca a cada titular de un gasto de propietario o inquilino, y la unidad que luego entra a una
    // liquidacion. Solo cambian `settlementId` y `voidedAt` (una vez). Nace sin liquidar.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "ExpenseOwnerShare" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "expenseId" uuid NOT NULL,
        "ownerPersonId" uuid NOT NULL,
        "amount" bigint NOT NULL,
        "settlementId" uuid,
        "voidedAt" timestamptz,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "ExpenseOwnerShare_id_tenantId_key" UNIQUE ("id", "tenantId"),
        -- Una parte por titular y gasto.
        CONSTRAINT "ExpenseOwnerShare_expense_owner_key" UNIQUE ("tenantId", "expenseId", "ownerPersonId"),
        CONSTRAINT "ExpenseOwnerShare_expense_fkey" FOREIGN KEY ("expenseId", "tenantId")
          REFERENCES "Expense" ("id", "tenantId"),
        CONSTRAINT "ExpenseOwnerShare_owner_fkey" FOREIGN KEY ("ownerPersonId", "tenantId")
          REFERENCES "Person" ("id", "tenantId"),
        CONSTRAINT "ExpenseOwnerShare_settlement_fkey" FOREIGN KEY ("settlementId", "tenantId")
          REFERENCES "OwnerSettlement" ("id", "tenantId"),
        CONSTRAINT "ExpenseOwnerShare_amount_check" CHECK ("amount" >= 1 AND "amount" <= ${AMOUNT_MAX})
      );
      CREATE INDEX "ExpenseOwnerShare_tenant_expense_idx" ON "ExpenseOwnerShare" ("tenantId", "expenseId");
      -- «Lo pendiente de liquidar» de un propietario.
      CREATE INDEX "ExpenseOwnerShare_tenant_owner_pending_idx" ON "ExpenseOwnerShare" ("tenantId", "ownerPersonId")
        WHERE "settlementId" IS NULL AND "voidedAt" IS NULL;
      CREATE INDEX "ExpenseOwnerShare_tenant_settlement_idx" ON "ExpenseOwnerShare" ("tenantId", "settlementId")
        WHERE "settlementId" IS NOT NULL;
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // SettlementLine: la foto de la liquidacion. Importe CON SIGNO (tal como suma al neto). Sin nombres ni textos.
    // `referenceId` es polimorfico (no hay FK): el disparador verifica que la parte exista, sea del mismo propietario y moneda y que el
    // importe sea el de la parte.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "SettlementLine" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "settlementId" uuid NOT NULL,
        "position" integer NOT NULL,
        "kind" text NOT NULL,
        "referenceType" text NOT NULL,
        "referenceId" uuid NOT NULL,
        "contractId" uuid,
        "propertyId" uuid,
        "periodMonth" date,
        "amount" bigint NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "SettlementLine_id_tenantId_key" UNIQUE ("id", "tenantId"),
        CONSTRAINT "SettlementLine_position_key" UNIQUE ("tenantId", "settlementId", "position"),
        -- Un item aporta a lo sumo una linea de cada tipo (cobrado, punitorios y honorarios de una misma parte son tres lineas).
        CONSTRAINT "SettlementLine_reference_key" UNIQUE ("tenantId", "settlementId", "referenceType", "referenceId", "kind"),
        CONSTRAINT "SettlementLine_settlement_fkey" FOREIGN KEY ("settlementId", "tenantId")
          REFERENCES "OwnerSettlement" ("id", "tenantId"),
        CONSTRAINT "SettlementLine_contract_fkey" FOREIGN KEY ("contractId", "tenantId")
          REFERENCES "LeaseContract" ("id", "tenantId"),
        CONSTRAINT "SettlementLine_property_fkey" FOREIGN KEY ("propertyId", "tenantId")
          REFERENCES "Property" ("id", "tenantId"),
        CONSTRAINT "SettlementLine_position_check" CHECK ("position" >= 1),
        CONSTRAINT "SettlementLine_kind_check" CHECK ("kind" IN (${sqlList(SETTLEMENT_LINE_KINDS)})),
        CONSTRAINT "SettlementLine_referenceType_check" CHECK (
          "referenceType" IN (${sqlList(SETTLEMENT_LINE_REFERENCE_TYPES)})
        ),
        CONSTRAINT "SettlementLine_kind_reference_check" CHECK (
          ("kind" IN ('collection', 'late_fee', 'fee', 'reversal') AND "referenceType" = 'payment_owner_share')
          OR ("kind" = 'expense' AND "referenceType" = 'expense_owner_share')
          OR ("kind" = 'carryover' AND "referenceType" = 'owner_settlement')
        ),
        -- Signo por tipo: lo cobrado suma; el gasto, el arrastre y la reversa restan; punitorios y honorarios pueden ir en cualquiera
        -- (una reversa devuelve honorarios). Nunca cero: un importe nulo no genera linea.
        CONSTRAINT "SettlementLine_amount_check" CHECK (
          "amount" BETWEEN -${AMOUNT_MAX} AND ${AMOUNT_MAX}
          AND (
            ("kind" = 'collection' AND "amount" > 0)
            OR ("kind" IN ('reversal', 'expense', 'carryover') AND "amount" < 0)
            OR ("kind" IN ('late_fee', 'fee') AND "amount" <> 0)
          )
        ),
        -- Para agrupar el PDF: el cobrado lleva contrato e inmueble; el arrastre, ninguno de los tres.
        CONSTRAINT "SettlementLine_grouping_check" CHECK (
          CASE
            WHEN "kind" = 'carryover' THEN "contractId" IS NULL AND "propertyId" IS NULL AND "periodMonth" IS NULL
            WHEN "kind" IN ('collection', 'late_fee', 'fee', 'reversal') THEN "contractId" IS NOT NULL AND "propertyId" IS NOT NULL
            ELSE true
          END
        ),
        CONSTRAINT "SettlementLine_periodMonth_check" CHECK (
          "periodMonth" IS NULL OR extract(day FROM "periodMonth") = 1
        )
      );
      CREATE INDEX "SettlementLine_tenant_reference_idx" ON "SettlementLine" ("tenantId", "referenceType", "referenceId");
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // CashTransfer: traspaso entre cajas (deposito, entre cuentas o retiro de fondos propios, asiento E). `idempotencyKey` y
    // `requestHash` como en LeasePayment. Los campos de la reversa viven aca (nunca en el libro).
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "CashTransfer" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "kind" text NOT NULL,
        "fromCashAccountId" uuid NOT NULL,
        "toCashAccountId" uuid NOT NULL,
        "amount" bigint NOT NULL,
        "feesRecognizedAmount" bigint NOT NULL DEFAULT 0,
        "occurredOn" date NOT NULL,
        "reference" text,
        "idempotencyKey" text NOT NULL,
        "requestHash" text NOT NULL,
        "transactionId" uuid NOT NULL,
        "status" text NOT NULL DEFAULT 'posted',
        "reversalTransactionId" uuid,
        "reversedAt" timestamptz,
        "reversalReasonCode" text,
        "reversalNote" text,
        "createdBy" uuid,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "CashTransfer_id_tenantId_key" UNIQUE ("id", "tenantId"),
        CONSTRAINT "CashTransfer_idempotencyKey_key" UNIQUE ("tenantId", "idempotencyKey"),
        -- Un asiento por traspaso.
        CONSTRAINT "CashTransfer_transactionId_key" UNIQUE ("tenantId", "transactionId"),
        CONSTRAINT "CashTransfer_fromCashAccount_fkey" FOREIGN KEY ("fromCashAccountId", "tenantId")
          REFERENCES "CashAccount" ("id", "tenantId"),
        CONSTRAINT "CashTransfer_toCashAccount_fkey" FOREIGN KEY ("toCashAccountId", "tenantId")
          REFERENCES "CashAccount" ("id", "tenantId"),
        CONSTRAINT "CashTransfer_transaction_fkey" FOREIGN KEY ("transactionId", "tenantId")
          REFERENCES "LedgerTransaction" ("id", "tenantId"),
        CONSTRAINT "CashTransfer_reversalTransaction_fkey" FOREIGN KEY ("reversalTransactionId", "tenantId")
          REFERENCES "LedgerTransaction" ("id", "tenantId"),
        CONSTRAINT "CashTransfer_createdBy_fkey" FOREIGN KEY ("createdBy", "tenantId")
          REFERENCES "User" ("id", "tenantId"),
        CONSTRAINT "CashTransfer_kind_check" CHECK ("kind" IN (${sqlList(CASH_TRANSFER_KINDS)})),
        CONSTRAINT "CashTransfer_status_check" CHECK ("status" IN (${sqlList(CASH_TRANSFER_STATUSES)})),
        CONSTRAINT "CashTransfer_accounts_distinct_check" CHECK ("fromCashAccountId" <> "toCashAccountId"),
        CONSTRAINT "CashTransfer_amount_check" CHECK ("amount" >= 1 AND "amount" <= ${AMOUNT_MAX}),
        -- Los honorarios reconocidos son parte del monto y solo existen en el retiro de fondos propios (asiento E).
        CONSTRAINT "CashTransfer_fees_check" CHECK (
          "feesRecognizedAmount" >= 0 AND "feesRecognizedAmount" <= "amount"
          AND ("kind" = 'own_funds_withdrawal' OR "feesRecognizedAmount" = 0)
        ),
        CONSTRAINT "CashTransfer_reference_check" CHECK (
          "reference" IS NULL
          OR (char_length("reference") BETWEEN 1 AND ${String(CASH_TRANSFER_REFERENCE_MAX)} AND "reference" !~ '[[:cntrl:]]')
        ),
        -- Obligatoria, de 8 a 100 caracteres ASCII visibles (el header Idempotency-Key).
        CONSTRAINT "CashTransfer_idempotencyKey_check" CHECK (
          char_length("idempotencyKey") BETWEEN 8 AND 100 AND "idempotencyKey" ~ '^[\\x21-\\x7E]+$'
        ),
        CONSTRAINT "CashTransfer_requestHash_check" CHECK ("requestHash" ~ '^[0-9a-f]{64}$'),
        -- Los campos de reversa existen si y solo si el traspaso esta revertido; la nota es opcional.
        CONSTRAINT "CashTransfer_reversal_check" CHECK (
          ("status" = 'reversed') = ("reversedAt" IS NOT NULL)
          AND ("status" = 'reversed') = ("reversalTransactionId" IS NOT NULL)
          AND ("status" = 'reversed') = ("reversalReasonCode" IS NOT NULL)
          AND ("reversalNote" IS NULL OR "status" = 'reversed')
        ),
        CONSTRAINT "CashTransfer_reversalTransaction_distinct_check" CHECK (
          "reversalTransactionId" IS DISTINCT FROM "transactionId"
        ),
        CONSTRAINT "CashTransfer_reversalReasonCode_check" CHECK (
          "reversalReasonCode" IS NULL OR "reversalReasonCode" IN (${sqlList(REVERSAL_REASON_CODES)})
        ),
        CONSTRAINT "CashTransfer_reversalNote_check" CHECK (
          "reversalNote" IS NULL
          OR (char_length("reversalNote") BETWEEN 1 AND ${String(PAYMENT_REVERSAL_NOTE_MAX)} AND "reversalNote" !~ '[[:cntrl:]]')
        )
      );
      CREATE INDEX "CashTransfer_tenant_occurredOn_idx" ON "CashTransfer" ("tenantId", "occurredOn" DESC);
      CREATE INDEX "CashTransfer_tenant_from_idx" ON "CashTransfer" ("tenantId", "fromCashAccountId");
      CREATE INDEX "CashTransfer_tenant_to_idx" ON "CashTransfer" ("tenantId", "toCashAccountId");
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // FK que las migraciones anteriores dejaron abiertas (la tabla destino nacia aca).
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      ALTER TABLE "PaymentOwnerShare"
        ADD CONSTRAINT "PaymentOwnerShare_settlement_fkey" FOREIGN KEY ("settlementId", "tenantId")
          REFERENCES "OwnerSettlement" ("id", "tenantId");
      ALTER TABLE "ContractLineTemplate"
        ADD CONSTRAINT "ContractLineTemplate_reimbursesExpense_fkey" FOREIGN KEY ("reimbursesExpenseId", "tenantId")
          REFERENCES "Expense" ("id", "tenantId");
      ALTER TABLE "InstallmentLine"
        ADD CONSTRAINT "InstallmentLine_reimbursesExpense_fkey" FOREIGN KEY ("reimbursesExpenseId", "tenantId")
          REFERENCES "Expense" ("id", "tenantId");
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // Disparadores del gasto y de sus partes.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      -- Expense, INSERT: el contrato es de la moneda del gasto y del inmueble del gasto; el proveedor tiene el rol supplier. Con el padre
      -- inexistente o de otro tenant no opina: lo frena la FK compuesta (23503). Solo \`app\`: nace registered.
      -- UPDATE (solo \`app\`): registered -> paid (caja de la moneda y la custodia que corresponde; EXPENSE_CUSTODY_MISMATCH), registered
      -- o paid -> void (sin partes en una liquidacion emitida o pagada; IN_ISSUED_SETTLEMENT); un gasto anulado no se modifica.
      CREATE FUNCTION expense_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          contract_currency text;
          contract_property uuid;
          supplier_roles text[];
          cash_currency text;
          cash_custody text;
          required_custody text;
        BEGIN
          IF TG_OP = 'INSERT' THEN
            IF current_user <> '${OWNER}' AND (
              NEW."status" <> 'registered' OR NEW."paidOn" IS NOT NULL OR NEW."voidedAt" IS NOT NULL
            ) THEN
              RAISE EXCEPTION 'un gasto nace registered'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'Expense_status_insert_check';
            END IF;
            IF NEW."contractId" IS NOT NULL THEN
              SELECT c."currency", c."propertyId" INTO contract_currency, contract_property FROM public."LeaseContract" c
               WHERE c."id" = NEW."contractId" AND c."tenantId" = NEW."tenantId";
              IF FOUND THEN
                IF contract_currency <> NEW."currency" THEN
                  RAISE EXCEPTION 'el gasto y el contrato deben ser de la misma moneda'
                    USING ERRCODE = 'check_violation', CONSTRAINT = 'Expense_contract_currency_check';
                END IF;
                IF NEW."propertyId" IS NOT NULL AND contract_property <> NEW."propertyId" THEN
                  RAISE EXCEPTION 'el contrato del gasto debe ser del inmueble del gasto'
                    USING ERRCODE = 'check_violation', CONSTRAINT = 'Expense_contract_property_check';
                END IF;
              END IF;
            END IF;
            IF NEW."supplierId" IS NOT NULL THEN
              SELECT p."roles" INTO supplier_roles FROM public."Person" p
               WHERE p."id" = NEW."supplierId" AND p."tenantId" = NEW."tenantId";
              IF FOUND AND NOT ('supplier' = ANY (supplier_roles)) THEN
                RAISE EXCEPTION 'el proveedor del gasto debe tener el rol supplier'
                  USING ERRCODE = 'check_violation', CONSTRAINT = 'Expense_supplier_role_check';
              END IF;
            END IF;
            RETURN NEW;
          END IF;
          IF current_user = '${OWNER}' THEN
            RETURN NEW;
          END IF;
          IF NEW."id" IS DISTINCT FROM OLD."id"
             OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             OR NEW."chargedTo" IS DISTINCT FROM OLD."chargedTo"
             OR NEW."propertyId" IS DISTINCT FROM OLD."propertyId"
             OR NEW."contractId" IS DISTINCT FROM OLD."contractId"
             OR NEW."supplierId" IS DISTINCT FROM OLD."supplierId"
             OR NEW."category" IS DISTINCT FROM OLD."category"
             OR NEW."description" IS DISTINCT FROM OLD."description"
             OR NEW."amount" IS DISTINCT FROM OLD."amount"
             OR NEW."currency" IS DISTINCT FROM OLD."currency"
             OR NEW."incurredOn" IS DISTINCT FROM OLD."incurredOn"
             OR NEW."registerTransactionId" IS DISTINCT FROM OLD."registerTransactionId"
             OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
             OR NEW."requestHash" IS DISTINCT FROM OLD."requestHash"
             OR NEW."createdBy" IS DISTINCT FROM OLD."createdBy"
             OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
            RAISE EXCEPTION 'de un gasto solo cambian el estado, el pago y la anulacion'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Expense_immutable_columns_check';
          END IF;
          IF OLD."status" = 'void' THEN
            RAISE EXCEPTION 'un gasto anulado no se modifica'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Expense_void_immutable_check';
          END IF;
          IF OLD."status" = 'registered' AND NEW."status" = 'paid' THEN
            SELECT a."currency", a."custody" INTO cash_currency, cash_custody FROM public."CashAccount" a
             WHERE a."id" = NEW."paidCashAccountId" AND a."tenantId" = NEW."tenantId";
            IF FOUND THEN
              IF cash_currency <> NEW."currency" THEN
                RAISE EXCEPTION 'la caja y el gasto deben ser de la misma moneda'
                  USING ERRCODE = 'check_violation', CONSTRAINT = 'Expense_cash_currency_check';
              END IF;
              required_custody := CASE WHEN NEW."chargedTo" = 'agency' THEN 'own' ELSE 'third_party' END;
              IF cash_custody <> required_custody THEN
                RAISE EXCEPTION 'un gasto de la inmobiliaria se paga con caja propia y uno de propietario o inquilino, con caja de terceros'
                  USING ERRCODE = 'check_violation', CONSTRAINT = 'Expense_custody_check';
              END IF;
            END IF;
            IF NEW."voidedAt" IS NOT NULL THEN
              RAISE EXCEPTION 'un gasto no se paga y se anula a la vez'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'Expense_status_transition_check';
            END IF;
            RETURN NEW;
          END IF;
          IF NEW."status" = 'void' AND OLD."status" IN ('registered', 'paid') THEN
            IF NEW."paidOn" IS DISTINCT FROM OLD."paidOn"
               OR NEW."paidCashAccountId" IS DISTINCT FROM OLD."paidCashAccountId"
               OR NEW."payTransactionId" IS DISTINCT FROM OLD."payTransactionId" THEN
              RAISE EXCEPTION 'anular un gasto no cambia los datos de su pago'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'Expense_void_pay_columns_check';
            END IF;
            IF EXISTS (
              SELECT 1 FROM public."ExpenseOwnerShare" s
               WHERE s."expenseId" = OLD."id" AND s."tenantId" = OLD."tenantId" AND s."settlementId" IS NOT NULL
            ) THEN
              RAISE EXCEPTION 'el gasto esta en una liquidacion emitida: se anula antes la liquidacion'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'Expense_in_settlement_check';
            END IF;
            RETURN NEW;
          END IF;
          IF NEW."status" = OLD."status" THEN
            IF NEW."paidOn" IS DISTINCT FROM OLD."paidOn"
               OR NEW."paidCashAccountId" IS DISTINCT FROM OLD."paidCashAccountId"
               OR NEW."payTransactionId" IS DISTINCT FROM OLD."payTransactionId"
               OR NEW."voidedAt" IS DISTINCT FROM OLD."voidedAt"
               OR NEW."voidReasonCode" IS DISTINCT FROM OLD."voidReasonCode"
               OR NEW."voidNote" IS DISTINCT FROM OLD."voidNote" THEN
              RAISE EXCEPTION 'un gasto no cambia su pago ni su anulacion sin cambiar de estado'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'Expense_immutable_columns_check';
            END IF;
            RETURN NEW;
          END IF;
          RAISE EXCEPTION 'un gasto solo pasa de registered a paid, y de registered o paid a void'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'Expense_status_transition_check';
        END;
        $fn$;
      CREATE TRIGGER "Expense_guard" BEFORE INSERT OR UPDATE ON "Expense"
        FOR EACH ROW EXECUTE FUNCTION expense_guard();

      -- Diferido (al COMMIT) sobre Expense y ExpenseOwnerShare, SIN excepcion del migrator: un gasto de propietario o inquilino tiene
      -- partes que suman su monto; uno de la inmobiliaria no tiene; las partes estan anuladas si y solo si el gasto esta anulado.
      CREATE FUNCTION expense_complete_check() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          eid uuid;
          tid uuid := NEW."tenantId";
          ex record;
          share_count integer;
          share_sum numeric;
          voided_count integer;
        BEGIN
          IF TG_TABLE_NAME = 'Expense' THEN
            eid := NEW."id";
          ELSE
            eid := NEW."expenseId";
          END IF;
          SELECT e."chargedTo", e."status", e."amount" INTO ex FROM public."Expense" e WHERE e."id" = eid AND e."tenantId" = tid;
          IF NOT FOUND THEN
            RETURN NULL;
          END IF;
          SELECT count(*), COALESCE(sum(s."amount"), 0), count(*) FILTER (WHERE s."voidedAt" IS NOT NULL)
            INTO share_count, share_sum, voided_count FROM public."ExpenseOwnerShare" s
           WHERE s."expenseId" = eid AND s."tenantId" = tid;
          IF ex."chargedTo" = 'agency' THEN
            IF share_count <> 0 THEN
              RAISE EXCEPTION 'un gasto de la inmobiliaria no tiene partes por propietario'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'Expense_shares_agency_check';
            END IF;
            RETURN NULL;
          END IF;
          IF share_count = 0 OR share_sum <> ex."amount" THEN
            RAISE EXCEPTION 'las partes del gasto deben sumar su monto (% de %)', share_sum, ex."amount"
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Expense_shares_sum_check';
          END IF;
          IF (ex."status" = 'void' AND voided_count <> share_count) OR (ex."status" <> 'void' AND voided_count <> 0) THEN
            RAISE EXCEPTION 'las partes de un gasto estan anuladas si y solo si el gasto esta anulado'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Expense_shares_void_check';
          END IF;
          RETURN NULL;
        END;
        $fn$;
      CREATE CONSTRAINT TRIGGER "Expense_complete" AFTER INSERT OR UPDATE ON "Expense"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION expense_complete_check();
      CREATE CONSTRAINT TRIGGER "ExpenseOwnerShare_complete" AFTER INSERT OR UPDATE ON "ExpenseOwnerShare"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION expense_complete_check();

      -- ExpenseOwnerShare, INSERT (todos los roles): el gasto no es de la inmobiliaria y el titular lo es del contrato del gasto (si hay)
      -- o del inmueble. Solo \`app\`: nace sin liquidar y sin anular, y solo se agregan partes a un gasto registrado.
      -- UPDATE (solo \`app\`): unicamente cambian \`settlementId\` y \`voidedAt\`; \`voidedAt\` se fija una vez.
      CREATE FUNCTION expense_owner_share_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          ex record;
        BEGIN
          IF TG_OP = 'INSERT' THEN
            SELECT e."chargedTo", e."contractId", e."propertyId", e."status" INTO ex FROM public."Expense" e
             WHERE e."id" = NEW."expenseId" AND e."tenantId" = NEW."tenantId";
            IF NOT FOUND THEN
              RETURN NEW;
            END IF;
            IF ex."chargedTo" = 'agency' THEN
              RAISE EXCEPTION 'un gasto de la inmobiliaria no tiene partes por propietario'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'ExpenseOwnerShare_agency_check';
            END IF;
            IF ex."contractId" IS NOT NULL THEN
              IF NOT EXISTS (
                SELECT 1 FROM public."LeaseContractOwner" o
                 WHERE o."contractId" = ex."contractId" AND o."personId" = NEW."ownerPersonId" AND o."tenantId" = NEW."tenantId"
              ) THEN
                RAISE EXCEPTION 'la parte del gasto es de un titular del contrato'
                  USING ERRCODE = 'check_violation', CONSTRAINT = 'ExpenseOwnerShare_owner_check';
              END IF;
            ELSIF NOT EXISTS (
              SELECT 1 FROM public."PropertyOwner" o
               WHERE o."propertyId" = ex."propertyId" AND o."personId" = NEW."ownerPersonId" AND o."tenantId" = NEW."tenantId"
            ) THEN
              RAISE EXCEPTION 'la parte del gasto es de un titular del inmueble'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'ExpenseOwnerShare_owner_check';
            END IF;
            IF current_user <> '${OWNER}' THEN
              IF NEW."settlementId" IS NOT NULL OR NEW."voidedAt" IS NOT NULL THEN
                RAISE EXCEPTION 'una parte nace sin liquidar y sin anular'
                  USING ERRCODE = 'check_violation', CONSTRAINT = 'ExpenseOwnerShare_insert_check';
              END IF;
              IF ex."status" <> 'registered' THEN
                RAISE EXCEPTION 'las partes se agregan a un gasto registrado'
                  USING ERRCODE = 'check_violation', CONSTRAINT = 'ExpenseOwnerShare_expense_status_check';
              END IF;
            END IF;
            RETURN NEW;
          END IF;
          IF current_user = '${OWNER}' THEN
            RETURN NEW;
          END IF;
          IF NEW."id" IS DISTINCT FROM OLD."id"
             OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             OR NEW."expenseId" IS DISTINCT FROM OLD."expenseId"
             OR NEW."ownerPersonId" IS DISTINCT FROM OLD."ownerPersonId"
             OR NEW."amount" IS DISTINCT FROM OLD."amount"
             OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
            RAISE EXCEPTION 'de una parte solo cambian la liquidacion y la anulacion'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'ExpenseOwnerShare_immutable_columns_check';
          END IF;
          IF OLD."voidedAt" IS NOT NULL AND NEW."voidedAt" IS DISTINCT FROM OLD."voidedAt" THEN
            RAISE EXCEPTION 'una parte anulada no se modifica'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'ExpenseOwnerShare_voidedAt_check';
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "ExpenseOwnerShare_guard" BEFORE INSERT OR UPDATE ON "ExpenseOwnerShare"
        FOR EACH ROW EXECUTE FUNCTION expense_owner_share_guard();

      -- Marca y liberacion de una parte (PaymentOwnerShare y ExpenseOwnerShare), solo \`app\`: una parte marcada con una liquidacion no se
      -- anula (se anula antes la liquidacion); una anulada no se marca; la liquidacion es del mismo propietario y moneda; una parte no
      -- pasa de una liquidacion a otra sin liberarse (INV-12). Que la marca coincida con las lineas lo exige el diferido de mas abajo.
      CREATE FUNCTION owner_share_mark_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          st record;
          share_currency text;
        BEGIN
          IF current_user = '${OWNER}' THEN
            RETURN NEW;
          END IF;
          IF NEW."voidedAt" IS DISTINCT FROM OLD."voidedAt" AND (OLD."settlementId" IS NOT NULL OR NEW."settlementId" IS NOT NULL) THEN
            RAISE EXCEPTION 'una parte incluida en una liquidacion no se anula: se anula antes la liquidacion'
              USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_voided_in_settlement_check';
          END IF;
          IF NEW."settlementId" IS NOT DISTINCT FROM OLD."settlementId" OR NEW."settlementId" IS NULL THEN
            RETURN NEW;
          END IF;
          IF OLD."settlementId" IS NOT NULL THEN
            RAISE EXCEPTION 'una parte ya esta en otra liquidacion: se libera antes'
              USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_settlement_taken_check';
          END IF;
          IF NEW."voidedAt" IS NOT NULL THEN
            RAISE EXCEPTION 'una parte anulada no se liquida'
              USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_voided_settlement_check';
          END IF;
          SELECT s."ownerPersonId", s."currency" INTO st FROM public."OwnerSettlement" s
           WHERE s."id" = NEW."settlementId" AND s."tenantId" = NEW."tenantId";
          IF NOT FOUND THEN
            RETURN NEW;
          END IF;
          IF st."ownerPersonId" <> NEW."ownerPersonId" THEN
            RAISE EXCEPTION 'la liquidacion es de otro propietario'
              USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_settlement_owner_check';
          END IF;
          IF TG_TABLE_NAME = 'PaymentOwnerShare' THEN
            SELECT c."currency" INTO share_currency FROM public."LeasePayment" p
              JOIN public."LeaseContract" c ON c."id" = p."contractId" AND c."tenantId" = p."tenantId"
             WHERE p."id" = NEW."paymentId" AND p."tenantId" = NEW."tenantId";
          ELSE
            SELECT e."currency" INTO share_currency FROM public."Expense" e
             WHERE e."id" = NEW."expenseId" AND e."tenantId" = NEW."tenantId";
          END IF;
          IF share_currency IS NOT NULL AND share_currency <> st."currency" THEN
            RAISE EXCEPTION 'la liquidacion es de otra moneda'
              USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_settlement_currency_check';
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "PaymentOwnerShare_mark_guard" BEFORE UPDATE ON "PaymentOwnerShare"
        FOR EACH ROW EXECUTE FUNCTION owner_share_mark_guard();
      CREATE TRIGGER "ExpenseOwnerShare_mark_guard" BEFORE UPDATE ON "ExpenseOwnerShare"
        FOR EACH ROW EXECUTE FUNCTION owner_share_mark_guard();
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // Disparadores de la liquidacion y de sus lineas.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      -- OwnerSettlement, INSERT: el propietario tiene el rol owner; solo \`app\` crea un borrador.
      -- UPDATE (solo \`app\`), maquina de estados de L18: draft -> draft | issued | void; issued -> issued | paid | void; paid -> paid |
      -- issued (reversa del pago, y solo si su resultado no se arrastro: O-59); void no se modifica. Un borrador cambia libremente salvo
      -- su identidad; desde que se emite son inmutables la fecha de corte, el numero, la emision, las exclusiones y los totales. El
      -- pago (paidOn, paidBy, caja, referencia, asiento) solo cambia al pagar y al revertir el pago; el intento de pago avanza de a uno
      -- (O-57) y la reversa lo conserva. El arrastre (carriedIntoSettlementId) solo se fija en una cerrada con neto <= 0 y no cambia de una
      -- liquidacion a otra sin liberarse. El PDF se guarda una vez y es de una liquidacion; el email solo se registra en una emitida o pagada.
      ${ownerSettlementGuardSql067("CREATE FUNCTION")}
      CREATE TRIGGER "OwnerSettlement_guard" BEFORE INSERT OR UPDATE ON "OwnerSettlement"
        FOR EACH ROW EXECUTE FUNCTION owner_settlement_guard();

      -- OwnerSettlement, diferido y SIN excepcion del migrator: el numero SIN SALTOS (no supera el ultimo valor entregado por
      -- ManagementSequence('settlement') y su antecesor existe; una anulada conserva el suyo y no se reutiliza).
      CREATE FUNCTION owner_settlement_number_check() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          cur_number integer;
          last_value integer;
        BEGIN
          SELECT s."number" INTO cur_number FROM public."OwnerSettlement" s
           WHERE s."id" = NEW."id" AND s."tenantId" = NEW."tenantId";
          IF NOT FOUND OR cur_number IS NULL THEN
            RETURN NULL;
          END IF;
          IF TG_OP = 'UPDATE' AND OLD."number" IS NOT DISTINCT FROM NEW."number" THEN
            RETURN NULL;
          END IF;
          SELECT q."lastValue" INTO last_value FROM public."ManagementSequence" q
           WHERE q."tenantId" = NEW."tenantId" AND q."name" = 'settlement';
          IF last_value IS NULL OR cur_number > last_value THEN
            RAISE EXCEPTION 'el numero de liquidacion sale de la secuencia settlement'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_sequence_check';
          END IF;
          IF cur_number > 1 AND NOT EXISTS (
            SELECT 1 FROM public."OwnerSettlement" s WHERE s."tenantId" = NEW."tenantId" AND s."number" = cur_number - 1
          ) THEN
            RAISE EXCEPTION 'la numeracion de liquidaciones no admite saltos'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_gapless_check';
          END IF;
          RETURN NULL;
        END;
        $fn$;
      CREATE CONSTRAINT TRIGGER "OwnerSettlement_number" AFTER INSERT OR UPDATE ON "OwnerSettlement"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION owner_settlement_number_check();

      -- Una liquidacion NUNCA se borra ni se trunca (para CUALQUIER rol): el numero de una anulada no se reutiliza.
      CREATE TRIGGER "OwnerSettlement_no_delete" BEFORE DELETE ON "OwnerSettlement"
        FOR EACH ROW EXECUTE FUNCTION ledger_append_only_row_guard();
      CREATE TRIGGER "OwnerSettlement_no_truncate" BEFORE TRUNCATE ON "OwnerSettlement"
        FOR EACH STATEMENT EXECUTE FUNCTION ledger_append_only_truncate_guard();

      -- Coherencia de UNA liquidacion (INV-12), la llaman los diferidos de mas abajo con cada liquidacion que el evento toco:
      --  - los totales de las columnas son los de sus lineas;
      --  - una issued o paid: sus lineas de partes y las partes marcadas con ella son las mismas (una parte marcada sin linea solo si
      --    todos sus importes son cero: un importe nulo no genera linea) y el resultado arrastrado coincide con sus lineas carryover
      --    (uno con neto cero se arrastra sin linea);
      --  - una draft o void: no tiene partes marcadas ni resultados arrastrados.
      CREATE FUNCTION owner_settlement_coherent(tid uuid, sid uuid) RETURNS void
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          s record;
          sums record;
        BEGIN
          SELECT st."status", st."grossAmount", st."lateFeeAmount", st."feeAmount", st."expenseAmount", st."carryoverAmount" INTO s
            FROM public."OwnerSettlement" st WHERE st."id" = sid AND st."tenantId" = tid;
          IF NOT FOUND THEN
            RETURN;
          END IF;
          SELECT COALESCE(sum(l."amount") FILTER (WHERE l."kind" IN ('collection', 'reversal')), 0) AS gross,
                 COALESCE(sum(l."amount") FILTER (WHERE l."kind" = 'late_fee'), 0) AS late_fee,
                 COALESCE(-sum(l."amount") FILTER (WHERE l."kind" = 'fee'), 0) AS fee,
                 COALESCE(-sum(l."amount") FILTER (WHERE l."kind" = 'expense'), 0) AS expense,
                 COALESCE(sum(l."amount") FILTER (WHERE l."kind" = 'carryover'), 0) AS carryover
            INTO sums FROM public."SettlementLine" l WHERE l."settlementId" = sid AND l."tenantId" = tid;
          IF s."grossAmount" <> sums.gross OR s."lateFeeAmount" <> sums.late_fee OR s."feeAmount" <> sums.fee
             OR s."expenseAmount" <> sums.expense OR s."carryoverAmount" <> sums.carryover THEN
            RAISE EXCEPTION 'los totales de la liquidacion deben salir de sus lineas'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_totals_check';
          END IF;
          IF s."status" IN ('draft', 'void') THEN
            IF EXISTS (SELECT 1 FROM public."PaymentOwnerShare" p WHERE p."settlementId" = sid AND p."tenantId" = tid)
               OR EXISTS (SELECT 1 FROM public."ExpenseOwnerShare" x WHERE x."settlementId" = sid AND x."tenantId" = tid)
               OR EXISTS (SELECT 1 FROM public."OwnerSettlement" r WHERE r."carriedIntoSettlementId" = sid AND r."tenantId" = tid) THEN
              RAISE EXCEPTION 'un borrador o una liquidacion anulada no tiene partes ni arrastres marcados'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_marks_check';
            END IF;
            RETURN;
          END IF;
          IF EXISTS (
            SELECT 1 FROM public."SettlementLine" l
             WHERE l."settlementId" = sid AND l."tenantId" = tid AND l."referenceType" = 'payment_owner_share'
               AND NOT EXISTS (
                 SELECT 1 FROM public."PaymentOwnerShare" p
                  WHERE p."id" = l."referenceId" AND p."tenantId" = tid AND p."settlementId" = sid)
          ) OR EXISTS (
            SELECT 1 FROM public."PaymentOwnerShare" p
             WHERE p."settlementId" = sid AND p."tenantId" = tid
               AND (p."grossAmount" <> 0 OR p."lateFeeAmount" <> 0 OR p."feeAmount" <> 0)
               AND NOT EXISTS (
                 SELECT 1 FROM public."SettlementLine" l
                  WHERE l."settlementId" = sid AND l."tenantId" = tid
                    AND l."referenceType" = 'payment_owner_share' AND l."referenceId" = p."id")
          ) THEN
            RAISE EXCEPTION 'las lineas de cobros y las partes de cobros marcadas con la liquidacion deben coincidir'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_payment_items_check';
          END IF;
          IF EXISTS (
            SELECT 1 FROM public."SettlementLine" l
             WHERE l."settlementId" = sid AND l."tenantId" = tid AND l."referenceType" = 'expense_owner_share'
               AND NOT EXISTS (
                 SELECT 1 FROM public."ExpenseOwnerShare" x
                  WHERE x."id" = l."referenceId" AND x."tenantId" = tid AND x."settlementId" = sid)
          ) OR EXISTS (
            SELECT 1 FROM public."ExpenseOwnerShare" x
             WHERE x."settlementId" = sid AND x."tenantId" = tid
               AND NOT EXISTS (
                 SELECT 1 FROM public."SettlementLine" l
                  WHERE l."settlementId" = sid AND l."tenantId" = tid
                    AND l."referenceType" = 'expense_owner_share' AND l."referenceId" = x."id")
          ) THEN
            RAISE EXCEPTION 'las lineas de gastos y las partes de gastos marcadas con la liquidacion deben coincidir'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_expense_items_check';
          END IF;
          IF EXISTS (
            SELECT 1 FROM public."SettlementLine" l
             WHERE l."settlementId" = sid AND l."tenantId" = tid AND l."referenceType" = 'owner_settlement'
               AND NOT EXISTS (
                 SELECT 1 FROM public."OwnerSettlement" r
                  WHERE r."id" = l."referenceId" AND r."tenantId" = tid AND r."carriedIntoSettlementId" = sid)
          ) OR EXISTS (
            SELECT 1 FROM public."OwnerSettlement" r
             WHERE r."carriedIntoSettlementId" = sid AND r."tenantId" = tid AND r."netAmount" <> 0
               AND NOT EXISTS (
                 SELECT 1 FROM public."SettlementLine" l
                  WHERE l."settlementId" = sid AND l."tenantId" = tid
                    AND l."referenceType" = 'owner_settlement' AND l."referenceId" = r."id")
          ) THEN
            RAISE EXCEPTION 'las lineas de arrastre y los resultados arrastrados a la liquidacion deben coincidir'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'OwnerSettlement_carryover_items_check';
          END IF;
        END;
        $fn$;

      -- Es SECURITY INVOKER (corre como el rol que escribe, bajo RLS) y solo la llama el disparador de abajo: la base no da EXECUTE a
      -- PUBLIC por defecto, asi que se lo damos a app explicitamente (la llamada anidada lo exige) y a nadie mas.
      REVOKE ALL ON FUNCTION owner_settlement_coherent(uuid, uuid) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION owner_settlement_coherent(uuid, uuid) TO ${DB_ROLES.app};

      -- Diferido y SIN excepcion del migrator. Se dispara con cada evento que puede romper la coherencia: la liquidacion (y aquella a la
      -- que se arrastra algo), sus lineas y las partes (al marcarlas o liberarlas); revisa TODAS las liquidaciones que el evento toco.
      CREATE FUNCTION owner_settlement_complete_check() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        BEGIN
          IF TG_TABLE_NAME = 'OwnerSettlement' THEN
            PERFORM public.owner_settlement_coherent(NEW."tenantId", NEW."id");
            IF NEW."carriedIntoSettlementId" IS NOT NULL THEN
              PERFORM public.owner_settlement_coherent(NEW."tenantId", NEW."carriedIntoSettlementId");
            END IF;
            IF TG_OP = 'UPDATE' AND OLD."carriedIntoSettlementId" IS NOT NULL
               AND OLD."carriedIntoSettlementId" IS DISTINCT FROM NEW."carriedIntoSettlementId" THEN
              PERFORM public.owner_settlement_coherent(OLD."tenantId", OLD."carriedIntoSettlementId");
            END IF;
          ELSIF TG_TABLE_NAME = 'SettlementLine' THEN
            IF TG_OP = 'DELETE' THEN
              PERFORM public.owner_settlement_coherent(OLD."tenantId", OLD."settlementId");
            ELSE
              PERFORM public.owner_settlement_coherent(NEW."tenantId", NEW."settlementId");
            END IF;
          ELSE
            IF NEW."settlementId" IS NOT NULL THEN
              PERFORM public.owner_settlement_coherent(NEW."tenantId", NEW."settlementId");
            END IF;
            IF TG_OP = 'UPDATE' AND OLD."settlementId" IS NOT NULL
               AND OLD."settlementId" IS DISTINCT FROM NEW."settlementId" THEN
              PERFORM public.owner_settlement_coherent(OLD."tenantId", OLD."settlementId");
            END IF;
          END IF;
          RETURN NULL;
        END;
        $fn$;
      CREATE CONSTRAINT TRIGGER "OwnerSettlement_complete" AFTER INSERT OR UPDATE ON "OwnerSettlement"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION owner_settlement_complete_check();
      CREATE CONSTRAINT TRIGGER "SettlementLine_complete" AFTER INSERT OR DELETE ON "SettlementLine"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION owner_settlement_complete_check();
      CREATE CONSTRAINT TRIGGER "PaymentOwnerShare_settlement_complete" AFTER INSERT OR UPDATE OF "settlementId" ON "PaymentOwnerShare"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION owner_settlement_complete_check();
      CREATE CONSTRAINT TRIGGER "ExpenseOwnerShare_settlement_complete" AFTER INSERT OR UPDATE OF "settlementId" ON "ExpenseOwnerShare"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION owner_settlement_complete_check();

      -- SettlementLine: APPEND-ONLY desde que se emite (capa 3 de §8.6), para CUALQUIER rol (migrator incluido): ningun UPDATE; un INSERT o
      -- un DELETE solo con la liquidacion en borrador (el borrador se regenera completo). En el INSERT, ademas, la linea referencia a una
      -- parte (o a una liquidacion anterior) del MISMO propietario y moneda, con su importe exacto, su contrato y su inmueble.
      CREATE FUNCTION settlement_line_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          s record;
          ref record;
          expected bigint;
        BEGIN
          IF TG_OP = 'UPDATE' THEN
            RAISE EXCEPTION 'SettlementLine es una foto: no admite UPDATE (se regenera el borrador)'
              USING ERRCODE = 'restrict_violation', CONSTRAINT = 'SettlementLine_append_only';
          END IF;
          IF TG_OP = 'DELETE' THEN
            SELECT st."status" INTO s FROM public."OwnerSettlement" st
             WHERE st."id" = OLD."settlementId" AND st."tenantId" = OLD."tenantId";
            IF FOUND AND s."status" <> 'draft' THEN
              RAISE EXCEPTION 'las lineas de una liquidacion emitida no se borran'
                USING ERRCODE = 'restrict_violation', CONSTRAINT = 'SettlementLine_append_only';
            END IF;
            RETURN OLD;
          END IF;
          SELECT st."status", st."ownerPersonId", st."currency" INTO s FROM public."OwnerSettlement" st
           WHERE st."id" = NEW."settlementId" AND st."tenantId" = NEW."tenantId";
          IF NOT FOUND THEN
            RETURN NEW;
          END IF;
          IF s."status" <> 'draft' THEN
            RAISE EXCEPTION 'las lineas de una liquidacion emitida no se agregan'
              USING ERRCODE = 'restrict_violation', CONSTRAINT = 'SettlementLine_append_only';
          END IF;
          IF NEW."kind" = 'carryover' THEN
            SELECT r."ownerPersonId", r."currency", r."status", r."netAmount" INTO ref FROM public."OwnerSettlement" r
             WHERE r."id" = NEW."referenceId" AND r."tenantId" = NEW."tenantId";
            IF NOT FOUND OR NEW."referenceId" = NEW."settlementId" THEN
              RAISE EXCEPTION 'el arrastre referencia a otra liquidacion del tenant'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'SettlementLine_reference_check';
            END IF;
            IF ref."ownerPersonId" <> s."ownerPersonId" OR ref."currency" <> s."currency" THEN
              RAISE EXCEPTION 'el arrastre es de una liquidacion del mismo propietario y moneda'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'SettlementLine_reference_owner_check';
            END IF;
            IF ref."status" <> 'paid' OR ref."netAmount" > 0 OR NEW."amount" <> ref."netAmount" THEN
              RAISE EXCEPTION 'se arrastra el resultado negativo de una liquidacion cerrada, por su importe'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'SettlementLine_carryover_check';
            END IF;
          ELSIF NEW."kind" = 'expense' THEN
            SELECT x."ownerPersonId", x."amount", x."voidedAt", e."currency", e."contractId", e."propertyId" INTO ref
              FROM public."ExpenseOwnerShare" x
              JOIN public."Expense" e ON e."id" = x."expenseId" AND e."tenantId" = x."tenantId"
             WHERE x."id" = NEW."referenceId" AND x."tenantId" = NEW."tenantId";
            IF NOT FOUND THEN
              RAISE EXCEPTION 'la linea referencia a una parte de gasto del tenant'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'SettlementLine_reference_check';
            END IF;
            IF ref."ownerPersonId" <> s."ownerPersonId" OR ref."currency" <> s."currency" THEN
              RAISE EXCEPTION 'la parte de gasto es de otro propietario o de otra moneda'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'SettlementLine_reference_owner_check';
            END IF;
            IF ref."voidedAt" IS NOT NULL OR NEW."amount" <> -ref."amount"
               OR NEW."contractId" IS DISTINCT FROM ref."contractId" OR NEW."propertyId" IS DISTINCT FROM ref."propertyId" THEN
              RAISE EXCEPTION 'la linea de gasto es la parte vigente en negativo, de su contrato e inmueble'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'SettlementLine_amount_reference_check';
            END IF;
          ELSE
            SELECT p."ownerPersonId", p."kind", p."grossAmount", p."lateFeeAmount", p."feeAmount", p."voidedAt",
                   lp."contractId", c."currency", c."propertyId" INTO ref
              FROM public."PaymentOwnerShare" p
              JOIN public."LeasePayment" lp ON lp."id" = p."paymentId" AND lp."tenantId" = p."tenantId"
              JOIN public."LeaseContract" c ON c."id" = lp."contractId" AND c."tenantId" = lp."tenantId"
             WHERE p."id" = NEW."referenceId" AND p."tenantId" = NEW."tenantId";
            IF NOT FOUND THEN
              RAISE EXCEPTION 'la linea referencia a una parte de cobro del tenant'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'SettlementLine_reference_check';
            END IF;
            IF ref."ownerPersonId" <> s."ownerPersonId" OR ref."currency" <> s."currency" THEN
              RAISE EXCEPTION 'la parte de cobro es de otro propietario o de otra moneda'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'SettlementLine_reference_owner_check';
            END IF;
            expected := CASE NEW."kind"
              WHEN 'late_fee' THEN ref."lateFeeAmount"
              WHEN 'fee' THEN -ref."feeAmount"
              ELSE ref."grossAmount"
            END;
            IF ref."voidedAt" IS NOT NULL
               OR (NEW."kind" = 'collection' AND ref."kind" <> 'collection')
               OR (NEW."kind" = 'reversal' AND ref."kind" <> 'reversal')
               OR NEW."amount" <> expected
               OR NEW."contractId" IS DISTINCT FROM ref."contractId" OR NEW."propertyId" IS DISTINCT FROM ref."propertyId" THEN
              RAISE EXCEPTION 'la linea de cobro es la parte vigente, con su importe, su contrato y su inmueble'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'SettlementLine_amount_reference_check';
            END IF;
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "SettlementLine_guard" BEFORE INSERT OR UPDATE OR DELETE ON "SettlementLine"
        FOR EACH ROW EXECUTE FUNCTION settlement_line_guard();
      CREATE TRIGGER "SettlementLine_no_truncate" BEFORE TRUNCATE ON "SettlementLine"
        FOR EACH STATEMENT EXECUTE FUNCTION ledger_append_only_truncate_guard();
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // Disparadores del traspaso.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      -- CashTransfer, INSERT (todos los roles): las cajas son de la misma moneda; el retiro de fondos propios va de una caja de terceros a
      -- una propia; el deposito y el traspaso entre cuentas, entre cajas de la misma custodia, y el deposito de efectivo a banco.
      -- Solo \`app\`: nace posted. UPDATE (solo \`app\`): unicamente posted -> reversed con sus campos de reversa; el resto es inmutable.
      CREATE FUNCTION cash_transfer_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          src record;
          dst record;
        BEGIN
          IF TG_OP = 'INSERT' THEN
            IF current_user <> '${OWNER}' AND NEW."status" <> 'posted' THEN
              RAISE EXCEPTION 'un traspaso nace posted'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'CashTransfer_status_insert_check';
            END IF;
            SELECT a."currency", a."custody", a."kind" INTO src FROM public."CashAccount" a
             WHERE a."id" = NEW."fromCashAccountId" AND a."tenantId" = NEW."tenantId";
            IF NOT FOUND THEN
              RETURN NEW;
            END IF;
            SELECT a."currency", a."custody", a."kind" INTO dst FROM public."CashAccount" a
             WHERE a."id" = NEW."toCashAccountId" AND a."tenantId" = NEW."tenantId";
            IF NOT FOUND THEN
              RETURN NEW;
            END IF;
            IF src."currency" <> dst."currency" THEN
              RAISE EXCEPTION 'las cajas del traspaso deben ser de la misma moneda'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'CashTransfer_currency_check';
            END IF;
            IF NEW."kind" = 'own_funds_withdrawal' THEN
              IF src."custody" <> 'third_party' OR dst."custody" <> 'own' THEN
                RAISE EXCEPTION 'el retiro de fondos propios va de una caja de terceros a una propia'
                  USING ERRCODE = 'check_violation', CONSTRAINT = 'CashTransfer_custody_check';
              END IF;
            ELSIF src."custody" <> dst."custody" THEN
              RAISE EXCEPTION 'las cajas del traspaso deben ser de la misma custodia'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'CashTransfer_custody_check';
            END IF;
            IF NEW."kind" = 'deposit' AND NOT (src."kind" = 'cash' AND dst."kind" = 'bank') THEN
              RAISE EXCEPTION 'un deposito va de una caja de efectivo a un banco'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'CashTransfer_account_kind_check';
            END IF;
            RETURN NEW;
          END IF;
          IF current_user = '${OWNER}' THEN
            RETURN NEW;
          END IF;
          IF OLD."status" <> 'posted' OR NEW."status" <> 'reversed' THEN
            RAISE EXCEPTION 'un traspaso solo pasa de posted a reversed'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'CashTransfer_status_transition_check';
          END IF;
          IF NEW."id" IS DISTINCT FROM OLD."id"
             OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             OR NEW."kind" IS DISTINCT FROM OLD."kind"
             OR NEW."fromCashAccountId" IS DISTINCT FROM OLD."fromCashAccountId"
             OR NEW."toCashAccountId" IS DISTINCT FROM OLD."toCashAccountId"
             OR NEW."amount" IS DISTINCT FROM OLD."amount"
             OR NEW."feesRecognizedAmount" IS DISTINCT FROM OLD."feesRecognizedAmount"
             OR NEW."occurredOn" IS DISTINCT FROM OLD."occurredOn"
             OR NEW."reference" IS DISTINCT FROM OLD."reference"
             OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
             OR NEW."requestHash" IS DISTINCT FROM OLD."requestHash"
             OR NEW."transactionId" IS DISTINCT FROM OLD."transactionId"
             OR NEW."createdBy" IS DISTINCT FROM OLD."createdBy"
             OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
            RAISE EXCEPTION 'de un traspaso solo cambian el estado y los campos de reversa'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'CashTransfer_immutable_columns_check';
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "CashTransfer_guard" BEFORE INSERT OR UPDATE ON "CashTransfer"
        FOR EACH ROW EXECUTE FUNCTION cash_transfer_guard();

      -- Diferido (al COMMIT), SIN excepcion del migrator: un traspaso revertido apunta a una transaccion reversal del libro que revierte
      -- la del traspaso (L22-13).
      CREATE FUNCTION cash_transfer_complete_check() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          cur record;
        BEGIN
          SELECT t."status", t."transactionId", t."reversalTransactionId" INTO cur FROM public."CashTransfer" t
           WHERE t."id" = NEW."id" AND t."tenantId" = NEW."tenantId";
          IF NOT FOUND THEN
            RETURN NULL;
          END IF;
          IF cur."status" = 'reversed' AND NOT EXISTS (
            SELECT 1 FROM public."LedgerTransaction" x
             WHERE x."id" = cur."reversalTransactionId" AND x."tenantId" = NEW."tenantId"
               AND x."kind" = 'reversal' AND x."reversesTransactionId" = cur."transactionId"
          ) THEN
            RAISE EXCEPTION 'la reversa de un traspaso es la reversa del asiento del traspaso'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'CashTransfer_reversal_transaction_check';
          END IF;
          RETURN NULL;
        END;
        $fn$;
      CREATE CONSTRAINT TRIGGER "CashTransfer_complete" AFTER INSERT OR UPDATE ON "CashTransfer"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cash_transfer_complete_check();
    `);

    // Los disparadores son parte del contrato de seguridad: `ENABLE ALWAYS` los mantiene activos aun con
    // `session_replication_role = replica`; apagarlos exige ser dueño de la tabla, que `app` no es (42501).
    for (const [table, trigger] of ALWAYS_TRIGGERS) {
      await run(`ALTER TABLE "${table}" ENABLE ALWAYS TRIGGER "${trigger}";`);
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Privilegios minimos y explicitos para `app` y RLS con FORCE. Sin DELETE salvo las lineas de un borrador (lo exige el disparador).
    // `SettlementLine`: politicas solo de SELECT, INSERT y DELETE (capa 2 de §8.6); sin UPDATE ni politica de UPDATE.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      GRANT SELECT, INSERT, UPDATE ON "Expense", "ExpenseOwnerShare", "OwnerSettlement", "CashTransfer" TO ${DB_ROLES.app};
      GRANT SELECT, INSERT, DELETE ON "SettlementLine" TO ${DB_ROLES.app};
    `);
    for (const table of [
      "Expense",
      "ExpenseOwnerShare",
      "OwnerSettlement",
      "CashTransfer",
    ] as const) {
      await run(tenantIsolationPolicy(table));
    }
    await run(`
      ALTER TABLE "SettlementLine" ENABLE ROW LEVEL SECURITY;
      ALTER TABLE "SettlementLine" FORCE ROW LEVEL SECURITY;
      CREATE POLICY tenant_isolation_select ON "SettlementLine" FOR SELECT
        USING (${tenantIsolationCondition()});
      CREATE POLICY tenant_isolation_insert ON "SettlementLine" FOR INSERT
        WITH CHECK (${tenantIsolationCondition()});
      CREATE POLICY tenant_isolation_delete ON "SettlementLine" FOR DELETE
        USING (${tenantIsolationCondition()});
    `);
  },

  async down(run) {
    // Los disparadores que 067 agrega a `PaymentOwnerShare` y las FK que cierra en tablas anteriores caen antes que las tablas nuevas.
    await run(`
      DROP TRIGGER IF EXISTS "PaymentOwnerShare_settlement_complete" ON "PaymentOwnerShare";
      DROP TRIGGER IF EXISTS "PaymentOwnerShare_mark_guard" ON "PaymentOwnerShare";
      ALTER TABLE "PaymentOwnerShare" DROP CONSTRAINT IF EXISTS "PaymentOwnerShare_settlement_fkey";
      ALTER TABLE "ContractLineTemplate" DROP CONSTRAINT IF EXISTS "ContractLineTemplate_reimbursesExpense_fkey";
      ALTER TABLE "InstallmentLine" DROP CONSTRAINT IF EXISTS "InstallmentLine_reimbursesExpense_fkey";
      -- Sin las tablas, las marcas y las referencias quedarian colgando (y un nuevo \`up\` no podria recrear las FK): vuelven a su
      -- estado de antes de la 067 (la parte sin liquidar, la linea sin gasto que reintegrar). Lo hace el dueño: los guardas de UPDATE
      -- de las tablas anteriores lo dejan pasar.
      UPDATE "PaymentOwnerShare" SET "settlementId" = NULL WHERE "settlementId" IS NOT NULL;
      UPDATE "ContractLineTemplate" SET "reimbursesExpenseId" = NULL WHERE "reimbursesExpenseId" IS NOT NULL;
      UPDATE "InstallmentLine" SET "reimbursesExpenseId" = NULL WHERE "reimbursesExpenseId" IS NOT NULL;
    `);
    for (const table of TABLES_DOWN) await run(`DROP TABLE IF EXISTS "${table}";`);
    for (const fn of FUNCTIONS)
      await run(
        `DROP FUNCTION IF EXISTS ${fn}(${fn === "owner_settlement_coherent" ? "uuid, uuid" : ""});`,
      );
  },
};
