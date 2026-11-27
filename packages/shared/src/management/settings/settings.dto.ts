import { z } from "zod";
import { LocalDaySchema } from "../common/local-day.js";

/**
 * `GET`/`PUT /settings`. Lista blanca: sin `tenantId`. Las marcas de última corrida de los jobs diarios
 * (`management-alerts` y `adjustments-prepare`) son de solo lectura y `null` mientras no hayan corrido.
 */
export const ManagementSettingsDtoSchema = z.object({
  receiptPointOfSale: z.number().int().min(1).max(9999),
  agentsCanCollect: z.boolean(),
  unsettledOwnerAlertDays: z.number().int().min(1).max(365),
  contractEndAlertDays: z.number().int().min(1).max(365),
  adjustmentLeadDays: z.number().int().min(1).max(90),
  alertDigestEnabled: z.boolean(),
  alertsLastRunOn: LocalDaySchema.nullable(),
  adjustmentsLastRunOn: LocalDaySchema.nullable(),
});
export type ManagementSettingsDto = z.infer<typeof ManagementSettingsDtoSchema>;
