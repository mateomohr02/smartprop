import { z } from "zod";
import {
  ALERT_SEVERITIES,
  ALERT_TYPES,
  AlertSeveritySchema,
  AlertStatusSchema,
} from "../../enums/management/alert.enums.js";
import { paginatedSchema } from "../../inventory/paginated.dto.js";
import { PersonRefDtoSchema } from "../people/people.dto.js";
import {
  AdjustmentPendingIndexAlertDataSchema,
  AdjustmentProposedAlertDataSchema,
  ContractEndingAlertDataSchema,
  CoverageDeficitAlertDataSchema,
  InstallmentDraftAlertDataSchema,
  OverdueAlertDataSchema,
  OwnerUnsettledAlertDataSchema,
} from "./alert-data.js";

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/**
 * DTO de una alerta (`GET /alerts`, `POST /alerts/:id/dismiss`). Lista blanca: sin `tenantId` ni `dedupeKey`. El
 * `data` es el de su tipo (solo números, fechas y códigos); el contrato y la persona se resuelven al leer, uniendo
 * `LeaseContract` y `Person` bajo RLS.
 */
const alertBase = {
  id: z.uuid(),
  severity: AlertSeveritySchema,
  status: AlertStatusSchema,
  contract: z.object({ id: z.uuid(), number: z.number().int().min(1) }).nullable(),
  person: PersonRefDtoSchema.nullable(),
  installmentId: z.uuid().nullable(),
  createdAt: UtcInstantSchema,
  updatedAt: UtcInstantSchema,
};

export const AlertDtoSchema = z.discriminatedUnion("type", [
  z.object({ ...alertBase, type: z.literal("overdue"), data: OverdueAlertDataSchema }),
  z.object({
    ...alertBase,
    type: z.literal("adjustment_pending_index"),
    data: AdjustmentPendingIndexAlertDataSchema,
  }),
  z.object({
    ...alertBase,
    type: z.literal("adjustment_proposed"),
    data: AdjustmentProposedAlertDataSchema,
  }),
  z.object({
    ...alertBase,
    type: z.literal("contract_ending"),
    data: ContractEndingAlertDataSchema,
  }),
  z.object({
    ...alertBase,
    type: z.literal("owner_unsettled"),
    data: OwnerUnsettledAlertDataSchema,
  }),
  z.object({
    ...alertBase,
    type: z.literal("installment_draft"),
    data: InstallmentDraftAlertDataSchema,
  }),
  z.object({
    ...alertBase,
    type: z.literal("coverage_deficit"),
    data: CoverageDeficitAlertDataSchema,
  }),
]);
export type AlertDto = z.infer<typeof AlertDtoSchema>;

export const AlertListDtoSchema = paginatedSchema(AlertDtoSchema);
export type AlertListDto = z.infer<typeof AlertListDtoSchema>;

const count = z.number().int().min(0);

/** `GET /alerts/summary`: alertas **abiertas** por severidad y por tipo. */
export const AlertSummaryDtoSchema = z.object({
  total: count,
  bySeverity: z.object(
    Object.fromEntries(ALERT_SEVERITIES.map((s) => [s, count])) as Record<
      (typeof ALERT_SEVERITIES)[number],
      typeof count
    >,
  ),
  byType: z.object(
    Object.fromEntries(ALERT_TYPES.map((t) => [t, count])) as Record<
      (typeof ALERT_TYPES)[number],
      typeof count
    >,
  ),
});
export type AlertSummaryDto = z.infer<typeof AlertSummaryDtoSchema>;
