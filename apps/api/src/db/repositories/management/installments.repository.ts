import type {
  AdjustmentStatus,
  ContractLineKind,
  InstallmentLineKind,
  InstallmentReviewReason,
  InstallmentStatus,
  LeaseIndexType,
  LeaseStatus,
  ManagementCurrency,
} from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { databaseErrorInfo } from "../../../shared/errorlog/db-error.js";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Acceso SQL de las cuotas (D47, GM3-04; modelo-datos §8.3.5). SQL crudo permitido solo aca. Todo corre en la transaccion del
 * contexto que recibe (la del request o la del job de UN tenant: este repositorio NUNCA abre ni cierra una) y lleva `tenantId = $1`
 * explicito con el del contexto, ademas de RLS. Nada del usuario se interpola: los valores viajan como parametros. Los dias salen
 * como `YYYY-MM-DD` (`to_char`) y los montos como entero (`bigint::text` -> `Number`; la gestion los acota a `MAX_MANAGEMENT_AMOUNT`,
 * que cabe en un entero seguro).
 */

export interface InstallmentRow {
  id: string;
  contractId: string;
  contractNumber: number;
  propertyId: string;
  propertyAddress: string;
  lesseeId: string;
  lesseeName: string;
  currency: ManagementCurrency;
  periodMonth: string;
  dueDate: string;
  status: InstallmentStatus;
  reviewReason: InstallmentReviewReason | null;
  /** Σ de las lineas con monto; provisional (y puede ser negativo, D48 O-37) mientras es borrador. */
  totalAmount: number;
  paidAmount: number;
  lateFeeUnpaid: number;
  interestFromDate: string | null;
  issuedAt: Date | null;
  voidedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface InstallmentLineRow {
  id: string;
  position: number;
  kind: InstallmentLineKind;
  description: string;
  /** `null` solo en un borrador (D48 O-36). */
  amount: number | null;
  templateId: string | null;
  reimbursesExpenseId: string | null;
}

/** Linea a escribir (la posicion la da el orden del arreglo, desde 1). */
export interface NewInstallmentLine {
  kind: InstallmentLineKind;
  description: string;
  amount: number | null;
  templateId: string | null;
  reimbursesExpenseId: string | null;
}

export interface InstallmentListPlan {
  contractId?: string | undefined;
  status?: InstallmentStatus | undefined;
  period?: string | undefined;
  /** `true`: solo vencidas; `false`: solo no vencidas; sin valor, todas. «Vencida» se deduce con `today`. */
  overdue?: boolean | undefined;
  today: string;
  limit: number;
  offset: number;
}

/** Contrato bloqueado para generar sus cuotas (`FOR UPDATE`: serializa a dos corridas y a dos replicas). */
export interface GenerationContractRow {
  id: string;
  status: LeaseStatus;
  currency: ManagementCurrency;
  startDate: string;
  endDate: string;
  terminatedOn: string | null;
  dueDay: number;
  baseRentAmount: number;
  indexType: LeaseIndexType;
  adjustEveryMonths: number | null;
  adjustmentAnchor: string | null;
  firstInstallmentPeriod: string | null;
}

/** Contrato candidato a tener cuotas por generar (sin bloquear). */
export interface GenerationCandidateRow {
  id: string;
  status: LeaseStatus;
  endDate: string;
  terminatedOn: string | null;
  firstInstallmentPeriod: string;
  /** Periodos con una cuota no anulada. */
  existingPeriods: string[];
}

export interface AdjustmentStateRow {
  effectivePeriod: string;
  status: AdjustmentStatus;
  newAmount: number | null;
}

export interface GenerationTemplateRow {
  id: string;
  kind: ContractLineKind;
  description: string;
  amount: number | null;
  fromPeriod: string;
  toPeriod: string | null;
  reimbursesExpenseId: string | null;
}

export interface ContractOwnerShareRow {
  personId: string;
  shareBp: number;
}

export interface NewDraftInstallment {
  contractId: string;
  periodMonth: string;
  dueDate: string;
  reviewReason: InstallmentReviewReason | null;
  totalAmount: number;
}

const INSTALLMENT_COLUMNS = `i."id", i."contractId", c."number" AS "contractNumber", c."propertyId", p."address" AS "propertyAddress",
  c."lesseeId", l."name" AS "lesseeName", c."currency",
  to_char(i."periodMonth", 'YYYY-MM-DD') AS "periodMonth", to_char(i."dueDate", 'YYYY-MM-DD') AS "dueDate",
  i."status", i."reviewReason", i."totalAmount"::text AS "totalAmount", i."paidAmount"::text AS "paidAmount",
  i."lateFeeUnpaid"::text AS "lateFeeUnpaid", to_char(i."interestFromDate", 'YYYY-MM-DD') AS "interestFromDate",
  i."issuedAt", i."voidedAt", i."createdAt", i."updatedAt"`;

const INSTALLMENT_FROM = `"Installment" i
  JOIN "LeaseContract" c ON c."id" = i."contractId" AND c."tenantId" = i."tenantId"
  JOIN "Property" p ON p."id" = c."propertyId" AND p."tenantId" = c."tenantId"
  JOIN "Person" l ON l."id" = c."lesseeId" AND l."tenantId" = c."tenantId"`;

type RawInstallmentRow = Omit<InstallmentRow, "totalAmount" | "paidAmount" | "lateFeeUnpaid"> & {
  totalAmount: string;
  paidAmount: string;
  lateFeeUnpaid: string;
};

function toInstallmentRow(raw: RawInstallmentRow): InstallmentRow {
  return {
    ...raw,
    totalAmount: Number(raw.totalAmount),
    paidAmount: Number(raw.paidAmount),
    lateFeeUnpaid: Number(raw.lateFeeUnpaid),
  };
}

/** Tenant del contexto: este repositorio solo trabaja con el contexto de un tenant (jamas `system` ni `superadmin`). */
function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("Las cuotas solo se usan desde el contexto de un tenant");
  }
  return ctx.tenantId;
}

export function createInstallmentsRepository(sequelize: Sequelize) {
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

  /** Agrega las lineas de un borrador RECIEN creado (sin nada que borrar): una sola sentencia. */
  async function insertLines(
    ctx: TenancyContext,
    installmentId: string,
    lines: readonly NewInstallmentLine[],
  ): Promise<void> {
    if (lines.length === 0) return;
    await run(
      ctx,
      `INSERT INTO "InstallmentLine"
         ("tenantId","installmentId","position","kind","description","amount","templateId","reimbursesExpenseId")
       SELECT $1, $2, t."position", t."kind", t."description", t."amount", t."templateId", t."reimbursesExpenseId"
         FROM unnest($3::int[], $4::text[], $5::text[], $6::bigint[], $7::uuid[], $8::uuid[])
           AS t("position", "kind", "description", "amount", "templateId", "reimbursesExpenseId")`,
      [
        tenantOf(ctx),
        installmentId,
        lines.map((_, index) => index + 1),
        lines.map((line) => line.kind),
        lines.map((line) => line.description),
        lines.map((line) => line.amount),
        lines.map((line) => line.templateId),
        lines.map((line) => line.reimbursesExpenseId),
      ],
    );
  }

  return {
    async findTimezone(ctx: TenancyContext): Promise<string | null> {
      const rows = await select<{ timezone: string }>(
        ctx,
        `SELECT "timezone" FROM "Tenant" WHERE "id" = $1`,
        [tenantOf(ctx)],
      );
      return rows[0]?.timezone ?? null;
    },

    // --- lectura (API) -------------------------------------------------------------------------------------------------

    async findInstallment(
      ctx: TenancyContext,
      id: string,
      options: { lock?: boolean } = {},
    ): Promise<InstallmentRow | null> {
      // `FOR UPDATE OF i`: serializa emitir, descartar y editar lineas de la misma cuota.
      const rows = await select<RawInstallmentRow>(
        ctx,
        `SELECT ${INSTALLMENT_COLUMNS} FROM ${INSTALLMENT_FROM} WHERE i."tenantId" = $1 AND i."id" = $2${
          options.lock ? ` FOR UPDATE OF i` : ""
        }`,
        [tenantOf(ctx), id],
      );
      const raw = rows[0];
      return raw ? toInstallmentRow(raw) : null;
    },

    async listInstallments(
      ctx: TenancyContext,
      plan: InstallmentListPlan,
    ): Promise<{ rows: InstallmentRow[]; total: number }> {
      const bind: unknown[] = [tenantOf(ctx)];
      const where = [`i."tenantId" = $1`];
      const add = (sql: (n: string) => string, value: unknown): void => {
        bind.push(value);
        where.push(sql(`$${bind.length}`));
      };
      if (plan.contractId !== undefined) {
        add((n) => `i."contractId" = ${n}::uuid`, plan.contractId);
      }
      if (plan.status !== undefined) add((n) => `i."status" = ${n}`, plan.status);
      if (plan.period !== undefined) add((n) => `i."periodMonth" = ${n}::date`, plan.period);
      if (plan.overdue !== undefined) {
        bind.push(plan.today);
        const overdue = `(i."status" IN ('issued', 'partial') AND i."dueDate" < $${bind.length}::date)`;
        where.push(plan.overdue ? overdue : `NOT ${overdue}`);
      }
      const filter = where.join(" AND ");
      const total = Number(
        (
          await select<{ n: string }>(
            ctx,
            `SELECT count(*)::text AS n FROM ${INSTALLMENT_FROM} WHERE ${filter}`,
            bind,
          )
        )[0]?.n ?? 0,
      );
      const rows = await select<RawInstallmentRow>(
        ctx,
        `SELECT ${INSTALLMENT_COLUMNS} FROM ${INSTALLMENT_FROM} WHERE ${filter}
          ORDER BY i."periodMonth" DESC, c."number" DESC, i."id"
          LIMIT $${bind.length + 1} OFFSET $${bind.length + 2}`,
        [...bind, plan.limit, plan.offset],
      );
      return { rows: rows.map(toInstallmentRow), total };
    },

    async listLines(ctx: TenancyContext, installmentId: string): Promise<InstallmentLineRow[]> {
      const rows = await select<Omit<InstallmentLineRow, "amount"> & { amount: string | null }>(
        ctx,
        `SELECT l."id", l."position", l."kind", l."description", l."amount"::text AS "amount", l."templateId",
                l."reimbursesExpenseId"
           FROM "InstallmentLine" l
          WHERE l."tenantId" = $1 AND l."installmentId" = $2
          ORDER BY l."position"`,
        [tenantOf(ctx), installmentId],
      );
      return rows.map((row) => ({
        ...row,
        amount: row.amount === null ? null : Number(row.amount),
      }));
    },

    /** Cargos programados del contrato: los unicos `templateId` que una linea puede nombrar. */
    async listContractTemplateIds(ctx: TenancyContext, contractId: string): Promise<string[]> {
      const rows = await select<{ id: string }>(
        ctx,
        `SELECT t."id" FROM "ContractLineTemplate" t WHERE t."tenantId" = $1 AND t."contractId" = $2`,
        [tenantOf(ctx), contractId],
      );
      return rows.map((row) => row.id);
    },

    // --- escritura (API y job) -----------------------------------------------------------------------------------------

    /** Reemplaza TODAS las lineas de un borrador (los disparadores de la base exigen que la cuota sea `draft`). */
    async replaceLines(
      ctx: TenancyContext,
      installmentId: string,
      lines: readonly NewInstallmentLine[],
    ): Promise<void> {
      await run(
        ctx,
        `DELETE FROM "InstallmentLine" WHERE "tenantId" = $1 AND "installmentId" = $2`,
        [tenantOf(ctx), installmentId],
      );
      await insertLines(ctx, installmentId, lines);
    },

    insertLines,

    /** Total provisional de un borrador (Σ de las lineas con monto). */
    async setDraftTotal(
      ctx: TenancyContext,
      installmentId: string,
      totalAmount: number,
    ): Promise<void> {
      await run(
        ctx,
        `UPDATE "Installment" SET "totalAmount" = $3::bigint, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = $2 AND "status" = 'draft'`,
        [tenantOf(ctx), installmentId, totalAmount],
      );
    },

    /**
     * Emite el borrador: `draft → issued` con su total, el asiento A y el dia desde el que corren los punitorios (`dueDate`).
     * Debe ser la ULTIMA escritura de la transaccion (los disparadores diferidos revisan lineas y total al confirmar).
     * `false` si la cuota ya no era un borrador.
     */
    async markIssued(
      ctx: TenancyContext,
      installmentId: string,
      input: { totalAmount: number; issueTransactionId: string; issuedAt: Date },
    ): Promise<boolean> {
      const rows = await select<{ id: string }>(
        ctx,
        `UPDATE "Installment"
            SET "status" = 'issued', "reviewReason" = NULL, "totalAmount" = $3::bigint, "issuedAt" = $4::timestamptz,
                "issueTransactionId" = $5::uuid, "interestFromDate" = "dueDate", "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = $2 AND "status" = 'draft'
          RETURNING "id"`,
        [tenantOf(ctx), installmentId, input.totalAmount, input.issuedAt, input.issueTransactionId],
      );
      return rows.length > 0;
    },

    /** Descarta un borrador (`draft → void`, sin asiento). `false` si la cuota ya no era un borrador. */
    async markDraftVoid(ctx: TenancyContext, installmentId: string, at: Date): Promise<boolean> {
      const rows = await select<{ id: string }>(
        ctx,
        `UPDATE "Installment" SET "status" = 'void', "voidedAt" = $3::timestamptz, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = $2 AND "status" = 'draft'
          RETURNING "id"`,
        [tenantOf(ctx), installmentId, at],
      );
      return rows.length > 0;
    },

    // --- generacion (job L15) ------------------------------------------------------------------------------------------

    /**
     * Contratos con cuotas posiblemente por generar: activos y rescindidos (hasta el mes de la rescision) con su primer periodo.
     * Un `draft`, un `ended` o un contrato sin `firstInstallmentPeriod` no generan. Sin bloquear: solo decide a quien mirar.
     */
    async listGenerationCandidates(ctx: TenancyContext): Promise<GenerationCandidateRow[]> {
      return select<GenerationCandidateRow>(
        ctx,
        `SELECT c."id", c."status", to_char(c."endDate", 'YYYY-MM-DD') AS "endDate",
                to_char(c."terminatedOn", 'YYYY-MM-DD') AS "terminatedOn",
                to_char(c."firstInstallmentPeriod", 'YYYY-MM-DD') AS "firstInstallmentPeriod",
                COALESCE(
                  (SELECT array_agg(to_char(i."periodMonth", 'YYYY-MM-DD') ORDER BY i."periodMonth")
                     FROM "Installment" i
                    WHERE i."tenantId" = c."tenantId" AND i."contractId" = c."id" AND i."status" <> 'void'),
                  ARRAY[]::text[]
                ) AS "existingPeriods"
           FROM "LeaseContract" c
          WHERE c."tenantId" = $1 AND c."status" IN ('active', 'terminated') AND c."firstInstallmentPeriod" IS NOT NULL
          ORDER BY c."number", c."id"`,
        [tenantOf(ctx)],
      );
    },

    /** Bloquea el contrato (`FOR UPDATE`): dos corridas o dos replicas sobre el mismo contrato se serializan. */
    async lockContractForGeneration(
      ctx: TenancyContext,
      contractId: string,
    ): Promise<GenerationContractRow | null> {
      const rows = await select<
        Omit<GenerationContractRow, "baseRentAmount"> & { baseRentAmount: string }
      >(
        ctx,
        `SELECT c."id", c."status", c."currency", to_char(c."startDate", 'YYYY-MM-DD') AS "startDate",
                to_char(c."endDate", 'YYYY-MM-DD') AS "endDate", to_char(c."terminatedOn", 'YYYY-MM-DD') AS "terminatedOn",
                c."dueDay", c."baseRentAmount"::text AS "baseRentAmount", c."indexType", c."adjustEveryMonths",
                to_char(c."adjustmentAnchor", 'YYYY-MM-DD') AS "adjustmentAnchor",
                to_char(c."firstInstallmentPeriod", 'YYYY-MM-DD') AS "firstInstallmentPeriod"
           FROM "LeaseContract" c
          WHERE c."tenantId" = $1 AND c."id" = $2
            FOR UPDATE OF c`,
        [tenantOf(ctx), contractId],
      );
      const raw = rows[0];
      return raw ? { ...raw, baseRentAmount: Number(raw.baseRentAmount) } : null;
    },

    /** Periodos del contrato con una cuota no anulada (una anulada se puede volver a generar). */
    async listExistingPeriods(ctx: TenancyContext, contractId: string): Promise<string[]> {
      const rows = await select<{ period: string }>(
        ctx,
        `SELECT to_char(i."periodMonth", 'YYYY-MM-DD') AS "period" FROM "Installment" i
          WHERE i."tenantId" = $1 AND i."contractId" = $2 AND i."status" <> 'void'
          ORDER BY i."periodMonth"`,
        [tenantOf(ctx), contractId],
      );
      return rows.map((row) => row.period);
    },

    async listAdjustmentStates(
      ctx: TenancyContext,
      contractId: string,
    ): Promise<AdjustmentStateRow[]> {
      const rows = await select<
        Omit<AdjustmentStateRow, "newAmount"> & { newAmount: string | null }
      >(
        ctx,
        `SELECT to_char(a."effectivePeriod", 'YYYY-MM-DD') AS "effectivePeriod", a."status", a."newAmount"::text AS "newAmount"
           FROM "RentAdjustment" a
          WHERE a."tenantId" = $1 AND a."contractId" = $2
          ORDER BY a."effectivePeriod"`,
        [tenantOf(ctx), contractId],
      );
      return rows.map((row) => ({
        ...row,
        newAmount: row.newAmount === null ? null : Number(row.newAmount),
      }));
    },

    async listGenerationTemplates(
      ctx: TenancyContext,
      contractId: string,
    ): Promise<GenerationTemplateRow[]> {
      const rows = await select<Omit<GenerationTemplateRow, "amount"> & { amount: string | null }>(
        ctx,
        `SELECT t."id", t."kind", t."description", t."amount"::text AS "amount",
                to_char(t."fromPeriod", 'YYYY-MM-DD') AS "fromPeriod", to_char(t."toPeriod", 'YYYY-MM-DD') AS "toPeriod",
                t."reimbursesExpenseId"
           FROM "ContractLineTemplate" t
          WHERE t."tenantId" = $1 AND t."contractId" = $2
            -- GM5-03: el cargo de reintegro de un gasto ANULADO ya no se cobra (el cargo programado no se puede borrar de un contrato activo).
            AND NOT EXISTS (
              SELECT 1 FROM "Expense" x
               WHERE x."id" = t."reimbursesExpenseId" AND x."tenantId" = t."tenantId" AND x."status" = 'void'
            )
          ORDER BY t."fromPeriod", t."createdAt", t."id"`,
        [tenantOf(ctx), contractId],
      );
      return rows.map((row) => ({
        ...row,
        amount: row.amount === null ? null : Number(row.amount),
      }));
    },

    /** Propietarios al firmar del contrato, ordenados por `personId` (el orden del reparto). */
    async listContractOwners(
      ctx: TenancyContext,
      contractId: string,
    ): Promise<ContractOwnerShareRow[]> {
      return select<ContractOwnerShareRow>(
        ctx,
        `SELECT o."personId", o."shareBp" FROM "LeaseContractOwner" o
          WHERE o."tenantId" = $1 AND o."contractId" = $2
          ORDER BY o."personId"`,
        [tenantOf(ctx), contractId],
      );
    },

    /**
     * Inserta la cuota en borrador (las cuotas nacen asi; la emision es un UPDATE al final de la transaccion). Devuelve `null` si ya
     * existe una cuota no anulada para ese periodo (la unicidad de la base es la ultima defensa de la idempotencia).
     */
    async insertDraft(ctx: TenancyContext, input: NewDraftInstallment): Promise<string | null> {
      try {
        const rows = await select<{ id: string }>(
          ctx,
          `INSERT INTO "Installment" ("tenantId","contractId","periodMonth","dueDate","status","reviewReason","totalAmount")
           VALUES ($1, $2, $3::date, $4::date, 'draft', $5, $6::bigint)
           ON CONFLICT ("contractId", "periodMonth") WHERE "status" <> 'void' DO NOTHING
           RETURNING "id"`,
          [
            tenantOf(ctx),
            input.contractId,
            input.periodMonth,
            input.dueDate,
            input.reviewReason,
            input.totalAmount,
          ],
        );
        return rows[0]?.id ?? null;
      } catch (error) {
        if (databaseErrorInfo(error)?.constraint === "Installment_contract_period_key") return null;
        throw error;
      }
    },

    /** Borradores de periodos posteriores a `afterPeriod` (rescision): pasan a `void` sin asiento. Devuelve sus ids. */
    async discardDraftsAfter(
      ctx: TenancyContext,
      contractId: string,
      afterPeriod: string,
      at: Date,
    ): Promise<string[]> {
      const rows = await select<{ id: string }>(
        ctx,
        `UPDATE "Installment" SET "status" = 'void', "voidedAt" = $4::timestamptz, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "contractId" = $2 AND "status" = 'draft' AND "periodMonth" > $3::date
          RETURNING "id"`,
        [tenantOf(ctx), contractId, afterPeriod, at],
      );
      return rows.map((row) => row.id);
    },

    /** `active → ended`. `false` si el contrato ya no estaba activo. */
    async markContractEnded(ctx: TenancyContext, contractId: string): Promise<boolean> {
      const rows = await select<{ id: string }>(
        ctx,
        `UPDATE "LeaseContract" SET "status" = 'ended', "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = $2 AND "status" = 'active'
          RETURNING "id"`,
        [tenantOf(ctx), contractId],
      );
      return rows.length > 0;
    },
  };
}

export type InstallmentsRepository = ReturnType<typeof createInstallmentsRepository>;
