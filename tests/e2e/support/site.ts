import { randomUUID } from "node:crypto";
import type { APIRequestContext, Page } from "@playwright/test";
import { expect } from "../fixtures";
import { URLS } from "../environment";
import type { Api } from "./api";
import { loginAs } from "./catalog";
import type { TestDb } from "./db";
import {
  PNG_1X1,
  createPublishable,
  publish,
  setLicense,
  type Draft,
  type DraftOptions,
} from "./inventory";
import type { World } from "./world";

/**
 * Ayudas de las pruebas del SITIO (M4-04): las dos instancias de `apps/site`, la invalidacion de su cache como lo
 * hace el worker (`POST /api/revalidate` con el Bearer del tenant), siembra de publicaciones por la API real y el
 * bloqueo de lo que el navegador de la prueba no debe pedir a internet (fotos de Cloudinary, teselas del mapa).
 */
export type TenantKey = "A" | "B";

export const siteUrlOf = (key: TenantKey): string => (key === "A" ? URLS.siteA : URLS.siteB);

/** Tags de lo que cambia al publicar o editar una publicacion (mismos que `buildRevalidationTags`). */
const tagsFor = (tenantId: string) => [
  `tenant:${tenantId}:listings`,
  `tenant:${tenantId}:sitemap`,
  `tenant:${tenantId}:locations`,
  `tenant:${tenantId}:site`,
];

/**
 * Invalida la cache del sitio de `key` por el endpoint real (`POST /api/revalidate`, secreto propio del tenant).
 * Es lo mismo que hace el worker tras cada cambio; aca se usa cuando la prueba no necesita pasar por el outbox.
 */
export async function invalidateSite(
  request: APIRequestContext,
  world: World,
  key: TenantKey,
): Promise<void> {
  const tenant = world.tenants[key];
  const response = await request.post(`${siteUrlOf(key)}/api/revalidate`, {
    headers: {
      authorization: `Bearer ${tenant.revalidateSecret ?? ""}`,
      "idempotency-key": `e2e-site-${randomUUID()}`,
    },
    data: { tags: tagsFor(tenant.id) },
  });
  expect(response.status(), "revalidacion del sitio").toBe(200);
}

/** Una foto de 1x1 px para toda imagen de Cloudinary y de teselas: el navegador de la prueba no sale a internet. */
export async function stubExternalImages(page: Page): Promise<void> {
  await page.route(/^https:\/\/(res\.cloudinary\.com|tiles\.example\.test)\//, (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: PNG_1X1 }),
  );
}

export interface SeededListing extends Draft {
  /** Slug publico (idioma principal) que asigno la API. */
  slug: string;
  operation: "sale" | "rent";
}

export const OPERATION_PATH = { sale: "venta", rent: "alquiler" } as const;

/** Slug publico de una publicacion, leido de la base (lo asigna la API al crear la traduccion). */
export async function slugOf(db: TestDb, listingId: string): Promise<string> {
  return (
    await db.one<{ slug: string }>(
      `SELECT "slug" FROM "ListingTranslation" WHERE "listingId" = $1 AND "locale" = 'es'`,
      [listingId],
    )
  ).slug;
}

/** Crea una publicacion completa (con foto) en el tenant `key`, la publica y devuelve su URL publica. */
export async function seedListing(
  { api, world, db }: { api: Api; world: World; db: TestDb },
  key: TenantKey,
  options: DraftOptions = {},
): Promise<SeededListing> {
  const tenant = world.tenants[key];
  await setLicense(db, tenant.id);
  const token = await loginAs(api, world, tenant.owner);
  const draft = await createPublishable(api, token, options);
  await publish(api, token, draft.listingId);
  return {
    ...draft,
    slug: await slugOf(db, draft.listingId),
    operation: options.operation ?? "sale",
  };
}

export const detailUrl = (key: TenantKey, listing: SeededListing): string =>
  `${siteUrlOf(key)}/${OPERATION_PATH[listing.operation]}/${listing.slug}`;

/** Titulo unico por prueba: evita que una prueba vea publicaciones de otra (corren en paralelo sobre los mismos tenants). */
export const uniqueTitle = (label: string): string =>
  `${label} ${randomUUID().slice(0, 8)} con quincho`;

/** El texto visible de la pagina (sin etiquetas): para asertar lo que ve una persona, no el marcado. */
export async function bodyText(page: Page): Promise<string> {
  return (await page.locator("body").innerText()).replace(/\s+/g, " ");
}
