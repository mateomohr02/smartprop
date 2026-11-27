import { ManagementSettingsDtoSchema, type ManagementSettingsDto } from "@smartprop/shared";
import type { ManagementSettingsRow } from "../../db/repositories/management/management-settings.repository.js";

/** Lista blanca: sin `tenantId` ni marcas de la tabla. Parsea con el schema del contrato (si la fila no lo cumple, falla). */
export function toManagementSettingsDto(row: ManagementSettingsRow): ManagementSettingsDto {
  return ManagementSettingsDtoSchema.parse({
    receiptPointOfSale: row.receiptPointOfSale,
    agentsCanCollect: row.agentsCanCollect,
    unsettledOwnerAlertDays: row.unsettledOwnerAlertDays,
    contractEndAlertDays: row.contractEndAlertDays,
    adjustmentLeadDays: row.adjustmentLeadDays,
    alertDigestEnabled: row.alertDigestEnabled,
    alertsLastRunOn: row.alertsLastRunOn,
    adjustmentsLastRunOn: row.adjustmentsLastRunOn,
  });
}
