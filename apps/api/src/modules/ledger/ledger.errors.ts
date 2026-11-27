import { CodedError } from "../../shared/http/errors.js";

/**
 * Errores del libro (D47). Los de negocio son `CodedError` con el codigo estable de `ERROR_CODES` (el errorHandler los copia al
 * sobre de error). Los de programacion NO lo son: llegan al cliente como un 500 generico y quedan en `ErrorLog` con su
 * fingerprint (arquitectura «Gestion»: `LEDGER_UNBALANCED` nunca llega al cliente). Ningun mensaje lleva datos personales.
 */

/** 409: la misma clave de idempotencia llego con un contenido distinto al del asiento ya registrado. */
export class IdempotencyConflictError extends CodedError {
  constructor() {
    super("La clave de idempotencia ya se usó con otro contenido", 409, "IDEMPOTENCY_CONFLICT");
    this.name = "IdempotencyConflictError";
  }
}

/**
 * 422: fecha futura, mas antigua de lo que permite el rol (D48 O-15), o una reversa anterior a la fecha del asiento que revierte.
 */
export const backdateNotAllowed = (reason: "future" | "too_old" | "before_original"): CodedError =>
  new CodedError(
    reason === "future"
      ? "La fecha del asiento no puede ser futura"
      : reason === "too_old"
        ? "La fecha del asiento es demasiado antigua: solo el dueño puede registrarla"
        : "La fecha de la reversa no puede ser anterior a la del asiento que revierte",
    422,
    "BACKDATE_NOT_ALLOWED",
  );

/** 422: la moneda del movimiento no es la de su cuenta, o la de la caja no es la de la cuenta que se pide. */
export const currencyMismatch = (): CodedError =>
  new CodedError("La moneda no coincide con la de la cuenta", 422, "CURRENCY_MISMATCH");

/** 422: la cuenta o la caja esta inactiva; solo una reversa puede moverla (revierte lo que ya estaba asentado). */
export const accountInactive = (): CodedError =>
  new CodedError("La cuenta o la caja está inactiva", 422, "ACCOUNT_INACTIVE");

/** 422: el asiento haria pasar el volumen acumulado de la moneda del tope de la gestion (`MAX_MANAGEMENT_AMOUNT`). */
export const amountLimitExceeded = (): CodedError =>
  new CodedError("El importe acumulado supera el máximo permitido", 422, "AMOUNT_LIMIT_EXCEEDED");

/** 409: la transaccion ya tiene su reversa (a lo sumo una, INV-03). */
export const alreadyReversed = (): CodedError =>
  new CodedError("La operación ya fue revertida", 409, "ALREADY_REVERSED");

/** 409: una reversa no se revierte; la correccion es la transaccion correcta nueva. */
export const reversalNotAllowed = (): CodedError =>
  new CodedError("Una reversa no se puede revertir", 409, "REVERSAL_NOT_ALLOWED");

/**
 * El asiento no balancea (INV-01). Es un bug del llamador, nunca un error del cliente: no es un `AppError`, asi que responde
 * 500 generico y se registra. El mensaje lleva solo codigos y monedas, nunca importes de un tercero.
 */
export class LedgerUnbalancedError extends Error {
  constructor(readonly issues: readonly string[]) {
    super(`LEDGER_UNBALANCED: ${issues.join(", ")}`);
    this.name = "LedgerUnbalancedError";
  }
}

/** Uso incorrecto del servicio por el codigo llamador (entrada que la validacion del servicio rechaza). 500 generico. */
export class LedgerInputError extends Error {
  constructor(message: string) {
    super(`LEDGER_INPUT: ${message}`);
    this.name = "LedgerInputError";
  }
}
