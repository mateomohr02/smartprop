import {
  MANAGEMENT_SEQUENCE_MAX_VALUE,
  MANAGEMENT_SETTINGS_DEFAULTS,
  type ManagementSequenceName,
  type ManagementSettingsUpdate,
} from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { ManagementSettingsModel } from "../../models/management-settings.model.js";
import {
  requireContext,
  TenancyError,
  type TenancyContext,
} from "../../../shared/tenancy/index.js";

/** Fila de `ManagementSettings` (sin `tenantId` ni marcas de tiempo propias de la tabla). */
export interface ManagementSettingsRow {
  tenantId: string;
  receiptPointOfSale: number;
  agentsCanCollect: boolean;
  unsettledOwnerAlertDays: number;
  contractEndAlertDays: number;
  adjustmentLeadDays: number;
  alertDigestEnabled: boolean;
  alertsLastRunOn: string | null;
  adjustmentsLastRunOn: string | null;
}

export class ManagementSequenceOverflowError extends Error {
  constructor(name: string) {
    super(`La numeracion ${name} llego al maximo (${String(MANAGEMENT_SEQUENCE_MAX_VALUE)})`);
    this.name = "ManagementSequenceOverflowError";
  }
}

export interface ManagementSettingsRepository {
  /**
   * Los ajustes del tenant del contexto. Si todavia no hay fila la crea con los valores por defecto
   * (`INSERT ... ON CONFLICT DO NOTHING`: dos requests simultaneos no chocan) y la devuelve.
   */
  getOrCreate(): Promise<ManagementSettingsRow>;
  /** Aplica los campos presentes; crea la fila antes si hace falta. Devuelve la fila resultante. */
  update(changes: ManagementSettingsUpdate): Promise<{
    before: ManagementSettingsRow;
    after: ManagementSettingsRow;
  }>;
  /**
   * Siguiente numero de la numeracion `name` del tenant de `ctx`, dentro de la transaccion de `ctx`. Un solo
   * `INSERT ... ON CONFLICT DO UPDATE ... RETURNING`: el bloqueo de la fila serializa a los concurrentes y, si la transaccion
   * se revierte, el numero no se consume (sin saltos). Arranca en 1.
   */
  nextNumber(ctx: TenancyContext, name: ManagementSequenceName): Promise<number>;
}

function toRow(model: ManagementSettingsModel): ManagementSettingsRow {
  return {
    tenantId: model.tenantId,
    receiptPointOfSale: model.receiptPointOfSale,
    agentsCanCollect: model.agentsCanCollect,
    unsettledOwnerAlertDays: model.unsettledOwnerAlertDays,
    contractEndAlertDays: model.contractEndAlertDays,
    adjustmentLeadDays: model.adjustmentLeadDays,
    alertDigestEnabled: model.alertDigestEnabled,
    alertsLastRunOn: model.alertsLastRunOn,
    adjustmentsLastRunOn: model.adjustmentsLastRunOn,
  };
}

/** Acceso a `ManagementSettings` y `ManagementSequence`. Todo en la transaccion del contexto; el tenant sale SOLO del contexto. */
export function createManagementSettingsRepository(
  sequelize: Sequelize,
): ManagementSettingsRepository {
  async function getOrCreateIn(ctx: TenancyContext): Promise<ManagementSettingsModel> {
    const tenantId = requireTenantOf(ctx);
    const existing = await ManagementSettingsModel.findOne({
      where: { tenantId },
      transaction: ctx.transaction,
    });
    if (existing) return existing;
    await ManagementSettingsModel.bulkCreate([{ tenantId, ...MANAGEMENT_SETTINGS_DEFAULTS }], {
      ignoreDuplicates: true,
      returning: false,
      transaction: ctx.transaction,
    });
    const created = await ManagementSettingsModel.findOne({
      where: { tenantId },
      transaction: ctx.transaction,
    });
    if (!created) throw new TenancyError("No se pudo crear los ajustes de gestion del tenant");
    return created;
  }

  return {
    async getOrCreate() {
      return toRow(await getOrCreateIn(requireContext()));
    },

    async update(changes) {
      const ctx = requireContext();
      const current = await getOrCreateIn(ctx);
      const before = toRow(current);
      const values = Object.fromEntries(
        Object.entries(changes).filter(([, value]) => value !== undefined),
      );
      await ManagementSettingsModel.update(values, {
        where: { tenantId: before.tenantId },
        transaction: ctx.transaction,
      });
      const after = await ManagementSettingsModel.findOne({
        where: { tenantId: before.tenantId },
        transaction: ctx.transaction,
      });
      if (!after) throw new TenancyError("Los ajustes de gestion desaparecieron");
      return { before, after: toRow(after) };
    },

    async nextNumber(ctx, name) {
      const tenantId = requireTenantOf(ctx);
      try {
        const rows = await sequelize.query<{ lastValue: number }>(
          `INSERT INTO "ManagementSequence" ("tenantId", "name", "lastValue", "createdAt", "updatedAt")
           VALUES ($1::uuid, $2::text, 1, now(), now())
           ON CONFLICT ("tenantId", "name")
           DO UPDATE SET "lastValue" = "ManagementSequence"."lastValue" + 1, "updatedAt" = now()
           RETURNING "lastValue"`,
          { bind: [tenantId, name], type: QueryTypes.SELECT, transaction: ctx.transaction },
        );
        const value = rows[0]?.lastValue;
        if (value === undefined) throw new TenancyError("La numeracion no devolvio un valor");
        return value;
      } catch (error) {
        // La numeracion se agoto (llego al maximo del `integer`). Dentro de una transaccion de Postgres esto la aborta.
        if (isOverflow(error)) throw new ManagementSequenceOverflowError(name);
        throw error;
      }
    },
  };
}

function requireTenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("La gestion solo opera en un contexto de tenant");
  }
  return ctx.tenantId;
}

function isOverflow(error: unknown): boolean {
  const original = (error as { original?: { code?: string } } | null)?.original;
  // 22003: el `integer` se desborda al sumar; 23514: el CHECK de `lastValue`.
  return original?.code === "22003" || original?.code === "23514";
}
