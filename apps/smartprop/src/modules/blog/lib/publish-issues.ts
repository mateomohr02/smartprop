import {
  LISTING_LOCALES,
  PostPublishValidationFailedSchema,
  validatePostPublishable,
  type ListingLocale,
  type PostPublishError,
} from "@smartprop/shared";
import type { FieldError } from "../types/action-result";
import type { PostFormValues } from "../schemas/post-form.schema";

/** Dato que falta para publicar y el lugar del editor donde se arregla. */
export interface PostPublishIssue {
  field: string;
  code: PostPublishError["code"];
  message: string;
  /** Idioma al que corresponde (`null` = toda la nota, como la portada). */
  locale: ListingLocale | null;
  /** Campo del formulario a enfocar (`cover` = la portada). */
  target: "cover" | "title" | "excerpt" | "contentJson" | "coverAlt" | "translation";
}

const LOCALES = LISTING_LOCALES as readonly string[];

function locate(error: PostPublishError): PostPublishIssue {
  const parts = error.field.split(".");
  const locale = parts[0] === "post" && parts[1] === "translations" ? (parts[2] ?? "") : "";
  const name = parts[3];
  const base = {
    field: error.field,
    code: error.code,
    message: error.message,
    locale: LOCALES.includes(locale) ? (locale as ListingLocale) : null,
  };
  if (error.field === "post.coverCloudinaryId") return { ...base, target: "cover" };
  if (name === "title" || name === "excerpt" || name === "contentJson" || name === "coverAlt") {
    return { ...base, target: name };
  }
  return { ...base, target: "translation" };
}

/** Datos faltantes a partir del 422 `PUBLISH_VALIDATION_FAILED` (o `null` si el cuerpo no tiene esa forma). */
export function toPostPublishIssues(errors: readonly FieldError[]): PostPublishIssue[] | null {
  const parsed = PostPublishValidationFailedSchema.shape.errors.safeParse(errors);
  return parsed.success ? parsed.data.map(locate) : null;
}

/** El mismo chequeo que hace la API, sobre lo que hay en pantalla: sirve de lista "para publicar". */
export function publishChecklist(values: PostFormValues): PostPublishIssue[] {
  return validatePostPublishable({
    coverCloudinaryId: values.coverCloudinaryId,
    translations: values.translations.map((t) => ({
      locale: t.locale,
      title: t.title,
      excerpt: t.excerpt,
      coverAlt: t.coverAlt,
      contentJson: t.contentJson,
      status: t.status,
    })),
  }).map(locate);
}
