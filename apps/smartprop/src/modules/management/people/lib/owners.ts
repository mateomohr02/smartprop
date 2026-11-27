import {
  BASIS_POINTS_TOTAL,
  checkOwnerShares,
  ownerSharesMessage,
  type OwnerShareInput,
} from "@smartprop/shared";
import { formatBp, parseBpInput } from "../../shared/lib/money";
import { PEOPLE_MESSAGES } from "../messages";

/** Una fila del editor de titulares: la persona elegida y el porcentaje tal como se escribe. */
export interface OwnerRow {
  /** Identidad estable de la fila (no cambia al elegir otra persona ni al quitar otras filas). */
  key: string;
  person: { id: string; label: string; detail?: string } | null;
  percent: string;
}

export interface OwnerRowErrors {
  person?: string;
  percent?: string;
}

export interface OwnersValidation {
  /** Cuerpo listo para la API; `null` si algo no esta bien. */
  shares: OwnerShareInput[] | null;
  rowErrors: Record<string, OwnerRowErrors>;
  /** Problema de conjunto (suma distinta de 100 %, persona repetida, sin titulares). */
  summaryError: string | null;
  /** Suma de los porcentajes validos, en basis points. */
  totalBp: number;
}

/** Suma en vivo de lo escrito: solo cuentan los porcentajes validos (el resto se marca al guardar). */
export function totalBpOf(rows: readonly OwnerRow[]): number {
  return rows.reduce((acc, row) => acc + (parseBpInput(row.percent) ?? 0), 0);
}

/** Texto de la diferencia con 100 % (`25 %`, `0,01 %`) para el aviso de «falta» o «te pasas». */
export function differenceText(totalBp: number): string {
  return formatBp(Math.abs(BASIS_POINTS_TOTAL - totalBp));
}

/**
 * Valida el conjunto de titulares con la misma regla que la API (`checkOwnerShares` de `packages/shared`: al menos uno,
 * sin repetir, suma exacta de 10.000 bp). El porcentaje se parsea con enteros: nunca pasa por `float`.
 */
export function validateOwnerRows(rows: readonly OwnerRow[]): OwnersValidation {
  const t = PEOPLE_MESSAGES.owners;
  const rowErrors: Record<string, OwnerRowErrors> = {};
  const shares: OwnerShareInput[] = [];
  let rowsOk = true;
  for (const row of rows) {
    const errors: OwnerRowErrors = {};
    const bp = parseBpInput(row.percent);
    if (!row.person) errors.person = t.pickPerson;
    if (bp === null) errors.percent = t.shareInvalid;
    if (errors.person || errors.percent) {
      rowErrors[row.key] = errors;
      rowsOk = false;
    } else if (row.person && bp !== null) {
      shares.push({ personId: row.person.id, shareBp: bp });
    }
  }
  const totalBp = totalBpOf(rows);
  if (!rowsOk) return { shares: null, rowErrors, summaryError: null, totalBp };
  const issue = checkOwnerShares(shares);
  if (issue !== null) {
    return { shares: null, rowErrors, summaryError: ownerSharesMessage(issue), totalBp };
  }
  return { shares, rowErrors, summaryError: null, totalBp };
}
