import { PublishValidationFailedSchema, type PublishError } from "@smartprop/shared";
import type { FieldError } from "../types/action-result";

/** Paso del editor al que lleva cada dato faltante. `null` = no se arregla desde el editor. */
export type WizardStep = 1 | 2 | 3;

export interface PublishIssue {
  /** Campo de la API en notacion con puntos (`listing.priceAmount`). */
  field: string;
  code: PublishError["code"];
  message: string;
  step: WizardStep | null;
  /** Nombre del campo del formulario del paso (o `media`), para marcarlo. */
  formField: string;
}

/** Mensaje y lugar del dato que falta, a partir del 422 `PUBLISH_VALIDATION_FAILED`. */
export function toPublishIssues(errors: readonly FieldError[]): PublishIssue[] | null {
  const parsed = PublishValidationFailedSchema.shape.errors.safeParse(errors);
  if (!parsed.success) return null;
  return parsed.data.map((error) => ({ ...error, ...locate(error.field) }));
}

function locate(field: string): { step: WizardStep | null; formField: string } {
  if (field.startsWith("tenant.")) return { step: null, formField: field };
  if (field.startsWith("property.")) return { step: 1, formField: field.slice("property.".length) };
  if (field === "listing.priceAmount") return { step: 2, formField: "priceText" };
  if (field.startsWith("listing.")) return { step: 2, formField: field.slice("listing.".length) };
  if (field.startsWith("media")) return { step: 3, formField: "media" };
  return { step: null, formField: field };
}

/** Mensajes de los datos faltantes de un campo del formulario (o de todos los que empiecen igual). */
export function messagesFor(
  issues: readonly PublishIssue[],
  step: WizardStep,
  formField: string,
): string | undefined {
  const found = issues.filter(
    (issue) =>
      issue.step === step &&
      (issue.formField === formField || issue.formField.startsWith(`${formField}.`)),
  );
  return found.length > 0 ? found.map((issue) => issue.message).join(" ") : undefined;
}
