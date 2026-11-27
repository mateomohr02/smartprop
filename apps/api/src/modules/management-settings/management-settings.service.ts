import {
  ManagementSequenceNameSchema,
  type ManagementSequenceName,
  type ManagementSettingsDto,
  type ManagementSettingsUpdate,
} from "@smartprop/shared";
import type { Sequelize } from "sequelize";
import {
  createManagementSettingsRepository,
  type ManagementSettingsRepository,
} from "../../db/repositories/management/management-settings.repository.js";
import { requireContext, type TenancyContext } from "../../shared/tenancy/index.js";
import { MANAGEMENT_AUDIT_ACTIONS, writeManagementAudit } from "../management/management.audit.js";
import { toManagementSettingsDto } from "./management-settings.mapper.js";

export interface ManagementSettingsService {
  get(): Promise<ManagementSettingsDto>;
  /** `userId`: usuario de la sesion (para la auditoria). Solo `owner` llega aca (lo exige la ruta). */
  update(userId: string, changes: ManagementSettingsUpdate): Promise<ManagementSettingsDto>;
}

/** Numeracion sin saltos (`R 0001-00000123`): la usan recibos, liquidaciones y contratos. */
export interface ManagementNumbering {
  /**
   * Siguiente numero de `name` para el tenant de `ctx`, en la transaccion de `ctx` (de un request o de un job). Llamar dentro
   * de la MISMA transaccion que guarda el documento numerado: si se revierte, el numero no se consume.
   */
  nextNumber(ctx: TenancyContext, name: ManagementSequenceName): Promise<number>;
}

export function createManagementSettingsService(deps: {
  repository: ManagementSettingsRepository;
}): ManagementSettingsService {
  const { repository } = deps;
  return {
    async get() {
      return toManagementSettingsDto(await repository.getOrCreate());
    },

    async update(userId, changes) {
      const { before, after } = await repository.update(changes);
      // Solo los campos que cambiaron de valor, con su valor anterior y el nuevo: banderas y numeros, sin datos personales.
      const changed = (Object.keys(changes) as (keyof ManagementSettingsUpdate)[]).filter(
        (key) => changes[key] !== undefined && before[key] !== after[key],
      );
      if (changed.length > 0) {
        await writeManagementAudit({
          action: MANAGEMENT_AUDIT_ACTIONS.settingsUpdated,
          userId,
          entity: "ManagementSettings",
          entityId: requireContext().tenantId ?? after.tenantId,
          before: Object.fromEntries(changed.map((key) => [key, before[key]])),
          after: Object.fromEntries(changed.map((key) => [key, after[key]])),
        });
      }
      return toManagementSettingsDto(after);
    },
  };
}

export function createManagementNumbering(sequelize: Sequelize): ManagementNumbering {
  const repository = createManagementSettingsRepository(sequelize);
  return {
    nextNumber(ctx, name) {
      return repository.nextNumber(ctx, ManagementSequenceNameSchema.parse(name));
    },
  };
}
