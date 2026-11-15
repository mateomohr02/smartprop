import { z } from "zod";
import { BillingCurrencySchema } from "../enums/billing-currency.enum.js";

/**
 * Monto de la suscripción: entero en la unidad mínima (centavos de peso), nunca `float` (CLAUDE.md).
 * 0 es válido (piloto sin costo, D11); el tope evita montos absurdos por un error de unidad (10.000.000 ARS).
 */
export const MAX_BILLING_AMOUNT = 1_000_000_000;

export const BillingAmountSchema = z
  .number("El monto debe ser un número")
  .int("El monto debe ser un entero en la unidad mínima")
  .min(0, "El monto no puede ser negativo")
  .max(MAX_BILLING_AMOUNT, "El monto es demasiado alto");

/** Monto + moneda (solo ARS en el MVP-A, D7). */
export const BillingPriceSchema = z.object({
  amount: BillingAmountSchema,
  currency: BillingCurrencySchema,
});
export type BillingPrice = z.infer<typeof BillingPriceSchema>;

/**
 * Convierte un monto decimal de la API de Mercado Pago (`transaction_amount`, ej. `15000.5`) a la unidad
 * mínima entera (`1500050`). `null` si no es finito, es negativo, supera el tope o tiene más de 2 decimales:
 * un monto que no se puede representar exacto no se acepta (el pago queda sin aplicar y lo ve la conciliación).
 */
export function decimalAmountToMinorUnits(amount: number): number | null {
  if (!Number.isFinite(amount) || amount < 0) return null;
  const minor = Math.round(amount * 100);
  if (Math.abs(amount * 100 - minor) > 1e-6) return null;
  return minor <= MAX_BILLING_AMOUNT ? minor : null;
}
