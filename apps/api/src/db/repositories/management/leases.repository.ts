import type {
  CashAccountKind,
  CashCustody,
  ContractLineKind,
  DepositStatus,
  FeeBase,
  LateFeeDestination,
  LeaseIndexType,
  LeaseRegime,
  LeaseStatus,
  ManagementCurrency,
  PersonRole,
  TerminationReason,
} from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { databaseErrorInfo } from "../../../shared/errorlog/db-error.js";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Acceso SQL de los contratos de locacion (D47, modelo-datos §8.3.3). SQL crudo permitido solo aca. Todo corre en la transaccion
 * del contexto que recibe (la del request: este repositorio NUNCA abre ni cierra una) y lleva `tenantId = $1` explicito con el del
 * contexto, ademas de RLS. Nada del usuario se interpola: los valores viajan como parametros y lo unico que se compone son nombres
 * de columna de una lista fija. Los dias salen como `YYYY-MM-DD` (`to_char`) y los montos como entero (`bigint::text` -> `Number`;
 * la gestion los acota a `MAX_MANAGEMENT_AMOUNT`, que cabe en un entero seguro).
 */

export interface LeaseRow {
  id: string;
  number: number;
  status: LeaseStatus;
  regime: LeaseRegime;
  propertyId: string;
  propertyAddress: string;
  lesseeId: string;
  lesseeName: string;
  startDate: string;
  endDate: string;
  currency: ManagementCurrency;
  baseRentAmount: number;
  currentRentAmount: number;
  currentRentFrom: string | null;
  indexType: LeaseIndexType;
  adjustEveryMonths: number | null;
  indexLagMonths: number;
  indexLagDays: number;
  dueDay: number;
  lateFeeDailyBp: number;
  lateFeeDestination: LateFeeDestination;
  adminFeeBp: number;
  adminFeeBase: FeeBase;
  firstInstallmentPeriod: string | null;
  adjustmentAnchor: string | null;
  depositAmount: number;
  depositStatus: DepositStatus;
  notifyLesseeOfAdjustments: boolean;
  terminatedOn: string | null;
  terminationReason: TerminationReason | null;
  previousContractId: string | null;
  activatedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewLease {
  propertyId: string;
  lesseeId: string;
  number: number;
  regime: LeaseRegime;
  startDate: string;
  endDate: string;
  currency: ManagementCurrency;
  baseRentAmount: number;
  indexType: LeaseIndexType;
  adjustEveryMonths: number | null;
  indexLagMonths: number;
  indexLagDays: number;
  dueDay: number;
  lateFeeDailyBp: number;
  lateFeeDestination: LateFeeDestination;
  adminFeeBp: number;
  adminFeeBase: FeeBase;
  depositAmount: number;
  depositStatus: DepositStatus;
  notifyLesseeOfAdjustments: boolean;
  previousContractId: string | null;
}

/** Columnas editables de un borrador (lista fija: los nombres de columna son los unicos fragmentos que se componen). */
export type LeaseChanges = Partial<
  Pick<
    NewLease,
    | "lesseeId"
    | "regime"
    | "startDate"
    | "endDate"
    | "baseRentAmount"
    | "indexType"
    | "adjustEveryMonths"
    | "indexLagMonths"
    | "indexLagDays"
    | "dueDay"
    | "lateFeeDailyBp"
    | "lateFeeDestination"
    | "adminFeeBp"
    | "adminFeeBase"
    | "depositAmount"
    | "depositStatus"
    | "notifyLesseeOfAdjustments"
    | "previousContractId"
  >
>;

const EDITABLE_COLUMNS: readonly (keyof LeaseChanges)[] = [
  "lesseeId",
  "regime",
  "startDate",
  "endDate",
  "baseRentAmount",
  "indexType",
  "adjustEveryMonths",
  "indexLagMonths",
  "indexLagDays",
  "dueDay",
  "lateFeeDailyBp",
  "lateFeeDestination",
  "adminFeeBp",
  "adminFeeBase",
  "depositAmount",
  "depositStatus",
  "notifyLesseeOfAdjustments",
  "previousContractId",
];

export interface LeaseListPlan {
  q?: string | undefined;
  status?: LeaseStatus | undefined;
  propertyId?: string | undefined;
  lesseeId?: string | undefined;
  endingBefore?: string | undefined;
  order: "asc" | "desc";
  limit: number;
  offset: number;
}

export interface LeaseOwnerRow {
  personId: string;
  name: string;
  shareBp: number;
}

export interface LeaseGuarantorRow {
  personId: string;
  name: string;
}

export interface LeaseTemplateRow {
  id: string;
  kind: ContractLineKind;
  description: string;
  amount: number | null;
  fromPeriod: string;
  toPeriod: string | null;
  reimbursesExpenseId: string | null;
}

export interface NewLeaseTemplate {
  kind: ContractLineKind;
  description: string;
  amount: number | null;
  fromPeriod: string;
  toPeriod: string | null;
}

export interface PersonStateRow {
  id: string;
  roles: PersonRole[];
  archivedAt: Date | null;
  anonymizedAt: Date | null;
}

export interface CashAccountStateRow {
  id: string;
  kind: CashAccountKind;
  custody: CashCustody;
  currency: ManagementCurrency;
  isActive: boolean;
}

const LEASE_COLUMNS = `c."id", c."number", c."status", c."regime", c."propertyId", p."address" AS "propertyAddress",
  c."lesseeId", l."name" AS "lesseeName",
  to_char(c."startDate", 'YYYY-MM-DD') AS "startDate", to_char(c."endDate", 'YYYY-MM-DD') AS "endDate", c."currency",
  c."baseRentAmount"::text AS "baseRentAmount", c."currentRentAmount"::text AS "currentRentAmount",
  to_char(c."currentRentFrom", 'YYYY-MM-DD') AS "currentRentFrom", c."indexType", c."adjustEveryMonths",
  c."indexLagMonths", c."indexLagDays", c."dueDay", c."lateFeeDailyBp", c."lateFeeDestination", c."adminFeeBp", c."adminFeeBase",
  to_char(c."firstInstallmentPeriod", 'YYYY-MM-DD') AS "firstInstallmentPeriod",
  to_char(c."adjustmentAnchor", 'YYYY-MM-DD') AS "adjustmentAnchor",
  c."depositAmount"::text AS "depositAmount", c."depositStatus", c."notifyLesseeOfAdjustments",
  to_char(c."terminatedOn", 'YYYY-MM-DD') AS "terminatedOn", c."terminationReason", c."previousContractId",
  c."activatedAt", c."createdAt", c."updatedAt"`;

const LEASE_FROM = `"LeaseContract" c
  JOIN "Property" p ON p."id" = c."propertyId" AND p."tenantId" = c."tenantId"
  JOIN "Person" l ON l."id" = c."lesseeId" AND l."tenantId" = c."tenantId"`;

type RawLeaseRow = Omit<LeaseRow, "baseRentAmount" | "currentRentAmount" | "depositAmount"> & {
  baseRentAmount: string;
  currentRentAmount: string;
  depositAmount: string;
};

function toLeaseRow(raw: RawLeaseRow): LeaseRow {
  return {
    ...raw,
    baseRentAmount: Number(raw.baseRentAmount),
    currentRentAmount: Number(raw.currentRentAmount),
    depositAmount: Number(raw.depositAmount),
  };
}

/** Tenant del contexto: este repositorio solo trabaja con el contexto de un tenant (jamas `system` ni `superadmin`). */
function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("Los contratos solo se usan desde el contexto de un tenant");
  }
  return ctx.tenantId;
}

/** Fragmento SQL: texto de busqueda normalizado con los comodines de `LIKE` escapados (el patron nunca los interpreta). */
const likeTerm = (param: string): string =>
  `'%' || replace(replace(replace(catalog_norm(${param}::text), '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'`;

export function createLeasesRepository(sequelize: Sequelize) {
  async function select<T extends object>(
    ctx: TenancyContext,
    sql: string,
    bind: unknown[],
  ): Promise<T[]> {
    return sequelize.query<T>(sql, { bind, transaction: ctx.transaction, type: QueryTypes.SELECT });
  }

  async function run(ctx: TenancyContext, sql: string, bind: unknown[]): Promise<void> {
    await sequelize.query(sql, { bind, transaction: ctx.transaction });
  }

  async function findLease(
    ctx: TenancyContext,
    id: string,
    options: { lock?: boolean } = {},
  ): Promise<LeaseRow | null> {
    // `FOR UPDATE OF c`: serializa activar, rescindir, editar y depositos del mismo contrato.
    const rows = await select<RawLeaseRow>(
      ctx,
      `SELECT ${LEASE_COLUMNS} FROM ${LEASE_FROM} WHERE c."tenantId" = $1 AND c."id" = $2${
        options.lock ? ` FOR UPDATE OF c` : ""
      }`,
      [tenantOf(ctx), id],
    );
    const raw = rows[0];
    return raw ? toLeaseRow(raw) : null;
  }

  return {
    findLease,

    async findTimezone(ctx: TenancyContext): Promise<string | null> {
      const rows = await select<{ timezone: string }>(
        ctx,
        `SELECT "timezone" FROM "Tenant" WHERE "id" = $1`,
        [tenantOf(ctx)],
      );
      return rows[0]?.timezone ?? null;
    },

    async listLeases(
      ctx: TenancyContext,
      plan: LeaseListPlan,
    ): Promise<{ rows: LeaseRow[]; total: number }> {
      const bind: unknown[] = [tenantOf(ctx)];
      const where = [`c."tenantId" = $1`];
      const add = (sql: (n: string) => string, value: unknown): void => {
        bind.push(value);
        where.push(sql(`$${bind.length}`));
      };
      if (plan.status !== undefined) add((n) => `c."status" = ${n}`, plan.status);
      if (plan.propertyId !== undefined) add((n) => `c."propertyId" = ${n}::uuid`, plan.propertyId);
      if (plan.lesseeId !== undefined) add((n) => `c."lesseeId" = ${n}::uuid`, plan.lesseeId);
      if (plan.endingBefore !== undefined) {
        add((n) => `c."endDate" < ${n}::date`, plan.endingBefore);
      }
      if (plan.q !== undefined) {
        bind.push(plan.q);
        const term = likeTerm(`$${bind.length}`);
        where.push(
          `(l."nameNorm" LIKE ${term} OR p."addressNorm" LIKE ${term} OR c."number"::text = btrim($${bind.length}::text))`,
        );
      }
      const filter = where.join(" AND ");
      const total = Number(
        (
          await select<{ n: string }>(
            ctx,
            `SELECT count(*)::text AS n FROM ${LEASE_FROM} WHERE ${filter}`,
            bind,
          )
        )[0]?.n ?? 0,
      );
      const direction = plan.order === "asc" ? "ASC" : "DESC";
      const rows = await select<RawLeaseRow>(
        ctx,
        `SELECT ${LEASE_COLUMNS} FROM ${LEASE_FROM} WHERE ${filter}
          ORDER BY c."number" ${direction}, c."id" ${direction}
          LIMIT $${bind.length + 1} OFFSET $${bind.length + 2}`,
        [...bind, plan.limit, plan.offset],
      );
      return { rows: rows.map(toLeaseRow), total };
    },

    // --- referencias ---------------------------------------------------------------------------------------------------

    async propertyExists(ctx: TenancyContext, propertyId: string): Promise<boolean> {
      const rows = await select<{ id: string }>(
        ctx,
        `SELECT p."id" FROM "Property" p WHERE p."tenantId" = $1 AND p."id" = $2`,
        [tenantOf(ctx), propertyId],
      );
      return rows.length > 0;
    },

    /** `propertyId` del contrato `id` del tenant, o `null`. */
    async findLeaseProperty(ctx: TenancyContext, id: string): Promise<string | null> {
      const rows = await select<{ propertyId: string }>(
        ctx,
        `SELECT c."propertyId" FROM "LeaseContract" c WHERE c."tenantId" = $1 AND c."id" = $2`,
        [tenantOf(ctx), id],
      );
      return rows[0]?.propertyId ?? null;
    },

    async findPeople(ctx: TenancyContext, ids: readonly string[]): Promise<PersonStateRow[]> {
      if (ids.length === 0) return [];
      return select<PersonStateRow>(
        ctx,
        `SELECT p."id", p."roles", p."archivedAt", p."anonymizedAt"
           FROM "Person" p WHERE p."tenantId" = $1 AND p."id" = ANY($2::uuid[])`,
        [tenantOf(ctx), [...ids]],
      );
    },

    /** Agrega `role` a las personas que no lo tienen (el check de la base es diferido y mira al confirmar). */
    async addRole(ctx: TenancyContext, ids: readonly string[], role: PersonRole): Promise<void> {
      if (ids.length === 0) return;
      await run(
        ctx,
        `UPDATE "Person" SET "roles" = array_append("roles", $3::text), "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = ANY($2::uuid[]) AND NOT ("roles" @> ARRAY[$3::text])`,
        [tenantOf(ctx), [...ids], role],
      );
    },

    /** `lock: true` toma `FOR SHARE`: desactivar la caja (`FOR UPDATE`) espera a quien asienta contra ella (D48 O-45). */
    async findCashAccount(
      ctx: TenancyContext,
      id: string,
      options: { lock?: boolean } = {},
    ): Promise<CashAccountStateRow | null> {
      const rows = await select<CashAccountStateRow>(
        ctx,
        `SELECT c."id", c."kind", c."custody", c."currency", c."isActive" FROM "CashAccount" c
          WHERE c."tenantId" = $1 AND c."id" = $2${options.lock ? ` FOR SHARE OF c` : ""}`,
        [tenantOf(ctx), id],
      );
      return rows[0] ?? null;
    },

    // --- contrato ------------------------------------------------------------------------------------------------------

    async insertLease(ctx: TenancyContext, input: NewLease): Promise<string> {
      const rows = await select<{ id: string }>(
        ctx,
        `INSERT INTO "LeaseContract"
           ("tenantId","number","propertyId","lesseeId","regime","startDate","endDate","currency","baseRentAmount","currentRentAmount",
            "indexType","adjustEveryMonths","indexLagMonths","indexLagDays","dueDay","lateFeeDailyBp","lateFeeDestination",
            "adminFeeBp","adminFeeBase","depositAmount","depositStatus","notifyLesseeOfAdjustments","previousContractId")
         VALUES ($1,$2,$3,$4,$5,$6::date,$7::date,$8,$9::bigint,$9::bigint,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::bigint,$20,$21,$22)
         RETURNING "id"`,
        [
          tenantOf(ctx),
          input.number,
          input.propertyId,
          input.lesseeId,
          input.regime,
          input.startDate,
          input.endDate,
          input.currency,
          input.baseRentAmount,
          input.indexType,
          input.adjustEveryMonths,
          input.indexLagMonths,
          input.indexLagDays,
          input.dueDay,
          input.lateFeeDailyBp,
          input.lateFeeDestination,
          input.adminFeeBp,
          input.adminFeeBase,
          input.depositAmount,
          input.depositStatus,
          input.notifyLesseeOfAdjustments,
          input.previousContractId,
        ],
      );
      const created = rows[0];
      if (!created) throw new TenancyError("No se pudo crear el contrato");
      return created.id;
    },

    /**
     * Aplica los campos de `changes` a un borrador (los ausentes no se tocan). Un cambio de `baseRentAmount` mueve tambien
     * `currentRentAmount`: sin ajustes aplicados el vigente es el base (INV-09).
     */
    async updateLease(ctx: TenancyContext, id: string, changes: LeaseChanges): Promise<void> {
      const sets: string[] = [];
      const bind: unknown[] = [tenantOf(ctx), id];
      const cast: Partial<Record<keyof LeaseChanges, string>> = {
        startDate: "::date",
        endDate: "::date",
        baseRentAmount: "::bigint",
        depositAmount: "::bigint",
      };
      for (const column of EDITABLE_COLUMNS) {
        const value = changes[column];
        if (value === undefined) continue;
        bind.push(value);
        sets.push(`"${column}" = $${bind.length}${cast[column] ?? ""}`);
        if (column === "baseRentAmount") sets.push(`"currentRentAmount" = $${bind.length}::bigint`);
      }
      if (sets.length === 0) return;
      await run(
        ctx,
        `UPDATE "LeaseContract" SET ${sets.join(", ")}, "updatedAt" = now() WHERE "tenantId" = $1 AND "id" = $2`,
        bind,
      );
    },

    async deleteLease(ctx: TenancyContext, id: string): Promise<void> {
      await run(ctx, `DELETE FROM "LeaseContract" WHERE "tenantId" = $1 AND "id" = $2`, [
        tenantOf(ctx),
        id,
      ]);
    },

    /**
     * Borrado logico de los documentos (`pending` o `available`) del contrato (H4): al borrar un borrador, sus archivos no quedan
     * accesibles; el barrido borra el objeto a los 7 dias. Devuelve los IDs marcados.
     */
    async markContractDocumentsDeleted(
      ctx: TenancyContext,
      leaseId: string,
      at: Date,
    ): Promise<string[]> {
      const marked = await select<{ id: string }>(
        ctx,
        `UPDATE "Document" SET "status" = 'deleted', "deletedAt" = $3
          WHERE "tenantId" = $1 AND "ownerType" = 'lease_contract' AND "ownerId" = $2
            AND "status" IN ('pending', 'available')
        RETURNING "id"`,
        [tenantOf(ctx), leaseId, at],
      );
      return marked.map((row) => row.id);
    },

    /** `true` si el dato se activo; `false` si otro contrato activo del inmueble se superpone (23P01 del `EXCLUDE`). */
    async activate(
      ctx: TenancyContext,
      id: string,
      input: { userId: string; firstInstallmentPeriod: string; adjustmentAnchor: string },
    ): Promise<boolean> {
      try {
        await run(
          ctx,
          `UPDATE "LeaseContract"
              SET "status" = 'active', "firstInstallmentPeriod" = $3::date, "adjustmentAnchor" = $4::date,
                  "activatedAt" = now(), "activatedBy" = $5, "updatedAt" = now()
            WHERE "tenantId" = $1 AND "id" = $2`,
          [tenantOf(ctx), id, input.firstInstallmentPeriod, input.adjustmentAnchor, input.userId],
        );
        return true;
      } catch (error) {
        if (databaseErrorInfo(error)?.sqlState === "23P01") return false;
        throw error;
      }
    },

    /** Igual que `activate`: `false` si el plazo de la rescision pisa a otro contrato activo (23P01). */
    async terminate(
      ctx: TenancyContext,
      id: string,
      input: { terminatedOn: string; reason: TerminationReason },
    ): Promise<boolean> {
      try {
        await run(
          ctx,
          `UPDATE "LeaseContract"
              SET "status" = 'terminated', "terminatedOn" = $3::date, "terminationReason" = $4, "updatedAt" = now()
            WHERE "tenantId" = $1 AND "id" = $2`,
          [tenantOf(ctx), id, input.terminatedOn, input.reason],
        );
        return true;
      } catch (error) {
        if (databaseErrorInfo(error)?.sqlState === "23P01") return false;
        throw error;
      }
    },

    /**
     * Al rescindir: los ajustes ABIERTOS (`pending_index` o `proposed`) de periodos posteriores a la rescision pasan a `skipped` con
     * el motivo `contract_ending` (ya no tienen cuota que ajustar). No cambia el ancla ni el alquiler. Devuelve los ids omitidos.
     */
    async skipOpenAdjustmentsAfter(
      ctx: TenancyContext,
      contractId: string,
      terminatedOn: string,
    ): Promise<string[]> {
      const rows = await select<{ id: string }>(
        ctx,
        `UPDATE "RentAdjustment" SET "status" = 'skipped', "skipReason" = 'contract_ending', "updatedAt" = now()
          WHERE "tenantId" = $1 AND "contractId" = $2 AND "status" IN ('pending_index', 'proposed')
            AND "effectivePeriod" > $3::date
          RETURNING "id"`,
        [tenantOf(ctx), contractId, terminatedOn],
      );
      return rows.map((row) => row.id);
    },

    async setDepositStatus(ctx: TenancyContext, id: string, status: DepositStatus): Promise<void> {
      await run(
        ctx,
        `UPDATE "LeaseContract" SET "depositStatus" = $3, "updatedAt" = now() WHERE "tenantId" = $1 AND "id" = $2`,
        [tenantOf(ctx), id, status],
      );
    },

    // --- propietarios al firmar ---------------------------------------------------------------------------------------

    async listOwners(ctx: TenancyContext, contractId: string): Promise<LeaseOwnerRow[]> {
      return select<LeaseOwnerRow>(
        ctx,
        `SELECT o."personId", p."name", o."shareBp"
           FROM "LeaseContractOwner" o JOIN "Person" p ON p."id" = o."personId" AND p."tenantId" = o."tenantId"
          WHERE o."tenantId" = $1 AND o."contractId" = $2
          ORDER BY o."shareBp" DESC, p."name", o."personId"`,
        [tenantOf(ctx), contractId],
      );
    },

    /** Titulares del inmueble (la fuente de la copia al crear el borrador). */
    async listPropertyOwners(
      ctx: TenancyContext,
      propertyId: string,
    ): Promise<{ personId: string; shareBp: number }[]> {
      return select<{ personId: string; shareBp: number }>(
        ctx,
        `SELECT o."personId", o."shareBp" FROM "PropertyOwner" o
          WHERE o."tenantId" = $1 AND o."propertyId" = $2 ORDER BY o."personId"`,
        [tenantOf(ctx), propertyId],
      );
    },

    /** Reemplaza el conjunto de propietarios al firmar (solo un borrador: lo exige el disparador de la base). */
    async replaceOwners(
      ctx: TenancyContext,
      contractId: string,
      owners: readonly { personId: string; shareBp: number }[],
    ): Promise<void> {
      const tenantId = tenantOf(ctx);
      await run(
        ctx,
        `DELETE FROM "LeaseContractOwner" WHERE "tenantId" = $1 AND "contractId" = $2`,
        [tenantId, contractId],
      );
      if (owners.length === 0) return;
      await run(
        ctx,
        `INSERT INTO "LeaseContractOwner" ("tenantId","contractId","personId","shareBp")
         SELECT $1, $2, t."personId", t."shareBp"
           FROM unnest($3::uuid[], $4::int[]) AS t("personId", "shareBp")`,
        [
          tenantId,
          contractId,
          owners.map((owner) => owner.personId),
          owners.map((owner) => owner.shareBp),
        ],
      );
    },

    /** Hace valer ahora (y no al confirmar) los disparadores diferidos de la suma de propietarios del contrato. */
    async checkOwnersNow(ctx: TenancyContext): Promise<void> {
      await run(
        ctx,
        `SET CONSTRAINTS "LeaseContractOwner_share_sum", "LeaseContract_owners_complete" IMMEDIATE`,
        [],
      );
      await run(
        ctx,
        `SET CONSTRAINTS "LeaseContractOwner_share_sum", "LeaseContract_owners_complete" DEFERRED`,
        [],
      );
    },

    // --- garantes ------------------------------------------------------------------------------------------------------

    async listGuarantors(ctx: TenancyContext, contractId: string): Promise<LeaseGuarantorRow[]> {
      return select<LeaseGuarantorRow>(
        ctx,
        `SELECT g."personId", p."name"
           FROM "LeaseContractGuarantor" g JOIN "Person" p ON p."id" = g."personId" AND p."tenantId" = g."tenantId"
          WHERE g."tenantId" = $1 AND g."contractId" = $2
          ORDER BY g."createdAt", p."name", g."personId"`,
        [tenantOf(ctx), contractId],
      );
    },

    async replaceGuarantors(
      ctx: TenancyContext,
      contractId: string,
      personIds: readonly string[],
    ): Promise<void> {
      const tenantId = tenantOf(ctx);
      await run(
        ctx,
        `DELETE FROM "LeaseContractGuarantor" WHERE "tenantId" = $1 AND "contractId" = $2 AND NOT ("personId" = ANY($3::uuid[]))`,
        [tenantId, contractId, [...personIds]],
      );
      if (personIds.length === 0) return;
      await run(
        ctx,
        `INSERT INTO "LeaseContractGuarantor" ("tenantId","contractId","personId")
         SELECT $1, $2, t FROM unnest($3::uuid[]) AS t
         ON CONFLICT ("tenantId","contractId","personId") DO NOTHING`,
        [tenantId, contractId, [...personIds]],
      );
    },

    // --- cargos programados --------------------------------------------------------------------------------------------

    async listTemplates(ctx: TenancyContext, contractId: string): Promise<LeaseTemplateRow[]> {
      const rows = await select<Omit<LeaseTemplateRow, "amount"> & { amount: string | null }>(
        ctx,
        `SELECT t."id", t."kind", t."description", t."amount"::text AS "amount",
                to_char(t."fromPeriod", 'YYYY-MM-DD') AS "fromPeriod", to_char(t."toPeriod", 'YYYY-MM-DD') AS "toPeriod",
                t."reimbursesExpenseId"
           FROM "ContractLineTemplate" t
          WHERE t."tenantId" = $1 AND t."contractId" = $2
          ORDER BY t."fromPeriod", t."createdAt", t."id"`,
        [tenantOf(ctx), contractId],
      );
      return rows.map((row) => ({
        ...row,
        amount: row.amount === null ? null : Number(row.amount),
      }));
    },

    async insertTemplates(
      ctx: TenancyContext,
      contractId: string,
      templates: readonly NewLeaseTemplate[],
    ): Promise<void> {
      if (templates.length === 0) return;
      await run(
        ctx,
        `INSERT INTO "ContractLineTemplate" ("tenantId","contractId","kind","description","amount","fromPeriod","toPeriod")
         SELECT $1, $2, t."kind", t."description", t."amount", t."fromPeriod", t."toPeriod"
           FROM unnest($3::text[], $4::text[], $5::bigint[], $6::date[], $7::date[])
             AS t("kind", "description", "amount", "fromPeriod", "toPeriod")`,
        [
          tenantOf(ctx),
          contractId,
          templates.map((t) => t.kind),
          templates.map((t) => t.description),
          templates.map((t) => t.amount),
          templates.map((t) => t.fromPeriod),
          templates.map((t) => t.toPeriod),
        ],
      );
    },

    async updateTemplate(
      ctx: TenancyContext,
      id: string,
      template: NewLeaseTemplate,
    ): Promise<void> {
      await run(
        ctx,
        `UPDATE "ContractLineTemplate"
            SET "kind" = $3, "description" = $4, "amount" = $5::bigint, "fromPeriod" = $6::date, "toPeriod" = $7::date,
                "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = $2`,
        [
          tenantOf(ctx),
          id,
          template.kind,
          template.description,
          template.amount,
          template.fromPeriod,
          template.toPeriod,
        ],
      );
    },

    /** Borra cargos (solo con el contrato en borrador: lo exige el disparador de la base). */
    async deleteTemplates(ctx: TenancyContext, ids: readonly string[]): Promise<void> {
      if (ids.length === 0) return;
      await run(
        ctx,
        `DELETE FROM "ContractLineTemplate" WHERE "tenantId" = $1 AND "id" = ANY($2::uuid[])`,
        [tenantOf(ctx), [...ids]],
      );
    },
  };
}

export type LeasesRepository = ReturnType<typeof createLeasesRepository>;
