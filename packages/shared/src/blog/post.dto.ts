import { z } from "zod";
import { ListingLocaleSchema, TranslationStatusSchema } from "../enums/listing-locale.enum.js";
import { ListingStatusSchema } from "../enums/listing-status.enum.js";
import { PostStatusSchema } from "../enums/post-status.enum.js";
import { UserRefSchema } from "../inventory/listing.dto.js";
import { paginatedSchema } from "../inventory/paginated.dto.js";
import { ListingSlugSchema } from "../inventory/slug.js";
import { LocaleSchema } from "../site/locale.js";
import { PublicListingCardDtoSchema } from "../site/public/listing.dto.js";
import { ALT_TEXT_MAX } from "../inventory/limits.js";
import {
  POST_EXCERPT_MAX,
  POST_META_DESCRIPTION_MAX,
  POST_META_TITLE_MAX,
  POST_TITLE_MAX,
  MAX_POST_LISTINGS,
} from "./limits.js";
import { TiptapDocumentSchema } from "./tiptap.js";

const dateTime = z.iso.datetime();

/* ---------------------------------------------------------------------------------------------------------
 * PANEL (`/posts`). Lista blanca: sin `tenantId`. El autor es `{ id, name }` (nunca email ni rol), como el
 * agente de una publicación. Solo lo ven los usuarios del tenant.
 * ------------------------------------------------------------------------------------------------------- */

/** Portada para el panel: el id y las URL derivadas de Cloudinary (como `PropertyMediaDto`). */
export const PostCoverDtoSchema = z.object({
  cloudinaryId: z.string(),
  url: z.url(),
  thumbnailUrl: z.url(),
});
export type PostCoverDto = z.infer<typeof PostCoverDtoSchema>;

export const PostTranslationDtoSchema = z.object({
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
export type PostTranslationDto = z.infer<typeof PostTranslationDtoSchema>;

/** Idioma cargado de una nota y si está aprobado (columna de idiomas de la lista). */
export const PostLocaleSummarySchema = z.object({
  locale: ListingLocaleSchema,
  status: TranslationStatusSchema,
});
export type PostLocaleSummary = z.infer<typeof PostLocaleSummarySchema>;

const postBaseShape = {
  id: z.uuid(),
  status: PostStatusSchema,
  cover: PostCoverDtoSchema.nullable(),
  author: UserRefSchema.nullable(),
  /** Primera publicación; `null` si nunca se publicó. */
  publishedAt: dateTime.nullable(),
  createdAt: dateTime,
  updatedAt: dateTime,
};

/**
 * Fila de `GET /posts`. `title` es el del idioma principal (o el primero que exista); sin cuerpo: la lista
 * no transporta el documento.
 */
export const PostListItemDtoSchema = z.object({
  ...postBaseShape,
  title: z.string().nullable(),
  locales: z.array(PostLocaleSummarySchema),
});
export type PostListItemDto = z.infer<typeof PostListItemDtoSchema>;

/** `GET /posts` paginado. */
export const PostListDtoSchema = paginatedSchema(PostListItemDtoSchema);
export type PostListDto = z.infer<typeof PostListDtoSchema>;

/** Publicación mencionada por la nota (`PostListing`), con lo mínimo para listarla en el editor. */
export const PostListingRefDtoSchema = z.object({
  id: z.uuid(),
  title: z.string().nullable(),
  status: ListingStatusSchema,
});
export type PostListingRefDto = z.infer<typeof PostListingRefDtoSchema>;

/**
 * `GET /posts/:id` (P: editor del blog). Es también la respuesta de `POST /posts`, `PUT /posts/:id` y
 * `POST /posts/:id/transition`. Lleva todas las traducciones con su documento.
 */
export const PostDetailDtoSchema = z.object({
  ...postBaseShape,
  translations: z.array(PostTranslationDtoSchema),
  listings: z.array(PostListingRefDtoSchema).max(MAX_POST_LISTINGS),
});
export type PostDetailDto = z.infer<typeof PostDetailDtoSchema>;

/* ---------------------------------------------------------------------------------------------------------
 * PÚBLICO (`/public/posts*`). Lista blanca pensada para un visitante anónimo:
 *  - SIN `tenantId`, `authorId` ni datos del autor: el diseño no define mostrarlo (`User.name` es 🔴, D10).
 *    Mostrar al autor = decisión nueva. El `Article` de schema.org usa la inmobiliaria como autor y editor.
 *  - SIN estado, ni `status` de la traducción, ni `PostListing` crudo.
 *  - El `id` de la nota SÍ es público: lo necesitan el beacon (`postId`) y el tag de caché `post:<id>`.
 * ------------------------------------------------------------------------------------------------------- */

/** Portada pública: `alt` ya viene resuelto (el del idioma pedido, con respaldo al principal). */
export const PublicPostCoverSchema = z.object({
  cloudinaryId: z.string(),
  alt: z.string().max(ALT_TEXT_MAX).nullable(),
});
export type PublicPostCover = z.infer<typeof PublicPostCoverSchema>;

/** Tarjeta de `GET /public/posts` y de la sección "Del blog" (cache tag `tenant:<id>:posts`). */
export const PublicPostCardDtoSchema = z.object({
  id: z.uuid(),
  /** Idioma al que corresponden `slug`, `title` y `excerpt` (el pedido; sin respaldo: D1.4). */
  locale: LocaleSchema,
  slug: ListingSlugSchema,
  title: z.string().max(POST_TITLE_MAX),
  excerpt: z.string().max(POST_EXCERPT_MAX),
  cover: PublicPostCoverSchema.nullable(),
  /** "N min de lectura" (S5), calculado con `tiptapReadingMinutes`. */
  readingMinutes: z.number().int().min(1),
  publishedAt: dateTime,
});
export type PublicPostCardDto = z.infer<typeof PublicPostCardDtoSchema>;

/** `GET /public/posts`: `{ items, page, pageSize, total, totalPages }`, de la más reciente a la más antigua. */
export const PublicPostsPageDtoSchema = paginatedSchema(PublicPostCardDtoSchema);
export type PublicPostsPageDto = z.infer<typeof PublicPostsPageDtoSchema>;

/** Traducción pública de la nota en otro idioma: alimenta el selector de idioma y `hreflang`. */
export const PublicPostAlternateSchema = z.object({
  locale: LocaleSchema,
  slug: ListingSlugSchema,
});
export type PublicPostAlternate = z.infer<typeof PublicPostAlternateSchema>;

/**
 * `GET /public/posts/:locale/:slug` (cache tags `post:<id>` y `tenant:<id>:listings`). Solo existe para una
 * nota `published` con traducción pública en ese idioma y con la feature `blog` activa; en cualquier otro caso
 * 404 `NOT_FOUND` (`resolvePublicPostAccess`).
 *
 * `contentJson` es el documento NORMALIZADO: el sitio lo renderiza con componentes React por tipo de nodo
 * (nunca como HTML). `listings` trae las tarjetas de las publicaciones mencionadas que siguen `published` y
 * con traducción pública en ese idioma; una tarjeta del cuerpo (`listingCard`) cuyo id no está acá no se
 * dibuja. `metaTitle`/`metaDescription` ya vienen resueltos (si no se cargaron: título y resumen).
 */
export const PublicPostDetailDtoSchema = z.object({
  id: z.uuid(),
  locale: LocaleSchema,
  slug: ListingSlugSchema,
  title: z.string().max(POST_TITLE_MAX),
  excerpt: z.string().max(POST_EXCERPT_MAX),
  metaTitle: z.string().max(POST_TITLE_MAX),
  metaDescription: z.string().max(POST_EXCERPT_MAX),
  cover: PublicPostCoverSchema.nullable(),
  contentJson: TiptapDocumentSchema,
  listings: z.array(PublicListingCardDtoSchema).max(MAX_POST_LISTINGS),
  readingMinutes: z.number().int().min(1),
  /** Todos los idiomas públicos de esta nota, incluido el actual. */
  alternates: z.array(PublicPostAlternateSchema).min(1),
  publishedAt: dateTime,
  /** Para `dateModified` de schema.org. */
  updatedAt: dateTime,
});
export type PublicPostDetailDto = z.infer<typeof PublicPostDetailDtoSchema>;
