import { CodedError, validationError } from "../../shared/http/errors.js";

/**
 * Errores de los ajustes de alquiler (D47, L16). Todos son `CodedError` con el codigo estable de `ERROR_CODES`. Ningun mensaje lleva
 * datos personales ni importes.
 */

const TRANSITION_MESSAGES = {
  not_open: "El ajuste ya fue resuelto",
  not_applied: "Solo se puede revertir un ajuste aplicado",
} as const;
export type AdjustmentTransitionReason = keyof typeof TRANSITION_MESSAGES;

/** 409 `INVALID_TRANSITION`: la accion no corresponde al estado actual del ajuste. */
export const invalidAdjustmentTransition = (reason: AdjustmentTransitionReason): CodedError =>
  new CodedError(TRANSITION_MESSAGES[reason], 409, "INVALID_TRANSITION");

/** 409 `INDEX_MISSING`: falta un valor del indice de la ventana (no se inventa; L16-08). */
export const indexMissing = (): CodedError =>
  new CodedError(
    "Falta un valor del índice para calcular el ajuste: esperá a que se cargue o ingresá un monto manual",
    409,
    "INDEX_MISSING",
  );

/** 409 `INDEX_CHANGED`: el indice cambio entre la vista previa y la confirmacion (L16-13). */
export const indexChanged = (): CodedError =>
  new CodedError(
    "El índice cambió desde que viste la vista previa: revisá los valores nuevos y confirmá de nuevo",
    409,
    "INDEX_CHANGED",
  );

const ORDER_MESSAGES = {
  earlier_open: "Hay un ajuste anterior sin resolver: resolvelo primero",
  later_resolved: "Hay un ajuste posterior ya resuelto: no se puede revertir este",
  later_proposed: "Hay un ajuste posterior propuesto que quedaría sin valores: resolvelo antes",
} as const;
export type AdjustmentOrderReason = keyof typeof ORDER_MESSAGES;

/** 409 `ADJUSTMENT_ORDER`: los ajustes se resuelven en orden (L16-14). */
export const adjustmentOrder = (reason: AdjustmentOrderReason): CodedError =>
  new CodedError(ORDER_MESSAGES[reason], 409, "ADJUSTMENT_ORDER");

/** 409 `ADJUSTMENT_PERIOD_ISSUED`: la cuota del periodo ya se emitio (se anula antes, L22; L16-15). */
export const adjustmentPeriodIssued = (): CodedError =>
  new CodedError(
    "La cuota de ese período ya se emitió: anulala antes de cambiar el ajuste",
    409,
    "ADJUSTMENT_PERIOD_ISSUED",
  );

/** 422 sobre `acknowledgeDecrease`: el ajuste baja el alquiler y exige confirmacion explicita (L16-11). */
export const decreaseNotAcknowledged = (): CodedError =>
  validationError([
    {
      field: "acknowledgeDecrease",
      message: "El ajuste baja el alquiler: confirmá explícitamente que querés aplicarlo",
    },
  ]);

/** 422 por campo (sin repetir el valor recibido). */
export const adjustmentFieldInvalid = (field: string, message: string): CodedError =>
  validationError([{ field, message }]);
