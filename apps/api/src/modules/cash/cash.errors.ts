import { CodedError } from "../../shared/http/errors.js";

/** Errores de cajas y bancos (D47, D48 O-45). Ningun mensaje lleva datos personales ni importes. */

/** 409 `CONFLICT`: ya hay una caja activa con ese nombre (al crear, renombrar o reactivar). */
export const cashNameTaken = (): CodedError =>
  new CodedError("Ya hay una caja activa con ese nombre", 409, "CONFLICT", [
    { field: "name", message: "Elegí otro nombre" },
  ]);

/** 409 `CONFLICT`: una caja con saldo distinto de cero no se desactiva (hay que vaciarla antes). */
export const cashHasBalance = (): CodedError =>
  new CodedError(
    "No se puede desactivar una caja con saldo: dejala en cero antes",
    409,
    "CONFLICT",
    [{ field: "isActive", message: "La caja todavía tiene saldo" }],
  );
