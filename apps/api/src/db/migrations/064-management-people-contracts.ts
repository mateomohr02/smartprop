import {
  ADMIN_FEE_BP_MAX,
  ANONYMIZED_PERSON_NAME,
  CBU_ALIAS_PATTERN,
  CONTRACT_LINE_KINDS,
  DEFAULT_INDEX_LAG_DAYS,
  DEFAULT_INDEX_LAG_MONTHS,
  DEPOSIT_STATUSES,
  DOCUMENT_FILE_NAME_MAX,
  DOCUMENT_KINDS,
  DOCUMENT_MIME_TYPES,
  DOCUMENT_OWNER_TYPES,
  DOCUMENT_STATUSES,
  FEE_BASES,
  LATE_FEE_DAILY_BP_MAX,
  LATE_FEE_DESTINATIONS,
  LEASE_DUE_DAY_MAX,
  LEASE_DUE_DAY_MIN,
  LEASE_INDEX_TYPES,
  LEASE_REGIMES,
  LEASE_STATUSES,
  MANAGEMENT_CURRENCIES,
  MAX_DOCUMENT_BYTES,
  MAX_INDEX_LAG_DAYS,
  MAX_INDEX_LAG_MONTHS,
  MAX_LEASE_TERM_MONTHS,
  MAX_MANAGEMENT_AMOUNT,
  PERSON_ADDRESS_MAX,
  PERSON_DOCUMENT_NUMBER_MAX,
  PERSON_DOCUMENT_TYPES,
  PERSON_KINDS,
  PERSON_NAME_MAX,
  PERSON_ROLES,
  PHONE_E164_REGEX,
  TERMINATION_REASONS,
  LINE_TEMPLATE_DESCRIPTION_MAX,
} from "@smartprop/shared";
import { DB_ROLES } from "../roles.js";
import { tenantIsolationPolicy } from "../rls.js";
import { type Migration, sqlList } from "../sql.js";

/**
 * Gestion inmobiliaria v1 (D47, D48), hito GM2: personas, titulares del inmueble, contratos de locacion y documentos privados
 * (modelo-datos §8.3.2, §8.3.3 y §8.3.8; INV-08).
 *
 * Tablas (todas de tenant: `tenantId NOT NULL`, indices que empiezan por `tenantId`, `ENABLE` + `FORCE` RLS con
 * `tenantIsolationPolicy()`, sin politica ni grant para `superadmin` ni `system`; D20, D47.5): `Person`, `PropertyOwner`,
 * `LeaseContract`, `LeaseContractOwner`, `LeaseContractGuarantor`, `ContractLineTemplate` y `Document`. Todo hijo referencia a su
 * padre con FK COMPUESTA `(parentId, tenantId)` (un registro de A no apunta a uno de B aunque se conozca el UUID: 23503).
 * Sin funciones SECURITY DEFINER: los disparadores son SECURITY INVOKER con `search_path` fijo y corren como el rol que escribe
 * (bajo RLS, solo ven su tenant). Todos los disparadores quedan en `ENABLE ALWAYS`.
 *
 * Tambien cierra el criterio heredado de GM1 (hallazgo 8): `LedgerAccount.personId` y `contractId` ganan sus FK compuestas
 * `(…, tenantId)` hacia `Person` y `LeaseContract` (en la 063 no podian existir). El `down` las quita antes de borrar las tablas.
 *
 * Reglas que viven en la base (si el servicio falla, esto frena):
 *  - Suma de porcentajes (INV-08): `CONSTRAINT TRIGGER` DIFERIDO sobre `PropertyOwner` y `LeaseContractOwner`: por inmueble y por
 *    contrato, la suma de `shareBp` es exactamente 10000 **si hay filas** (un inmueble sin titulares cargados es valido). Diferido
 *    para que el reemplazo atomico del conjunto (borrar e insertar en una transaccion) solo se valide al COMMIT. Un contrato que
 *    sale de `draft` exige ademas titulares que sumen 10000 (otro disparador diferido sobre `LeaseContract`).
 *  - Solapamiento: `EXCLUDE USING gist` (requiere `btree_gist`): un inmueble no tiene dos contratos `active` con plazos que se
 *    pisen (23P01; el servicio lo traduce a 409 `CONTRACT_OVERLAP`).
 *  - Roles de la persona (diferido): el titular tiene el rol `owner`, el inquilino `lessee`, el garante `guarantor`. Quitar el
 *    rol a una persona con relaciones vivas es regla del servicio (la base no mira hacia atras).
 *  - Maquina de estados del contrato (`draft → active → ended | terminated`), columnas inmutables, `DELETE` solo en `draft` y
 *    titulares al firmar inmutables desde la activacion; transiciones y columnas de `Document` (`pending → available → deleted`).
 */

const AMOUNT_MAX = String(MAX_MANAGEMENT_AMOUNT);
const OWNER = DB_ROLES.migrator;

/** Regex de PostgreSQL (ARE) a partir de la de `@smartprop/shared`; se valida que no rompa el literal SQL. */
function pgRegex(regex: RegExp): string {
  if (regex.source.includes("'")) throw new Error(`Regex no apta para SQL: ${regex.source}`);
  return regex.source;
}

const quoteList = (values: readonly string[]): string =>
  values.map((value) => `'${value.replace(/'/g, "''")}'`).join(", ");

/** Caracteres prohibidos en el nombre de un archivo: `/`, `\` y los de control (clase POSIX de Postgres). */
const FILE_NAME_FORBIDDEN = String.raw`[/\\[:cntrl:]]`;

const TABLES_DOWN = [
  "Document",
  "ContractLineTemplate",
  "LeaseContractGuarantor",
  "LeaseContractOwner",
  "LeaseContract",
  "PropertyOwner",
  "Person",
] as const;

const FUNCTIONS = [
  "management_person_role_check",
  "property_owner_share_check",
  "lease_contract_owner_share_check",
  "lease_contract_owners_complete_check",
  "lease_contract_guard",
  "lease_contract_child_guard",
  "document_guard",
] as const;

/** Disparadores del archivo: todos quedan en `ENABLE ALWAYS` (ver `up`). */
const ALWAYS_TRIGGERS: readonly (readonly [table: string, trigger: string])[] = [
  ["PropertyOwner", "PropertyOwner_share_sum"],
  ["PropertyOwner", "PropertyOwner_person_role"],
  ["LeaseContract", "LeaseContract_guard"],
  ["LeaseContract", "LeaseContract_owners_complete"],
  ["LeaseContract", "LeaseContract_lessee_role"],
  ["LeaseContractOwner", "LeaseContractOwner_guard"],
  ["LeaseContractOwner", "LeaseContractOwner_share_sum"],
  ["LeaseContractOwner", "LeaseContractOwner_person_role"],
  ["LeaseContractGuarantor", "LeaseContractGuarantor_guard"],
  ["LeaseContractGuarantor", "LeaseContractGuarantor_person_role"],
  ["ContractLineTemplate", "ContractLineTemplate_guard"],
  ["Document", "Document_guard"],
];

export const migration: Migration = {
  name: "064-management-people-contracts",

  async up(run) {
    // ---------------------------------------------------------------------------------------------------------------
    // Person (I2): persona fisica o juridica. Datos personales (🔴): nunca a logs, AuditLog ni outbox. Sin DELETE: se archiva o
    // se anonimiza (`anonymizedAt`: nombre fijo y documento, CBU, email, telefono y domicilio en nulo).
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "Person" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "kind" text NOT NULL,
        "name" text NOT NULL,
        "nameNorm" text GENERATED ALWAYS AS (catalog_norm("name")) STORED,
        "documentType" text,
        "documentNumber" text,
        "emailNorm" text,
        "phoneE164" text,
        "address" text,
        "cbu" text,
        "cbuAlias" text,
        "roles" text[] NOT NULL,
        "contactId" uuid,
        "archivedAt" timestamptz,
        "anonymizedAt" timestamptz,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "Person_id_tenantId_key" UNIQUE ("id", "tenantId"),
        CONSTRAINT "Person_contact_fkey" FOREIGN KEY ("contactId", "tenantId")
          REFERENCES "Contact" ("id", "tenantId"),
        CONSTRAINT "Person_kind_check" CHECK ("kind" IN (${sqlList(PERSON_KINDS)})),
        CONSTRAINT "Person_name_check" CHECK (char_length(btrim("name")) BETWEEN 1 AND ${String(PERSON_NAME_MAX)}),
        CONSTRAINT "Person_documentType_check" CHECK (
          "documentType" IS NULL OR "documentType" IN (${sqlList(PERSON_DOCUMENT_TYPES)})
        ),
        -- Ambos o ninguno.
        CONSTRAINT "Person_document_pair_check" CHECK (("documentType" IS NULL) = ("documentNumber" IS NULL)),
        CONSTRAINT "Person_documentNumber_check" CHECK (
          "documentNumber" IS NULL OR char_length("documentNumber") BETWEEN 1 AND ${String(PERSON_DOCUMENT_NUMBER_MAX)}
        ),
        -- Numero normalizado: solo digitos en DNI, CUIT y CUIL (CUIT y CUIL, 11); mayusculas sin espacios en el resto. El digito
        -- verificador lo valida el servicio con el validador de packages/shared.
        CONSTRAINT "Person_documentNumber_format_check" CHECK (
          "documentType" IS NULL
          OR ("documentType" = 'dni' AND "documentNumber" ~ '^[0-9]+$')
          OR ("documentType" IN ('cuit', 'cuil') AND "documentNumber" ~ '^[0-9]{11}$')
          OR ("documentType" IN ('passport', 'other')
              AND "documentNumber" = upper("documentNumber") AND "documentNumber" !~ '\\s')
        ),
        CONSTRAINT "Person_emailNorm_check" CHECK (
          "emailNorm" IS NULL OR ("emailNorm" = lower("emailNorm") AND char_length("emailNorm") <= 254)
        ),
        CONSTRAINT "Person_phoneE164_check" CHECK (
          "phoneE164" IS NULL OR "phoneE164" ~ '${pgRegex(PHONE_E164_REGEX)}'
        ),
        CONSTRAINT "Person_address_check" CHECK (
          "address" IS NULL OR char_length("address") BETWEEN 1 AND ${String(PERSON_ADDRESS_MAX)}
        ),
        -- CBU de 22 digitos (los digitos verificadores del BCRA los valida el servicio) y alias de 6 a 20 caracteres.
        CONSTRAINT "Person_cbu_check" CHECK ("cbu" IS NULL OR "cbu" ~ '^[0-9]{22}$'),
        CONSTRAINT "Person_cbuAlias_check" CHECK ("cbuAlias" IS NULL OR "cbuAlias" ~ '${pgRegex(CBU_ALIAS_PATTERN)}'),
        CONSTRAINT "Person_roles_check" CHECK (
          cardinality("roles") >= 1 AND "roles" <@ ARRAY[${quoteList(PERSON_ROLES)}]::text[]
        ),
        -- Anonimizada (§8.7): nombre fijo y sin documento, CBU, email, telefono ni domicilio.
        CONSTRAINT "Person_anonymized_check" CHECK (
          "anonymizedAt" IS NULL
          OR ("name" = '${ANONYMIZED_PERSON_NAME}' AND "documentNumber" IS NULL AND "cbu" IS NULL AND "cbuAlias" IS NULL
              AND "emailNorm" IS NULL AND "phoneE164" IS NULL AND "address" IS NULL)
        )
      );
      -- Deduplicacion por documento dentro del tenant (409 PERSON_DUPLICATE).
      CREATE UNIQUE INDEX "Person_tenant_document_key" ON "Person" ("tenantId", "documentType", "documentNumber")
        WHERE "documentNumber" IS NOT NULL;
      CREATE INDEX "Person_tenantId_createdAt_idx" ON "Person" ("tenantId", "createdAt" DESC);
      CREATE INDEX "Person_tenant_contact_idx" ON "Person" ("tenantId", "contactId") WHERE "contactId" IS NOT NULL;
      -- Busqueda por nombre (unaccent + pg_trgm, como Contact) y por rol. RLS filtra por tenant antes del recorrido.
      CREATE INDEX "Person_nameNorm_trgm_idx" ON "Person" USING gin ("nameNorm" gin_trgm_ops);
      CREATE INDEX "Person_roles_idx" ON "Person" USING gin ("roles");
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // PropertyOwner (I3): titulares del inmueble. El conjunto se reemplaza completo en una transaccion (por eso DELETE).
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "PropertyOwner" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "propertyId" uuid NOT NULL,
        "personId" uuid NOT NULL,
        "shareBp" integer NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PropertyOwner_property_fkey" FOREIGN KEY ("propertyId", "tenantId")
          REFERENCES "Property" ("id", "tenantId"),
        CONSTRAINT "PropertyOwner_person_fkey" FOREIGN KEY ("personId", "tenantId")
          REFERENCES "Person" ("id", "tenantId"),
        CONSTRAINT "PropertyOwner_shareBp_check" CHECK ("shareBp" BETWEEN 1 AND 10000)
      );
      CREATE UNIQUE INDEX "PropertyOwner_tenant_property_person_key" ON "PropertyOwner" ("tenantId", "propertyId", "personId");
      CREATE INDEX "PropertyOwner_tenant_person_idx" ON "PropertyOwner" ("tenantId", "personId");
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // LeaseContract (I4): contrato de locacion. Los montos son bigint en la unidad minima + moneda; las fechas son dias de negocio.
    // Las reglas por regimen (ICL, periodicidad) viven en packages/shared (LEASE_REGIME_RULES), no en CHECK: si la norma cambia
    // se corrige el contrato de shared sin migrar datos.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "LeaseContract" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "number" integer NOT NULL,
        "propertyId" uuid NOT NULL,
        "lesseeId" uuid NOT NULL,
        "status" text NOT NULL DEFAULT 'draft',
        "regime" text NOT NULL,
        "startDate" date NOT NULL,
        "endDate" date NOT NULL,
        "currency" text NOT NULL,
        "baseRentAmount" bigint NOT NULL,
        "currentRentAmount" bigint NOT NULL,
        "currentRentFrom" date,
        "indexType" text NOT NULL,
        "adjustEveryMonths" smallint,
        "indexLagMonths" smallint NOT NULL DEFAULT ${String(DEFAULT_INDEX_LAG_MONTHS)},
        "indexLagDays" smallint NOT NULL DEFAULT ${String(DEFAULT_INDEX_LAG_DAYS)},
        "dueDay" smallint NOT NULL,
        "lateFeeDailyBp" integer NOT NULL,
        "lateFeeDestination" text NOT NULL,
        "adminFeeBp" integer NOT NULL,
        "adminFeeBase" text NOT NULL,
        "firstInstallmentPeriod" date,
        "adjustmentAnchor" date,
        "depositAmount" bigint NOT NULL DEFAULT 0,
        "depositStatus" text NOT NULL DEFAULT 'none',
        "notifyLesseeOfAdjustments" boolean NOT NULL DEFAULT true,
        "terminatedOn" date,
        "terminationReason" text,
        "previousContractId" uuid,
        "activatedAt" timestamptz,
        "activatedBy" uuid,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "LeaseContract_id_tenantId_key" UNIQUE ("id", "tenantId"),
        -- Renovacion: el contrato anterior es del MISMO inmueble (la FK compuesta lo exige).
        CONSTRAINT "LeaseContract_id_property_tenantId_key" UNIQUE ("id", "propertyId", "tenantId"),
        CONSTRAINT "LeaseContract_property_fkey" FOREIGN KEY ("propertyId", "tenantId")
          REFERENCES "Property" ("id", "tenantId"),
        CONSTRAINT "LeaseContract_lessee_fkey" FOREIGN KEY ("lesseeId", "tenantId")
          REFERENCES "Person" ("id", "tenantId"),
        CONSTRAINT "LeaseContract_previous_fkey" FOREIGN KEY ("previousContractId", "propertyId", "tenantId")
          REFERENCES "LeaseContract" ("id", "propertyId", "tenantId"),
        CONSTRAINT "LeaseContract_activatedBy_fkey" FOREIGN KEY ("activatedBy", "tenantId")
          REFERENCES "User" ("id", "tenantId"),
        CONSTRAINT "LeaseContract_number_check" CHECK ("number" >= 1),
        CONSTRAINT "LeaseContract_previous_self_check" CHECK ("previousContractId" IS DISTINCT FROM "id"),
        CONSTRAINT "LeaseContract_status_check" CHECK ("status" IN (${sqlList(LEASE_STATUSES)})),
        CONSTRAINT "LeaseContract_regime_check" CHECK ("regime" IN (${sqlList(LEASE_REGIMES)})),
        CONSTRAINT "LeaseContract_currency_check" CHECK ("currency" IN (${sqlList(MANAGEMENT_CURRENCIES)})),
        CONSTRAINT "LeaseContract_dates_check" CHECK (
          "endDate" > "startDate" AND "endDate" <= ("startDate" + interval '${String(MAX_LEASE_TERM_MONTHS)} months')::date
        ),
        CONSTRAINT "LeaseContract_baseRentAmount_check" CHECK ("baseRentAmount" > 0 AND "baseRentAmount" <= ${AMOUNT_MAX}),
        CONSTRAINT "LeaseContract_currentRentAmount_check" CHECK ("currentRentAmount" > 0 AND "currentRentAmount" <= ${AMOUNT_MAX}),
        CONSTRAINT "LeaseContract_currentRentFrom_check" CHECK (
          "currentRentFrom" IS NULL OR extract(day FROM "currentRentFrom") = 1
        ),
        CONSTRAINT "LeaseContract_indexType_check" CHECK ("indexType" IN (${sqlList(LEASE_INDEX_TYPES)})),
        -- La periodicidad es nula si y solo si el contrato no se ajusta (monto fijo).
        CONSTRAINT "LeaseContract_adjustEveryMonths_check" CHECK (
          ("indexType" = 'none') = ("adjustEveryMonths" IS NULL)
          AND ("adjustEveryMonths" IS NULL OR "adjustEveryMonths" BETWEEN 1 AND 12)
        ),
        CONSTRAINT "LeaseContract_indexLag_check" CHECK (
          "indexLagMonths" BETWEEN 0 AND ${String(MAX_INDEX_LAG_MONTHS)} AND "indexLagDays" BETWEEN 0 AND ${String(MAX_INDEX_LAG_DAYS)}
        ),
        CONSTRAINT "LeaseContract_dueDay_check" CHECK (
          "dueDay" BETWEEN ${String(LEASE_DUE_DAY_MIN)} AND ${String(LEASE_DUE_DAY_MAX)}
        ),
        CONSTRAINT "LeaseContract_lateFeeDailyBp_check" CHECK ("lateFeeDailyBp" BETWEEN 0 AND ${String(LATE_FEE_DAILY_BP_MAX)}),
        CONSTRAINT "LeaseContract_lateFeeDestination_check" CHECK (
          "lateFeeDestination" IN (${sqlList(LATE_FEE_DESTINATIONS)})
        ),
        CONSTRAINT "LeaseContract_adminFeeBp_check" CHECK ("adminFeeBp" BETWEEN 0 AND ${String(ADMIN_FEE_BP_MAX)}),
        CONSTRAINT "LeaseContract_adminFeeBase_check" CHECK ("adminFeeBase" IN (${sqlList(FEE_BASES)})),
        -- Se conocen al activar: el primer periodo es dia 1 y no anterior al mes de inicio; el ancla del ajuste es una fecha.
        CONSTRAINT "LeaseContract_firstInstallmentPeriod_check" CHECK (
          "firstInstallmentPeriod" IS NULL
          OR (extract(day FROM "firstInstallmentPeriod") = 1
              AND "firstInstallmentPeriod" >= date_trunc('month', "startDate")::date)
        ),
        CONSTRAINT "LeaseContract_activation_data_check" CHECK (
          "status" = 'draft' OR ("firstInstallmentPeriod" IS NOT NULL AND "adjustmentAnchor" IS NOT NULL)
        ),
        CONSTRAINT "LeaseContract_depositAmount_check" CHECK ("depositAmount" >= 0 AND "depositAmount" <= ${AMOUNT_MAX}),
        CONSTRAINT "LeaseContract_depositStatus_check" CHECK ("depositStatus" IN (${sqlList(DEPOSIT_STATUSES)})),
        -- Sin deposito (status none) si y solo si el monto es 0.
        CONSTRAINT "LeaseContract_deposit_pair_check" CHECK (("depositStatus" = 'none') = ("depositAmount" = 0)),
        CONSTRAINT "LeaseContract_terminationReason_check" CHECK (
          "terminationReason" IS NULL OR "terminationReason" IN (${sqlList(TERMINATION_REASONS)})
        ),
        -- La rescision (fecha y motivo) existe si y solo si el contrato esta rescindido.
        CONSTRAINT "LeaseContract_termination_check" CHECK (
          ("status" = 'terminated') = ("terminatedOn" IS NOT NULL)
          AND ("status" = 'terminated') = ("terminationReason" IS NOT NULL)
        ),
        CONSTRAINT "LeaseContract_activatedAt_check" CHECK (("status" = 'draft') = ("activatedAt" IS NULL)),
        -- Un inmueble no tiene dos contratos activos a la vez (409 CONTRACT_OVERLAP).
        CONSTRAINT "LeaseContract_no_overlap" EXCLUDE USING gist (
          "tenantId" WITH =,
          "propertyId" WITH =,
          daterange("startDate", COALESCE("terminatedOn", "endDate"), '[]') WITH &&
        ) WHERE ("status" = 'active')
      );
      CREATE UNIQUE INDEX "LeaseContract_tenant_number_key" ON "LeaseContract" ("tenantId", "number");
      CREATE INDEX "LeaseContract_tenant_status_endDate_idx" ON "LeaseContract" ("tenantId", "status", "endDate");
      CREATE INDEX "LeaseContract_tenant_property_idx" ON "LeaseContract" ("tenantId", "propertyId");
      CREATE INDEX "LeaseContract_tenant_lessee_idx" ON "LeaseContract" ("tenantId", "lesseeId");
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // Hijos del contrato. Titulares al firmar, garantes y cargos programados: se borran con el contrato SOLO si esta en
    // borrador (el disparador del contrato lo exige; la cascada de la FK es solo el mecanismo).
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "LeaseContractOwner" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "contractId" uuid NOT NULL,
        "personId" uuid NOT NULL,
        "shareBp" integer NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "LeaseContractOwner_contract_fkey" FOREIGN KEY ("contractId", "tenantId")
          REFERENCES "LeaseContract" ("id", "tenantId") ON DELETE CASCADE,
        CONSTRAINT "LeaseContractOwner_person_fkey" FOREIGN KEY ("personId", "tenantId")
          REFERENCES "Person" ("id", "tenantId"),
        CONSTRAINT "LeaseContractOwner_shareBp_check" CHECK ("shareBp" BETWEEN 1 AND 10000)
      );
      CREATE UNIQUE INDEX "LeaseContractOwner_tenant_contract_person_key"
        ON "LeaseContractOwner" ("tenantId", "contractId", "personId");
      CREATE INDEX "LeaseContractOwner_tenant_person_idx" ON "LeaseContractOwner" ("tenantId", "personId");

      CREATE TABLE "LeaseContractGuarantor" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "contractId" uuid NOT NULL,
        "personId" uuid NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "LeaseContractGuarantor_contract_fkey" FOREIGN KEY ("contractId", "tenantId")
          REFERENCES "LeaseContract" ("id", "tenantId") ON DELETE CASCADE,
        CONSTRAINT "LeaseContractGuarantor_person_fkey" FOREIGN KEY ("personId", "tenantId")
          REFERENCES "Person" ("id", "tenantId")
      );
      CREATE UNIQUE INDEX "LeaseContractGuarantor_tenant_contract_person_key"
        ON "LeaseContractGuarantor" ("tenantId", "contractId", "personId");
      CREATE INDEX "LeaseContractGuarantor_tenant_person_idx" ON "LeaseContractGuarantor" ("tenantId", "personId");

      -- Cargos programados (I5): expensas, servicios, cargos y descuentos. \`amount\` nulo = variable (se carga cada mes).
      -- \`reimbursesExpenseId\` no lleva FK todavia: \`Expense\` nace en la 067 (GM5), que la agrega con ALTER TABLE.
      CREATE TABLE "ContractLineTemplate" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "contractId" uuid NOT NULL,
        "kind" text NOT NULL,
        "description" text NOT NULL,
        "amount" bigint,
        "fromPeriod" date NOT NULL,
        "toPeriod" date,
        "reimbursesExpenseId" uuid,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "ContractLineTemplate_contract_fkey" FOREIGN KEY ("contractId", "tenantId")
          REFERENCES "LeaseContract" ("id", "tenantId") ON DELETE CASCADE,
        CONSTRAINT "ContractLineTemplate_kind_check" CHECK ("kind" IN (${sqlList(CONTRACT_LINE_KINDS)})),
        CONSTRAINT "ContractLineTemplate_description_check" CHECK (
          char_length(btrim("description")) BETWEEN 1 AND ${String(LINE_TEMPLATE_DESCRIPTION_MAX)}
        ),
        CONSTRAINT "ContractLineTemplate_amount_check" CHECK ("amount" IS NULL OR ("amount" > 0 AND "amount" <= ${AMOUNT_MAX})),
        CONSTRAINT "ContractLineTemplate_periods_check" CHECK (
          extract(day FROM "fromPeriod") = 1
          AND ("toPeriod" IS NULL OR (extract(day FROM "toPeriod") = 1 AND "toPeriod" >= "fromPeriod"))
        )
      );
      CREATE INDEX "ContractLineTemplate_tenant_contract_idx"
        ON "ContractLineTemplate" ("tenantId", "contractId", "fromPeriod");
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // Document (I13): metadatos de un archivo privado en R2. Sin DELETE (borrado logico). \`ownerType\`/\`ownerId\` es polimorfico:
    // no hay FK, el servicio verifica bajo RLS que el objeto es del tenant. \`storageKey\` siempre cuelga del tenant y del id.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      CREATE TABLE "Document" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
        "kind" text NOT NULL,
        "ownerType" text NOT NULL,
        "ownerId" uuid NOT NULL,
        "fileName" text NOT NULL,
        "mimeType" text NOT NULL,
        "sizeBytes" bigint NOT NULL,
        "storageKey" text NOT NULL,
        "sha256" text,
        "status" text NOT NULL DEFAULT 'pending',
        "uploadedBy" uuid NOT NULL,
        "deletedAt" timestamptz,
        -- Cuando el barrido borro el objeto de R2 (a los 7 dias del borrado logico): marca para no reintentarlo.
        "purgedAt" timestamptz,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "Document_id_tenantId_key" UNIQUE ("id", "tenantId"),
        CONSTRAINT "Document_uploadedBy_fkey" FOREIGN KEY ("uploadedBy", "tenantId")
          REFERENCES "User" ("id", "tenantId"),
        CONSTRAINT "Document_kind_check" CHECK ("kind" IN (${sqlList(DOCUMENT_KINDS)})),
        CONSTRAINT "Document_ownerType_check" CHECK ("ownerType" IN (${sqlList(DOCUMENT_OWNER_TYPES)})),
        -- Nombre saneado: sin separadores de ruta, sin \`..\` y sin caracteres de control. Puede llevar datos personales.
        CONSTRAINT "Document_fileName_check" CHECK (
          char_length("fileName") BETWEEN 1 AND ${String(DOCUMENT_FILE_NAME_MAX)}
          AND "fileName" !~ '${FILE_NAME_FORBIDDEN}'
          AND position('..' IN "fileName") = 0
        ),
        CONSTRAINT "Document_mimeType_check" CHECK ("mimeType" IN (${quoteList(DOCUMENT_MIME_TYPES)})),
        CONSTRAINT "Document_sizeBytes_check" CHECK ("sizeBytes" BETWEEN 1 AND ${String(MAX_DOCUMENT_BYTES)}),
        CONSTRAINT "Document_storageKey_check" CHECK (
          "storageKey" = 'tenants/' || "tenantId"::text || '/documents/' || "id"::text
        ),
        -- El hash existe desde que el documento esta disponible (un \`pending\`, o uno que se descarto sin verificar, no lo tiene).
        CONSTRAINT "Document_sha256_check" CHECK (
          ("sha256" IS NULL OR "sha256" ~ '^[0-9a-f]{64}$')
          AND ("status" IN ('pending', 'deleted') OR "sha256" IS NOT NULL)
        ),
        CONSTRAINT "Document_status_check" CHECK ("status" IN (${sqlList(DOCUMENT_STATUSES)})),
        CONSTRAINT "Document_deletedAt_check" CHECK (("status" = 'deleted') = ("deletedAt" IS NOT NULL)),
        CONSTRAINT "Document_purgedAt_check" CHECK ("purgedAt" IS NULL OR "status" = 'deleted')
      );
      CREATE INDEX "Document_tenant_owner_idx" ON "Document" ("tenantId", "ownerType", "ownerId");
      -- Barrido: documentos \`pending\` viejos y objetos de documentos \`deleted\` a los 7 dias.
      CREATE INDEX "Document_tenant_status_createdAt_idx" ON "Document" ("tenantId", "status", "createdAt");
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // Cierre de GM1 (hallazgo 8): las FK compuestas de LedgerAccount que la 063 no podia declarar.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      ALTER TABLE "LedgerAccount"
        ADD CONSTRAINT "LedgerAccount_person_fkey" FOREIGN KEY ("personId", "tenantId")
          REFERENCES "Person" ("id", "tenantId"),
        ADD CONSTRAINT "LedgerAccount_contract_fkey" FOREIGN KEY ("contractId", "tenantId")
          REFERENCES "LeaseContract" ("id", "tenantId");
    `);

    // ---------------------------------------------------------------------------------------------------------------
    // Disparadores. Todos SECURITY INVOKER con search_path fijo; el migrator pasa (siembra y arreglos) salvo en los de suma.
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      -- Rol de la persona (diferido: el servicio puede agregar el rol y la relacion en la misma transaccion, en cualquier orden).
      -- TG_ARGV: rol requerido, columna con la persona, nombre de la restriccion que se informa.
      CREATE FUNCTION management_person_role_check() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          person uuid := (to_jsonb(NEW) ->> TG_ARGV[1])::uuid;
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM public."Person" p
             WHERE p."id" = person AND p."tenantId" = NEW."tenantId" AND p."roles" @> ARRAY[TG_ARGV[0]]::text[]
          ) THEN
            RAISE EXCEPTION 'la persona no tiene el rol %', TG_ARGV[0]
              USING ERRCODE = 'check_violation', CONSTRAINT = TG_ARGV[2];
          END IF;
          RETURN NULL;
        END;
        $fn$;
      CREATE CONSTRAINT TRIGGER "PropertyOwner_person_role" AFTER INSERT OR UPDATE OF "personId" ON "PropertyOwner"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
        EXECUTE FUNCTION management_person_role_check('owner', 'personId', 'PropertyOwner_person_role_check');
      CREATE CONSTRAINT TRIGGER "LeaseContract_lessee_role" AFTER INSERT OR UPDATE OF "lesseeId" ON "LeaseContract"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
        EXECUTE FUNCTION management_person_role_check('lessee', 'lesseeId', 'LeaseContract_lessee_role_check');
      CREATE CONSTRAINT TRIGGER "LeaseContractOwner_person_role" AFTER INSERT OR UPDATE OF "personId" ON "LeaseContractOwner"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
        EXECUTE FUNCTION management_person_role_check('owner', 'personId', 'LeaseContractOwner_person_role_check');
      CREATE CONSTRAINT TRIGGER "LeaseContractGuarantor_person_role" AFTER INSERT OR UPDATE OF "personId" ON "LeaseContractGuarantor"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
        EXECUTE FUNCTION management_person_role_check('guarantor', 'personId', 'LeaseContractGuarantor_person_role_check');

      -- Suma de porcentajes (INV-08), diferida: por inmueble, 10000 si hay titulares. Revisa el padre nuevo y el viejo.
      CREATE FUNCTION property_owner_share_check() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          target uuid;
          tenant uuid;
          n integer;
          total bigint;
        BEGIN
          FOR target, tenant IN
            SELECT DISTINCT t.parent, t.tenant FROM (
              SELECT NEW."propertyId" AS parent, NEW."tenantId" AS tenant WHERE TG_OP <> 'DELETE'
              UNION ALL
              SELECT OLD."propertyId", OLD."tenantId" WHERE TG_OP <> 'INSERT'
            ) t
          LOOP
            SELECT count(*), COALESCE(sum(o."shareBp"), 0) INTO n, total FROM public."PropertyOwner" o
             WHERE o."propertyId" = target AND o."tenantId" = tenant;
            IF n > 0 AND total <> 10000 THEN
              RAISE EXCEPTION 'los porcentajes de los titulares del inmueble deben sumar 10000 (suman %)', total
                USING ERRCODE = 'check_violation', CONSTRAINT = 'PropertyOwner_share_sum_check';
            END IF;
          END LOOP;
          RETURN NULL;
        END;
        $fn$;
      CREATE CONSTRAINT TRIGGER "PropertyOwner_share_sum" AFTER INSERT OR UPDATE OR DELETE ON "PropertyOwner"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION property_owner_share_check();

      CREATE FUNCTION lease_contract_owner_share_check() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          target uuid;
          tenant uuid;
          n integer;
          total bigint;
        BEGIN
          FOR target, tenant IN
            SELECT DISTINCT t.parent, t.tenant FROM (
              SELECT NEW."contractId" AS parent, NEW."tenantId" AS tenant WHERE TG_OP <> 'DELETE'
              UNION ALL
              SELECT OLD."contractId", OLD."tenantId" WHERE TG_OP <> 'INSERT'
            ) t
          LOOP
            SELECT count(*), COALESCE(sum(o."shareBp"), 0) INTO n, total FROM public."LeaseContractOwner" o
             WHERE o."contractId" = target AND o."tenantId" = tenant;
            IF n > 0 AND total <> 10000 THEN
              RAISE EXCEPTION 'los porcentajes de los propietarios del contrato deben sumar 10000 (suman %)', total
                USING ERRCODE = 'check_violation', CONSTRAINT = 'LeaseContractOwner_share_sum_check';
            END IF;
          END LOOP;
          RETURN NULL;
        END;
        $fn$;
      CREATE CONSTRAINT TRIGGER "LeaseContractOwner_share_sum" AFTER INSERT OR UPDATE OR DELETE ON "LeaseContractOwner"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lease_contract_owner_share_check();

      -- Un contrato que salio de borrador tiene propietarios al firmar que suman 10000 (INV-08).
      CREATE FUNCTION lease_contract_owners_complete_check() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        DECLARE
          total bigint;
        BEGIN
          IF NEW."status" = 'draft' THEN
            RETURN NULL;
          END IF;
          SELECT COALESCE(sum(o."shareBp"), 0) INTO total FROM public."LeaseContractOwner" o
           WHERE o."contractId" = NEW."id" AND o."tenantId" = NEW."tenantId";
          IF total <> 10000 THEN
            RAISE EXCEPTION 'un contrato activado necesita propietarios que sumen 10000 (suman %)', total
              USING ERRCODE = 'check_violation', CONSTRAINT = 'LeaseContract_owners_sum_check';
          END IF;
          RETURN NULL;
        END;
        $fn$;
      CREATE CONSTRAINT TRIGGER "LeaseContract_owners_complete" AFTER INSERT OR UPDATE ON "LeaseContract"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lease_contract_owners_complete_check();

      -- LeaseContract: nace en borrador; la maquina de estados (draft → active → ended | terminated, sin vuelta atras); columnas de
      -- identidad inmutables; la activacion y la rescision no se reescriben; DELETE solo en borrador.
      CREATE FUNCTION lease_contract_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        BEGIN
          IF current_user = '${OWNER}' THEN
            RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
          END IF;
          IF TG_OP = 'INSERT' THEN
            IF NEW."status" <> 'draft' THEN
              RAISE EXCEPTION 'un contrato nace en borrador'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'LeaseContract_initial_status_check';
            END IF;
            RETURN NEW;
          END IF;
          IF TG_OP = 'DELETE' THEN
            IF OLD."status" <> 'draft' THEN
              RAISE EXCEPTION 'solo se borra un contrato en borrador'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'LeaseContract_delete_draft_check';
            END IF;
            RETURN OLD;
          END IF;
          IF NEW."id" IS DISTINCT FROM OLD."id"
             OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             OR NEW."number" IS DISTINCT FROM OLD."number"
             OR NEW."currency" IS DISTINCT FROM OLD."currency"
             OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
            RAISE EXCEPTION 'de un contrato no cambian el id, el tenant, el numero, la moneda ni la fecha de alta'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'LeaseContract_immutable_columns_check';
          END IF;
          IF NEW."status" <> OLD."status" AND NOT (
            (OLD."status" = 'draft' AND NEW."status" = 'active')
            OR (OLD."status" = 'active' AND NEW."status" IN ('ended', 'terminated'))
          ) THEN
            RAISE EXCEPTION 'transicion de estado del contrato no permitida: % a %', OLD."status", NEW."status"
              USING ERRCODE = 'check_violation', CONSTRAINT = 'LeaseContract_status_transition_check';
          END IF;
          IF OLD."activatedAt" IS NOT NULL AND (
               NEW."activatedAt" IS DISTINCT FROM OLD."activatedAt" OR NEW."activatedBy" IS DISTINCT FROM OLD."activatedBy"
             ) THEN
            RAISE EXCEPTION 'la activacion de un contrato no se reescribe'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'LeaseContract_activation_immutable_check';
          END IF;
          IF OLD."status" = 'terminated' AND (
               NEW."terminatedOn" IS DISTINCT FROM OLD."terminatedOn"
               OR NEW."terminationReason" IS DISTINCT FROM OLD."terminationReason"
             ) THEN
            RAISE EXCEPTION 'la rescision de un contrato no se reescribe'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'LeaseContract_termination_immutable_check';
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "LeaseContract_guard" BEFORE INSERT OR UPDATE OR DELETE ON "LeaseContract"
        FOR EACH ROW EXECUTE FUNCTION lease_contract_guard();

      -- Hijos del contrato. TG_ARGV[0]: 'owner' (titulares al firmar: solo en borrador; inmutables desde la activacion),
      -- 'guarantor' (se agregan y quitan mientras el contrato no este ended ni terminated) y 'template' (cargos programados:
      -- DELETE solo en borrador). Si el padre ya no existe (cascada del DELETE de un borrador) la operacion pasa: el DELETE del
      -- contrato ya paso por su propio guard. Bloquea al padre con FOR SHARE para que una activacion concurrente espere.
      CREATE FUNCTION lease_contract_child_guard() RETURNS trigger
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
               NEW."contractId" IS DISTINCT FROM OLD."contractId" OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             ) THEN
            RAISE EXCEPTION 'un registro del contrato no cambia de contrato'
              USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_contract_immutable_check';
          END IF;
          IF TG_OP = 'DELETE' THEN
            parent_id := OLD."contractId";
            tenant := OLD."tenantId";
          ELSE
            parent_id := NEW."contractId";
            tenant := NEW."tenantId";
          END IF;
          SELECT c."status" INTO parent_status FROM public."LeaseContract" c
           WHERE c."id" = parent_id AND c."tenantId" = tenant FOR SHARE;
          IF NOT FOUND THEN
            RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
          END IF;
          IF (TG_ARGV[0] = 'owner' AND parent_status <> 'draft')
             OR (TG_ARGV[0] = 'guarantor' AND parent_status NOT IN ('draft', 'active'))
             OR (TG_ARGV[0] = 'template' AND TG_OP = 'DELETE' AND parent_status <> 'draft') THEN
            RAISE EXCEPTION 'el contrato en estado % no admite este cambio', parent_status
              USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_contract_status_check';
          END IF;
          RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
        END;
        $fn$;
      CREATE TRIGGER "LeaseContractOwner_guard" BEFORE INSERT OR UPDATE OR DELETE ON "LeaseContractOwner"
        FOR EACH ROW EXECUTE FUNCTION lease_contract_child_guard('owner');
      CREATE TRIGGER "LeaseContractGuarantor_guard" BEFORE INSERT OR UPDATE OR DELETE ON "LeaseContractGuarantor"
        FOR EACH ROW EXECUTE FUNCTION lease_contract_child_guard('guarantor');
      CREATE TRIGGER "ContractLineTemplate_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ContractLineTemplate"
        FOR EACH ROW EXECUTE FUNCTION lease_contract_child_guard('template');

      -- Document: solo cambian el estado, \`deletedAt\` y los datos de verificacion (hash, tamano y tipo, mientras esta pendiente).
      -- pending → available | deleted; available → deleted; deleted es final.
      CREATE FUNCTION document_guard() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
        BEGIN
          IF current_user = '${OWNER}' THEN
            RETURN NEW;
          END IF;
          IF NEW."id" IS DISTINCT FROM OLD."id"
             OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
             OR NEW."kind" IS DISTINCT FROM OLD."kind"
             OR NEW."ownerType" IS DISTINCT FROM OLD."ownerType"
             OR NEW."ownerId" IS DISTINCT FROM OLD."ownerId"
             OR NEW."fileName" IS DISTINCT FROM OLD."fileName"
             OR NEW."storageKey" IS DISTINCT FROM OLD."storageKey"
             OR NEW."uploadedBy" IS DISTINCT FROM OLD."uploadedBy"
             OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
            RAISE EXCEPTION 'de un documento solo cambian el estado, el borrado y los datos de verificacion'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Document_immutable_columns_check';
          END IF;
          IF NEW."status" <> OLD."status" AND NOT (
            (OLD."status" = 'pending' AND NEW."status" IN ('available', 'deleted'))
            OR (OLD."status" = 'available' AND NEW."status" = 'deleted')
          ) THEN
            RAISE EXCEPTION 'transicion de estado del documento no permitida: % a %', OLD."status", NEW."status"
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Document_status_transition_check';
          END IF;
          -- purgedAt solo pasa de NULL a un valor, y solo con el documento borrado.
          IF NEW."purgedAt" IS DISTINCT FROM OLD."purgedAt"
             AND (OLD."purgedAt" IS NOT NULL OR NEW."purgedAt" IS NULL OR NEW."status" <> 'deleted') THEN
            RAISE EXCEPTION 'purgedAt solo pasa de nulo a un valor y solo en un documento borrado'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Document_purgedAt_transition_check';
          END IF;
          IF OLD."status" = 'deleted' AND NEW."deletedAt" IS DISTINCT FROM OLD."deletedAt" THEN
            RAISE EXCEPTION 'un documento borrado no se modifica'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Document_deleted_immutable_check';
          END IF;
          IF OLD."status" <> 'pending' AND (
               NEW."sha256" IS DISTINCT FROM OLD."sha256"
               OR NEW."sizeBytes" IS DISTINCT FROM OLD."sizeBytes"
               OR NEW."mimeType" IS DISTINCT FROM OLD."mimeType"
             ) THEN
            RAISE EXCEPTION 'los datos de verificacion solo cambian mientras el documento esta pendiente'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'Document_verification_immutable_check';
          END IF;
          RETURN NEW;
        END;
        $fn$;
      CREATE TRIGGER "Document_guard" BEFORE UPDATE ON "Document"
        FOR EACH ROW EXECUTE FUNCTION document_guard();
    `);

    // Los disparadores son parte del contrato de seguridad: \`ENABLE ALWAYS\` los mantiene activos aun con
    // \`session_replication_role = replica\`; apagarlos exige ser dueño de la tabla, que \`app\` no es (42501).
    for (const [table, trigger] of ALWAYS_TRIGGERS) {
      await run(`ALTER TABLE "${table}" ENABLE ALWAYS TRIGGER "${trigger}";`);
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Privilegios minimos y explicitos para `app` y RLS con FORCE. Sin DELETE en Person ni Document (se archivan o se borran
    // de forma logica); DELETE en los hijos del contrato solo con el contrato en borrador (lo exige el disparador).
    // ---------------------------------------------------------------------------------------------------------------
    await run(`
      GRANT SELECT, INSERT, UPDATE ON "Person", "Document" TO ${DB_ROLES.app};
      GRANT SELECT, INSERT, UPDATE, DELETE ON
        "PropertyOwner", "LeaseContract", "LeaseContractOwner", "LeaseContractGuarantor", "ContractLineTemplate"
        TO ${DB_ROLES.app};
    `);
    for (const table of [...TABLES_DOWN].reverse()) {
      await run(tenantIsolationPolicy(table));
    }
  },

  async down(run) {
    await run(`
      ALTER TABLE "LedgerAccount"
        DROP CONSTRAINT IF EXISTS "LedgerAccount_person_fkey",
        DROP CONSTRAINT IF EXISTS "LedgerAccount_contract_fkey";
    `);
    for (const table of TABLES_DOWN) await run(`DROP TABLE IF EXISTS "${table}";`);
    for (const fn of FUNCTIONS) await run(`DROP FUNCTION IF EXISTS ${fn}();`);
  },
};
