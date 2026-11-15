import { z } from "zod";
import type { ErrorCode } from "../enums/error-code.enum.js";
import type { FeatureKey } from "../enums/feature-key.enum.js";
import {
  DEFAULT_LISTING_LOCALE,
  ListingLocaleSchema,
  TranslationStatusSchema,
  type ListingLocale,
} from "../enums/listing-locale.enum.js";
import type { PostStatus, PostTransitionTarget } from "../enums/post-status.enum.js";
import type { UserRole } from "../enums/user-role.enum.js";
import { hasFeature, type FeatureSet } from "../site/features.js";
import {
  pickPublicTranslation,
  type Locale,
  type SiteLocalesLike,
  type TranslationRef,
} from "../site/locale.js";
import { POST_CONTENT_MIN_TO_PUBLISH, POST_TITLE_MIN_TO_PUBLISH } from "./limits.js";
import { parseTiptapDocument, tiptapPlainText } from "./tiptap.js";

/* ---------------------------------------------------------------------------------------------------------
 * Transiciones de estado (propuesta: el diseño define los estados, no las aristas; ver informe M7-01).
 * ------------------------------------------------------------------------------------------------------- */

/**
 * Aristas permitidas. Publicar solo desde borrador; archivar desde borrador o publicada; una archivada vuelve
 * a borrador (para editarla y republicar). No hay `published -> draft`: para retirar una nota se archiva.
 */
export const POST_TRANSITIONS: Readonly<Record<PostStatus, readonly PostTransitionTarget[]>> = {
  draft: ["published", "archived"],
  published: ["archived"],
  archived: ["draft"],
};

/** Roles que operan el blog (arquitectura: "todos"). El superadmin no opera sobre datos de un tenant (D20). */
export const POST_ROLES: readonly UserRole[] = ["owner", "admin", "agent"];

export type PostTransitionCheck =
  | { ok: true; next: PostStatus }
  | { ok: false; code: Extract<ErrorCode, "INVALID_TRANSITION" | "FORBIDDEN"> };

/**
 * Evalúa una transición: `INVALID_TRANSITION` (409) si no existe la arista y `FORBIDDEN` (403) si el rol no
 * opera el blog. La arista se evalúa antes que el rol. Publicar además exige `validatePostPublishable` (422).
 */
export function checkPostTransition(
  from: PostStatus,
  to: PostTransitionTarget,
  role: UserRole,
): PostTransitionCheck {
  if (!POST_TRANSITIONS[from].includes(to)) return { ok: false, code: "INVALID_TRANSITION" };
  if (!POST_ROLES.includes(role)) return { ok: false, code: "FORBIDDEN" };
  return { ok: true, next: to };
}

/* ---------------------------------------------------------------------------------------------------------
 * Publicar.
 * ------------------------------------------------------------------------------------------------------- */

export const POST_PUBLISH_ERROR_CODES = [
  "COVER_REQUIRED",
  "COVER_ALT_REQUIRED",
  "TITLE_REQUIRED",
  "TITLE_TOO_SHORT",
  "EXCERPT_REQUIRED",
  "CONTENT_REQUIRED",
  "CONTENT_TOO_SHORT",
  "CONTENT_INVALID",
  "TRANSLATION_INCOMPLETE",
] as const;
export const PostPublishErrorCodeSchema = z.enum(POST_PUBLISH_ERROR_CODES);
export type PostPublishErrorCode = z.infer<typeof PostPublishErrorCodeSchema>;

export const PostPublishErrorSchema = z.object({
  field: z.string(),
  code: PostPublishErrorCodeSchema,
  message: z.string(),
});
export type PostPublishError = z.infer<typeof PostPublishErrorSchema>;

/**
 * Cuerpo del 422 `PUBLISH_VALIDATION_FAILED` al publicar una nota incompleta: un `ApiFail` con `errors`
 * no vacío (`{ field, code, message }`). El código HTTP-nivel es el mismo que el de las publicaciones.
 */
export const PostPublishValidationFailedSchema = z.object({
  status: z.literal("fail"),
  message: z.string(),
  code: z.literal("PUBLISH_VALIDATION_FAILED"),
  errors: z.array(PostPublishErrorSchema).min(1, "Debe haber al menos un error de validación"),
});
export type PostPublishValidationFailed = z.infer<typeof PostPublishValidationFailedSchema>;

/** Entrada estructural (sirve con filas o con DTOs). `contentJson` es `unknown`: se valida acá. */
export const PublishablePostSchema = z.object({
  coverCloudinaryId: z.string().nullish(),
  translations: z.array(
    z.object({
      locale: ListingLocaleSchema,
      title: z.string().nullish(),
      excerpt: z.string().nullish(),
      coverAlt: z.string().nullish(),
      contentJson: z.unknown().optional(),
      status: TranslationStatusSchema.optional(),
    }),
  ),
});
export type PublishablePost = z.infer<typeof PublishablePostSchema>;

const blank = (v: string | null | undefined): boolean =>
  v === null || v === undefined || v.trim() === "";

/**
 * "Publicar" una nota (borrador -> publicada). Publicable solo con:
 *  - portada, y su texto alternativo en el idioma principal;
 *  - la traducción del idioma principal COMPLETA: título (mín. `POST_TITLE_MIN_TO_PUBLISH`), resumen y cuerpo
 *    válido con al menos `POST_CONTENT_MIN_TO_PUBLISH` caracteres de texto;
 *  - cada traducción `approved` en otro idioma también completa (aparece en el sitio: no puede estar a medias).
 * Función pura: la API la corre antes de la transición (422 `PUBLISH_VALIDATION_FAILED`) y el panel la usa
 * como checklist. `defaultLocale` es el idioma principal del tenant (hoy `es`).
 */
export function validatePostPublishable(
  post: PublishablePost,
  tenant: { defaultLocale?: ListingLocale } = {},
): PostPublishError[] {
  const errors: PostPublishError[] = [];
  const add = (field: string, code: PostPublishErrorCode, message: string) =>
    errors.push({ field, code, message });
  const locale = tenant.defaultLocale ?? DEFAULT_LISTING_LOCALE;

  const contentProblem = (contentJson: unknown): "invalid" | "empty" | "short" | null => {
    const parsed = parseTiptapDocument(contentJson);
    if (!parsed.ok) return "invalid";
    const length = tiptapPlainText(parsed.doc).length;
    if (length === 0) return "empty";
    return length < POST_CONTENT_MIN_TO_PUBLISH ? "short" : null;
  };

  const main = post.translations.find((t) => t.locale === locale);
  const base = `post.translations.${locale}`;
  if (main === undefined || blank(main.title)) {
    add(`${base}.title`, "TITLE_REQUIRED", "El título es obligatorio");
  } else if ((main.title ?? "").trim().length < POST_TITLE_MIN_TO_PUBLISH) {
    add(
      `${base}.title`,
      "TITLE_TOO_SHORT",
      `El título debe tener al menos ${POST_TITLE_MIN_TO_PUBLISH} caracteres`,
    );
  }
  if (main === undefined || blank(main.excerpt)) {
    add(`${base}.excerpt`, "EXCERPT_REQUIRED", "El resumen es obligatorio");
  }
  const mainContent = main === undefined ? "empty" : contentProblem(main.contentJson);
  if (mainContent === "invalid") {
    add(`${base}.contentJson`, "CONTENT_INVALID", "El contenido de la nota no es válido");
  } else if (mainContent === "empty") {
    add(`${base}.contentJson`, "CONTENT_REQUIRED", "La nota necesita contenido");
  } else if (mainContent === "short") {
    add(
      `${base}.contentJson`,
      "CONTENT_TOO_SHORT",
      `El contenido debe tener al menos ${POST_CONTENT_MIN_TO_PUBLISH} caracteres`,
    );
  }

  if (blank(post.coverCloudinaryId)) {
    add("post.coverCloudinaryId", "COVER_REQUIRED", "Elegí una imagen de portada");
  } else if (blank(main?.coverAlt)) {
    add(
      `${base}.coverAlt`,
      "COVER_ALT_REQUIRED",
      "La imagen de portada necesita texto alternativo",
    );
  }

  for (const t of post.translations) {
    if (t.locale === locale || t.status !== "approved") continue;
    if (blank(t.title) || blank(t.excerpt) || contentProblem(t.contentJson) !== null) {
      add(
        `post.translations.${t.locale}`,
        "TRANSLATION_INCOMPLETE",
        `La traducción aprobada (${t.locale}) necesita título, resumen y contenido completos`,
      );
    }
  }
  return errors;
}

/* ---------------------------------------------------------------------------------------------------------
 * Acceso público.
 * ------------------------------------------------------------------------------------------------------- */

export type PublicPostAccess = "ok" | "not_found";

/**
 * Qué responde `GET /public/posts/:locale/:slug` (y qué notas entran en la lista y el sitemap). Función pura:
 *  - feature `blog` inactiva (D1.1: se oculta, no se borra)                    -> `not_found`;
 *  - `published` con traducción pública en ese idioma habilitado               -> `ok`;
 *  - `draft`, `archived`, sin traducción pública en ese idioma, idioma no habilitado -> `not_found`.
 * "Pública" = la del idioma principal, o la `approved` en otro (D1.4; `isTranslationPublic`). 404 también
 * para una nota archivada: no se distingue de una inexistente ni de una de otro tenant (SEC-01).
 */
export function resolvePublicPostAccess<T extends TranslationRef>(
  status: PostStatus,
  translations: readonly T[],
  locale: Locale,
  locales: SiteLocalesLike,
  features: FeatureSet,
): { access: PublicPostAccess; translation: T | null } {
  const blog: FeatureKey = "blog";
  if (!hasFeature(features, blog) || status !== "published") {
    return { access: "not_found", translation: null };
  }
  const translation = pickPublicTranslation(translations, locale, locales);
  return translation === null
    ? { access: "not_found", translation: null }
    : { access: "ok", translation };
}
