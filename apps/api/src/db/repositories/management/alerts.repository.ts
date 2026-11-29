import {
  ALERT_SEVERITIES,
  ALERT_SEVERITY_RANK,
  type AlertSeverity,
  type AlertStatus,
  type AlertType,
  type InstallmentReviewReason,
  type ManagementCurrency,
} from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Acceso SQL de las alertas de gestion (D47, GM3-06; modelo-datos §8.3.8, L21). SQL crudo permitido solo aca. Todo corre en la
 * transaccion del contexto que recibe (la del request o la del job de UN tenant: este repositorio NUNCA abre ni cierra una) y lleva
 * `tenantId = $1` explicito con el del contexto, ademas de RLS. Nada del usuario se interpola: los valores viajan como parametros.
 * Las alertas NO guardan datos personales: `data` solo lleva numeros, fechas y codigos cerrados (lo valida el llamador con el schema
 * de `packages/shared` y la base con un CHECK). Los nombres que ve el panel salen de un JOIN al leer, nunca de la alerta.
 */

/**
 * Tipos que calcula el job `management-alerts`: los de GM3-06, la mora (GM4-07) y, desde GM6-06, propietarios sin liquidar y
 * cobertura de terceros (`coverage_deficit` tambien la levantan la reversa de un cobro y el reconocimiento de un gasto).
 */
export const MANAGED_ALERT_TYPES = [
  "adjustment_pending_index",
  "adjustment_proposed",
  "contract_ending",
  "installment_draft",
  // --- GM4-07 ---
  "overdue",
  // --- fin GM4-07 ---
  // --- GM6-06 ---
  "owner_unsettled",
  "coverage_deficit",
  // --- fin GM6-06 ---
] as const satisfies readonly AlertType[];

/** Alerta con la persona y el contrato resueltos al leer (la API del panel). */
export interface AlertRow {
  id: string;
  type: AlertType;
  severity: AlertSeverity;
  status: AlertStatus;
  contractId: string | null;
  contractNumber: number | null;
  personId: string | null;
  personName: string | null;
  installmentId: string | null;
  data: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export interface AlertListPlan {
  status?: AlertStatus | undefined;
  type?: AlertType | undefined;
  severity?: AlertSeverity | undefined;
  order: "asc" | "desc";
  limit: number;
  offset: number;
}

/** Alerta administrada por el job, tal como esta en la base (sin joins). */
export interface ManagedAlertRow {
  id: string;
  dedupeKey: string;
  type: AlertType;
  severity: AlertSeverity;
  status: AlertStatus;
  data: Record<string, unknown>;
  createdAt: Date;
}

export interface NewAlert {
  type: AlertType;
  severity: AlertSeverity;
  dedupeKey: string;
  contractId: string | null;
  personId: string | null;
  installmentId: string | null;
  data: Record<string, unknown>;
}

export interface AlertChange {
  status: AlertStatus;
  severity: AlertSeverity;
  data: Record<string, unknown>;
}

/** Ajuste sin resolver de un contrato activo (candidato a alerta). */
export interface OpenAdjustmentRow {
  id: string;
  contractId: string;
  lesseeId: string;
  effectivePeriod: string;
  status: "pending_index" | "proposed";
}

/** Contrato activo que termina dentro de la ventana de aviso. */
export interface EndingContractRow {
  id: string;
  lesseeId: string;
  endDate: string;
}

/** Cuota en borrador con motivo de revision (candidata a alerta). */
export interface DraftInstallmentRow {
  id: string;
  contractId: string;
  lesseeId: string;
  periodMonth: string;
  reviewReason: InstallmentReviewReason;
}

// --- GM4-07 ---
/** Cuota emitida o parcial, vencida y con saldo de capital impago (candidata a alerta de mora, L21-02). Solo IDs, fechas y numeros. */
export interface OverdueInstallmentRow {
  id: string;
  contractId: string;
  lesseeId: string;
  /** `YYYY-MM-DD`. */
  dueDate: string;
  /** Saldo de capital impago (`totalAmount - paidAmount`), en la unidad minima de la moneda del contrato. */
  unpaidAmount: number;
  currency: ManagementCurrency;
}
// --- fin GM4-07 ---

type RawAlertRow = Omit<AlertRow, "contractNumber"> & { contractNumber: number | null };

const ALERT_COLUMNS = `a."id", a."type", a."severity", a."status", a."contractId", c."number" AS "contractNumber",
  a."personId", p."name" AS "personName", a."installmentId", a."data", a."createdAt", a."updatedAt"`;

const ALERT_FROM = `"Alert" a
  LEFT JOIN "LeaseContract" c ON c."id" = a."contractId" AND c."tenantId" = a."tenantId"
  LEFT JOIN "Person" p ON p."id" = a."personId" AND p."tenantId" = a."tenantId"`;

/** Rango de severidad en SQL, generado desde `ALERT_SEVERITY_RANK` (una sola definicion con el de `packages/shared`). */
const SEVERITY_RANK_SQL = `(CASE a."severity" ${ALERT_SEVERITIES.map(
  (severity) => `WHEN '${severity}' THEN ${String(ALERT_SEVERITY_RANK[severity])}`,
).join(" ")} END)`;

/** Tenant del contexto: este repositorio solo trabaja con el contexto de un tenant (jamas `system` ni `superadmin`). */
function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("Las alertas solo se usan desde el contexto de un tenant");
  }
  return ctx.tenantId;
}

export function createAlertsRepository(sequelize: Sequelize) {
  async function select<T extends object>(
    ctx: TenancyContext,
    sql: string,
    bind: unknown[],
  ): Promise<T[]> {
    return sequelize.query<T>(sql, { bind, transaction: ctx.transaction, type: QueryTypes.SELECT });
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

    // -------------------------------------------------------------------------------------------------------------
    // API del panel
    // -------------------------------------------------------------------------------------------------------------

    async list(
      ctx: TenancyContext,
      plan: AlertListPlan,
    ): Promise<{ rows: AlertRow[]; total: number }> {
      const bind: unknown[] = [tenantOf(ctx)];
      const where = [`a."tenantId" = $1`];
      for (const [column, value] of [
        ["status", plan.status],
        ["type", plan.type],
        ["severity", plan.severity],
      ] as const) {
        if (value !== undefined) {
          bind.push(value);
          where.push(`a."${column}" = $${bind.length}`);
        }
      }
      const filter = where.join(" AND ");
      const total = Number(
        (
          await select<{ n: string }>(
            ctx,
            `SELECT count(*)::text AS n FROM "Alert" a WHERE ${filter}`,
            bind,
          )
        )[0]?.n ?? 0,
      );
      const direction = plan.order === "asc" ? "ASC" : "DESC";
      const rows = await select<RawAlertRow>(
        ctx,
        `SELECT ${ALERT_COLUMNS} FROM ${ALERT_FROM} WHERE ${filter}
          ORDER BY ${SEVERITY_RANK_SQL} DESC, a."createdAt" ${direction}, a."id" ASC
          LIMIT $${bind.length + 1} OFFSET $${bind.length + 2}`,
        [...bind, plan.limit, plan.offset],
      );
      return { rows, total };
    },

    /** Alertas ABIERTAS agrupadas por tipo y severidad (el resumen del panel y el aviso del dashboard). */
    async openCounts(
      ctx: TenancyContext,
    ): Promise<{ type: AlertType; severity: AlertSeverity; count: number }[]> {
      const rows = await select<{ type: AlertType; severity: AlertSeverity; n: string }>(
        ctx,
        `SELECT "type", "severity", count(*)::text AS n FROM "Alert"
          WHERE "tenantId" = $1 AND "status" = 'open' GROUP BY "type", "severity"`,
        [tenantOf(ctx)],
      );
      return rows.map((row) => ({ type: row.type, severity: row.severity, count: Number(row.n) }));
    },

    async find(
      ctx: TenancyContext,
      id: string,
      options: { lock?: boolean } = {},
    ): Promise<AlertRow | null> {
      const rows = await select<RawAlertRow>(
        ctx,
        `SELECT ${ALERT_COLUMNS} FROM ${ALERT_FROM} WHERE a."tenantId" = $1 AND a."id" = $2${
          options.lock ? ` FOR UPDATE OF a` : ""
        }`,
        [tenantOf(ctx), id],
      );
      return rows[0] ?? null;
    },

    /** `open -> dismissed`. `false` si ya no estaba abierta (otro pedido gano la carrera). Conserva la severidad del descarte. */
    async dismiss(ctx: TenancyContext, id: string, now: Date): Promise<boolean> {
      const rows = await select<{ id: string }>(
        ctx,
        `UPDATE "Alert" SET "status" = 'dismissed', "updatedAt" = $3
          WHERE "tenantId" = $1 AND "id" = $2 AND "status" = 'open' RETURNING "id"`,
        [tenantOf(ctx), id, now],
      );
      return rows.length > 0;
    },

    // -------------------------------------------------------------------------------------------------------------
    // Job `management-alerts` (L21): lo que existe y las condiciones que hoy se cumplen
    // -------------------------------------------------------------------------------------------------------------

    /** Todas las alertas de los tipos que calcula este job, de cualquier estado (para decidir alta, cambio o resolucion). */
    async listManaged(ctx: TenancyContext): Promise<ManagedAlertRow[]> {
      return select<ManagedAlertRow>(
        ctx,
        `SELECT "id", "dedupeKey", "type", "severity", "status", "data", "createdAt" FROM "Alert"
          WHERE "tenantId" = $1 AND "type" = ANY($2::text[])`,
        [tenantOf(ctx), [...MANAGED_ALERT_TYPES]],
      );
    },

    /** Ajustes `pending_index` o `proposed` de contratos ACTIVOS (un contrato rescindido o vencido ya no bloquea ninguna cuota). */
    async listOpenAdjustments(ctx: TenancyContext): Promise<OpenAdjustmentRow[]> {
      return select<OpenAdjustmentRow>(
        ctx,
        `SELECT a."id", a."contractId", c."lesseeId", to_char(a."effectivePeriod", 'YYYY-MM-DD') AS "effectivePeriod", a."status"
           FROM "RentAdjustment" a
           JOIN "LeaseContract" c ON c."id" = a."contractId" AND c."tenantId" = a."tenantId"
          WHERE a."tenantId" = $1 AND a."status" IN ('pending_index', 'proposed') AND c."status" = 'active'
          ORDER BY a."effectivePeriod" ASC, a."id" ASC`,
        [tenantOf(ctx)],
      );
    },

    /** Contratos activos cuyo `endDate` cae entre `today` y `today + withinDays` (ambos incluidos). */
    async listEndingContracts(
      ctx: TenancyContext,
      today: string,
      withinDays: number,
    ): Promise<EndingContractRow[]> {
      return select<EndingContractRow>(
        ctx,
        `SELECT "id", "lesseeId", to_char("endDate", 'YYYY-MM-DD') AS "endDate" FROM "LeaseContract"
          WHERE "tenantId" = $1 AND "status" = 'active'
            AND "endDate" >= $2::date AND "endDate" <= ($2::date + $3::int)
          ORDER BY "endDate" ASC, "id" ASC`,
        [tenantOf(ctx), today, withinDays],
      );
    },

    /**
     * Cuotas en borrador con un motivo de revision, del periodo (mes) indicado o de CUALQUIER mes anterior (O-39): una cuota
     * atrasada sin emitir sigue pidiendo atencion. Las de meses futuros no se listan (todavia no les toca).
     */
    async listDraftInstallments(
      ctx: TenancyContext,
      currentPeriodMonth: string,
    ): Promise<DraftInstallmentRow[]> {
      return select<DraftInstallmentRow>(
        ctx,
        `SELECT i."id", i."contractId", c."lesseeId", to_char(i."periodMonth", 'YYYY-MM-DD') AS "periodMonth", i."reviewReason"
           FROM "Installment" i
           JOIN "LeaseContract" c ON c."id" = i."contractId" AND c."tenantId" = i."tenantId"
          WHERE i."tenantId" = $1 AND i."status" = 'draft' AND i."periodMonth" <= $2::date AND i."reviewReason" IS NOT NULL
          ORDER BY i."periodMonth" ASC, i."id" ASC`,
        [tenantOf(ctx), currentPeriodMonth],
      );
    },

    // --- GM4-07 ---
    /**
     * Cuotas `issued` o `partial` cuyo vencimiento es anterior a `today` (el dia local del tenant) y con capital impago (L21-02). No
     * mira el estado del contrato: una deuda de un contrato rescindido o vencido sigue siendo mora. Una cuota pagada o anulada
     * (`void`) no entra, y por eso su alerta abierta pasa sola a `resolved`.
     */
    async listOverdueInstallments(
      ctx: TenancyContext,
      today: string,
    ): Promise<OverdueInstallmentRow[]> {
      const rows = await select<
        Omit<OverdueInstallmentRow, "unpaidAmount"> & { unpaidAmount: string }
      >(
        ctx,
        `SELECT i."id", i."contractId", c."lesseeId", to_char(i."dueDate", 'YYYY-MM-DD') AS "dueDate",
                (i."totalAmount" - i."paidAmount")::text AS "unpaidAmount", c."currency"
           FROM "Installment" i
           JOIN "LeaseContract" c ON c."id" = i."contractId" AND c."tenantId" = i."tenantId"
          WHERE i."tenantId" = $1 AND i."status" IN ('issued', 'partial') AND i."dueDate" < $2::date
            AND i."totalAmount" > i."paidAmount"
          ORDER BY i."dueDate" ASC, i."id" ASC`,
        [tenantOf(ctx), today],
      );
      return rows.map((row) => ({ ...row, unpaidAmount: Number(row.unpaidAmount) }));
    },
    // --- fin GM4-07 ---

    // -------------------------------------------------------------------------------------------------------------
    // Escrituras del job
    // -------------------------------------------------------------------------------------------------------------

    /** Alta idempotente: `UNIQUE (tenantId, dedupeKey)` + `ON CONFLICT DO NOTHING`. `true` si la creo. */
    async insert(ctx: TenancyContext, alert: NewAlert, now: Date): Promise<boolean> {
      const rows = await select<{ id: string }>(
        ctx,
        `INSERT INTO "Alert"
           ("tenantId", "type", "severity", "status", "contractId", "personId", "installmentId", "dedupeKey", "data",
            "createdAt", "updatedAt")
         VALUES ($1, $2, $3, 'open', $4, $5, $6, $7, $8::jsonb, $9, $9)
         ON CONFLICT ("tenantId", "dedupeKey") DO NOTHING RETURNING "id"`,
        [
          tenantOf(ctx),
          alert.type,
          alert.severity,
          alert.contractId,
          alert.personId,
          alert.installmentId,
          alert.dedupeKey,
          JSON.stringify(alert.data),
          now,
        ],
      );
      return rows.length > 0;
    },

    /**
     * Cambia estado, severidad y datos de una alerta. La base (disparador `alert_guard`) rechaza reabrir una descartada si la
     * severidad no sube, ademas de la regla del llamador.
     */
    async change(
      ctx: TenancyContext,
      id: string,
      change: AlertChange,
      now: Date,
    ): Promise<boolean> {
      const rows = await select<{ id: string }>(
        ctx,
        `UPDATE "Alert" SET "status" = $3, "severity" = $4, "data" = $5::jsonb, "updatedAt" = $6
          WHERE "tenantId" = $1 AND "id" = $2 RETURNING "id"`,
        [tenantOf(ctx), id, change.status, change.severity, JSON.stringify(change.data), now],
      );
      return rows.length > 0;
    },

    /** `open -> resolved` de las alertas cuya condicion ya no se cumple. Devuelve cuantas cambiaron. */
    async resolve(ctx: TenancyContext, ids: readonly string[], now: Date): Promise<number> {
      if (ids.length === 0) return 0;
      const rows = await select<{ id: string }>(
        ctx,
        `UPDATE "Alert" SET "status" = 'resolved', "updatedAt" = $3
          WHERE "tenantId" = $1 AND "id" = ANY($2::uuid[]) AND "status" = 'open' RETURNING "id"`,
        [tenantOf(ctx), [...ids], now],
      );
      return rows.length;
    },

    /** Alertas abiertas y criticas del tenant (de todos los tipos: tambien las de mora y propietarios de GM4). */
    async countOpenCritical(ctx: TenancyContext): Promise<number> {
      const rows = await select<{ n: string }>(
        ctx,
        `SELECT count(*)::text AS n FROM "Alert" WHERE "tenantId" = $1 AND "status" = 'open' AND "severity" = 'critical'`,
        [tenantOf(ctx)],
      );
      return Number(rows[0]?.n ?? 0);
    },

    /** Marca el dia local como hecho (`ManagementSettings.alertsLastRunOn`), en la misma transaccion que las alertas. */
    async markRunOn(ctx: TenancyContext, day: string, now: Date): Promise<void> {
      await select(
        ctx,
        `UPDATE "ManagementSettings" SET "alertsLastRunOn" = $2::date, "updatedAt" = $3
          WHERE "tenantId" = $1 RETURNING "tenantId" AS "id"`,
        [tenantOf(ctx), day, now],
      );
    },
  };
}

export type AlertsRepository = ReturnType<typeof createAlertsRepository>;
