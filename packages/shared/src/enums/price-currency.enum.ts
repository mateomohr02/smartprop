import { z } from "zod";

/** Monedas de precio (D7): sin conversión entre monedas. Los montos son enteros en la unidad mínima. */
export const PRICE_CURRENCIES = ["ARS", "USD", "EUR", "BRL"] as const;
export const PriceCurrencySchema = z.enum(PRICE_CURRENCIES, "La moneda no es válida");
export type PriceCurrency = z.infer<typeof PriceCurrencySchema>;
