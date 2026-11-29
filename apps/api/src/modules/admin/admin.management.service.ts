import {
  buildAdminTenantFeaturesDto,
  ManagementStatsDtoSchema,
  type ManagementStatsDto,
} from "@smartprop/shared";
import { ManagementStatsModel } from "../../db/models/management-stats.model.js";
import { TenantModel } from "../../db/models/tenant.model.js";
import type { AdminBillingSource } from "../../db/repositories/admin-billing.repository.js";
import { notFound } from "../../shared/http/errors.js";
import { MANAGEMENT_FEATURE } from "../management/management.registry.js";

export interface AdminManagementServiceDeps {
  billing: AdminBillingSource;
}

/**
 * Tarjeta «Gestion» del backoffice (B4; D47.5, SEC-19): si la feature `management` esta activa para la inmobiliaria y sus CONTEOS.
 * Corre en la transaccion `superadmin` del request. `ManagementStats` es la UNICA tabla de gestion con politica `superadmin_read`; el
 * guard del ORM la deja leer con el `tenantId` pedido. Nunca toca `Person`, `Lead`, `Contact`, el libro ni documentos: la respuesta es
 * un `strictObject` (una clave de mas hace fallar la lectura en vez de filtrarse). El `:id` inexistente es 404.
 */
export function createAdminManagementService({ billing }: AdminManagementServiceDeps) {
  return {
    async get(tenantId: string): Promise<ManagementStatsDto> {
      const tenant = await TenantModel.findOne({ where: { id: tenantId }, attributes: ["id"] });
      if (!tenant) throw notFound();
      const subscription = await billing.findSubscription(tenantId);
      const overrides = await billing.listFeatureOverrides(tenantId);
      const featureEnabled = buildAdminTenantFeaturesDto(
        subscription?.featuresSnapshot ?? null,
        overrides,
      ).effective.some((feature) => feature === MANAGEMENT_FEATURE);
      const row = await ManagementStatsModel.findOne({
        where: { tenantId },
        attributes: [
          "tenantId",
          "peopleCount",
          "managedPropertiesCount",
          "activeContractsCount",
          "documentsCount",
          "ledgerTransactionsCount",
          "lastLedgerActivityAt",
          "refreshedAt",
        ],
      });
      return ManagementStatsDtoSchema.parse({
        featureEnabled,
        stats: row
          ? {
              peopleCount: row.peopleCount,
              managedPropertiesCount: row.managedPropertiesCount,
              activeContractsCount: row.activeContractsCount,
              documentsCount: row.documentsCount,
              ledgerTransactionsCount: row.ledgerTransactionsCount,
              lastLedgerActivityAt: row.lastLedgerActivityAt
                ? row.lastLedgerActivityAt.toISOString()
                : null,
              refreshedAt: row.refreshedAt.toISOString(),
            }
          : null,
      });
    },
  };
}
