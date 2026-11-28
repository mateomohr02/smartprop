/**
 * Numeros de un ajuste (niveles de indice y factor): llegan como enteros escalados (`valueE6` = valor por un millon), asi que
 * se formatean partiendo el entero con `bigint`, sin pasar por `float`.
 */

const NBSP = " ";

function group(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/**
 * Entero escalado -> texto con coma decimal: `formatScaled(1_061_180, 6)` -> `1,06118`. Muestra los decimales que hagan falta, entre
 * `minDecimals` y `scale` (se recortan los ceros finales de mas).
 */
export function formatScaled(value: number | bigint, scale: number, minDecimals = 2): string {
  const n = BigInt(value);
  const negative = n < 0n;
  const abs = negative ? -n : n;
  const unit = 10n ** BigInt(scale);
  const whole = (abs / unit).toString();
  let fraction = (abs % unit).toString().padStart(scale, "0");
  while (fraction.length > minDecimals && fraction.endsWith("0")) fraction = fraction.slice(0, -1);
  return `${negative ? "-" : ""}${group(whole)}${fraction ? `,${fraction}` : ""}`;
}

/** Nivel de un indice (`valueE6`): `1.234,56` (hasta 6 decimales, minimo 2). */
export function formatIndexLevel(valueE6: number): string {
  return formatScaled(valueE6, 6);
}

/** Factor `fin / inicio` a 6 decimales: `1,06118`. */
export function formatFactor(factorE6: number): string {
  return formatScaled(factorE6, 6, 2);
}

/** Variacion del factor en porcentaje con signo: `1061180` -> `+6,118 %`; `980000` -> `-2 %`... siempre con signo. */
export function formatVariation(factorE6: number): string {
  const delta = BigInt(factorE6) - 1_000_000n;
  // delta esta en millonesimas: dividido 10^4 son puntos porcentuales.
  const text = formatScaled(delta < 0n ? -delta : delta, 4, 2);
  const sign = delta < 0n ? "-" : delta > 0n ? "+" : "";
  return `${sign}${text}${NBSP}%`;
}
