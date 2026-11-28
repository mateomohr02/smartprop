import {
  ADJUSTMENT_NOTE_MAX,
  ADJUSTMENT_SKIP_REASONS,
  ADJUSTMENT_SOURCES,
  ADJUSTMENT_STATUSES,
  ADJUSTMENT_STATUS_TRANSITIONS,
  ALERT_DATA_SCHEMAS,
  ALERT_SEVERITIES,
  ALERT_SEVERITY_RANK,
  ALERT_STATUSES,
  ALERT_TYPES,
  INDEX_SERIES,
  INDEX_VALUE_E6_MAX,
  INDEX_VALUE_SOURCES,
  INSTALLMENT_LINE_KINDS,
  INSTALLMENT_REVIEW_REASONS,
  INSTALLMENT_STATUSES,
  LINE_TEMPLATE_DESCRIPTION_MAX,
  MAX_INSTALLMENT_LINES,
  MAX_MANAGEMENT_AMOUNT,
} from "@smartprop/shared";
import { DB_ROLES } from "../roles.js";
import { globalIndexPolicy, tenantIsolationPolicy } from "../rls.js";
import { type Migration, sqlList } from "../sql.js";

/**
 * Gestion inmobiliaria v1 (D47, D48), hito GM3-02: indices, ajustes de alquiler, cuotas y alertas (modelo-datos §8.3.4, §8.3.5, §8.3.8
 * y §8.5; INV-10; D48 O-31 a O-37).
 *
 * Tablas de TENANT (`tenantId NOT NULL`, indices que empiezan por `tenantId`, `ENABLE` + `FORCE` RLS con `tenantIsolationPolicy()`, sin
 * politica ni grant para `superadmin` ni `system`; D20, D47.5): `RentAdjustment`, `Installment`, `InstallmentLine` y `Alert`. Todo hijo
 * referencia a su padre con FK COMPUESTA `(parentId, tenantId)` (un registro de A no apunta a uno de B aunque se conozca el UUID: 23503).
 *
 * Tabla GLOBAL: `IndexValue` (sin `tenantId`: valores publicos del BCRA y el INDEC). Receta `globalRls: "index"` de `db/rls.ts`: SELECT
 * para todos los roles, INSERT y UPDATE solo `system` (job `index-sync`) y `superadmin` (carga manual), sin DELETE (SEC-33). Un
 * disparador agrega la regla de origen como segunda capa.
 *
 * Sin funciones SECURITY DEFINER: los disparadores son SECURITY INVOKER con `search_path` fijo y corren como el rol que escribe (bajo RLS,
 * solo ven su tenant). Todos quedan en `ENABLE ALWAYS`. El `migrator` pasa los guardas de fila (siembra y arreglos), no los diferidos.
 *
 * Reglas que viven en la base (si el servicio falla, esto frena):
 *  - `Installment` NACE en `draft` y sus lineas se cargan mientras lo es (el servicio emite al final de la misma transaccion). Maquina
 *    de estados: `draft → issued`; `issued ⇄ partial ⇄ paid` (el estado deriva de lo cobrado, INV-10: lo impone un `CHECK` sobre
 *    `paidAmount` y `totalAmount`); `issued → void` (solo sin cobros); `void` es final. Una cuota emitida solo cambia `status`,
 *    `paidAmount`, `interestFromDate`, `lateFeeUnpaid` y los campos de anulacion.
 *  - D48 O-37: el total de un borrador es provisional y puede ser negativo (queda en borrador, nunca se emite ni se asienta); una cuota
 *    emitida tiene total ≥ 1 (el diseno rechaza emitir con total 0) y, apenas sale de borrador, total = Σ de sus lineas (diferido).
 *  - D48 O-36: una linea sin monto (variable, o alquiler de un periodo parcial) solo existe con la cuota en borrador. Lo impone un
 *    disparador DIFERIDO sobre `InstallmentLine` (sin excepcion del `migrator`) y otro sobre `Installment` al emitirla.
 *  - Las lineas son inmutables apenas la cuota sale de borrador (insertar, cambiar o borrar falla).
 *  - `RentAdjustment`: maquina de estados de `ADJUSTMENT_STATUS_TRANSITIONS` (nace `pending_index` o `proposed`); uno `applied` solo
 *    admite fijar `noticeSentAt` una vez y pasar a `reverted`; `skipped` y `reverted` son finales. Aplicar exige que no haya un ajuste
 *    anterior sin resolver (`ADJUSTMENT_ORDER`) y aplicar o revertir exige que la cuota de ese periodo no se haya emitido
 *    (`ADJUSTMENT_PERIOD_ISSUED`). `UNIQUE (contractId, effectivePeriod)` (D48 O-32 y O-34 los resuelve el job).
 *  - `Alert`: `dedupeKey` unica por tenant, `data` con SOLO las claves de su tipo (numeros, fechas y codigos: nunca un nombre; SEC-30);
 *    una alerta descartada reaparece solo si la severidad sube (L21-11).
 */

const AMOUNT_MAX = String(MAX_MANAGEMENT_AMOUNT);
const INDEX_E6_MAX = String(INDEX_VALUE_E6_MAX);
const OWNER = DB_ROLES.migrator;

const quoteList = (values: readonly string[]): string =>
  values.map((value) => `'${value.replace(/'/g, "''")}'`).join(", ");

/** Tablas en orden de borrado (las que referencian a otras, primero). */
const TABLES_DOWN = [
  "Alert",
  "InstallmentLine",
  "Installment",
  "RentAdjustment",
  "IndexValue",
] as const;

const FUNCTIONS = [
  "installment_guard",
  "installment_complete_check",
  "installment_line_guard",
  "installment_line_amount_check",
  "rent_adjustment_guard",
  "alert_guard",
  "index_value_guard",
] as const;

/** Disparadores del archivo: todos quedan en `ENABLE ALWAYS` (ver `up`). */
const ALWAYS_TRIGGERS: readonly (readonly [table: string, trigger: string])[] = [
  ["Installment", "Installment_guard"],
  ["Installment", "Installment_complete"],
  ["InstallmentLine", "InstallmentLine_guard"],
  ["InstallmentLine", "InstallmentLine_amount_required"],
  ["RentAdjustment", "RentAdjustment_guard"],
  ["Alert", "Alert_guard"],
  ["IndexValue", "IndexValue_guard"],
];

/** Transiciones de un ajuste, generadas desde `ADJUSTMENT_STATUS_TRANSITIONS` (una sola fuente con la API). */
const ADJUSTMENT_TRANSITIONS_SQL = Object.entries(ADJUSTMENT_STATUS_TRANSITIONS)
  .flatMap(([from, targets]) =>
    targets.map((to) => `(OLD."status" = '${from}' AND NEW."status" = '${to}')`),
  )
  .join("\n            OR ");

/** Rango de una severidad, generado desde `ALERT_SEVERITY_RANK`. */
const severityRank = (column: string): string =>
  `(CASE ${column} ${ALERT_SEVERITIES.map((s) => `WHEN '${s}' THEN ${String(ALERT_SEVERITY_RANK[s])}`).join(" ")} END)`;

/** `CHECK` de `Alert.data`: un objeto con EXACTAMENTE las claves de su tipo (los schemas estrictos de `packages/shared`). */
const ALERT_DATA_CHECK = ALERT_TYPES.map((type) => {
  const keys = Object.keys(ALERT_DATA_SCHEMAS[type].shape);
  const list = `ARRAY[${quoteList(keys)}]::text[]`;
  return `("type" = '${type}' AND jsonb_exists_all("data", ${list}) AND ("data" - ${list}) = '{}'::jsonb)`;
}).join("\n            OR ");

export const migration: Migration = {
  name: "065-management-installments-indexes",

  async up(run) {
    // ---------------------------------------------------------------------------------------------------------------
    // IndexValue: GLOBAL, sin tenantId. Se guarda el NIVEL del indice a 6 decimales (la razon de dos niveles es el encadenamiento).
    // `loadedBy` es el superadmin que lo cargo a mano (nulo si lo trajo el job). Sin DELETE para `app`.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "IndexValue" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "series" text NOT NULL,
        "valueDate" date NOT NULL,
        "valueE6" bigint NOT NULL,
        "source" text NOT NULL,
        "loadedBy" uuid REFERENCES "User" ("id"),
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "IndexValue_series_valueDate_key" UNIQUE ("series", "valueDate"),
        CONSTRAINT "IndexValue_series_check" CHECK ("series" IN (${sqlList(INDEX_SERIES)})),
        -- El IPC es el nivel del DIA 1 del mes; el ICL es un valor diario.
        CONSTRAINT "IndexValue_ipc_day_check" CHECK ("series" <> 'ipc' OR extract(day FROM "valueDate") = 1),
        CONSTRAINT "IndexValue_valueE6_check" CHECK ("valueE6" > 0 AND "valueE6" <= ${INDEX_E6_MAX}),
        CONSTRAINT "IndexValue_source_check" CHECK ("source" IN (${sqlList(INDEX_VALUE_SOURCES)})),
        -- Un valor manual dice quien lo cargo; uno del proveedor, no.
        CONSTRAINT "IndexValue_loadedBy_check" CHECK (("source" = 'manual') = ("loadedBy" IS NOT NULL))
      );
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // RentAdjustment: ajuste de alquiler por indice o manual. Los cuatro campos de la ventana son COPIA de lo usado (el ajuste
    // conserva su historia aunque el superadmin corrija el indice). No lleva datos personales.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "RentAdjustment" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "contractId" uuid NOT NULL,
        "effectivePeriod" date NOT NULL,
        "status" text NOT NULL,
        "source" text NOT NULL DEFAULT 'index',
        "previousAmount" bigint NOT NULL,
        "newAmount" bigint,
        "startIndexDate" date NOT NULL,
        "startIndexE6" bigint,
        "endIndexDate" date NOT NULL,
        "endIndexE6" bigint,
        "skipReason" text,
        "note" text,
        "noticeSentAt" timestamptz,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "RentAdjustment_id_tenantId_key" UNIQUE ("id", "tenantId"),
        CONSTRAINT "RentAdjustment_contract_fkey" FOREIGN KEY ("contractId", "tenantId")
          REFERENCES "LeaseContract" ("id", "tenantId"),
        -- Un ajuste por contrato y periodo.
        CONSTRAINT "RentAdjustment_contract_period_key" UNIQUE ("contractId", "effectivePeriod"),
        CONSTRAINT "RentAdjustment_effectivePeriod_check" CHECK (extract(day FROM "effectivePeriod") = 1),
        CONSTRAINT "RentAdjustment_status_check" CHECK ("status" IN (${sqlList(ADJUSTMENT_STATUSES)})),
        CONSTRAINT "RentAdjustment_source_check" CHECK ("source" IN (${sqlList(ADJUSTMENT_SOURCES)})),
        CONSTRAINT "RentAdjustment_previousAmount_check" CHECK ("previousAmount" >= 1 AND "previousAmount" <= ${AMOUNT_MAX}),
        CONSTRAINT "RentAdjustment_newAmount_check" CHECK (
          "newAmount" IS NULL OR ("newAmount" >= 1 AND "newAmount" <= ${AMOUNT_MAX})
        ),
        CONSTRAINT "RentAdjustment_indexLevels_check" CHECK (
          ("startIndexE6" IS NULL OR ("startIndexE6" >= 1 AND "startIndexE6" <= ${INDEX_E6_MAX}))
          AND ("endIndexE6" IS NULL OR ("endIndexE6" >= 1 AND "endIndexE6" <= ${INDEX_E6_MAX}))
        ),
        -- Sin indice no hay monto: un ajuste a la espera de un valor NO inventa el nuevo alquiler. Uno propuesto, aplicado o revertido
        -- si lo tiene; el propuesto y el aplicado por indice, ademas, con los dos niveles de la ventana.
        CONSTRAINT "RentAdjustment_newAmount_status_check" CHECK (
          ("status" <> 'pending_index' OR "newAmount" IS NULL)
          AND ("status" NOT IN ('proposed', 'applied', 'reverted') OR "newAmount" IS NOT NULL)
        ),
        CONSTRAINT "RentAdjustment_levels_status_check" CHECK (
          ("status" = 'proposed' AND "startIndexE6" IS NOT NULL AND "endIndexE6" IS NOT NULL)
          OR ("status" IN ('applied', 'reverted')
              AND ("source" = 'manual' OR ("startIndexE6" IS NOT NULL AND "endIndexE6" IS NOT NULL)))
          OR "status" IN ('pending_index', 'skipped')
        ),
        CONSTRAINT "RentAdjustment_skipReason_check" CHECK (
          ("status" = 'skipped') = ("skipReason" IS NOT NULL)
          AND ("skipReason" IS NULL OR "skipReason" IN (${sqlList(ADJUSTMENT_SKIP_REASONS)}))
        ),
        -- Un monto manual lo fija una persona con una nota; solo existe en un ajuste ya resuelto.
        CONSTRAINT "RentAdjustment_manual_check" CHECK (
          "source" = 'index' OR ("status" IN ('applied', 'reverted') AND "note" IS NOT NULL)
        ),
        CONSTRAINT "RentAdjustment_note_check" CHECK (
          "note" IS NULL
          OR (char_length("note") BETWEEN 1 AND ${String(ADJUSTMENT_NOTE_MAX)} AND "note" !~ '[[:cntrl:]]')
        ),
        CONSTRAINT "RentAdjustment_noticeSentAt_check" CHECK (
          "noticeSentAt" IS NULL OR "status" IN ('applied', 'reverted')
        )
      );
      CREATE INDEX "RentAdjustment_tenant_status_period_idx" ON "RentAdjustment" ("tenantId", "status", "effectivePeriod");
      CREATE INDEX "RentAdjustment_tenant_contract_idx" ON "RentAdjustment" ("tenantId", "contractId");
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // Installment: cuota mensual. Nace en borrador. `totalAmount` es provisional en borrador (D48 O-37: puede ser negativo); desde que
    // se emite es la suma de sus lineas y vale al menos 1. El estado deriva de lo cobrado (INV-10).
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "Installment" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "contractId" uuid NOT NULL,
        "periodMonth" date NOT NULL,
        "dueDate" date NOT NULL,
        "status" text NOT NULL DEFAULT 'draft',
        "reviewReason" text,
        "totalAmount" bigint NOT NULL DEFAULT 0,
        "paidAmount" bigint NOT NULL DEFAULT 0,
        "interestFromDate" date,
        "lateFeeUnpaid" bigint NOT NULL DEFAULT 0,
        "issuedAt" timestamptz,
        "issueTransactionId" uuid,
        "voidedAt" timestamptz,
        "voidTransactionId" uuid,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "Installment_id_tenantId_key" UNIQUE ("id", "tenantId"),
        CONSTRAINT "Installment_contract_fkey" FOREIGN KEY ("contractId", "tenantId")
          REFERENCES "LeaseContract" ("id", "tenantId"),
        CONSTRAINT "Installment_issueTransaction_fkey" FOREIGN KEY ("issueTransactionId", "tenantId")
          REFERENCES "LedgerTransaction" ("id", "tenantId"),
        CONSTRAINT "Installment_voidTransaction_fkey" FOREIGN KEY ("voidTransactionId", "tenantId")
          REFERENCES "LedgerTransaction" ("id", "tenantId"),
        CONSTRAINT "Installment_periodMonth_check" CHECK (extract(day FROM "periodMonth") = 1),
        -- El vencimiento es periodMonth + (dueDay - 1) con dueDay de 1 a 28: cae siempre dentro del mes.
        CONSTRAINT "Installment_dueDate_check" CHECK (
          "dueDate" >= "periodMonth" AND "dueDate" <= "periodMonth" + 27
        ),
        CONSTRAINT "Installment_status_check" CHECK ("status" IN (${sqlList(INSTALLMENT_STATUSES)})),
        CONSTRAINT "Installment_reviewReason_check" CHECK (
          "reviewReason" IS NULL OR "reviewReason" IN (${sqlList(INSTALLMENT_REVIEW_REASONS)})
        ),
        -- O-37: el total de un borrador es provisional (puede dar negativo y la cuota no se emite); una cuota emitida vale >= 1.
        CONSTRAINT "Installment_totalAmount_check" CHECK (
          (("status" = 'draft' OR ("status" = 'void' AND "issuedAt" IS NULL))
            AND "totalAmount" BETWEEN -${AMOUNT_MAX} AND ${AMOUNT_MAX})
          OR (("status" NOT IN ('draft', 'void') OR "issuedAt" IS NOT NULL) AND "totalAmount" BETWEEN 1 AND ${AMOUNT_MAX})
        ),
        -- INV-10: el estado deriva de lo cobrado. Un borrador, una emitida sin cobros y una anulada tienen 0 cobrado; una parcial,
        -- algo menos que el total; una pagada, el total.
        CONSTRAINT "Installment_paidAmount_check" CHECK (
          "paidAmount" >= 0 AND "paidAmount" <= ${AMOUNT_MAX}
          AND (
            ("status" IN ('draft', 'issued', 'void') AND "paidAmount" = 0)
            OR ("status" = 'partial' AND "paidAmount" > 0 AND "paidAmount" < "totalAmount")
            OR ("status" = 'paid' AND "paidAmount" = "totalAmount")
          )
        ),
        CONSTRAINT "Installment_lateFeeUnpaid_check" CHECK ("lateFeeUnpaid" >= 0 AND "lateFeeUnpaid" <= ${AMOUNT_MAX}),
        -- La emision y su asiento existen si y solo si la cuota salio de borrador; la anulacion y su reversa, si y solo si esta anulada.
        CONSTRAINT "Installment_issued_check" CHECK (
          ("issuedAt" IS NULL) = ("issueTransactionId" IS NULL)
          AND ("issuedAt" IS NULL) = ("interestFromDate" IS NULL)
          AND ("status" = 'draft') <= ("issuedAt" IS NULL)
          AND ("status" IN ('issued', 'partial', 'paid')) <= ("issuedAt" IS NOT NULL)
        ),
        -- Un borrador anulado (descartado, p. ej. por una rescision) no asento nada: void sin emision ni reversa. Uno emitido
        -- se anula con la reversa de su asiento.
        CONSTRAINT "Installment_void_check" CHECK (
          ("status" = 'void') = ("voidedAt" IS NOT NULL)
          AND ("voidTransactionId" IS NOT NULL) = ("status" = 'void' AND "issuedAt" IS NOT NULL)
        )
      );
      -- Una cuota por contrato y periodo; una anulada se puede volver a emitir.
      CREATE UNIQUE INDEX "Installment_contract_period_key" ON "Installment" ("contractId", "periodMonth")
        WHERE "status" <> 'void';
      CREATE INDEX "Installment_tenant_status_dueDate_idx" ON "Installment" ("tenantId", "status", "dueDate");
      CREATE INDEX "Installment_tenant_contract_period_idx" ON "Installment" ("tenantId", "contractId", "periodMonth");
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // InstallmentLine: linea de una cuota. `amount` con signo (un descuento es negativo); NULO solo en un borrador (O-36).
    // `templateId` apunta al cargo programado (FK compuesta: hay que darle a ContractLineTemplate su UNIQUE (id, tenantId));
    // `reimbursesExpenseId` no lleva FK todavia: `Expense` nace en la 067 (GM5), que la agrega con ALTER TABLE.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      ALTER TABLE "ContractLineTemplate" ADD CONSTRAINT "ContractLineTemplate_id_tenantId_key" UNIQUE ("id", "tenantId");

      CREATE TABLE "InstallmentLine" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "installmentId" uuid NOT NULL,
        "position" smallint NOT NULL,
        "kind" text NOT NULL,
        "description" text NOT NULL,
        "amount" bigint,
        "templateId" uuid,
        "reimbursesExpenseId" uuid,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "InstallmentLine_installment_fkey" FOREIGN KEY ("installmentId", "tenantId")
          REFERENCES "Installment" ("id", "tenantId"),
        CONSTRAINT "InstallmentLine_template_fkey" FOREIGN KEY ("templateId", "tenantId")
          REFERENCES "ContractLineTemplate" ("id", "tenantId"),
        CONSTRAINT "InstallmentLine_installment_position_key" UNIQUE ("installmentId", "position"),
        CONSTRAINT "InstallmentLine_position_check" CHECK ("position" BETWEEN 1 AND ${String(MAX_INSTALLMENT_LINES)}),
        CONSTRAINT "InstallmentLine_kind_check" CHECK ("kind" IN (${sqlList(INSTALLMENT_LINE_KINDS)})),
        CONSTRAINT "InstallmentLine_description_check" CHECK (
          char_length(btrim("description")) BETWEEN 1 AND ${String(LINE_TEMPLATE_DESCRIPTION_MAX)}
        ),
        -- Con signo: un descuento es <= -1 y el resto >= 1 (nunca 0). Sin monto: solo un borrador (O-36, disparador diferido).
        CONSTRAINT "InstallmentLine_amount_check" CHECK (
          "amount" IS NULL
          OR ("kind" = 'discount' AND "amount" BETWEEN -${AMOUNT_MAX} AND -1)
          OR ("kind" <> 'discount' AND "amount" BETWEEN 1 AND ${AMOUNT_MAX})
        )
      );
      CREATE INDEX "InstallmentLine_tenant_installment_idx" ON "InstallmentLine" ("tenantId", "installmentId");
      CREATE INDEX "InstallmentLine_tenant_template_idx" ON "InstallmentLine" ("tenantId", "templateId")
        WHERE "templateId" IS NOT NULL;
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // Alert: alerta de gestion. Una por (tenant, dedupeKey): el job hace UPSERT y corre cualquier cantidad de veces sin duplicar.
    // `data` solo lleva numeros, fechas y codigos cerrados: el CHECK exige las claves EXACTAS de su tipo, asi un nombre o un email
    // no entra ni por un bug del job (SEC-30, INV-14).
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "Alert" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "type" text NOT NULL,
        "severity" text NOT NULL,
        "status" text NOT NULL DEFAULT 'open',
        "contractId" uuid,
        "personId" uuid,
        "installmentId" uuid,
        "dedupeKey" text NOT NULL,
        "data" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "Alert_contract_fkey" FOREIGN KEY ("contractId", "tenantId")
          REFERENCES "LeaseContract" ("id", "tenantId"),
        CONSTRAINT "Alert_person_fkey" FOREIGN KEY ("personId", "tenantId")
          REFERENCES "Person" ("id", "tenantId"),
        CONSTRAINT "Alert_installment_fkey" FOREIGN KEY ("installmentId", "tenantId")
          REFERENCES "Installment" ("id", "tenantId"),
        CONSTRAINT "Alert_tenant_dedupeKey_key" UNIQUE ("tenantId", "dedupeKey"),
        CONSTRAINT "Alert_type_check" CHECK ("type" IN (${sqlList(ALERT_TYPES)})),
        CONSTRAINT "Alert_severity_check" CHECK ("severity" IN (${sqlList(ALERT_SEVERITIES)})),
        CONSTRAINT "Alert_status_check" CHECK ("status" IN (${sqlList(ALERT_STATUSES)})),
        -- Solo UUID y etiquetas separadas por ':' (p. ej. overdue:<installmentId>): nunca texto libre ni datos personales.
        CONSTRAINT "Alert_dedupeKey_check" CHECK (
          char_length("dedupeKey") <= 200 AND "dedupeKey" ~ '^[a-z_]+(:[0-9A-Za-z-]+)+$'
        ),
        CONSTRAINT "Alert_data_check" CHECK (
          jsonb_typeof("data") = 'object'
          AND (
            ${ALERT_DATA_CHECK}
          )
        )
      );
      CREATE INDEX "Alert_tenant_status_severity_idx" ON "Alert" ("tenantId", "status", "severity");
      CREATE INDEX "Alert_tenant_contract_idx" ON "Alert" ("tenantId", "contractId") WHERE "contractId" IS NOT NULL;
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // Disparadores. Todos SECURITY INVOKER con search_path fijo; el migrator pasa los de fila (siembra y arreglos).
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      -- IndexValue: segunda capa de SEC-33 (la primera es la RLS de la receta \`index\`). Solo \`system\` y \`superadmin\` escriben; el job
      -- solo trae valores del proveedor y NO pisa uno manual; el superadmin deja siempre su usuario (app.user_id) y el valor queda manual.
      CREATE FUNCTION index_value_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          actor text := COALESCE(current_setting('app.role', true), '');
          actor_user uuid := NULLIF(current_setting('app.user_id', true), '')::uuid;
        BEGIN
          IF current_user = '${OWNER}' THEN
            RETURN NEW;
          END IF;
          IF actor NOT IN ('system', 'superadmin') THEN
            RAISE EXCEPTION 'solo el job de indices y el superadmin escriben los indices'
              USING ERRCODE = 'insufficient_privilege';
          END IF;
          IF TG_OP = 'UPDATE' THEN
            IF NEW."id" IS DISTINCT FROM OLD."id"
               OR NEW."series" IS DISTINCT FROM OLD."series"
               OR NEW."valueDate" IS DISTINCT FROM OLD."valueDate"
               OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
              RAISE EXCEPTION 'de un valor de indice no cambian el id, la serie, la fecha ni el alta'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'IndexValue_immutable_columns_check';
            END IF;
            -- Un valor manual no lo pisa el proveedor: lo corrige otro manual (L16-03).
            IF actor = 'system' AND OLD."source" = 'manual' THEN
              RAISE EXCEPTION 'el job de indices no pisa un valor cargado a mano'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'IndexValue_manual_protected_check';
            END IF;
          END IF;
          IF actor = 'system' AND (NEW."source" <> 'provider' OR NEW."loadedBy" IS NOT NULL) THEN
            RAISE EXCEPTION 'el job de indices solo guarda valores del proveedor'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'IndexValue_system_source_check';
          END IF;
          IF actor = 'superadmin' AND (NEW."source" <> 'manual' OR NEW."loadedBy" IS DISTINCT FROM actor_user) THEN
            RAISE EXCEPTION 'la carga del superadmin es manual y lleva su usuario'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'IndexValue_superadmin_source_check';
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "IndexValue_guard" BEFORE INSERT OR UPDATE ON "IndexValue"
        FOR EACH ROW EXECUTE FUNCTION index_value_guard();

      -- RentAdjustment: nace pending_index o proposed; maquina de estados de ADJUSTMENT_STATUS_TRANSITIONS; columnas de identidad
      -- inmutables; un ajuste applied solo fija noticeSentAt (una vez) y pasa a reverted; skipped y reverted son finales. Aplicar exige
      -- que no haya un ajuste anterior sin resolver y que la cuota del periodo no este emitida; revertir exige que ninguna cuota de
      -- ese periodo en adelante este emitida (O-40).
      CREATE FUNCTION rent_adjustment_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        BEGIN
          IF current_user = '${OWNER}' THEN
            RETURN NEW;
          END IF;
          IF TG_OP = 'INSERT' THEN
            IF NEW."status" NOT IN ('pending_index', 'proposed') THEN
              RAISE EXCEPTION 'un ajuste nace pending_index o proposed'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'RentAdjustment_initial_status_check';
            END IF;
            RETURN NEW;
          END IF;
          IF NEW."id" IS DISTINCT FROM OLD."id"
             OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             OR NEW."contractId" IS DISTINCT FROM OLD."contractId"
             OR NEW."effectivePeriod" IS DISTINCT FROM OLD."effectivePeriod"
             OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
            RAISE EXCEPTION 'de un ajuste no cambian el id, el tenant, el contrato, el periodo ni el alta'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'RentAdjustment_immutable_columns_check';
          END IF;
          IF OLD."status" IN ('skipped', 'reverted')
             AND (to_jsonb(NEW) - 'updatedAt') IS DISTINCT FROM (to_jsonb(OLD) - 'updatedAt') THEN
            RAISE EXCEPTION 'un ajuste % no se modifica', OLD."status"
              USING ERRCODE = 'check_violation', CONSTRAINT = 'RentAdjustment_final_immutable_check';
          END IF;
          IF NEW."status" <> OLD."status" AND NOT (
            ${ADJUSTMENT_TRANSITIONS_SQL}
          ) THEN
            RAISE EXCEPTION 'transicion de estado del ajuste no permitida: % a %', OLD."status", NEW."status"
              USING ERRCODE = 'check_violation', CONSTRAINT = 'RentAdjustment_status_transition_check';
          END IF;
          IF OLD."status" = 'applied'
             AND (to_jsonb(NEW) - 'updatedAt' - 'status' - 'noticeSentAt')
                 IS DISTINCT FROM (to_jsonb(OLD) - 'updatedAt' - 'status' - 'noticeSentAt') THEN
            RAISE EXCEPTION 'un ajuste aplicado solo admite fijar el aviso y pasar a revertido'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'RentAdjustment_applied_immutable_check';
          END IF;
          IF OLD."noticeSentAt" IS NOT NULL AND NEW."noticeSentAt" IS DISTINCT FROM OLD."noticeSentAt" THEN
            RAISE EXCEPTION 'el aviso del ajuste se fija una sola vez'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'RentAdjustment_notice_once_check';
          END IF;
          IF NEW."status" <> OLD."status" AND NEW."status" IN ('applied', 'reverted') THEN
            IF NEW."status" = 'applied' AND EXISTS (
              SELECT 1 FROM public."RentAdjustment" a
               WHERE a."contractId" = NEW."contractId" AND a."tenantId" = NEW."tenantId"
                 AND a."effectivePeriod" < NEW."effectivePeriod" AND a."status" IN ('pending_index', 'proposed')
            ) THEN
              RAISE EXCEPTION 'hay un ajuste anterior sin resolver'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'RentAdjustment_order_check';
            END IF;
            -- Aplicar: la cuota de ESE periodo no debe estar emitida. Revertir (O-40): ninguna cuota emitida, parcial o pagada de ese
            -- periodo en adelante (las posteriores encadenan el monto del ajuste).
            IF EXISTS (
              SELECT 1 FROM public."Installment" i
               WHERE i."contractId" = NEW."contractId" AND i."tenantId" = NEW."tenantId"
                 AND CASE WHEN NEW."status" = 'applied' THEN i."periodMonth" = NEW."effectivePeriod"
                          ELSE i."periodMonth" >= NEW."effectivePeriod" END
                 AND i."status" NOT IN ('draft', 'void')
            ) THEN
              RAISE EXCEPTION 'la cuota del periodo ya se emitio'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'RentAdjustment_period_issued_check';
            END IF;
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "RentAdjustment_guard" BEFORE INSERT OR UPDATE ON "RentAdjustment"
        FOR EACH ROW EXECUTE FUNCTION rent_adjustment_guard();

      -- Installment: nace en borrador; maquina de estados (draft → issued; issued ⇄ partial ⇄ paid; issued → void; void final);
      -- identidad inmutable; una cuota emitida solo cambia status, paidAmount, interestFromDate, lateFeeUnpaid y los campos de anulacion.
      CREATE FUNCTION installment_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        BEGIN
          IF current_user = '${OWNER}' THEN
            RETURN NEW;
          END IF;
          IF TG_OP = 'INSERT' THEN
            IF NEW."status" <> 'draft' THEN
              RAISE EXCEPTION 'una cuota nace en borrador'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'Installment_initial_status_check';
            END IF;
            RETURN NEW;
          END IF;
          IF NEW."id" IS DISTINCT FROM OLD."id"
             OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             OR NEW."contractId" IS DISTINCT FROM OLD."contractId"
             OR NEW."periodMonth" IS DISTINCT FROM OLD."periodMonth"
             OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
            RAISE EXCEPTION 'de una cuota no cambian el id, el tenant, el contrato, el periodo ni el alta'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Installment_immutable_columns_check';
          END IF;
          IF OLD."status" = 'void'
             AND (to_jsonb(NEW) - 'updatedAt') IS DISTINCT FROM (to_jsonb(OLD) - 'updatedAt') THEN
            RAISE EXCEPTION 'una cuota anulada no se modifica'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Installment_void_immutable_check';
          END IF;
          IF NEW."status" <> OLD."status" AND NOT (
            (OLD."status" = 'draft' AND NEW."status" IN ('issued', 'void'))
            OR (OLD."status" = 'issued' AND NEW."status" IN ('partial', 'paid', 'void'))
            OR (OLD."status" = 'partial' AND NEW."status" IN ('issued', 'paid'))
            OR (OLD."status" = 'paid' AND NEW."status" IN ('issued', 'partial'))
          ) THEN
            RAISE EXCEPTION 'transicion de estado de la cuota no permitida: % a %', OLD."status", NEW."status"
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Installment_status_transition_check';
          END IF;
          IF OLD."status" <> 'draft' AND (
               NEW."totalAmount" IS DISTINCT FROM OLD."totalAmount"
               OR NEW."dueDate" IS DISTINCT FROM OLD."dueDate"
               OR NEW."reviewReason" IS DISTINCT FROM OLD."reviewReason"
               OR NEW."issuedAt" IS DISTINCT FROM OLD."issuedAt"
               OR NEW."issueTransactionId" IS DISTINCT FROM OLD."issueTransactionId"
             ) THEN
            RAISE EXCEPTION 'una cuota emitida solo cambia el estado, lo cobrado, los punitorios y la anulacion'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Installment_issued_immutable_check';
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "Installment_guard" BEFORE INSERT OR UPDATE ON "Installment"
        FOR EACH ROW EXECUTE FUNCTION installment_guard();

      -- Installment, diferido (al COMMIT): una cuota fuera de borrador tiene sus lineas, TODAS con monto (O-36) y su total es la suma
      -- exacta de ellas. Lee la fila y las lineas ACTUALES, no la version del evento (un diferido puede ver una version vieja).
      CREATE FUNCTION installment_complete_check() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          cur_status text;
          issued boolean;
          cur_total bigint;
          n integer;
          missing integer;
          total numeric;
        BEGIN
          SELECT i."status", i."totalAmount", i."issuedAt" IS NOT NULL INTO cur_status, cur_total, issued FROM public."Installment" i
           WHERE i."id" = NEW."id" AND i."tenantId" = NEW."tenantId";
          IF NOT FOUND OR cur_status = 'draft' OR (cur_status = 'void' AND NOT issued) THEN
            RETURN NULL;
          END IF;
          SELECT count(*), count(*) FILTER (WHERE l."amount" IS NULL), COALESCE(sum(l."amount"), 0)
            INTO n, missing, total FROM public."InstallmentLine" l
           WHERE l."installmentId" = NEW."id" AND l."tenantId" = NEW."tenantId";
          IF n = 0 THEN
            RAISE EXCEPTION 'una cuota emitida necesita al menos una linea'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Installment_lines_required_check';
          END IF;
          IF missing > 0 THEN
            RAISE EXCEPTION 'una cuota emitida no puede tener lineas sin monto'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Installment_line_amount_required_check';
          END IF;
          IF total <> cur_total THEN
            RAISE EXCEPTION 'el total de la cuota debe ser la suma de sus lineas (suman %)', total
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Installment_total_sum_check';
          END IF;
          RETURN NULL;
        END;
        $fn$;
      CREATE CONSTRAINT TRIGGER "Installment_complete" AFTER INSERT OR UPDATE ON "Installment"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION installment_complete_check();

      -- InstallmentLine: las lineas se escriben solo con la cuota en borrador; quedan inmutables al emitirla. Bloquea la cuota con
      -- FOR SHARE para que una emision concurrente espere.
      CREATE FUNCTION installment_line_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          parent_status text;
          parent_id uuid;
          tenant uuid;
        BEGIN
          IF current_user = '${OWNER}' THEN
            RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
          END IF;
          IF TG_OP = 'UPDATE' AND (
               NEW."installmentId" IS DISTINCT FROM OLD."installmentId" OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             ) THEN
            RAISE EXCEPTION 'una linea no cambia de cuota'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'InstallmentLine_installment_immutable_check';
          END IF;
          IF TG_OP = 'DELETE' THEN
            parent_id := OLD."installmentId";
            tenant := OLD."tenantId";
          ELSE
            parent_id := NEW."installmentId";
            tenant := NEW."tenantId";
          END IF;
          SELECT i."status" INTO parent_status FROM public."Installment" i
           WHERE i."id" = parent_id AND i."tenantId" = tenant FOR SHARE;
          IF NOT FOUND THEN
            RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
          END IF;
          IF parent_status <> 'draft' THEN
            RAISE EXCEPTION 'las lineas de una cuota % no se modifican', parent_status
              USING ERRCODE = 'check_violation', CONSTRAINT = 'InstallmentLine_installment_status_check';
          END IF;
          RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
        END;
        $fn$;
      CREATE TRIGGER "InstallmentLine_guard" BEFORE INSERT OR UPDATE OR DELETE ON "InstallmentLine"
        FOR EACH ROW EXECUTE FUNCTION installment_line_guard();

      -- InstallmentLine, diferido y SIN excepcion del migrator (O-36): una linea sin monto solo existe con la cuota en borrador.
      -- Mira la fila ACTUAL: la linea puede haberse completado o borrado despues del evento.
      CREATE FUNCTION installment_line_amount_check() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        BEGIN
          IF EXISTS (
            SELECT 1 FROM public."InstallmentLine" l
              JOIN public."Installment" i ON i."id" = l."installmentId" AND i."tenantId" = l."tenantId"
             WHERE l."id" = NEW."id" AND l."tenantId" = NEW."tenantId" AND l."amount" IS NULL AND i."status" <> 'draft'
               AND NOT (i."status" = 'void' AND i."issuedAt" IS NULL)
          ) THEN
            RAISE EXCEPTION 'una linea sin monto solo existe en una cuota en borrador'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'InstallmentLine_amount_required_check';
          END IF;
          RETURN NULL;
        END;
        $fn$;
      CREATE CONSTRAINT TRIGGER "InstallmentLine_amount_required" AFTER INSERT OR UPDATE ON "InstallmentLine"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION installment_line_amount_check();

      -- Alert: identidad inmutable; una alerta descartada solo reaparece (dismissed → open) si la severidad SUBE (L21-11).
      CREATE FUNCTION alert_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        BEGIN
          IF current_user = '${OWNER}' THEN
            RETURN NEW;
          END IF;
          IF NEW."id" IS DISTINCT FROM OLD."id"
             OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             OR NEW."type" IS DISTINCT FROM OLD."type"
             OR NEW."dedupeKey" IS DISTINCT FROM OLD."dedupeKey"
             OR NEW."contractId" IS DISTINCT FROM OLD."contractId"
             OR NEW."personId" IS DISTINCT FROM OLD."personId"
             OR NEW."installmentId" IS DISTINCT FROM OLD."installmentId"
             OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
            RAISE EXCEPTION 'de una alerta no cambian el id, el tipo, la clave, las referencias ni el alta'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Alert_immutable_columns_check';
          END IF;
          IF OLD."status" = 'dismissed' AND NEW."status" = 'open'
             AND ${severityRank('NEW."severity"')} <= ${severityRank('OLD."severity"')} THEN
            RAISE EXCEPTION 'una alerta descartada reaparece solo si la severidad sube'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Alert_reopen_severity_check';
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "Alert_guard" BEFORE UPDATE ON "Alert"
        FOR EACH ROW EXECUTE FUNCTION alert_guard();
    `);

    // Los disparadores son parte del contrato de seguridad: `ENABLE ALWAYS` los mantiene activos aun con
    // `session_replication_role = replica`; apagarlos exige ser dueño de la tabla, que `app` no es (42501).
    for (const [table, trigger] of ALWAYS_TRIGGERS) {
      await run(`ALTER TABLE "${table}" ENABLE ALWAYS TRIGGER "${trigger}";`);
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Privilegios minimos y explicitos para `app` y RLS con FORCE. Sin DELETE en ninguna tabla salvo `InstallmentLine` (y solo con la
    // cuota en borrador: lo exige el disparador). `IndexValue`: la receta `index` (sin DELETE, sin tenantId).
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      GRANT SELECT, INSERT, UPDATE ON "IndexValue", "RentAdjustment", "Installment", "Alert" TO ${DB_ROLES.app};
      GRANT SELECT, INSERT, UPDATE, DELETE ON "InstallmentLine" TO ${DB_ROLES.app};
    `);
    for (const table of ["RentAdjustment", "Installment", "InstallmentLine", "Alert"]) {
      await run(tenantIsolationPolicy(table));
    }
    await run(globalIndexPolicy("IndexValue"));
  },

  async down(run) {
    for (const table of TABLES_DOWN) await run(`DROP TABLE IF EXISTS "${table}";`);
    await run(
      `ALTER TABLE "ContractLineTemplate" DROP CONSTRAINT IF EXISTS "ContractLineTemplate_id_tenantId_key";`,
    );
    for (const fn of FUNCTIONS) await run(`DROP FUNCTION IF EXISTS ${fn}();`);
  },
};
