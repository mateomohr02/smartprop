/**
 * Redondeo de la gestión (modelo-datos §8.1 punto 4; casos de oro §0). **Una sola función**: la API y las
 * pruebas de los casos de oro la comparten. Todo cálculo de dinero es de enteros (`bigint`): nunca `float`, y
 * nunca `number` para productos que pueden pasar de 2^53 (un alquiler de 9e15 × un índice de 1e8).
 */

/**
 * `redondeo(n / d)` mitad hacia arriba, sobre enteros: `(2n + d) / (2d)` con división entera.
 * `n` debe ser ≥ 0 y `d` > 0; un numerador negativo o un divisor nulo es un error de programación y lanza
 * (los importes de la gestión nunca son negativos).
 *
 * Ejemplos: `roundHalfUp(5n, 2n) = 3n` (2,5 → 3); `roundHalfUp(4n, 3n) = 1n` (1,33 → 1). Honorarios del caso
 * CO-04b: `roundHalfUp(19_999_999n * 600n, 10_000n) = 1_200_000n` (1.199.999,94 → 1.200.000).
 */
export function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (typeof numerator !== "bigint" || typeof denominator !== "bigint") {
    throw new TypeError("El redondeo opera solo sobre enteros bigint");
  }
  if (denominator <= 0n) throw new RangeError("El divisor debe ser mayor a cero");
  if (numerator < 0n) throw new RangeError("El numerador no puede ser negativo");
  return (2n * numerator + denominator) / (2n * denominator);
}
