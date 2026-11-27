import { z } from "zod";
import { MAX_MANAGEMENT_AMOUNT_BIGINT } from "./amount.js";

/** 100 % en basis points: la suma de `shareBp` de un inmueble o de un contrato (INV-08). */
export const BASIS_POINTS_TOTAL = 10_000;

/** Porcentaje de un propietario sobre un inmueble o contrato, en basis points: entero de 1 a 10.000. */
export const ShareBpSchema = z
  .number("El porcentaje debe ser un número")
  .int("El porcentaje debe ser un entero en basis points")
  .min(1, "El porcentaje debe ser mayor a cero")
  .max(BASIS_POINTS_TOTAL, "El porcentaje no puede superar el 100 %");

export interface ShareInput {
  /** Identifica a quien recibe (el `personId` del propietario). Define el orden del reparto. */
  readonly id: string;
  readonly shareBp: number;
}

export interface ShareAmount {
  readonly id: string;
  readonly amount: bigint;
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Reparte `amount` entre propietarios con el método de **acumulado por prefijos** (casos de oro §0): con las
 * partes ordenadas por `id` (comparación por unidades de código, independiente del idioma) y `C_i` el
 * porcentaje acumulado hasta el *i*-ésimo, el *i*-ésimo recibe
 * `⌊amount·C_i / 10.000⌋ − ⌊amount·C_(i−1) / 10.000⌋`.
 *
 * Es determinístico (mismo resultado sin importar el orden de entrada) y **exacto**: la suma de las partes es
 * siempre `amount`, sin ningún centavo suelto. Devuelve las partes ordenadas por `id`.
 *
 * Lanza `RangeError` si el monto es negativo o supera el tope, si no hay partes, si hay ids repetidos o vacíos,
 * si un porcentaje no es un entero de 1 a 10.000 o si los porcentajes no suman 10.000.
 */
export function splitByShares(amount: bigint, shares: readonly ShareInput[]): ShareAmount[] {
  if (typeof amount !== "bigint") throw new TypeError("El monto debe ser un bigint");
  if (amount < 0n) throw new RangeError("El monto a repartir no puede ser negativo");
  if (amount > MAX_MANAGEMENT_AMOUNT_BIGINT)
    throw new RangeError("El monto a repartir es demasiado alto");
  if (shares.length === 0) throw new RangeError("Falta al menos una parte para repartir");

  const sorted = [...shares].sort((a, b) => compareIds(a.id, b.id));
  let totalBp = 0;
  for (const [index, share] of sorted.entries()) {
    if (share.id === "") throw new RangeError("Cada parte necesita un identificador");
    if (index > 0 && sorted[index - 1]?.id === share.id) {
      throw new RangeError("Hay partes con el mismo identificador");
    }
    if (
      !Number.isInteger(share.shareBp) ||
      share.shareBp < 1 ||
      share.shareBp > BASIS_POINTS_TOTAL
    ) {
      throw new RangeError("El porcentaje debe ser un entero de 1 a 10.000 basis points");
    }
    totalBp += share.shareBp;
  }
  if (totalBp !== BASIS_POINTS_TOTAL) {
    throw new RangeError("Los porcentajes deben sumar 10.000 basis points");
  }

  const total = BigInt(BASIS_POINTS_TOTAL);
  let cumulativeBp = 0n;
  let previousPrefix = 0n;
  return sorted.map((share) => {
    cumulativeBp += BigInt(share.shareBp);
    const prefix = (amount * cumulativeBp) / total;
    const part = prefix - previousPrefix;
    previousPrefix = prefix;
    return { id: share.id, amount: part };
  });
}
