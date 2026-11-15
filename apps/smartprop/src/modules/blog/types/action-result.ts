/** Resultado serializable de las Server Actions de propiedades (la UI decide por `kind` y `code`). */
export type {
  CallFailureKind,
  CallResult as ActionResult,
  FieldError,
} from "@/lib/api/server/action-call";

import type { CallResult } from "@/lib/api/server/action-call";

/** Resultado de un dato de entrada invalido (la accion lo vuelve a validar: el navegador no es confiable). */
export function invalidInput<T>(): CallResult<T> {
  return {
    ok: false,
    kind: "validation",
    statusCode: 422,
    message: "Revisá los datos ingresados.",
    fieldErrors: [],
  };
}
