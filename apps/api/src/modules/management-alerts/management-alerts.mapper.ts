import {
  ALERT_SEVERITIES,
  ALERT_TYPES,
  AlertDtoSchema,
  AlertSummaryDtoSchema,
  type AlertDto,
  type AlertSeverity,
  type AlertSummaryDto,
  type AlertType,
  type Paginated,
} from "@smartprop/shared";
import type { AlertRow } from "../../db/repositories/management/alerts.repository.js";

/**
 * Filas -> DTOs de `packages/shared`. Lista blanca: ni `tenantId` ni `dedupeKey`. El nombre de la persona y el numero del contrato
 * se arman al leer (JOIN bajo RLS); la alerta guardada no los lleva. El `data` se vuelve a validar con el schema de su tipo.
 */
export function toAlertDto(row: AlertRow): AlertDto {
  return AlertDtoSchema.parse({
    id: row.id,
    type: row.type,
    severity: row.severity,
    status: row.status,
    contract:
      row.contractId !== null && row.contractNumber !== null
        ? { id: row.contractId, number: row.contractNumber }
        : null,
    person:
      row.personId !== null && row.personName !== null
        ? { id: row.personId, name: row.personName }
        : null,
    installmentId: row.installmentId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    data: row.data,
  });
}

export const paginate = <T>(
  items: T[],
  total: number,
  page: number,
  pageSize: number,
): Paginated<T> => ({
  items,
  page,
  pageSize,
  total,
  totalPages: Math.ceil(total / pageSize),
});

/** Resumen de las alertas ABIERTAS por severidad y tipo (todo en cero si no hay ninguna). */
export function toAlertSummaryDto(
  counts: readonly { type: AlertType; severity: AlertSeverity; count: number }[],
): AlertSummaryDto {
  const bySeverity = Object.fromEntries(ALERT_SEVERITIES.map((s) => [s, 0])) as Record<
    AlertSeverity,
    number
  >;
  const byType = Object.fromEntries(ALERT_TYPES.map((t) => [t, 0])) as Record<AlertType, number>;
  let total = 0;
  for (const { type, severity, count } of counts) {
    total += count;
    bySeverity[severity] += count;
    byType[type] += count;
  }
  return AlertSummaryDtoSchema.parse({ total, bySeverity, byType });
}
