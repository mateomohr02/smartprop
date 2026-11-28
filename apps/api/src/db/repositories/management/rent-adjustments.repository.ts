import type {
  AdjustmentSkipReason,
  AdjustmentSource,
  AdjustmentStatus,
  IndexLevelPoint,
  IndexSeries,
  LeaseIndexType,
  LeaseStatus,
  ManagementCurrency,
} from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { databaseErrorInfo } from "../../../shared/errorlog/db-error.js";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Acceso SQL de los ajustes de alquiler (D47, GM3-05; modelo-datos §8.3.4). SQL crudo permitido solo aca. Todo corre en la transaccion
 * del contexto que recibe (la del request o la del job de UN tenant: este repositorio NUNCA abre ni cierra una) y lleva
 * `tenantId = $1` explicito con el del contexto, ademas de RLS. Nada del usuario se interpola: los valores viajan como parametros.
 * Los dias salen como `YYYY-MM-DD`, los montos como entero (`bigint::text` -> `Number`; la gestion los acota a un entero seguro) y
 * los niveles de indice como `bigint` (`valueE6`, exactos). `IndexValue` es global (sin tenant): se lee con la misma transaccion.
 */

/** Ajuste con los datos del contrato que hacen falta para calcular, mostrar y aplicar (una sola lectura). */
export interface AdjustmentRow {
  id: string;
  contractId: string;
  contractNumber: number;
  contractStatus: LeaseStatus;
  /** Dia de la rescision (solo un contrato `terminated` lo tiene). */
  contractTerminatedOn: string | null;
  propertyId: string;
  propertyAddress: string;
  lesseeId: string;
  lesseeName: string;
  /** El inquilino tiene un email cargado y no esta anonimizado (el email no sale de la base: solo si existe). */
  lesseeHasEmail: boolean;
  currency: ManagementCurrency;
  indexType: LeaseIndexType;
  adjustEveryMonths: number | null;
  indexLagMonths: number;
  indexLagDays: number;
  adjustmentAnchor: string | null;
  currentRentAmount: number;
  currentRentFrom: string | null;
  notifyLesseeOfAdjustments: boolean;
  effectivePeriod: string;
  status: AdjustmentStatus;
  source: AdjustmentSource;
  previousAmount: number;
  newAmount: number | null;
  startIndexDate: string;
  startIndexE6: bigint | null;
  endIndexDate: string;
  endIndexE6: bigint | null;
  skipReason: AdjustmentSkipReason | null;
  note: string | null;
  noticeSentAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Ajuste resumido de un contrato (orden y estado de los demas). */
export interface ContractAdjustmentRow {
  id: string;
  effectivePeriod: string;
  status: AdjustmentStatus;
  previousAmount: number;
  newAmount: number | null;
}

/** Contrato activo con indice que el job recorre. */
export interface IndexedContractRow {
  id: string;
  indexType: Exclude<LeaseIndexType, "none">;
  adjustEveryMonths: number;
  indexLagMonths: number;
  indexLagDays: number;
  adjustmentAnchor: string;
  firstInstallmentPeriod: string | null;
  endDate: string;
  terminatedOn: string | null;
  currentRentAmount: number;
}

export interface AdjustmentListPlan {
  status?: AdjustmentStatus | undefined;
  contractId?: string | undefined;
  limit: number;
  offset: number;
}

export interface NewAdjustment {
  contractId: string;
  effectivePeriod: string;
  status: "pending_index" | "proposed";
  previousAmount: number;
  newAmount: number | null;
  startIndexDate: string;
  startIndexE6: bigint | null;
  endIndexDate: string;
  endIndexE6: bigint | null;
}

export interface AppliedValues {
  source: AdjustmentSource;
  previousAmount: number;
  newAmount: number;
  startIndexDate: string;
  startIndexE6: bigint | null;
  endIndexDate: string;
  endIndexE6: bigint | null;
  note: string | null;
}

export interface RebaseValues {
  previousAmount: number;
  newAmount: number | null;
  startIndexDate: string;
  startIndexE6: bigint | null;
  endIndexDate: string;
  endIndexE6: bigint | null;
}

export interface ContractRentValues {
  currentRentAmount: number;
  currentRentFrom: string | null;
  adjustmentAnchor: string;
}

/** Por que la base rechazo aplicar o revertir (el disparador `rent_adjustment_guard` es la ultima barrera ante una carrera). */
export type GuardRejection = "order" | "period_issued";

const ADJUSTMENT_COLUMNS = `a."id", a."contractId", c."number" AS "contractNumber", c."status" AS "contractStatus",
  to_char(c."terminatedOn", 'YYYY-MM-DD') AS "contractTerminatedOn", c."propertyId", p."address" AS "propertyAddress", c."lesseeId", l."name" AS "lesseeName",
  (l."emailNorm" IS NOT NULL AND l."anonymizedAt" IS NULL) AS "lesseeHasEmail",
  c."currency", c."indexType", c."adjustEveryMonths", c."indexLagMonths", c."indexLagDays",
  to_char(c."adjustmentAnchor", 'YYYY-MM-DD') AS "adjustmentAnchor",
  c."currentRentAmount"::text AS "currentRentAmount", to_char(c."currentRentFrom", 'YYYY-MM-DD') AS "currentRentFrom",
  c."notifyLesseeOfAdjustments",
  to_char(a."effectivePeriod", 'YYYY-MM-DD') AS "effectivePeriod", a."status", a."source",
  a."previousAmount"::text AS "previousAmount", a."newAmount"::text AS "newAmount",
  to_char(a."startIndexDate", 'YYYY-MM-DD') AS "startIndexDate", a."startIndexE6"::text AS "startIndexE6",
  to_char(a."endIndexDate", 'YYYY-MM-DD') AS "endIndexDate", a."endIndexE6"::text AS "endIndexE6",
  a."skipReason", a."note", a."noticeSentAt", a."createdAt", a."updatedAt"`;

const ADJUSTMENT_FROM = `"RentAdjustment" a
  JOIN "LeaseContract" c ON c."id" = a."contractId" AND c."tenantId" = a."tenantId"
  JOIN "Property" p ON p."id" = c."propertyId" AND p."tenantId" = c."tenantId"
  JOIN "Person" l ON l."id" = c."lesseeId" AND l."tenantId" = c."tenantId"`;

type RawAdjustmentRow = Omit<
  AdjustmentRow,
  "previousAmount" | "newAmount" | "currentRentAmount" | "startIndexE6" | "endIndexE6"
> & {
  previousAmount: string;
  newAmount: string | null;
  currentRentAmount: string;
  startIndexE6: string | null;
  endIndexE6: string | null;
};

function toAdjustmentRow(raw: RawAdjustmentRow): AdjustmentRow {
  return {
    ...raw,
    previousAmount: Number(raw.previousAmount),
    newAmount: raw.newAmount === null ? null : Number(raw.newAmount),
    currentRentAmount: Number(raw.currentRentAmount),
    startIndexE6: raw.startIndexE6 === null ? null : BigInt(raw.startIndexE6),
    endIndexE6: raw.endIndexE6 === null ? null : BigInt(raw.endIndexE6),
  };
}

/** Tenant del contexto: este repositorio solo trabaja con el contexto de un tenant (jamas `system` ni `superadmin`). */
function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("Los ajustes solo se usan desde el contexto de un tenant");
  }
  return ctx.tenantId;
}

/** Restricciones de `rent_adjustment_guard` que el servicio traduce a 409 (otro cliente gano la carrera). */
function guardRejection(error: unknown): GuardRejection | null {
  const info = databaseErrorInfo(error);
  if (info?.sqlState !== "23514") return null;
  if (info.constraint === "RentAdjustment_order_check") return "order";
  if (info.constraint === "RentAdjustment_period_issued_check") return "period_issued";
  return null;
}

const bigintText = (value: bigint | null): string | null =>
  value === null ? null : value.toString();

export function createRentAdjustmentsRepository(sequelize: Sequelize) {
  async function select<T extends object>(
    ctx: TenancyContext,
    sql: string,
    bind: unknown[],
  ): Promise<T[]> {
    return sequelize.query<T>(sql, { bind, transaction: ctx.transaction, type: QueryTypes.SELECT });
  }

  /** Ejecuta una escritura y devuelve las filas afectadas (`RETURNING "id"`). */
  async function write(ctx: TenancyContext, sql: string, bind: unknown[]): Promise<number> {
    const rows = await select<{ id: string }>(ctx, sql, bind);
    return rows.length;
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

    /**
     * Un ajuste del tenant, o `null`. Con `lock`: bloquea PRIMERO el contrato y despues el ajuste (el mismo orden en todo escritor:
     * dos aplicaciones simultaneas del mismo contrato se serializan en el contrato y no se cruzan), y lee ambos ya bloqueados.
     */
    async find(
      ctx: TenancyContext,
      id: string,
      options: { lock?: boolean } = {},
    ): Promise<AdjustmentRow | null> {
      const tenantId = tenantOf(ctx);
      if (options.lock) {
        const owner = await select<{ contractId: string }>(
          ctx,
          `SELECT "contractId" FROM "RentAdjustment" WHERE "tenantId" = $1 AND "id" = $2`,
          [tenantId, id],
        );
        const contractId = owner[0]?.contractId;
        if (contractId === undefined) return null;
        await select(
          ctx,
          `SELECT "id" FROM "LeaseContract" WHERE "tenantId" = $1 AND "id" = $2 FOR UPDATE`,
          [tenantId, contractId],
        );
      }
      const rows = await select<RawAdjustmentRow>(
        ctx,
        `SELECT ${ADJUSTMENT_COLUMNS} FROM ${ADJUSTMENT_FROM} WHERE a."tenantId" = $1 AND a."id" = $2${
          options.lock ? ` FOR UPDATE OF a` : ""
        }`,
        [tenantId, id],
      );
      const raw = rows[0];
      return raw ? toAdjustmentRow(raw) : null;
    },

    async list(
      ctx: TenancyContext,
      plan: AdjustmentListPlan,
    ): Promise<{ rows: AdjustmentRow[]; total: number }> {
      const bind: unknown[] = [tenantOf(ctx)];
      const where = [`a."tenantId" = $1`];
      if (plan.status !== undefined) {
        bind.push(plan.status);
        where.push(`a."status" = $${bind.length}`);
      }
      if (plan.contractId !== undefined) {
        bind.push(plan.contractId);
        where.push(`a."contractId" = $${bind.length}::uuid`);
      }
      const filter = where.join(" AND ");
      const total = Number(
        (
          await select<{ n: string }>(
            ctx,
            `SELECT count(*)::text AS n FROM "RentAdjustment" a WHERE ${filter}`,
            bind,
          )
        )[0]?.n ?? 0,
      );
      const rows = await select<RawAdjustmentRow>(
        ctx,
        `SELECT ${ADJUSTMENT_COLUMNS} FROM ${ADJUSTMENT_FROM} WHERE ${filter}
          ORDER BY a."effectivePeriod" ASC, c."number" ASC, a."id" ASC
          LIMIT $${bind.length + 1} OFFSET $${bind.length + 2}`,
        [...bind, plan.limit, plan.offset],
      );
      return { rows: rows.map(toAdjustmentRow), total };
    },

    /** Todos los ajustes de un contrato (de cualquier estado), del mas viejo al mas nuevo. */
    async listForContract(
      ctx: TenancyContext,
      contractId: string,
    ): Promise<ContractAdjustmentRow[]> {
      const rows = await select<{
        id: string;
        effectivePeriod: string;
        status: AdjustmentStatus;
        previousAmount: string;
        newAmount: string | null;
      }>(
        ctx,
        `SELECT "id", to_char("effectivePeriod", 'YYYY-MM-DD') AS "effectivePeriod", "status",
                "previousAmount"::text AS "previousAmount", "newAmount"::text AS "newAmount"
           FROM "RentAdjustment" WHERE "tenantId" = $1 AND "contractId" = $2
          ORDER BY "effectivePeriod" ASC`,
        [tenantOf(ctx), contractId],
      );
      return rows.map((row) => ({
        id: row.id,
        effectivePeriod: row.effectivePeriod,
        status: row.status,
        previousAmount: Number(row.previousAmount),
        newAmount: row.newAmount === null ? null : Number(row.newAmount),
      }));
    },

    /** Niveles de la serie en esas fechas EXACTAS (`IndexValue` es global: lectura con la transaccion del contexto). */
    async indexPoints(
      ctx: TenancyContext,
      series: IndexSeries,
      dates: readonly string[],
    ): Promise<IndexLevelPoint[]> {
      const rows = await select<{ valueDate: string; valueE6: string }>(
        ctx,
        `SELECT to_char("valueDate", 'YYYY-MM-DD') AS "valueDate", "valueE6"::text AS "valueE6"
           FROM "IndexValue" WHERE "series" = $1 AND "valueDate" = ANY($2::date[])`,
        [series, [...dates]],
      );
      return rows.map((row) => ({ valueDate: row.valueDate, valueE6: BigInt(row.valueE6) }));
    },

    /** `true` si la cuota de ese periodo ya salio de borrador (emitida, parcial o pagada). Una anulada no cuenta. */
    async installmentIssued(
      ctx: TenancyContext,
      contractId: string,
      period: string,
    ): Promise<boolean> {
      const rows = await select<{ id: string }>(
        ctx,
        `SELECT "id" FROM "Installment"
          WHERE "tenantId" = $1 AND "contractId" = $2 AND "periodMonth" = $3::date AND "status" NOT IN ('draft', 'void')
          LIMIT 1`,
        [tenantOf(ctx), contractId, period],
      );
      return rows.length > 0;
    },

    /**
     * O-40: `true` si el contrato tiene una cuota NO anulada y NO borrador (emitida, parcial o pagada) en ese periodo o en uno
     * posterior. Revertir un ajuste de `period` la dejaria con un alquiler que ya no es el vigente.
     */
    async installmentIssuedFrom(
      ctx: TenancyContext,
      contractId: string,
      period: string,
    ): Promise<boolean> {
      const rows = await select<{ id: string }>(
        ctx,
        `SELECT "id" FROM "Installment"
          WHERE "tenantId" = $1 AND "contractId" = $2 AND "periodMonth" >= $3::date AND "status" NOT IN ('draft', 'void')
          LIMIT 1`,
        [tenantOf(ctx), contractId, period],
      );
      return rows.length > 0;
    },

    /**
     * O-40: descarta (`draft -> void`, sin asiento) los borradores del contrato de ese periodo en adelante: llevan el alquiler del
     * ajuste que se revierte y el job los regenera con el monto correcto. Devuelve los ids descartados.
     */
    async voidDraftsFrom(
      ctx: TenancyContext,
      contractId: string,
      period: string,
      at: Date,
    ): Promise<{ id: string; periodMonth: string }[]> {
      return select<{ id: string; periodMonth: string }>(
        ctx,
        `UPDATE "Installment" SET "status" = 'void', "voidedAt" = $4::timestamptz, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "contractId" = $2 AND "status" = 'draft' AND "periodMonth" >= $3::date
          RETURNING "id", to_char("periodMonth", 'YYYY-MM-DD') AS "periodMonth"`,
        [tenantOf(ctx), contractId, period, at],
      );
    },

    /** Pasa un ajuste abierto a `applied`. `null` si cambio de estado (otro cliente gano) o la base rechazo orden o cuota emitida. */
    async markApplied(
      ctx: TenancyContext,
      id: string,
      values: AppliedValues,
    ): Promise<{ ok: true } | { ok: false; rejection: GuardRejection | "state" }> {
      try {
        const count = await write(
          ctx,
          `UPDATE "RentAdjustment"
              SET "status" = 'applied', "source" = $3, "previousAmount" = $4::bigint, "newAmount" = $5::bigint,
                  "startIndexDate" = $6::date, "startIndexE6" = $7::bigint, "endIndexDate" = $8::date, "endIndexE6" = $9::bigint,
                  "note" = $10, "updatedAt" = now()
            WHERE "tenantId" = $1 AND "id" = $2 AND "status" IN ('pending_index', 'proposed')
        RETURNING "id"`,
          [
            tenantOf(ctx),
            id,
            values.source,
            values.previousAmount,
            values.newAmount,
            values.startIndexDate,
            bigintText(values.startIndexE6),
            values.endIndexDate,
            bigintText(values.endIndexE6),
            values.note,
          ],
        );
        return count === 1 ? { ok: true } : { ok: false, rejection: "state" };
      } catch (error) {
        const rejection = guardRejection(error);
        if (rejection === null) throw error;
        return { ok: false, rejection };
      }
    },

    async markSkipped(
      ctx: TenancyContext,
      id: string,
      reason: AdjustmentSkipReason,
      note: string | null,
    ): Promise<boolean> {
      return (
        (await write(
          ctx,
          `UPDATE "RentAdjustment" SET "status" = 'skipped', "skipReason" = $3, "note" = $4, "updatedAt" = now()
            WHERE "tenantId" = $1 AND "id" = $2 AND "status" IN ('pending_index', 'proposed') RETURNING "id"`,
          [tenantOf(ctx), id, reason, note],
        )) === 1
      );
    },

    async markReverted(
      ctx: TenancyContext,
      id: string,
    ): Promise<{ ok: true } | { ok: false; rejection: GuardRejection | "state" }> {
      try {
        const count = await write(
          ctx,
          `UPDATE "RentAdjustment" SET "status" = 'reverted', "updatedAt" = now()
            WHERE "tenantId" = $1 AND "id" = $2 AND "status" = 'applied' RETURNING "id"`,
          [tenantOf(ctx), id],
        );
        return count === 1 ? { ok: true } : { ok: false, rejection: "state" };
      } catch (error) {
        const rejection = guardRejection(error);
        if (rejection === null) throw error;
        return { ok: false, rejection };
      }
    },

    /** Reescribe los valores de un ajuste ABIERTO (tras revertir uno anterior: su monto previo y su ventana cambian). */
    async rebaseOpen(ctx: TenancyContext, id: string, values: RebaseValues): Promise<boolean> {
      return (
        (await write(
          ctx,
          `UPDATE "RentAdjustment"
              SET "previousAmount" = $3::bigint, "newAmount" = $4::bigint, "startIndexDate" = $5::date, "startIndexE6" = $6::bigint,
                  "endIndexDate" = $7::date, "endIndexE6" = $8::bigint, "updatedAt" = now()
            WHERE "tenantId" = $1 AND "id" = $2 AND "status" IN ('pending_index', 'proposed') RETURNING "id"`,
          [
            tenantOf(ctx),
            id,
            values.previousAmount,
            values.newAmount,
            values.startIndexDate,
            bigintText(values.startIndexE6),
            values.endIndexDate,
            bigintText(values.endIndexE6),
          ],
        )) === 1
      );
    },

    /** Alquiler vigente y ancla del contrato (INV-09: solo los cambia aplicar o revertir un ajuste). */
    async updateContractRent(
      ctx: TenancyContext,
      contractId: string,
      values: ContractRentValues,
    ): Promise<void> {
      const count = await write(
        ctx,
        `UPDATE "LeaseContract"
            SET "currentRentAmount" = $3::bigint, "currentRentFrom" = $4::date, "adjustmentAnchor" = $5::date, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = $2 RETURNING "id"`,
        [
          tenantOf(ctx),
          contractId,
          values.currentRentAmount,
          values.currentRentFrom,
          values.adjustmentAnchor,
        ],
      );
      if (count !== 1) throw new TenancyError("El contrato del ajuste desaparecio");
    },

    /** Solo el ancla (omitir un ajuste la avanza sin cambiar el alquiler, O-32). */
    async updateContractAnchor(
      ctx: TenancyContext,
      contractId: string,
      anchor: string,
    ): Promise<void> {
      await write(
        ctx,
        `UPDATE "LeaseContract" SET "adjustmentAnchor" = $3::date, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = $2 RETURNING "id"`,
        [tenantOf(ctx), contractId, anchor],
      );
    },

    /**
     * Estado del contrato ANTES de aplicar el ajuste `adjustmentId`, tal como lo dejo el `AuditLog` de la aplicacion (solo numeros y
     * fechas). `null` si no hay registro: el servicio lo reconstruye con los ajustes anteriores.
     */
    async findApplyAuditBefore(
      ctx: TenancyContext,
      adjustmentId: string,
      action: string,
    ): Promise<{ currentRentFrom: string | null; adjustmentAnchor: string } | null> {
      const rows = await select<{ before: Record<string, unknown> | null }>(
        ctx,
        `SELECT "before" FROM "AuditLog"
          WHERE "tenantId" = $1 AND "entity" = 'RentAdjustment' AND "entityId" = $2 AND "action" = $3
          ORDER BY "createdAt" DESC LIMIT 1`,
        [tenantOf(ctx), adjustmentId, action],
      );
      const before = rows[0]?.before;
      if (!before) return null;
      const anchor = before.adjustmentAnchor;
      const from = before.currentRentFrom;
      if (typeof anchor !== "string") return null;
      return { adjustmentAnchor: anchor, currentRentFrom: typeof from === "string" ? from : null };
    },

    // --- job `adjustments-prepare` ---------------------------------------------------------------------------------------

    /** Contratos ACTIVOS con indice y periodicidad, y los RESCINDIDOS (solo hasta su mes de rescision: ver `adjustmentPeriodsDue`). */
    async listIndexedContracts(ctx: TenancyContext): Promise<IndexedContractRow[]> {
      const rows = await select<
        Omit<IndexedContractRow, "currentRentAmount"> & { currentRentAmount: string }
      >(
        ctx,
        `SELECT "id", "indexType", "adjustEveryMonths", "indexLagMonths", "indexLagDays",
                to_char("adjustmentAnchor", 'YYYY-MM-DD') AS "adjustmentAnchor",
                to_char("firstInstallmentPeriod", 'YYYY-MM-DD') AS "firstInstallmentPeriod",
                to_char("endDate", 'YYYY-MM-DD') AS "endDate", to_char("terminatedOn", 'YYYY-MM-DD') AS "terminatedOn",
                "currentRentAmount"::text AS "currentRentAmount"
           FROM "LeaseContract"
          WHERE "tenantId" = $1 AND "indexType" <> 'none'
            AND ("status" = 'active' OR ("status" = 'terminated' AND "terminatedOn" IS NOT NULL))
            AND "adjustEveryMonths" IS NOT NULL AND "adjustmentAnchor" IS NOT NULL
          ORDER BY "number" ASC`,
        [tenantOf(ctx)],
      );
      return rows.map((row) => ({ ...row, currentRentAmount: Number(row.currentRentAmount) }));
    },

    /** Crea el ajuste; `false` si ese contrato y periodo ya tenian uno (concurrencia o corrida repetida: idempotente). */
    async insertIfAbsent(ctx: TenancyContext, input: NewAdjustment): Promise<boolean> {
      return (
        (await write(
          ctx,
          `INSERT INTO "RentAdjustment"
             ("tenantId", "contractId", "effectivePeriod", "status", "source", "previousAmount", "newAmount",
              "startIndexDate", "startIndexE6", "endIndexDate", "endIndexE6")
           VALUES ($1, $2, $3::date, $4, 'index', $5::bigint, $6::bigint, $7::date, $8::bigint, $9::date, $10::bigint)
           ON CONFLICT ("contractId", "effectivePeriod") DO NOTHING RETURNING "id"`,
          [
            tenantOf(ctx),
            input.contractId,
            input.effectivePeriod,
            input.status,
            input.previousAmount,
            input.newAmount,
            input.startIndexDate,
            bigintText(input.startIndexE6),
            input.endIndexDate,
            bigintText(input.endIndexE6),
          ],
        )) === 1
      );
    },

    /** `pending_index` -> `proposed` con los valores de la ventana ya completa. `false` si otro cliente lo resolvio antes. */
    async promoteToProposed(
      ctx: TenancyContext,
      id: string,
      values: Required<Pick<RebaseValues, "newAmount" | "startIndexE6" | "endIndexE6">> &
        Pick<RebaseValues, "startIndexDate" | "endIndexDate">,
    ): Promise<boolean> {
      return (
        (await write(
          ctx,
          `UPDATE "RentAdjustment"
              SET "status" = 'proposed', "newAmount" = $3::bigint, "startIndexDate" = $4::date, "startIndexE6" = $5::bigint,
                  "endIndexDate" = $6::date, "endIndexE6" = $7::bigint, "updatedAt" = now()
            WHERE "tenantId" = $1 AND "id" = $2 AND "status" = 'pending_index' RETURNING "id"`,
          [
            tenantOf(ctx),
            id,
            values.newAmount,
            values.startIndexDate,
            bigintText(values.startIndexE6),
            values.endIndexDate,
            bigintText(values.endIndexE6),
          ],
        )) === 1
      );
    },

    /**
     * Punto de guardado dentro de la transaccion del tenant: un contrato que falla se deshace solo (`rollbackTo`) y el resto del
     * tenant sigue en la misma transaccion. El nombre es fijo (no viene de ningun dato).
     */
    async savepoint(ctx: TenancyContext): Promise<void> {
      await sequelize.query(`SAVEPOINT adjustments_contract`, { transaction: ctx.transaction });
    },
    async rollbackTo(ctx: TenancyContext): Promise<void> {
      await sequelize.query(`ROLLBACK TO SAVEPOINT adjustments_contract`, {
        transaction: ctx.transaction,
      });
    },
    async release(ctx: TenancyContext): Promise<void> {
      await sequelize.query(`RELEASE SAVEPOINT adjustments_contract`, {
        transaction: ctx.transaction,
      });
    },

    /** Marca el dia local del ultimo recorrido del job (`ManagementSettings.adjustmentsLastRunOn`). */
    async markRunOn(ctx: TenancyContext, day: string): Promise<void> {
      await write(
        ctx,
        `UPDATE "ManagementSettings" SET "adjustmentsLastRunOn" = $2::date, "updatedAt" = now()
          WHERE "tenantId" = $1 RETURNING "tenantId" AS "id"`,
        [tenantOf(ctx), day],
      );
    },
  };
}

export type RentAdjustmentsRepository = ReturnType<typeof createRentAdjustmentsRepository>;
