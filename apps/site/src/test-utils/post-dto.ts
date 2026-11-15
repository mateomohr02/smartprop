import {
  PublicPostCardDtoSchema,
  PublicPostDetailDtoSchema,
  type PublicPostCardDto,
  type PublicPostDetailDto,
} from "@smartprop/shared/blog";

const POST_ID = "6c5e1f4b-8a7d-4e9b-8d0f-4a5b6c7d8e9f";
const TENANT = "1f0a9c2e-3b4d-4e5f-8a6b-7c8d9e0f1a2b";

/** Tarjeta publica de una nota valida para pruebas (ficticia). Se valida con el schema de `shared`. */
export function makePostCard(overrides: Record<string, unknown> = {}): PublicPostCardDto {
  return PublicPostCardDtoSchema.parse({
    id: POST_ID,
    locale: "es",
    slug: "como-calcular-el-valor-de-tu-casa",
    title: "Cómo calcular el valor de tu casa en 2026",
    excerpt: "Una guía corta para ponerle precio a tu propiedad.",
    cover: { cloudinaryId: `smartprop/${TENANT}/blog/portada`, alt: "Frente de una casa" },
    readingMinutes: 4,
    publishedAt: "2026-11-12T15:00:00.000Z",
    ...overrides,
  });
}

/** Detalle publico de una nota valido para pruebas (ficticio). */
export function makePostDetail(overrides: Record<string, unknown> = {}): PublicPostDetailDto {
  return PublicPostDetailDtoSchema.parse({
    ...makePostCard(),
    metaTitle: "Cómo calcular el valor de tu casa",
    metaDescription: "Guía para estimar el valor de una casa en 2026.",
    contentJson: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Calcular el valor requiere mirar comparables." }],
        },
      ],
    },
    listings: [],
    alternates: [{ locale: "es", slug: "como-calcular-el-valor-de-tu-casa" }],
    updatedAt: "2026-11-13T10:00:00.000Z",
    ...overrides,
  });
}
