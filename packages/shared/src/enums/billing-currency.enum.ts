import { z } from "zod";

/**
 * Moneda de cobro de la suscripción (D7): solo ARS con Mercado Pago. El cobro en USD queda fuera del MVP-A.
 * Distinta de `PriceCurrency` (monedas de las publicaciones). Sumar una moneda exige una decisión nueva.
 */
export const BILLING_CURRENCIES = ["ARS"] as const;
export const BillingCurrencySchema = z.enum(BILLING_CURRENCIES, "La moneda de cobro no es válida");
export type BillingCurrency = z.infer<typeof BillingCurrencySchema>;
