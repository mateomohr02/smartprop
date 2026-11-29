import { z } from "zod";

/**
 * Ajustes del módulo de gestión (`ManagementSettings`, una fila por tenant, creada al primer uso; modelo-datos
 * §8.3.1). Lee `owner` y `admin`; escribe solo `owner` (`GET`/`PUT /api/v1/management/settings`).
 * Los rangos son los del `CHECK` de la tabla; los valores por defecto, los de la columna.
 */
export const MANAGEMENT_SETTINGS_LIMITS = {
  receiptPointOfSale: { min: 1, max: 9999 },
  unsettledOwnerAlertDays: { min: 1, max: 365 },
  contractEndAlertDays: { min: 1, max: 365 },
  adjustmentLeadDays: { min: 1, max: 90 },
} as const;

export const MANAGEMENT_SETTINGS_DEFAULTS = {
  receiptPointOfSale: 1,
  agentsCanCollect: false,
  unsettledOwnerAlertDays: 40,
  contractEndAlertDays: 90,
  adjustmentLeadDays: 30,
  alertDigestEnabled: true,
} as const;

/** Máximo de una numeración (`ManagementSequence.lastValue` es `int`). */
export const MANAGEMENT_SEQUENCE_MAX_VALUE = 2_147_483_647;

/** `plural`: el sujeto va en plural («Los días…»), así que el verbo concuerda: «deben ser». */
const intInRange = (
  label: string,
  { min, max }: { min: number; max: number },
  { plural = false }: { plural?: boolean } = {},
) => {
  const be = plural ? "deben ser" : "debe ser";
  return z
    .number(`${label} ${be} un número`)
    .int(`${label} ${be} un entero`)
    .min(min, `${label} ${be} al menos ${min}`)
    .max(max, `${label} ${plural ? "no pueden" : "no puede"} superar ${max}`);
};

export const ReceiptPointOfSaleSchema = intInRange(
  "El punto de numeración de recibos",
  MANAGEMENT_SETTINGS_LIMITS.receiptPointOfSale,
);

/**
 * `PUT /settings`: edición parcial; al menos un campo. Los días de la última corrida de los jobs
 * (`alertsLastRunOn`, `adjustmentsLastRunOn`) los escribe el job, no el cliente: Zod los descarta.
 */
export const ManagementSettingsUpdateSchema = z
  .object({
    receiptPointOfSale: ReceiptPointOfSaleSchema.optional(),
    agentsCanCollect: z.boolean("Indicá si los agentes pueden cobrar").optional(),
    unsettledOwnerAlertDays: intInRange(
      "Los días de aviso de liquidación pendiente",
      MANAGEMENT_SETTINGS_LIMITS.unsettledOwnerAlertDays,
      { plural: true },
    ).optional(),
    contractEndAlertDays: intInRange(
      "Los días de aviso de fin de contrato",
      MANAGEMENT_SETTINGS_LIMITS.contractEndAlertDays,
      { plural: true },
    ).optional(),
    adjustmentLeadDays: intInRange(
      "Los días de anticipación del ajuste",
      MANAGEMENT_SETTINGS_LIMITS.adjustmentLeadDays,
      { plural: true },
    ).optional(),
    alertDigestEnabled: z.boolean("Indicá si se envía el resumen diario").optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    error: "Indicá al menos un ajuste para modificar",
  });
export type ManagementSettingsUpdate = z.infer<typeof ManagementSettingsUpdateSchema>;

/**
 * Número de recibo impreso: `R 0001-00000123` (punto de numeración de 4 dígitos y número de 8). Es una
 * numeración interna, no un punto de venta fiscal.
 */
export function formatReceiptNumber(pointOfSale: number, number: number): string {
  if (!ReceiptPointOfSaleSchema.safeParse(pointOfSale).success) {
    throw new RangeError("El punto de numeración no es válido");
  }
  if (!Number.isInteger(number) || number < 1 || number > MANAGEMENT_SEQUENCE_MAX_VALUE) {
    throw new RangeError("El número de recibo no es válido");
  }
  return `R ${String(pointOfSale).padStart(4, "0")}-${String(number).padStart(8, "0")}`;
}
