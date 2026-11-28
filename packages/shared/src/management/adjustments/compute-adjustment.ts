import { MAX_MANAGEMENT_AMOUNT_BIGINT } from "../money/amount.js";
import { roundHalfUp } from "../money/rounding.js";
import { INDEX_VALUE_SCALE } from "../indexes/index-value.js";

/**
 * Cálculo de un ajuste de alquiler por índice (D47.4 y D47.7, modelo-datos §8.3.4, casos de oro §0):
 *
 *     nuevo alquiler = redondeo( alquiler vigente × nivel final / nivel inicial )
 *
 * con **una sola** división y el redondeo mitad hacia arriba de `roundHalfUp`, sobre enteros (`bigint`): nunca
 * `float` ni `number` para el producto. La razón de dos **niveles** encadena las variaciones intermedias; sumar
 * las variaciones mensuales sería un error (tres meses de 2 % dan 6,1208 %, no 6 %: CO-01). La API y las
 * pruebas de los casos de oro usan esta misma función.
 */

export interface ComputeAdjustmentInput {
  /** Alquiler vigente (`currentRentAmount`), en la unidad mínima de la moneda: `1 ≤ x ≤ MAX_MANAGEMENT_AMOUNT`. */
  readonly previousAmount: bigint;
  /** Nivel inicial de la ventana, a 6 decimales (`valueE6 > 0`). */
  readonly startIndexE6: bigint;
  /** Nivel final de la ventana, a 6 decimales (`valueE6 > 0`). */
  readonly endIndexE6: bigint;
}

export interface AdjustmentResult {
  readonly previousAmount: bigint;
  readonly newAmount: bigint;
  readonly startIndexE6: bigint;
  readonly endIndexE6: bigint;
  /**
   * Factor `fin / inicio` redondeado a 6 decimales (`1,06118 → 1061180`), **solo para mostrar** la vista previa:
   * el monto nuevo sale de la razón exacta, no de este factor.
   */
  readonly factorE6: bigint;
  /** `true` si el índice bajó (`fin < inicio`, factor < 1): la vista previa avisa y exige confirmación explícita. */
  readonly isDecrease: boolean;
}

/**
 * Calcula el ajuste. Lanza `RangeError` si el alquiler o un nivel no son enteros positivos, si el alquiler supera
 * el tope de la gestión o si el resultado no es un monto válido (cero, o por encima del tope): un ajuste que no
 * puede expresarse como alquiler no se propone, se informa.
 */
export function computeAdjustment(input: ComputeAdjustmentInput): AdjustmentResult {
  const { previousAmount, startIndexE6, endIndexE6 } = input;
  for (const value of [previousAmount, startIndexE6, endIndexE6]) {
    if (typeof value !== "bigint") throw new TypeError("El ajuste opera solo sobre enteros bigint");
  }
  if (previousAmount < 1n || previousAmount > MAX_MANAGEMENT_AMOUNT_BIGINT) {
    throw new RangeError("El alquiler vigente no es válido");
  }
  if (startIndexE6 < 1n || endIndexE6 < 1n) {
    throw new RangeError("Los niveles del índice deben ser mayores a cero");
  }

  const newAmount = roundHalfUp(previousAmount * endIndexE6, startIndexE6);
  if (newAmount < 1n) throw new RangeError("El alquiler ajustado no puede ser cero");
  if (newAmount > MAX_MANAGEMENT_AMOUNT_BIGINT) {
    throw new RangeError("El alquiler ajustado supera el tope de la gestión");
  }

  return {
    previousAmount,
    newAmount,
    startIndexE6,
    endIndexE6,
    factorE6: roundHalfUp(endIndexE6 * BigInt(INDEX_VALUE_SCALE), startIndexE6),
    isDecrease: endIndexE6 < startIndexE6,
  };
}
