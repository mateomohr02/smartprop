import { z } from "zod";

/**
 * Tipo de una alerta de gestión (`Alert.type`, modelo-datos §8.3.8): `overdue` (mora), `adjustment_pending_index`,
 * `adjustment_proposed`, `contract_ending`, `owner_unsettled`, `installment_draft` y `coverage_deficit` (INV-07).
 * GM3 implementa las reglas de ajuste, fin de contrato y cuota en borrador; el resto llega en GM4 a GM6, pero el
 * enum se define una sola vez.
 */
export const ALERT_TYPES = [
  "overdue",
  "adjustment_pending_index",
  "adjustment_proposed",
  "contract_ending",
  "owner_unsettled",
  "installment_draft",
  "coverage_deficit",
] as const;
export const AlertTypeSchema = z.enum(ALERT_TYPES, "El tipo de alerta no es válido");
export type AlertType = z.infer<typeof AlertTypeSchema>;

/** Severidad de una alerta, de menor a mayor (`ALERT_SEVERITY_RANK`). */
export const ALERT_SEVERITIES = ["info", "warning", "critical"] as const;
export const AlertSeveritySchema = z.enum(
  ALERT_SEVERITIES,
  "La severidad de la alerta no es válida",
);
export type AlertSeverity = z.infer<typeof AlertSeveritySchema>;

/**
 * Estado de una alerta: `open` → `resolved` (la condición dejó de cumplirse; lo marca el job) o `dismissed` (la
 * descarta un usuario; reaparece solo si la severidad sube).
 */
export const ALERT_STATUSES = ["open", "dismissed", "resolved"] as const;
export const AlertStatusSchema = z.enum(ALERT_STATUSES, "El estado de la alerta no es válido");
export type AlertStatus = z.infer<typeof AlertStatusSchema>;
