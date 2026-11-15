import type { FieldValues, Path, UseFormSetError } from "react-hook-form";
import type { FieldError } from "../types/action-result";

/**
 * Pone los errores por campo de la API (422) en el formulario. Devuelve los textos de los que no corresponden a
 * ningun campo visible, para mostrarlos en el aviso general del formulario.
 */
export function applyFieldErrors<T extends FieldValues>(
  errors: readonly FieldError[],
  setError: UseFormSetError<T>,
  fields: readonly string[],
  rename: (field: string) => string = (field) => field,
): string[] {
  const general: string[] = [];
  for (const error of errors) {
    const field = rename(error.field);
    if (fields.includes(field))
      setError(field as Path<T>, { type: "server", message: error.message });
    else general.push(error.message);
  }
  return general;
}
