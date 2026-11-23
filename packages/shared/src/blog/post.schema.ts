import { z } from "zod";
import { paginationShape, searchTextSchema } from "../common/pagination.schema.js";
import { defineTableQuery } from "../common/table-query.js";
import {
  DEFAULT_LISTING_LOCALE,
  LISTING_LOCALES,
  ListingLocaleSchema,
  TranslationStatusSchema,
} from "../enums/listing-locale.enum.js";
import {
  POST_STATUSES,
  PostStatusSchema,
  PostTransitionTargetSchema,
} from "../enums/post-status.enum.js";
import { ALT_TEXT_MAX } from "../inventory/limits.js";
import { MediaSignRequestSchema } from "../inventory/media.schema.js";
import { ListingSlugSchema, slugifyTitle } from "../inventory/slug.js";
import { LocaleSchema } from "../site/locale.js";
import {
  MAX_POST_LISTINGS,
  MAX_POST_TRANSLATIONS,
  POST_EXCERPT_MAX,
  POST_META_DESCRIPTION_MAX,
  POST_META_TITLE_MAX,
  POST_TITLE_MAX,
  PUBLIC_POSTS_MAX_PAGE_SIZE,
} from "./limits.js";
import { TiptapDocumentSchema, isBlogCloudinaryId, tiptapDocumentSchemaFor } from "./tiptap.js";

const dateTime = z.iso.datetime();

/* ---------------------------------------------------------------------------------------------------------
 * Entidades (E03). Son la forma de FILA: llevan `tenantId` y NO salen tal cual de la API (los DTOs de
 * `post.dto.ts` y `public.dto.ts` son las listas blancas de salida). `contentJson` es el documento del editor
 * ya normalizado; la base lo guarda como texto (E03) y el módulo de datos lo (de)serializa con
 * `parseTiptapJson`.
 * ------------------------------------------------------------------------------------------------------- */

/** `Post` (E03): la nota. El contenido por idioma vive en `PostTranslation`. */
export const PostSchema = z.object({
  id: z.uuid(),
  tenantId: z.uuid(),
  /** Nulo si el autor ya no existe (baja de usuario, D11). Expand: antes era obligatorio. */
  authorId: z.uuid().nullable(),
  status: PostStatusSchema,
  /** Identificador de Cloudinary de la portada (`smartprop/<tenantId>/blog/...`). */
  coverCloudinaryId: z.string().nullable(),
  /** Primera vez que se publicó; `null` mientras nunca se publicó. */
  publishedAt: dateTime.nullable(),
  createdAt: dateTime,
  updatedAt: dateTime,
});
export type Post = z.infer<typeof PostSchema>;

/**
 * `PostTranslation` (E03): una por idioma. `slug` único por tenant + idioma (lo genera la API del título y no
 * cambia una vez publicada). `status` (`draft`/`approved`) y `coverAlt` NO están en el diccionario de datos:
 * los agrega este contrato (D1.4: "solo se publica el idioma con traducción aprobada"; D1.4/RF: portada con
 * texto alternativo por idioma). Ver el informe de M7-01.
 */
export const PostTranslationSchema = z.object({
  postId: z.uuid(),
  tenantId: z.uuid(),
  locale: ListingLocaleSchema,
  slug: ListingSlugSchema,
  title: z.string().max(POST_TITLE_MAX),
  excerpt: z.string().max(POST_EXCERPT_MAX),
  metaTitle: z.string().max(POST_META_TITLE_MAX).nullable(),
  metaDescription: z.string().max(POST_META_DESCRIPTION_MAX).nullable(),
  coverAlt: z.string().max(ALT_TEXT_MAX).nullable(),
  contentJson: TiptapDocumentSchema,
  status: TranslationStatusSchema,
});
export type PostTranslation = z.infer<typeof PostTranslationSchema>;

/** `PostListing` (E03): una publicación mencionada por la nota. Única por (`postId`, `listingId`). */
export const PostListingSchema = z.object({
  postId: z.uuid(),
  tenantId: z.uuid(),
  listingId: z.uuid(),
});
export type PostListing = z.infer<typeof PostListingSchema>;

/* ---------------------------------------------------------------------------------------------------------
 * Alta y edición (panel).
 * ------------------------------------------------------------------------------------------------------- */

const blankToNull = (v: unknown): unknown => (typeof v === "string" && v.trim() === "" ? null : v);

const optionalText = (label: string, max: number) =>
  z.preprocess(
    blankToNull,
    z
      .string(`${label} debe ser texto`)
      .trim()
      .max(max, `${label} no puede superar los ${max} caracteres`)
      .nullable(),
  );

/**
 * Los schemas de ESCRITURA dependen del tenant: las imágenes (portada y cuerpo) tienen que estar en la
 * carpeta del blog de ESE tenant (`smartprop/<tenantId>/blog/`). El `tenantId` sale de la sesión, nunca del
 * body. Sin `tenantId` solo se valida la forma del identificador (sirve a los formularios del panel).
 */
export function makePostBodySchemas(tenantId?: string) {
  const content = tenantId === undefined ? TiptapDocumentSchema : tiptapDocumentSchemaFor(tenantId);

  const cover = z
    .string("La portada debe ser un identificador de imagen")
    .refine(
      (id) => isBlogCloudinaryId(id, tenantId),
      "La portada tiene que ser una imagen subida al blog de la inmobiliaria",
    )
    .nullable();

  /**
   * Una traducción. No se acepta `slug` (lo genera la API del título; único por tenant + idioma). El
   * borrador admite resumen vacío; para publicar rige `validatePostPublishable`. Sin traducción automática
   * (D1.4): todo el texto lo carga una persona.
   */
  const translationShape = {
    locale: ListingLocaleSchema,
    title: z
      .string("El título es obligatorio")
      .trim()
      .min(1, "El título no puede estar vacío")
      .max(POST_TITLE_MAX, `El título no puede superar los ${POST_TITLE_MAX} caracteres`)
      .refine((t) => slugifyTitle(t) !== "", "El título debe incluir letras o números"),
    excerpt: z
      .string("El resumen debe ser texto")
      .trim()
      .max(POST_EXCERPT_MAX, `El resumen no puede superar los ${POST_EXCERPT_MAX} caracteres`)
      .default(""),
    metaTitle: optionalText("El título SEO", POST_META_TITLE_MAX).default(null),
    metaDescription: optionalText("La descripción SEO", POST_META_DESCRIPTION_MAX).default(null),
    coverAlt: optionalText("El texto alternativo de la portada", ALT_TEXT_MAX).default(null),
    contentJson: content,
  };

  /** Alta: la traducción nace `draft` si no se indica el estado. */
  const translation = z.object({
    ...translationShape,
    status: TranslationStatusSchema.default("draft"),
  });
  /** Actualización: `status` opcional y SIN default (omitirlo conserva el estado actual de la traducción). */
  const translationUpdate = z.object({
    ...translationShape,
    status: TranslationStatusSchema.optional(),
  });

  const translationList = <T extends z.ZodType<{ locale: string }>>(item: T) =>
    z
      .array(item)
      .min(1, "Cargá al menos una traducción")
      .max(MAX_POST_TRANSLATIONS, "Hay demasiadas traducciones")
      .refine(
        (list) => new Set(list.map((t) => t.locale)).size === list.length,
        "Hay idiomas repetidos",
      );

  const listingIds = z
    .array(z.uuid("La publicación no es válida"))
    .max(MAX_POST_LISTINGS, `Una nota puede mencionar hasta ${MAX_POST_LISTINGS} publicaciones`)
    .refine((ids) => new Set(ids).size === ids.length, "Hay publicaciones repetidas");

  /**
   * `POST /posts`. La nota nace `draft`; el autor es el usuario de la sesión. Exige la traducción en el idioma
   * por defecto (`es`): de ella sale el slug. `listingIds` son las publicaciones mencionadas (`PostListing`);
   * la API verifica que sean del tenant (otro tenant = 404).
   */
  const create = z.object({
    coverCloudinaryId: cover.default(null),
    listingIds: listingIds.default([]),
    translations: translationList(translation).refine(
      (list) => list.some((t) => t.locale === DEFAULT_LISTING_LOCALE),
      "Falta la traducción en español",
    ),
  });

  /**
   * `PUT /posts/:id`. El estado solo cambia con `POST /posts/:id/transition`. `translations` hace upsert por
   * idioma (un idioma que no viaja se conserva); `listingIds` y `coverCloudinaryId` reemplazan lo anterior
   * si viajan. El slug de una traducción ya publicada no cambia al editar el título. Al menos un campo.
   */
  const update = z
    .object({
      coverCloudinaryId: cover.optional(),
      listingIds: listingIds.optional(),
      translations: translationList(translationUpdate).optional(),
    })
    .refine(
      (v) =>
        v.coverCloudinaryId !== undefined ||
        v.listingIds !== undefined ||
        v.translations !== undefined,
      "No hay nada para actualizar",
    );

  return { create, update };
}

const bodies = makePostBodySchemas();
/** `POST /posts` (forma; la API usa `makePostBodySchemas(tenantId)`). */
export const CreatePostSchema = bodies.create;
export type CreatePostInput = z.input<typeof CreatePostSchema>;
export type CreatePostBody = z.output<typeof CreatePostSchema>;
/** `PUT /posts/:id` (forma; la API usa `makePostBodySchemas(tenantId)`). */
export const UpdatePostSchema = bodies.update;
export type UpdatePostInput = z.input<typeof UpdatePostSchema>;
export type UpdatePostBody = z.output<typeof UpdatePostSchema>;

/** `POST /posts/:id/transition { to }`: qué aristas existen y quién las ejecuta lo dice `checkPostTransition`. */
export const PostTransitionSchema = z.object({ to: PostTransitionTargetSchema });
export type PostTransition = z.infer<typeof PostTransitionSchema>;

/**
 * Firma de subida de una imagen del blog (portada o cuerpo) a Cloudinary: igual que la de las fotos de
 * inmuebles pero solo imágenes. La respuesta es `MediaSignResponseDto` con `folder = blogCloudinaryFolder(tenantId)`.
 */
export const PostMediaSignRequestSchema = MediaSignRequestSchema.refine((v) => v.type === "image", {
  path: ["type"],
  message: "El blog solo admite imágenes",
});
export type PostMediaSignRequest = z.infer<typeof PostMediaSignRequestSchema>;

/* ---------------------------------------------------------------------------------------------------------
 * Consultas.
 * ------------------------------------------------------------------------------------------------------- */

export const POST_SORT_FIELDS = ["createdAt", "updatedAt", "publishedAt"] as const;

/**
 * D40: columnas de la tabla del blog (panel) que se pueden ordenar y filtrar en la API. LISTA BLANCA. `locale`
 * filtra las notas que tienen traducción en ese idioma; `title` es el del idioma principal.
 */
export const POST_TABLE_COLUMNS = {
  title: { type: "text" },
  status: { type: "enum", values: POST_STATUSES },
  locale: { type: "enum", values: LISTING_LOCALES, sortable: false },
  author: { type: "id", sortable: false },
  publishedAt: { type: "date" },
  createdAt: { type: "date" },
  updatedAt: { type: "date" },
} as const;
export const postTable = defineTableQuery(POST_TABLE_COLUMNS, {
  defaultSort: { field: "updatedAt", dir: "desc" },
});

/**
 * `GET /posts` (panel): filtros por estado, idioma (notas que tienen traducción en ese idioma) y texto
 * (título, sin acentos), con paginación. D40: suma `sort` (`campo:dir,...`) y `f.<columna>` de
 * `POST_TABLE_COLUMNS`, que se combinan con AND con los parámetros anteriores.
 */
export const PostListQuerySchema = postTable.extend(
  z.object({
    ...paginationShape,
    q: searchTextSchema,
    status: PostStatusSchema.optional(),
    locale: ListingLocaleSchema.optional(),
  }),
);
export type PostListQuery = z.infer<typeof PostListQuerySchema>;

/** Tamaño de página por defecto de la lista pública. */
export const PUBLIC_POSTS_DEFAULT_PAGE_SIZE = 12;

/** `GET /public/posts?locale=&page=&pageSize=`. `locale` es obligatorio: no hay respaldo a otro idioma (D1.4). */
export const PublicPostsQuerySchema = z.object({
  locale: LocaleSchema,
  page: paginationShape.page,
  pageSize: z.coerce
    .number("El tamaño de página debe ser un número")
    .int("El tamaño de página debe ser un entero")
    .min(1, "El tamaño mínimo de página es 1")
    .max(PUBLIC_POSTS_MAX_PAGE_SIZE, `El tamaño máximo de página es ${PUBLIC_POSTS_MAX_PAGE_SIZE}`)
    .default(PUBLIC_POSTS_DEFAULT_PAGE_SIZE),
});
export type PublicPostsQuery = z.infer<typeof PublicPostsQuerySchema>;
