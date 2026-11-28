import type { CallFailureKind } from "@/lib/api/server/action-call";
import { failureText } from "@/modules/management/shared/messages";
import { CASH_MESSAGES } from "../messages";

export interface CashFailure {
  kind: CallFailureKind;
  code?: string | undefined;
  message: string;
}

/** Que se intentaba cuando fallo: el 409 `CONFLICT` significa cosas distintas (O-45). */
export type CashOperation = "save" | "deactivate";

export interface CashFailureView {
  /** Error del campo «Nombre» (solo en un 409 al guardar o activar). */
  name: string | null;
  /** Aviso general. */
  general: string | null;
}

/**
 * Traduce el fallo de la API. El 409 se interpreta por la operacion: guardar o activar con un nombre repetido, o
 * desactivar una caja con saldo. El resto sale de los textos comunes de la gestion.
 */
export function describeCashFailure(
  failure: CashFailure,
  operation: CashOperation,
): CashFailureView {
  if (failure.kind === "conflict") {
    return operation === "deactivate"
      ? { name: null, general: CASH_MESSAGES.deactivate.hasBalance }
      : { name: CASH_MESSAGES.form.nameTaken, general: null };
  }
  return { name: null, general: failureText(failure.kind, failure.code, failure.message) };
}
