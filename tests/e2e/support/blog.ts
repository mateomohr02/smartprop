import { randomUUID } from "node:crypto";
import type { APIRequestContext } from "@playwright/test";
import { expect } from "../fixtures";
import { siteUrlOf, type SiteKey } from "./site";
import type { Api } from "./api";
import { envelope } from "./api";
import { recordRevalidation } from "./revalidation-ledger";
import type { World } from "./world";

/**
 * Ayudas del E2E del blog en el SITIO (M7-04). Las notas se crean por la API del panel (sesion real del owner, con la
 * feature `blog` de la segunda API: `support/features.ts`) y la cache del sitio se invalida como lo hace el worker,
 * con `POST /api/revalidate` y los tags de una nota (`tenant:<id>:posts`, `tenant:<id>:sitemap`, `post:<id>`).
 */

export interface BlogTranslation {
  locale: "es" | "pt" | "en";
  title: string;
  excerpt: string;
  coverAlt?: string;
  status?: "draft" | "approved";
  /** Bloques del documento (el `doc` lo arma `postBody`). */
  blocks?: unknown[];
}

const LOREM =
  "Este texto de prueba es lo bastante largo para que la nota se pueda publicar: habla de como calcular el valor de una casa mirando comparables de la zona, su estado de conservacion y la demanda del barrio.";

export const textNode = (text: string, marks?: unknown[]) => ({
  type: "text",
  text,
  ...(marks ? { marks } : {}),
});
export const paragraph = (...content: unknown[]) => ({ type: "paragraph", content });

/** Documento minimo publicable (mas de 100 caracteres) mas los bloques que pida la prueba. */
export function postBody(...blocks: unknown[]): unknown {
  return { type: "doc", content: [paragraph(textNode(LOREM)), ...blocks] };
}

export const blogImageId = (tenantId: string, name = "portada-e2e"): string =>
  `smartprop/${tenantId}/blog/${name}`;

export interface CreatedPost {
  id: string;
  /** Slug por idioma que asigno la API (se lee del panel). */
  slugs: Partial<Record<"es" | "pt" | "en", string>>;
}

export async function createPost(
  api: Api,
  token: string,
  tenantId: string,
  input: {
    translations: BlogTranslation[];
    listingIds?: string[];
    cover?: boolean;
  },
): Promise<CreatedPost> {
  const result = await api.post("/api/v1/posts", {
    token,
    data: {
      coverCloudinaryId: input.cover === false ? null : blogImageId(tenantId),
      listingIds: input.listingIds ?? [],
      translations: input.translations.map((t) => ({
        locale: t.locale,
        title: t.title,
        excerpt: t.excerpt,
        coverAlt: t.coverAlt ?? "Frente de una casa en venta",
        status: t.status ?? "draft",
        contentJson: postBody(...(t.blocks ?? [])),
      })),
    },
  });
  expect(result.status, JSON.stringify(result.body)).toBe(201);
  const data = envelope(result).data as {
    id: string;
    translations: { locale: "es" | "pt" | "en"; slug: string }[];
  };
  return {
    id: data.id,
    slugs: Object.fromEntries(data.translations.map((t) => [t.locale, t.slug])),
  };
}

export async function transitionPost(
  api: Api,
  token: string,
  postId: string,
  to: "published" | "archived",
): Promise<void> {
  const result = await api.post(`/api/v1/posts/${postId}/transition`, { token, data: { to } });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
}

/** Invalida la cache del sitio de `key` con los tags de una nota (lo que hace el worker tras el job `revalidate`). */
export async function invalidatePosts(
  request: APIRequestContext,
  world: World,
  key: SiteKey,
  postIds: readonly string[] = [],
): Promise<void> {
  const tenant = world.tenants[key];
  const response = await request.post(`${siteUrlOf(key)}/api/revalidate`, {
    headers: {
      authorization: `Bearer ${tenant.revalidateSecret ?? ""}`,
      "idempotency-key": `e2e-blog-${randomUUID()}`,
    },
    data: {
      tags: [
        `tenant:${tenant.id}:posts`,
        `tenant:${tenant.id}:sitemap`,
        `tenant:${tenant.id}:listings`,
        `tenant:${tenant.id}:site`,
        ...postIds.map((id) => `post:${id}`),
      ],
    },
  });
  expect(response.status(), "revalidacion del sitio (blog)").toBe(200);
  recordRevalidation(siteUrlOf(key));
}

export const uniquePostTitle = (label: string): string =>
  `${label} ${randomUUID().slice(0, 8)} para tu casa`;
