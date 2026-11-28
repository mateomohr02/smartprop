import { CodedError, validationError } from "../../shared/http/errors.js";

/**
 * Errores de las cuotas (D47). `CodedError` con el codigo estable de `ERROR_CODES`. Ningun mensaje lleva datos personales ni
 * importes de un tercero.
 */

const TRANSITION_MESSAGES = {
  not_draft: "La cuota ya no está en borrador",
} as const;
export type InstallmentTransitionReason = keyof typeof TRANSITION_MESSAGES;

/** 409 `INVALID_TRANSITION`: la accion no corresponde en el estado actual de la cuota. */
export const invalidInstallmentTransition = (reason: InstallmentTransitionReason): CodedError =>
  new CodedError(TRANSITION_MESSAGES[reason], 409, "INVALID_TRANSITION");

/** 422 por campo: la cuota no se puede emitir (lineas sin monto o total que no llega a 1). */
export const installmentNotIssuable = (message: string): CodedError =>
  validationError([{ field: "lines", message }]);

/** 422 por campo: una linea nombra un cargo programado o un gasto que no corresponde a la cuota. */
export const installmentLineReferenceInvalid = (index: number, field: string): CodedError =>
  validationError([
    {
      field: `lines.${index}.${field}`,
      message: "La referencia no corresponde a esta cuota",
    },
  ]);

/**
 * 409 `INSTALLMENT_HAS_PAYMENTS`: la cuota tiene cobros vigentes imputados y no se puede anular (L22-10). Primero se revierten los
 * cobros (`POST /payments/:id/reverse`).
 */
export const installmentHasPayments = (): CodedError =>
  new CodedError(
    "La cuota tiene cobros imputados: revertí primero los cobros para anularla",
    409,
    "INSTALLMENT_HAS_PAYMENTS",
  );

/**
 * 409 `ADJUSTMENT_ORDER`: el contrato tiene un ajuste sin resolver (`pending_index` o `proposed`) en el periodo de la cuota o en uno
 * anterior: emitirla ahora usaria el alquiler viejo (L15-08, O-34). Es la misma regla que aplica el job al generar.
 */
export const installmentAdjustmentOpen = (): CodedError =>
  new CodedError(
    "El contrato tiene un ajuste de alquiler sin resolver en este período o en uno anterior: resolvelo antes de emitir la cuota",
    409,
    "ADJUSTMENT_ORDER",
  );
