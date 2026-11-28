import type { CallFailureKind, FieldError } from "@/lib/api/server/action-call";
import { failureText } from "@/modules/admin/messages";
import { INDEXES_MESSAGES } from "../messages";

export interface IndexSaveFailure {
  kind: CallFailureKind;
  code?: string | undefined;
  message: string;
  fieldErrors: readonly FieldError[];
}

export interface IndexFailureView {
  /** Errores que corresponden a un campo del formulario. */
  fields: { valueDate?: string; value?: string };
  /** Aviso general (lo que no es de un campo, o un fallo de red, permisos o limite). */
  general: string | null;
}

const FIELD_OF: Record<string, "valueDate" | "value"> = {
  valueDate: "valueDate",
  valueE6: "value",
};

/**
 * Traduce el fallo de la API a lo que ve la persona: `INDEX_VALUE_INVALID` y `VALIDATION_ERROR` (422) vienen con el
 * campo y el texto en español y se muestran junto al campo; el resto usa los textos del backoffice.
 */
export function describeIndexFailure(failure: IndexSaveFailure): IndexFailureView {
  const fields: IndexFailureView["fields"] = {};
  const rest: string[] = [];
  if (failure.kind === "validation") {
    for (const error of failure.fieldErrors) {
      const field = FIELD_OF[error.field];
      if (field !== undefined && fields[field] === undefined) fields[field] = error.message;
      else rest.push(error.message);
    }
    if (Object.keys(fields).length > 0 || rest.length > 0) {
      return { fields, general: rest.length > 0 ? rest.join(" ") : null };
    }
    return {
      fields,
      general:
        failure.code === "INDEX_VALUE_INVALID"
          ? INDEXES_MESSAGES.indexValueInvalid
          : failureText(failure.kind, failure.code, failure.message),
    };
  }
  return { fields, general: failureText(failure.kind, failure.code, failure.message) };
}
