import {
  IMPORT_CREATED_ENTITY_TYPES,
  IMPORT_FAILURE_CODES,
  IMPORT_FORMATS,
  IMPORT_ROW_ERROR_CODES,
  IMPORT_ROW_STATUSES,
  IMPORT_SHEETS,
  IMPORT_STATUSES,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  OUTBOX_JOB_TYPES,
} from "@smartprop/shared";
import { DB_ROLES } from "../roles.js";
import { ROLE_EXPR, tenantIsolationPolicy } from "../rls.js";
import { type Migration, sqlList } from "../sql.js";

/**
 * Gestion inmobiliaria v1 (D47, D48), hito GM6-02: importacion desde planilla y conteos del backoffice (modelo-datos §8.3.8 y §8.5; L20;
 * O-69 a O-72; SEC-19, SEC-20, SEC-30).
 *
 * Tablas de TENANT (`tenantId NOT NULL`, indices que empiezan por `tenantId`, `ENABLE` + `FORCE` RLS con `tenant_isolation`, sin
 * politica ni grant para `system`; D20, D47.5): `ImportJob`, `ImportRow` y `ManagementStats`. Todo hijo referencia a su padre con FK
 * COMPUESTA `(parentId, tenantId)`. Sin funciones SECURITY DEFINER: los disparadores son SECURITY INVOKER con `search_path` fijo, corren
 * como el rol que escribe (bajo RLS solo ven su tenant) y quedan en `ENABLE ALWAYS`. El `migrator` pasa los guardas (siembra y arreglos).
 *
 *  - `ImportJob` (L20): el archivo NO se guarda; quedan su formato, su tamano y su SHA-256. `UNIQUE (tenantId, fileSha256)` parcial sobre
 *    `confirmed`, `running` y `completed`: el mismo archivo no se importa dos veces (409 `IMPORT_DUPLICATE_FILE`, L20-04, L20-12). Maquina
 *    de estados por disparador (`validated → confirmed | cancelled | expired`, `confirmed → running | completed | failed`,
 *    `running → completed | failed`; un estado terminal es inmutable) y un CHECK exige que una importacion con filas con error solo se
 *    confirme omitiendolas (L20-10). `failureCode` (O-72) existe si y solo si el estado es `failed`. `finishedAt` (columna que el modelo
 *    de datos no lista y que la retencion necesita: «a los 7 dias de terminar o expirar») existe si y solo si el estado es terminal.
 *    `summary` es solo conteos por hoja (lo exige un CHECK sobre su forma).
 *  - `ImportRow`: la unica tabla con datos personales de la importacion (`data`, jsonb que SOLO lee el worker). `data` nace con la fila,
 *    no se reescribe y solo puede VACIARSE (pasar a NULL: barrido o cancelacion); `errors` guarda `[{field, code}]` y nada mas (un CHECK
 *    rechaza cualquier otra clave, asi un valor no entra jamas: SEC-30). Las filas solo entran con el trabajo en `validated`; solo se
 *    borran con el trabajo terminado (el barrido borra a los 30 dias; el plazo lo mide el job). Sin FK de `createdEntityId`: es
 *    polimorfico (persona, inmueble, contrato, cuota o caja); lo acota el CHECK por hoja y la RLS.
 *  - `ManagementStats` (D47.5): UNA fila por tenant (PK `tenantId`), solo conteos y la marca del ultimo asiento. Es LO UNICO de gestion que
 *    el superadmin lee, con `superadmin_read` (SEC-19). La escribe el job `management-stats` con una transaccion por tenant (rol de tenant
 *    plano con `app.tenant_id`): no hay politica de escritura para `superadmin` ni para `system`.
 *
 * Ademas reemplaza el CHECK de `OutboxJob.type` para admitir `management_import` (como hizo la 028; la lista sale de `OUTBOX_JOB_TYPES`).
 */

const OWNER = DB_ROLES.migrator;

const TERMINAL_STATUSES = ["completed", "failed", "cancelled", "expired"] as const;
const COUNT_KEYS = ["total", "valid", "error", "skipped", "applied"] as const;

/** Entidad que crea cada hoja al aplicarse (las de propietarios y depositos no crean una: solo suman al asiento de apertura). */
const ENTITY_BY_SHEET: Readonly<Record<string, string | null>> = {
  people: "person",
  properties: "property",
  contracts: "lease_contract",
  opening_lessee: "installment",
  opening_owner: null,
  opening_deposit: null,
  opening_cash: "cash_account",
};

/** Maximo de errores por fila: ninguna hoja tiene tantos campos. */
const MAX_ROW_ERRORS = 50;
/** Tope de `ImportRow.data` (una fila de la planilla): defensa ante un cuerpo desmedido. */
const MAX_ROW_DATA_CHARS = 20_000;

const keyIn = (path: string, keys: readonly string[]): string =>
  keys.map((key) => `${path} == "${key}"`).join(" || ");
const keyNotIn = (keys: readonly string[]): string =>
  keys.map((key) => `@.key != "${key}"`).join(" && ");

/** `summary`: objeto con solo `sheets`, que trae exactamente las siete hojas, cada una con solo los cinco conteos (enteros >= 0). */
const SUMMARY_VALID = `CASE WHEN jsonb_typeof("summary") = 'object' AND jsonb_typeof("summary" -> 'sheets') = 'object'
  THEN ("summary" - 'sheets') = '{}'::jsonb
    AND ("summary" -> 'sheets') ?& ARRAY[${sqlList(IMPORT_SHEETS)}]
    AND (("summary" -> 'sheets') - ARRAY[${sqlList(IMPORT_SHEETS)}]) = '{}'::jsonb
    AND jsonb_array_length(jsonb_path_query_array("summary", '$.sheets.* ? (@.type() == "object"
      && ${COUNT_KEYS.map((key) => `@.${key}.type() == "number" && @.${key} >= 0`).join(" && ")}
      && !exists(@.keyvalue() ? (${keyNotIn(COUNT_KEYS)})))')) = ${IMPORT_SHEETS.length}
  ELSE false END`;

/** `errors`: arreglo de hasta 50 objetos `{field, code}`: `field` un texto de 1 a 60 caracteres, `code` uno del enum, sin otra clave. */
const ERRORS_VALID = `CASE WHEN jsonb_typeof("errors") = 'array'
  THEN jsonb_array_length("errors") <= ${MAX_ROW_ERRORS}
    AND jsonb_array_length("errors") = jsonb_array_length(jsonb_path_query_array("errors", '$[*] ? (@.type() == "object"
      && @.field.type() == "string" && @.field like_regex "^.{1,60}$"
      && @.code.type() == "string" && (${keyIn("@.code", IMPORT_ROW_ERROR_CODES)})
      && !exists(@.keyvalue() ? (${keyNotIn(["field", "code"])})))'))
  ELSE false END`;

const ENTITY_CHECK = Object.entries(ENTITY_BY_SHEET)
  .map(([sheet, entity]) =>
    entity === null
      ? `("sheet" = '${sheet}' AND "createdEntityType" IS NULL)`
      : `("sheet" = '${sheet}' AND ("createdEntityType" IS NULL OR "createdEntityType" = '${entity}'))`,
  )
  .join("\n          OR ");

const FUNCTIONS = ["import_job_guard", "import_row_guard"] as const;

/** Disparadores del archivo: todos quedan en `ENABLE ALWAYS` (ver `up`). */
const ALWAYS_TRIGGERS: readonly (readonly [table: string, trigger: string])[] = [
  ["ImportJob", "ImportJob_guard"],
  ["ImportRow", "ImportRow_guard"],
];

const TYPES_WITHOUT_IMPORT = OUTBOX_JOB_TYPES.filter((type) => type !== "management_import");

export const migration: Migration = {
  name: "069-management-import-stats",

  async up(run) {
    await run(`
      ALTER TABLE "OutboxJob" DROP CONSTRAINT IF EXISTS "OutboxJob_type_check";
      ALTER TABLE "OutboxJob" ADD CONSTRAINT "OutboxJob_type_check"
        CHECK ("type" IN (${sqlList(OUTBOX_JOB_TYPES)}));
    `);

    // -------------------------------------------------------------------------------------------------------------------------
    // ImportJob
    // -------------------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "ImportJob" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "status" text NOT NULL DEFAULT 'validated',
        "fileFormat" text NOT NULL,
        "sizeBytes" integer NOT NULL,
        "fileSha256" text NOT NULL,
        "rowsTotal" integer NOT NULL DEFAULT 0,
        "rowsError" integer NOT NULL DEFAULT 0,
        "skipInvalidRows" boolean NOT NULL DEFAULT false,
        "summary" jsonb NOT NULL,
        "failureCode" text,
        "expiresAt" timestamptz NOT NULL,
        "createdBy" uuid NOT NULL,
        "confirmedBy" uuid,
        "confirmedAt" timestamptz,
        "finishedAt" timestamptz,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "ImportJob_id_tenantId_key" UNIQUE ("id", "tenantId"),
        CONSTRAINT "ImportJob_createdBy_fkey" FOREIGN KEY ("createdBy", "tenantId")
          REFERENCES "User" ("id", "tenantId"),
        CONSTRAINT "ImportJob_confirmedBy_fkey" FOREIGN KEY ("confirmedBy", "tenantId")
          REFERENCES "User" ("id", "tenantId"),
        CONSTRAINT "ImportJob_status_check" CHECK ("status" IN (${sqlList(IMPORT_STATUSES)})),
        CONSTRAINT "ImportJob_fileFormat_check" CHECK ("fileFormat" IN (${sqlList(IMPORT_FORMATS)})),
        CONSTRAINT "ImportJob_sizeBytes_check" CHECK ("sizeBytes" BETWEEN 1 AND ${MAX_IMPORT_BYTES}),
        CONSTRAINT "ImportJob_fileSha256_check" CHECK ("fileSha256" ~ '^[0-9a-f]{64}$'),
        CONSTRAINT "ImportJob_rows_check" CHECK (
          "rowsTotal" BETWEEN 0 AND ${MAX_IMPORT_ROWS} AND "rowsError" BETWEEN 0 AND "rowsTotal"
        ),
        CONSTRAINT "ImportJob_summary_check" CHECK (${SUMMARY_VALID}),
        CONSTRAINT "ImportJob_failureCode_check" CHECK (
          ("status" = 'failed') = ("failureCode" IS NOT NULL)
          AND ("failureCode" IS NULL OR "failureCode" IN (${sqlList(IMPORT_FAILURE_CODES)}))
        ),
        -- L20-10: con filas con error solo se confirma omitiendolas.
        CONSTRAINT "ImportJob_skipInvalidRows_check" CHECK (
          NOT ("status" IN ('confirmed', 'running', 'completed') AND "rowsError" > 0 AND NOT "skipInvalidRows")
        ),
        -- Confirmada (y despues) si y solo si hay quien confirmo y cuando; una cancelada o vencida nunca se confirmo.
        CONSTRAINT "ImportJob_confirmed_check" CHECK (
          ("status" IN ('validated', 'cancelled', 'expired')) = ("confirmedAt" IS NULL)
          AND ("confirmedAt" IS NULL) = ("confirmedBy" IS NULL)
        ),
        CONSTRAINT "ImportJob_finishedAt_check" CHECK (
          ("status" IN (${sqlList(TERMINAL_STATUSES)})) = ("finishedAt" IS NOT NULL)
        )
      );
      CREATE INDEX "ImportJob_tenantId_createdAt_idx" ON "ImportJob" ("tenantId", "createdAt" DESC);
      -- Barrido: las sin confirmar que vencen y las terminadas cuyas filas se vacian o se borran.
      CREATE INDEX "ImportJob_tenantId_expiresAt_idx" ON "ImportJob" ("tenantId", "expiresAt")
        WHERE "status" = 'validated';
      CREATE INDEX "ImportJob_tenantId_finishedAt_idx" ON "ImportJob" ("tenantId", "finishedAt")
        WHERE "finishedAt" IS NOT NULL;
      -- El mismo archivo no se importa dos veces (L20-04, L20-12).
      CREATE UNIQUE INDEX "ImportJob_fileSha256_key" ON "ImportJob" ("tenantId", "fileSha256")
        WHERE "status" IN ('confirmed', 'running', 'completed');

      CREATE FUNCTION import_job_guard() RETURNS trigger
        LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $fn$
        BEGIN
          IF current_user = '${OWNER}' THEN
            RETURN NEW;
          END IF;
          IF TG_OP = 'INSERT' THEN
            IF NEW."status" <> 'validated' THEN
              RAISE EXCEPTION 'una importacion nace validada'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'ImportJob_status_insert_check';
            END IF;
            RETURN NEW;
          END IF;
          IF NEW."id" IS DISTINCT FROM OLD."id"
             OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             OR NEW."fileFormat" IS DISTINCT FROM OLD."fileFormat"
             OR NEW."sizeBytes" IS DISTINCT FROM OLD."sizeBytes"
             OR NEW."fileSha256" IS DISTINCT FROM OLD."fileSha256"
             OR NEW."rowsTotal" IS DISTINCT FROM OLD."rowsTotal"
             OR NEW."rowsError" IS DISTINCT FROM OLD."rowsError"
             OR NEW."expiresAt" IS DISTINCT FROM OLD."expiresAt"
             OR NEW."createdBy" IS DISTINCT FROM OLD."createdBy"
             OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
            RAISE EXCEPTION 'de una importacion no cambian el archivo, sus conteos de filas ni su vencimiento'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'ImportJob_immutable_columns_check';
          END IF;
          IF OLD."status" IN (${sqlList(TERMINAL_STATUSES)}) THEN
            RAISE EXCEPTION 'una importacion terminada no se modifica'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'ImportJob_terminal_immutable_check';
          END IF;
          IF NOT (
            NEW."status" = OLD."status"
            OR (OLD."status" = 'validated' AND NEW."status" IN ('confirmed', 'cancelled', 'expired'))
            OR (OLD."status" = 'confirmed' AND NEW."status" IN ('running', 'completed', 'failed'))
            OR (OLD."status" = 'running' AND NEW."status" IN ('completed', 'failed'))
          ) THEN
            RAISE EXCEPTION 'transicion de estado no permitida (% a %)', OLD."status", NEW."status"
              USING ERRCODE = 'check_violation', CONSTRAINT = 'ImportJob_status_transition_check';
          END IF;
          IF NEW."skipInvalidRows" IS DISTINCT FROM OLD."skipInvalidRows" AND NOT (
            OLD."status" = 'validated' AND NEW."status" = 'confirmed'
          ) THEN
            RAISE EXCEPTION 'omitir las filas con error se decide solo al confirmar'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'ImportJob_skipInvalidRows_decision_check';
          END IF;
          IF (NEW."confirmedAt" IS DISTINCT FROM OLD."confirmedAt" OR NEW."confirmedBy" IS DISTINCT FROM OLD."confirmedBy")
             AND NOT (OLD."status" = 'validated' AND NEW."status" = 'confirmed') THEN
            RAISE EXCEPTION 'la confirmacion se registra una sola vez, al confirmar'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'ImportJob_confirmation_once_check';
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "ImportJob_guard" BEFORE INSERT OR UPDATE ON "ImportJob"
        FOR EACH ROW EXECUTE FUNCTION import_job_guard();

      GRANT SELECT, INSERT, UPDATE ON "ImportJob" TO ${DB_ROLES.app};
    `);
    await run(tenantIsolationPolicy("ImportJob"));

    // -------------------------------------------------------------------------------------------------------------------------
    // ImportRow
    // -------------------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "ImportRow" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "jobId" uuid NOT NULL,
        "sheet" text NOT NULL,
        "rowNo" integer NOT NULL,
        "status" text NOT NULL,
        "data" jsonb,
        "errors" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "createdEntityType" text,
        "createdEntityId" uuid,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "ImportRow_id_tenantId_key" UNIQUE ("id", "tenantId"),
        CONSTRAINT "ImportRow_row_key" UNIQUE ("tenantId", "jobId", "sheet", "rowNo"),
        CONSTRAINT "ImportRow_job_fkey" FOREIGN KEY ("jobId", "tenantId") REFERENCES "ImportJob" ("id", "tenantId"),
        CONSTRAINT "ImportRow_sheet_check" CHECK ("sheet" IN (${sqlList(IMPORT_SHEETS)})),
        CONSTRAINT "ImportRow_rowNo_check" CHECK ("rowNo" BETWEEN 1 AND ${MAX_IMPORT_ROWS}),
        CONSTRAINT "ImportRow_status_check" CHECK ("status" IN (${sqlList(IMPORT_ROW_STATUSES)})),
        -- Datos personales de la fila: un objeto acotado, o NULL una vez vaciado.
        CONSTRAINT "ImportRow_data_check" CHECK (
          "data" IS NULL OR (jsonb_typeof("data") = 'object' AND char_length("data"::text) <= ${MAX_ROW_DATA_CHARS})
        ),
        -- SEC-30: solo {field, code}; nunca el valor que fallo.
        CONSTRAINT "ImportRow_errors_check" CHECK (${ERRORS_VALID}),
        -- Una fila valida o aplicada no tiene errores; una con error tiene al menos uno (una omitida conserva los suyos).
        CONSTRAINT "ImportRow_errors_status_check" CHECK (
          CASE WHEN "status" = 'error' THEN "errors" <> '[]'::jsonb
               WHEN "status" IN ('valid', 'applied') THEN "errors" = '[]'::jsonb
               ELSE true END
        ),
        CONSTRAINT "ImportRow_createdEntityType_check" CHECK (
          "createdEntityType" IS NULL OR "createdEntityType" IN (${sqlList(IMPORT_CREATED_ENTITY_TYPES)})
        ),
        CONSTRAINT "ImportRow_createdEntity_check" CHECK (
          ("createdEntityType" IS NULL) = ("createdEntityId" IS NULL)
          AND ("createdEntityType" IS NULL OR "status" = 'applied')
        ),
        -- Las filas de saldos de propietarios y depositos no crean entidad propia (O-70); las demas, la de su hoja.
        CONSTRAINT "ImportRow_createdEntity_sheet_check" CHECK (
          ${ENTITY_CHECK}
        )
      );
      CREATE INDEX "ImportRow_tenantId_job_status_idx"
        ON "ImportRow" ("tenantId", "jobId", "status", "sheet", "rowNo");

      CREATE FUNCTION import_row_guard() RETURNS trigger
        LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          job_status text;
        BEGIN
          IF current_user = '${OWNER}' THEN
            RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
          END IF;
          IF TG_OP = 'INSERT' THEN
            SELECT j."status" INTO job_status FROM public."ImportJob" j
             WHERE j."id" = NEW."jobId" AND j."tenantId" = NEW."tenantId";
            IF FOUND AND job_status <> 'validated' THEN
              RAISE EXCEPTION 'las filas entran con la importacion, mientras esta validada'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'ImportRow_insert_job_check';
            END IF;
            IF NEW."status" NOT IN ('valid', 'error') THEN
              RAISE EXCEPTION 'una fila nace valida o con error'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'ImportRow_status_insert_check';
            END IF;
            RETURN NEW;
          END IF;
          IF TG_OP = 'DELETE' THEN
            SELECT j."status" INTO job_status FROM public."ImportJob" j
             WHERE j."id" = OLD."jobId" AND j."tenantId" = OLD."tenantId";
            IF FOUND AND job_status NOT IN (${sqlList(TERMINAL_STATUSES)}) THEN
              RAISE EXCEPTION 'las filas de una importacion en curso no se borran'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'ImportRow_delete_job_check';
            END IF;
            RETURN OLD;
          END IF;
          IF NEW."id" IS DISTINCT FROM OLD."id"
             OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             OR NEW."jobId" IS DISTINCT FROM OLD."jobId"
             OR NEW."sheet" IS DISTINCT FROM OLD."sheet"
             OR NEW."rowNo" IS DISTINCT FROM OLD."rowNo"
             OR NEW."errors" IS DISTINCT FROM OLD."errors"
             OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
            RAISE EXCEPTION 'de una fila de importacion no cambian su lugar ni sus errores'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'ImportRow_immutable_columns_check';
          END IF;
          -- Los datos personales no se reescriben: solo se vacian (barrido o cancelacion).
          IF NEW."data" IS NOT NULL AND NEW."data" IS DISTINCT FROM OLD."data" THEN
            RAISE EXCEPTION 'los datos de una fila no se reescriben, solo se vacian'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'ImportRow_data_clear_only_check';
          END IF;
          IF NEW."status" IS DISTINCT FROM OLD."status" THEN
            IF NOT (
              (OLD."status" = 'valid' AND NEW."status" = 'applied')
              OR (OLD."status" = 'error' AND NEW."status" = 'skipped')
            ) THEN
              RAISE EXCEPTION 'transicion de estado de fila no permitida (% a %)', OLD."status", NEW."status"
                USING ERRCODE = 'check_violation', CONSTRAINT = 'ImportRow_status_transition_check';
            END IF;
            IF NEW."status" = 'applied' THEN
              SELECT j."status" INTO job_status FROM public."ImportJob" j
               WHERE j."id" = NEW."jobId" AND j."tenantId" = NEW."tenantId";
              IF FOUND AND job_status NOT IN ('confirmed', 'running') THEN
                RAISE EXCEPTION 'una fila se aplica con la importacion confirmada'
                  USING ERRCODE = 'check_violation', CONSTRAINT = 'ImportRow_apply_job_check';
              END IF;
            END IF;
          ELSIF NEW."createdEntityType" IS DISTINCT FROM OLD."createdEntityType"
             OR NEW."createdEntityId" IS DISTINCT FROM OLD."createdEntityId" THEN
            RAISE EXCEPTION 'la entidad creada se registra al aplicar la fila'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'ImportRow_createdEntity_once_check';
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "ImportRow_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ImportRow"
        FOR EACH ROW EXECUTE FUNCTION import_row_guard();

      GRANT SELECT, INSERT, UPDATE, DELETE ON "ImportRow" TO ${DB_ROLES.app};
    `);
    await run(tenantIsolationPolicy("ImportRow"));

    // -------------------------------------------------------------------------------------------------------------------------
    // ManagementStats: UNA fila por tenant, solo conteos. Unica tabla de gestion que el superadmin lee (D47.5, SEC-19).
    // -------------------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "ManagementStats" (
        "tenantId" uuid PRIMARY KEY REFERENCES "Tenant" ("id"),
        "peopleCount" integer NOT NULL DEFAULT 0,
        "managedPropertiesCount" integer NOT NULL DEFAULT 0,
        "activeContractsCount" integer NOT NULL DEFAULT 0,
        "documentsCount" integer NOT NULL DEFAULT 0,
        "ledgerTransactionsCount" integer NOT NULL DEFAULT 0,
        "lastLedgerActivityAt" timestamptz,
        "refreshedAt" timestamptz NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "ManagementStats_counts_check" CHECK (
          "peopleCount" >= 0 AND "managedPropertiesCount" >= 0 AND "activeContractsCount" >= 0
          AND "documentsCount" >= 0 AND "ledgerTransactionsCount" >= 0
        )
      );
      GRANT SELECT, INSERT, UPDATE ON "ManagementStats" TO ${DB_ROLES.app};
    `);
    await run(tenantIsolationPolicy("ManagementStats"));
    await run(`
      CREATE POLICY superadmin_read ON "ManagementStats" FOR SELECT USING (${ROLE_EXPR} = 'superadmin');
    `);

    for (const [table, trigger] of ALWAYS_TRIGGERS) {
      await run(`ALTER TABLE "${table}" ENABLE ALWAYS TRIGGER "${trigger}";`);
    }
  },

  async down(run) {
    await run(`
      DROP TABLE IF EXISTS "ManagementStats";
      DROP TABLE IF EXISTS "ImportRow";
      DROP TABLE IF EXISTS "ImportJob";
    `);
    for (const fn of FUNCTIONS) await run(`DROP FUNCTION IF EXISTS ${fn}();`);
    await run(`
      DELETE FROM "OutboxJob" WHERE "type" = 'management_import';
      ALTER TABLE "OutboxJob" DROP CONSTRAINT IF EXISTS "OutboxJob_type_check";
      ALTER TABLE "OutboxJob" ADD CONSTRAINT "OutboxJob_type_check"
        CHECK ("type" IN (${sqlList(TYPES_WITHOUT_IMPORT)}));
    `);
  },
};
