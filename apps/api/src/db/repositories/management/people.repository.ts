import type {
  PersonDocumentType,
  PersonKind,
  PersonRole,
  OwnerShareInput,
} from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Acceso SQL de las personas y los titulares de inmuebles de la gestion (D47, modelo-datos §8.3.2). SQL crudo permitido solo
 * aca. Todo corre en la transaccion del contexto que recibe (la del request: este repositorio NUNCA abre ni cierra una) y lleva
 * `tenantId = $1` explicito con el del contexto, ademas de RLS. Nada del usuario se interpola: los valores viajan como
 * parametros y lo unico que se compone son nombres de columna de una lista fija. Datos personales: ningun metodo escribe en
 * logs ni deja el valor en un mensaje de error.
 */

export interface PersonRow {
  id: string;
  kind: PersonKind;
  name: string;
  roles: PersonRole[];
  documentType: PersonDocumentType | null;
  documentNumber: string | null;
  emailNorm: string | null;
  phoneE164: string | null;
  address: string | null;
  cbu: string | null;
  cbuAlias: string | null;
  contactId: string | null;
  archivedAt: Date | null;
  anonymizedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewPerson {
  kind: PersonKind;
  name: string;
  roles: readonly PersonRole[];
  documentType: PersonDocumentType | null;
  documentNumber: string | null;
  emailNorm: string | null;
  phoneE164: string | null;
  address: string | null;
  cbu: string | null;
  cbuAlias: string | null;
  contactId: string | null;
}

/** Columnas editables de una persona (lista fija: los nombres de columna son los unicos fragmentos que se componen). */
export type PersonChanges = Partial<
  Pick<
    NewPerson,
    | "kind"
    | "name"
    | "roles"
    | "documentType"
    | "documentNumber"
    | "emailNorm"
    | "phoneE164"
    | "address"
    | "cbu"
    | "cbuAlias"
  >
>;

const EDITABLE_COLUMNS: readonly (keyof PersonChanges)[] = [
  "kind",
  "name",
  "roles",
  "documentType",
  "documentNumber",
  "emailNorm",
  "phoneE164",
  "address",
  "cbu",
  "cbuAlias",
];

export interface PersonListPlan {
  q?: string | undefined;
  role?: PersonRole | undefined;
  archived: boolean;
  order: "asc" | "desc";
  limit: number;
  offset: number;
}

export interface ContactRow {
  id: string;
  name: string;
  emailNorm: string | null;
  phoneE164: string | null;
  anonymizedAt: Date | null;
}

export interface OwnerRow {
  personId: string;
  name: string;
  shareBp: number;
}

export interface ManagedListPlan {
  q?: string | undefined;
  /** Dia local del tenant (`YYYY-MM-DD`): el contrato vigente es el que cubre esa fecha. */
  today: string;
  order: "asc" | "desc";
  limit: number;
  offset: number;
}

export interface ManagedPropertyRow {
  propertyId: string;
  address: string;
  propertyTypeId: string;
  propertyTypeName: string;
  propertyTypeSlug: string;
  localityId: string | null;
  localityName: string | null;
}

export interface ActiveContractRow {
  propertyId: string;
  id: string;
  number: number;
  lesseeId: string;
  lesseeName: string;
  endDate: string;
}

export interface PersonRefRow {
  id: string;
  roles: PersonRole[];
  archivedAt: Date | null;
  anonymizedAt: Date | null;
}

const PERSON_COLUMNS = `p."id", p."kind", p."name", p."roles", p."documentType", p."documentNumber", p."emailNorm",
  p."phoneE164", p."address", p."cbu", p."cbuAlias", p."contactId", p."archivedAt", p."anonymizedAt", p."createdAt", p."updatedAt"`;

/** Tenant del contexto: este repositorio solo trabaja con el contexto de un tenant (jamas `system` ni `superadmin`). */
function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("Las personas solo se usan desde el contexto de un tenant");
  }
  return ctx.tenantId;
}

function isUniqueViolation(error: unknown): boolean {
  const original =
    (error as { original?: { code?: string }; parent?: { code?: string } } | null) ?? null;
  return (original?.original?.code ?? original?.parent?.code) === "23505";
}

/** Fragmento SQL: texto de busqueda normalizado con los comodines de `LIKE` escapados (el patron nunca los interpreta). */
const likeTerm = (param: string): string =>
  `'%' || replace(replace(replace(catalog_norm(${param}::text), '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'`;

export function createPeopleRepository(sequelize: Sequelize) {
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

  async function findTimezone(ctx: TenancyContext): Promise<string | null> {
    const rows = await select<{ timezone: string }>(
      ctx,
      `SELECT "timezone" FROM "Tenant" WHERE "id" = $1`,
      [tenantOf(ctx)],
    );
    return rows[0]?.timezone ?? null;
  }

  async function findPerson(ctx: TenancyContext, id: string): Promise<PersonRow | null> {
    const rows = await select<PersonRow>(
      ctx,
      `SELECT ${PERSON_COLUMNS} FROM "Person" p WHERE p."tenantId" = $1 AND p."id" = $2`,
      [tenantOf(ctx), id],
    );
    return rows[0] ?? null;
  }

  /** Persona (id) con ese documento, o `null`. `excludeId`: al editar, la propia persona no cuenta como duplicado. */
  async function findPersonByDocument(
    ctx: TenancyContext,
    documentType: PersonDocumentType,
    documentNumber: string,
    excludeId?: string,
  ): Promise<string | null> {
    const rows = await select<{ id: string }>(
      ctx,
      `SELECT p."id" FROM "Person" p
        WHERE p."tenantId" = $1 AND p."documentType" = $2 AND p."documentNumber" = $3
          AND ($4::uuid IS NULL OR p."id" <> $4::uuid)`,
      [tenantOf(ctx), documentType, documentNumber, excludeId ?? null],
    );
    return rows[0]?.id ?? null;
  }

  return {
    findTimezone,
    findPerson,
    findPersonByDocument,

    async listPeople(
      ctx: TenancyContext,
      plan: PersonListPlan,
    ): Promise<{ rows: PersonRow[]; total: number }> {
      const tenantId = tenantOf(ctx);
      const bind: unknown[] = [tenantId];
      const where = [`p."tenantId" = $1`];
      where.push(plan.archived ? `p."archivedAt" IS NOT NULL` : `p."archivedAt" IS NULL`);
      if (plan.q !== undefined) {
        bind.push(plan.q);
        where.push(`p."nameNorm" LIKE ${likeTerm(`$${bind.length}`)}`);
      }
      if (plan.role !== undefined) {
        bind.push(plan.role);
        where.push(`p."roles" @> ARRAY[$${bind.length}]::text[]`);
      }
      const filter = where.join(" AND ");
      const total = Number(
        (
          await select<{ n: string }>(
            ctx,
            `SELECT count(*)::text AS n FROM "Person" p WHERE ${filter}`,
            bind,
          )
        )[0]?.n ?? 0,
      );
      const direction = plan.order === "asc" ? "ASC" : "DESC";
      const rows = await select<PersonRow>(
        ctx,
        `SELECT ${PERSON_COLUMNS} FROM "Person" p WHERE ${filter}
          ORDER BY p."createdAt" ${direction}, p."id" ${direction}
          LIMIT $${bind.length + 1} OFFSET $${bind.length + 2}`,
        [...bind, plan.limit, plan.offset],
      );
      return { rows, total };
    },

    /**
     * Inserta la persona. Con un documento ya cargado en el tenant NO falla ni aborta la transaccion: devuelve
     * `{ duplicateOf }` con el id de la existente (si dos altas simultaneas chocan, la segunda espera y lo ve).
     */
    async insertPerson(
      ctx: TenancyContext,
      input: NewPerson,
    ): Promise<{ id: string } | { duplicateOf: string }> {
      const tenantId = tenantOf(ctx);
      const rows = await select<{ id: string }>(
        ctx,
        `INSERT INTO "Person"
           ("tenantId","kind","name","documentType","documentNumber","emailNorm","phoneE164","address","cbu","cbuAlias","roles","contactId")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::text[],$12)
         ON CONFLICT ("tenantId","documentType","documentNumber") WHERE "documentNumber" IS NOT NULL DO NOTHING
         RETURNING "id"`,
        [
          tenantId,
          input.kind,
          input.name,
          input.documentType,
          input.documentNumber,
          input.emailNorm,
          input.phoneE164,
          input.address,
          input.cbu,
          input.cbuAlias,
          [...input.roles],
          input.contactId,
        ],
      );
      const created = rows[0];
      if (created) return { id: created.id };
      const existing =
        input.documentType && input.documentNumber
          ? await findPersonByDocument(ctx, input.documentType, input.documentNumber)
          : null;
      if (!existing) throw new TenancyError("No se pudo crear la persona");
      return { duplicateOf: existing };
    },

    /**
     * Aplica los campos de `changes` (los ausentes no se tocan; `null` vacia). Si el documento nuevo ya lo tiene otra persona
     * devuelve `{ duplicateOf }` SIN abortar la transaccion (un savepoint deshace el intento).
     */
    async updatePerson(
      ctx: TenancyContext,
      id: string,
      changes: PersonChanges,
    ): Promise<{ row: PersonRow } | { duplicateOf: string }> {
      const tenantId = tenantOf(ctx);
      const sets: string[] = [];
      const bind: unknown[] = [tenantId, id];
      for (const column of EDITABLE_COLUMNS) {
        const value = changes[column];
        if (value === undefined) continue;
        bind.push(column === "roles" ? [...(value as readonly string[])] : value);
        sets.push(`"${column}" = $${bind.length}${column === "roles" ? "::text[]" : ""}`);
      }
      if (sets.length > 0) {
        await run(ctx, `SAVEPOINT person_update`, []);
        try {
          await run(
            ctx,
            `UPDATE "Person" SET ${sets.join(", ")}, "updatedAt" = now() WHERE "tenantId" = $1 AND "id" = $2`,
            bind,
          );
          await run(ctx, `RELEASE SAVEPOINT person_update`, []);
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
          await run(ctx, `ROLLBACK TO SAVEPOINT person_update`, []);
          await run(ctx, `RELEASE SAVEPOINT person_update`, []);
          const documentType = changes.documentType;
          const documentNumber = changes.documentNumber;
          const existing =
            documentType && documentNumber
              ? await findPersonByDocument(ctx, documentType, documentNumber, id)
              : null;
          if (!existing) throw error;
          return { duplicateOf: existing };
        }
      }
      const row = await findPerson(ctx, id);
      if (!row) throw new TenancyError("La persona desaparecio");
      return { row };
    },

    async setArchived(ctx: TenancyContext, id: string, archived: boolean): Promise<PersonRow> {
      await run(
        ctx,
        `UPDATE "Person" SET "archivedAt" = ${archived ? "now()" : "NULL"}, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = $2`,
        [tenantOf(ctx), id],
      );
      const row = await findPerson(ctx, id);
      if (!row) throw new TenancyError("La persona desaparecio");
      return row;
    },

    /**
     * Roles de la persona que tienen una relacion viva: `owner` (titular de un inmueble o de un contrato en borrador o activo),
     * `lessee` (inquilino de un contrato en borrador o activo) y `guarantor` (garante de uno). `supplier` todavia no tiene
     * tabla que lo use (gastos: hito posterior).
     */
    async liveRoles(ctx: TenancyContext, personId: string): Promise<Set<PersonRole>> {
      const rows = await select<{ role: PersonRole }>(
        ctx,
        `SELECT 'owner' AS role WHERE EXISTS (
            SELECT 1 FROM "PropertyOwner" o WHERE o."tenantId" = $1 AND o."personId" = $2)
            OR EXISTS (
            SELECT 1 FROM "LeaseContractOwner" o JOIN "LeaseContract" c ON c."id" = o."contractId" AND c."tenantId" = o."tenantId"
             WHERE o."tenantId" = $1 AND o."personId" = $2 AND c."status" IN ('draft','active'))
         UNION ALL
         SELECT 'lessee' WHERE EXISTS (
            SELECT 1 FROM "LeaseContract" c WHERE c."tenantId" = $1 AND c."lesseeId" = $2 AND c."status" IN ('draft','active'))
         UNION ALL
         SELECT 'guarantor' WHERE EXISTS (
            SELECT 1 FROM "LeaseContractGuarantor" g JOIN "LeaseContract" c ON c."id" = g."contractId" AND c."tenantId" = g."tenantId"
             WHERE g."tenantId" = $1 AND g."personId" = $2 AND c."status" IN ('draft','active'))`,
        [tenantOf(ctx), personId],
      );
      return new Set(rows.map((row) => row.role));
    },

    async findContact(ctx: TenancyContext, contactId: string): Promise<ContactRow | null> {
      const rows = await select<ContactRow>(
        ctx,
        `SELECT c."id", c."name", c."emailNorm", c."phoneE164", c."anonymizedAt"
           FROM "Contact" c WHERE c."tenantId" = $1 AND c."id" = $2`,
        [tenantOf(ctx), contactId],
      );
      return rows[0] ?? null;
    },

    // --- titulares del inmueble ---------------------------------------------------------------------------------------

    async propertyExists(ctx: TenancyContext, propertyId: string): Promise<boolean> {
      const rows = await select<{ id: string }>(
        ctx,
        `SELECT p."id" FROM "Property" p WHERE p."tenantId" = $1 AND p."id" = $2`,
        [tenantOf(ctx), propertyId],
      );
      return rows.length > 0;
    },

    async listOwners(ctx: TenancyContext, propertyId: string): Promise<OwnerRow[]> {
      return select<OwnerRow>(
        ctx,
        `SELECT o."personId", p."name", o."shareBp"
           FROM "PropertyOwner" o JOIN "Person" p ON p."id" = o."personId" AND p."tenantId" = o."tenantId"
          WHERE o."tenantId" = $1 AND o."propertyId" = $2
          ORDER BY o."shareBp" DESC, p."name", o."personId"`,
        [tenantOf(ctx), propertyId],
      );
    },

    async findPeopleByIds(ctx: TenancyContext, ids: readonly string[]): Promise<PersonRefRow[]> {
      if (ids.length === 0) return [];
      return select<PersonRefRow>(
        ctx,
        `SELECT p."id", p."roles", p."archivedAt", p."anonymizedAt"
           FROM "Person" p WHERE p."tenantId" = $1 AND p."id" = ANY($2::uuid[])`,
        [tenantOf(ctx), [...ids]],
      );
    },

    /**
     * Reemplaza el conjunto de titulares, EN la transaccion del request: agrega el rol `owner` a quien no lo tiene (el check de la
     * base es diferido y mira al confirmar), borra los titulares actuales y inserta los nuevos. La suma de 10000 la vuelve a
     * exigir la base (disparador diferido); `SET CONSTRAINTS ALL IMMEDIATE` la hace valer ACA y no al confirmar.
     */
    async replaceOwners(
      ctx: TenancyContext,
      propertyId: string,
      owners: readonly OwnerShareInput[],
    ): Promise<void> {
      const tenantId = tenantOf(ctx);
      await run(
        ctx,
        `UPDATE "Person" SET "roles" = array_append("roles", 'owner'), "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = ANY($2::uuid[]) AND NOT ("roles" @> ARRAY['owner']::text[])`,
        [tenantId, owners.map((owner) => owner.personId)],
      );
      await run(ctx, `DELETE FROM "PropertyOwner" WHERE "tenantId" = $1 AND "propertyId" = $2`, [
        tenantId,
        propertyId,
      ]);
      await run(
        ctx,
        `INSERT INTO "PropertyOwner" ("tenantId","propertyId","personId","shareBp")
         SELECT $1, $2, t."personId", t."shareBp"
           FROM unnest($3::uuid[], $4::int[]) AS t("personId", "shareBp")`,
        [
          tenantId,
          propertyId,
          owners.map((owner) => owner.personId),
          owners.map((owner) => owner.shareBp),
        ],
      );
      await run(ctx, `SET CONSTRAINTS ALL IMMEDIATE`, []);
    },

    // --- inmuebles administrados --------------------------------------------------------------------------------------

    /** Inmuebles con al menos un titular cargado (la gestion los administra). */
    async listManagedProperties(
      ctx: TenancyContext,
      plan: ManagedListPlan,
    ): Promise<{ rows: ManagedPropertyRow[]; total: number }> {
      const tenantId = tenantOf(ctx);
      const bind: unknown[] = [tenantId];
      const where = [
        `p."tenantId" = $1`,
        `EXISTS (SELECT 1 FROM "PropertyOwner" o WHERE o."tenantId" = $1 AND o."propertyId" = p."id")`,
      ];
      if (plan.q !== undefined) {
        bind.push(plan.q);
        const term = likeTerm(`$${bind.length}`);
        where.push(
          `(p."addressNorm" LIKE ${term} OR EXISTS (
              SELECT 1 FROM "PropertyOwner" o JOIN "Person" op ON op."id" = o."personId" AND op."tenantId" = o."tenantId"
               WHERE o."tenantId" = $1 AND o."propertyId" = p."id" AND op."nameNorm" LIKE ${term}))`,
        );
      }
      const filter = where.join(" AND ");
      const total = Number(
        (
          await select<{ n: string }>(
            ctx,
            `SELECT count(*)::text AS n FROM "Property" p WHERE ${filter}`,
            bind,
          )
        )[0]?.n ?? 0,
      );
      const direction = plan.order === "asc" ? "ASC" : "DESC";
      const rows = await select<ManagedPropertyRow>(
        ctx,
        `SELECT p."id" AS "propertyId", p."address", t."id" AS "propertyTypeId", t."name" AS "propertyTypeName",
                t."slug" AS "propertyTypeSlug", l."id" AS "localityId", l."name" AS "localityName"
           FROM "Property" p
           JOIN "PropertyType" t ON t."id" = p."propertyTypeId"
           LEFT JOIN "Locality" l ON l."id" = p."localityId"
          WHERE ${filter}
          ORDER BY p."createdAt" ${direction}, p."id" ${direction}
          LIMIT $${bind.length + 1} OFFSET $${bind.length + 2}`,
        [...bind, plan.limit, plan.offset],
      );
      return { rows, total };
    },

    async listOwnersOf(
      ctx: TenancyContext,
      propertyIds: readonly string[],
    ): Promise<(OwnerRow & { propertyId: string })[]> {
      if (propertyIds.length === 0) return [];
      return select<OwnerRow & { propertyId: string }>(
        ctx,
        `SELECT o."propertyId", o."personId", p."name", o."shareBp"
           FROM "PropertyOwner" o JOIN "Person" p ON p."id" = o."personId" AND p."tenantId" = o."tenantId"
          WHERE o."tenantId" = $1 AND o."propertyId" = ANY($2::uuid[])
          ORDER BY o."propertyId", o."shareBp" DESC, p."name", o."personId"`,
        [tenantOf(ctx), [...propertyIds]],
      );
    },

    /**
     * Contrato vigente de cada inmueble: el `active` que cubre `today`; si ninguno la cubre, el `active` que empieza antes
     * (uno solo por inmueble, la base impide plazos activos superpuestos).
     */
    async listActiveContracts(
      ctx: TenancyContext,
      propertyIds: readonly string[],
      today: string,
    ): Promise<ActiveContractRow[]> {
      if (propertyIds.length === 0) return [];
      return select<ActiveContractRow>(
        ctx,
        `SELECT DISTINCT ON (c."propertyId") c."propertyId", c."id", c."number", c."lesseeId", p."name" AS "lesseeName",
                to_char(c."endDate", 'YYYY-MM-DD') AS "endDate"
           FROM "LeaseContract" c JOIN "Person" p ON p."id" = c."lesseeId" AND p."tenantId" = c."tenantId"
          WHERE c."tenantId" = $1 AND c."propertyId" = ANY($2::uuid[]) AND c."status" = 'active'
          ORDER BY c."propertyId", (c."startDate" <= $3::date AND c."endDate" >= $3::date) DESC, c."startDate"`,
        [tenantOf(ctx), [...propertyIds], today],
      );
    },
  };
}

export type PeopleRepository = ReturnType<typeof createPeopleRepository>;
