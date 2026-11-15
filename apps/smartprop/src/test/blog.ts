import type { PostDetailDto, PostListItemDto } from "@smartprop/shared";

/** Datos de ejemplo del blog para las pruebas (inventados; sin datos reales). */
export const TENANT = "11111111-1111-4111-8111-111111111111";
export const NOW = "2026-11-13T12:00:00.000Z";
export const uuid = (n: number) =>
  `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;

export const COVER_ID = `smartprop/${TENANT}/blog/portada_1`;
export const COVER_URL = `https://res.cloudinary.com/demo/image/upload/${COVER_ID}`;

export function doc(text: string) {
  return {
    type: "doc" as const,
    content: [{ type: "paragraph" as const, content: [{ type: "text" as const, text }] }],
  };
}

export const LONG_TEXT =
  "Calcular el valor de una casa requiere mirar la zona, la antigüedad, los metros cubiertos y el estado general. ".repeat(
    2,
  );

export function listItem(overrides: Partial<PostListItemDto> = {}): PostListItemDto {
  return {
    id: uuid(1),
    status: "published",
    cover: null,
    author: null,
    publishedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    title: "Cómo calcular el valor de tu casa",
    locales: [{ locale: "es", status: "approved" }],
    ...overrides,
  };
}

export function detail(overrides: Partial<PostDetailDto> = {}): PostDetailDto {
  return {
    id: uuid(1),
    status: "draft",
    cover: { cloudinaryId: COVER_ID, url: COVER_URL, thumbnailUrl: COVER_URL },
    author: null,
    publishedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    translations: [
      {
        locale: "es",
        slug: "como-calcular-el-valor-de-tu-casa",
        title: "Cómo calcular el valor de tu casa",
        excerpt: "Guía rápida para estimar el valor de tu casa.",
        metaTitle: null,
        metaDescription: null,
        coverAlt: "Frente de una casa",
        contentJson: doc(LONG_TEXT),
        status: "approved",
      },
    ],
    listings: [],
    ...overrides,
  };
}

export function page<T>(items: T[], total = items.length) {
  return {
    ok: true as const,
    data: { items, page: 1, pageSize: 20, total, totalPages: total === 0 ? 0 : 1 },
  };
}

export const metrics = (rows: { postId: string; views: number }[] = []) => ({
  ok: true as const,
  data: {
    range: {
      from: "2026-10-15",
      to: "2026-11-13",
      granularity: "day",
      timezone: "America/Argentina/Cordoba",
    },
    totals: { views: rows.reduce((n, r) => n + r.views, 0), interactions: 3, shares: 2 },
    items: rows.map((r) => ({
      postId: r.postId,
      title: "Cómo calcular el valor de tu casa",
      status: "published" as const,
      views: r.views,
      interactions: 1,
      shares: 0,
    })),
    hasMore: false,
  },
});
