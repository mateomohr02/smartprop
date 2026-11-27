import { z } from "zod";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";

/**
 * Tope de un monto de la gestión, en la unidad mínima (centavos): 9.000.000.000.000.000. Cabe en un entero
 * seguro de JavaScript (`Number.MAX_SAFE_INTEGER` ≈ 9,007e15) y en el `bigint` de Postgres; es el `CHECK` de
 * toda columna de monto de gestión (modelo-datos §8.1 punto 3).
 *
 * Se llama `MAX_MANAGEMENT_AMOUNT` y no `MAX_AMOUNT` porque `inventory/limits.ts` ya exporta un `MAX_AMOUNT`
 * (1.000.000.000.000, precios de publicaciones) que no puede cambiar de valor sin romper contratos.
 */
export const MAX_MANAGEMENT_AMOUNT = 9_000_000_000_000_000;
export const MAX_MANAGEMENT_AMOUNT_BIGINT = 9_000_000_000_000_000n;

/** `true` si es un entero positivo, seguro y no mayor que el tope: un monto válido de un movimiento o un cobro. */
export function isValidAmount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= MAX_MANAGEMENT_AMOUNT
  );
}

/** Entero ≥ 0 hasta el tope (un importe que puede ser cero: saldo inicial, honorarios de un contrato sin cobro). */
export function isValidNonNegativeAmount(value: unknown): value is number {
  return value === 0 || isValidAmount(value);
}

/**
 * Monto positivo de un movimiento, cobro o gasto: entero en la unidad mínima, `> 0` y `<= MAX_MANAGEMENT_AMOUNT`.
 * Nunca decimal ni negativo (un movimiento nunca es negativo: la reversa invierte el lado).
 */
export const AmountSchema = z
  .number("El monto debe ser un número")
  .int("El monto debe ser un entero en la unidad mínima")
  .min(1, "El monto debe ser mayor a cero")
  .max(MAX_MANAGEMENT_AMOUNT, "El monto es demasiado alto");

/** Monto que puede ser cero (`0 <= x <= tope`). */
export const NonNegativeAmountSchema = z
  .number("El monto debe ser un número")
  .int("El monto debe ser un entero en la unidad mínima")
  .min(0, "El monto no puede ser negativo")
  .max(MAX_MANAGEMENT_AMOUNT, "El monto es demasiado alto");

/**
 * Saldo o total de un reporte: entero con signo (un saldo puede quedar al revés, p. ej. tras una reversa).
 * Es una **salida** de la API: acotado al entero seguro de JavaScript.
 */
export const SignedAmountSchema = z
  .number("El importe debe ser un número")
  .int("El importe debe ser un entero en la unidad mínima");

/** Monto de un movimiento en `bigint` (lo que usa `postTransaction()`): `1n <= x <= MAX_MANAGEMENT_AMOUNT_BIGINT`. */
export const AmountBigintSchema = z
  .bigint("El monto debe ser un entero")
  .min(1n, "El monto debe ser mayor a cero")
  .max(MAX_MANAGEMENT_AMOUNT_BIGINT, "El monto es demasiado alto");

/** Monto + moneda de gestión. */
export const MoneySchema = z.object({
  amount: AmountSchema,
  currency: ManagementCurrencySchema,
});
export type Money = z.infer<typeof MoneySchema>;

/** Pasa un monto de la API (`number`) al `bigint` del cálculo. Lanza `RangeError` si no es un monto válido (≥ 0). */
export function amountToBigInt(value: number): bigint {
  if (!isValidNonNegativeAmount(value)) throw new RangeError("El monto no es válido");
  return BigInt(value);
}

/** Pasa un `bigint` calculado al `number` de un DTO. Lanza `RangeError` si no cabe en un entero seguro. */
export function bigIntToAmount(value: bigint): number {
  if (typeof value !== "bigint") throw new TypeError("El importe debe ser un bigint");
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < -BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError("El importe no cabe en un entero seguro");
  }
  return Number(value);
}
