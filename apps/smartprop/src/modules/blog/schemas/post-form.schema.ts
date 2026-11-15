import {
  CreatePostSchema,
  DEFAULT_LISTING_LOCALE,
  emptyTiptapDoc,
  type ListingLocale,
  type PostDetailDto,
  type TranslationStatus,
} from "@smartprop/shared";
import { zodResolver } from "@hookform/resolvers/zod";
import type { Resolver } from "react-hook-form";
import type { z } from "zod";

/**
 * Formulario del editor de notas. Se valida con `CreatePostSchema` de `packages/shared` (la misma validacion que
 * repite la API, sin el `tenantId`): longitudes, titulo con letras, portada del blog, hasta 10 publicaciones y el
 * documento del editor con su lista blanca. El cuerpo viaja siempre completo (todas las traducciones cargadas), asi
 * el indice de `translations.<i>` del formulario es el mismo que el de la API y sus errores caen en el campo correcto.
 */
export const PostFormResolverSchema = CreatePostSchema;
export type PostPayload = z.output<typeof CreatePostSchema>;

/** Una traduccion tal como la editan los inputs (todo texto; el schema pasa los vacios a `null`). */
export interface TranslationFormValues {
  locale: ListingLocale;
  title: string;
  excerpt: string;
  metaTitle: string;
  metaDescription: string;
  coverAlt: string;
  status: TranslationStatus;
  /** JSON del editor (Tiptap). Lo normaliza la API; aca se valida la forma antes de enviarlo. */
  contentJson: unknown;
}

export interface PostFormValues {
  coverCloudinaryId: string | null;
  listingIds: string[];
  translations: TranslationFormValues[];
}

export function emptyTranslation(locale: ListingLocale): TranslationFormValues {
  return {
    locale,
    title: "",
    excerpt: "",
    metaTitle: "",
    metaDescription: "",
    coverAlt: "",
    // El idioma principal se publica solo; uno secundario nace borrador hasta que una persona lo apruebe.
    status: locale === DEFAULT_LISTING_LOCALE ? "approved" : "draft",
    contentJson: emptyTiptapDoc(),
  };
}

/** Valores iniciales: nota nueva (solo `es`) o el detalle que devolvio la API (el idioma principal primero). */
export function postToForm(post: PostDetailDto | null): PostFormValues {
  if (post === null) {
    return { coverCloudinaryId: null, listingIds: [], translations: [emptyTranslation("es")] };
  }
  const translations = [...post.translations]
    .sort(
      (a, b) =>
        Number(b.locale === DEFAULT_LISTING_LOCALE) - Number(a.locale === DEFAULT_LISTING_LOCALE),
    )
    .map<TranslationFormValues>((t) => ({
      locale: t.locale,
      title: t.title,
      excerpt: t.excerpt,
      metaTitle: t.metaTitle ?? "",
      metaDescription: t.metaDescription ?? "",
      coverAlt: t.coverAlt ?? "",
      status: t.status,
      contentJson: t.contentJson,
    }));
  return {
    coverCloudinaryId: post.cover?.cloudinaryId ?? null,
    listingIds: post.listings.map((listing) => listing.id),
    translations: translations.length > 0 ? translations : [emptyTranslation("es")],
  };
}

/**
 * Campo de la API (`translations.0.contentJson.content.1.attrs.alt`) -> campo del formulario. Los problemas
 * dentro del documento se juntan en `contentJson` (el editor no tiene un campo por nodo). `null` = sin campo.
 */
export function apiFieldToForm(field: string): string | null {
  const parts = field.split(".");
  if (parts[0] === "coverCloudinaryId") return "coverCloudinaryId";
  if (parts[0] === "listingIds") return "listingIds";
  if (parts[0] === "translations" && /^\d+$/.test(parts[1] ?? "")) {
    const name = parts[2];
    return name === undefined ? null : `translations.${parts[1]}.${name}`;
  }
  return null;
}

/**
 * Resolver del formulario. El tipo de entrada del schema compartido lleva opcionales (`excerpt?`, `metaTitle?`) y
 * `unknown` en los campos que se limpian; el formulario siempre los tiene definidos (`PostFormValues`), asi que se
 * ajusta el tipo aca y en ningun otro lugar. La validacion es la del schema compartido, sin cambios.
 */
export function postFormResolver(): Resolver<PostFormValues, unknown, PostPayload> {
  return zodResolver(PostFormResolverSchema) as unknown as Resolver<
    PostFormValues,
    unknown,
    PostPayload
  >;
}
