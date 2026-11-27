import { CodedError } from "../../shared/http/errors.js";

/**
 * Errores de los contratos de locacion (D47). Todos son `CodedError` con el codigo estable de `ERROR_CODES`. Ningun mensaje lleva
 * datos personales (ni nombres ni documentos) ni importes de un tercero.
 */

const TRANSITION_MESSAGES = {
  not_draft: "El contrato ya no está en borrador",
  not_active: "El contrato no está activo",
  owners_immutable: "Los propietarios de un contrato activado no se pueden cambiar",
  active_edit_scope: "En un contrato activo solo se puede cambiar el aviso de ajustes al inquilino",
  closed: "El contrato ya terminó o fue rescindido",
  template_removal: "Un cargo programado de un contrato activo no se puede quitar",
  no_deposit: "El contrato no tiene depósito en garantía",
  deposit_not_pending: "El depósito en garantía ya no está pendiente",
  deposit_not_held: "El depósito en garantía no está recibido",
} as const;
export type LeaseTransitionReason = keyof typeof TRANSITION_MESSAGES;

/** 409 `INVALID_TRANSITION`: la accion no corresponde en el estado actual del contrato o de su deposito. */
export const invalidLeaseTransition = (reason: LeaseTransitionReason): CodedError =>
  new CodedError(TRANSITION_MESSAGES[reason], 409, "INVALID_TRANSITION");

/** 409 `CONTRACT_OVERLAP`: otro contrato activo ocupa el inmueble en esas fechas. */
export const contractOverlap = (): CodedError =>
  new CodedError(
    "Otro contrato activo del inmueble se superpone con esas fechas",
    409,
    "CONTRACT_OVERLAP",
  );

/** 422 `OWNERS_REQUIRED`: el inmueble no tiene propietarios cargados. */
export const ownersRequired = (): CodedError =>
  new CodedError("El inmueble no tiene propietarios cargados", 422, "OWNERS_REQUIRED", [
    { field: "propertyId", message: "Cargá los propietarios del inmueble antes de firmar" },
  ]);

/** 422 `OWNER_SHARES_INVALID`: los porcentajes de los propietarios no suman 100 %. */
export const ownerSharesInvalid = (message: string): CodedError =>
  new CodedError(message, 422, "OWNER_SHARES_INVALID", [{ field: "owners", message }]);

/** 422 `LEASE_REGIME_MISMATCH`: el regimen no admite el indice o la periodicidad. */
export const leaseRegimeMismatch = (field: string, message: string): CodedError =>
  new CodedError(message, 422, "LEASE_REGIME_MISMATCH", [{ field, message }]);

/** 422 `CASH_ACCOUNT_CUSTODY_INVALID`: el deposito entra y sale de una caja de terceros. */
export const cashAccountCustodyInvalid = (): CodedError =>
  new CodedError(
    "El depósito en garantía solo se mueve con una caja de fondos de terceros",
    422,
    "CASH_ACCOUNT_CUSTODY_INVALID",
    [{ field: "cashAccountId", message: "Elegí una caja de fondos de terceros" }],
  );

/** 409 `INSUFFICIENT_THIRD_PARTY_FUNDS`: la caja no tiene fondos de terceros para devolver al inquilino. */
export const insufficientThirdPartyFunds = (): CodedError =>
  new CodedError(
    "La caja no tiene fondos de terceros suficientes",
    409,
    "INSUFFICIENT_THIRD_PARTY_FUNDS",
  );

/** 422 por campo (sin repetir el valor recibido). */
export const leaseFieldInvalid = (field: string, message: string): CodedError =>
  new CodedError("Datos invalidos", 422, "VALIDATION_ERROR", [{ field, message }]);
