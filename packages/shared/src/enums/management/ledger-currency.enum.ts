import { z } from "zod";
import { type PriceCurrency } from "../price-currency.enum.js";

/**
 * Monedas de la gestión (modelo-datos §8.1 y §8.4): ARS y USD, sin conversión entre ellas (O-4). Es un
 * subconjunto de `PRICE_CURRENCIES` (que además tiene EUR y BRL): agregar una moneda es *expand*.
 */
export const MANAGEMENT_CURRENCIES = ["ARS", "USD"] as const satisfies readonly PriceCurrency[];
export const ManagementCurrencySchema = z.enum(MANAGEMENT_CURRENCIES, "La moneda no es válida");
export type ManagementCurrency = z.infer<typeof ManagementCurrencySchema>;
