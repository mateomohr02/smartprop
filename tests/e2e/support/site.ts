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
import { recordRevalidation } from "./revalidation-ledger";
import type { World } from "./world";

/**
 * Ayudas de las pruebas del SITIO (M4-04): las dos instancias de `apps/site`, la invalidacion de su cache como lo
 * hace el worker (`POST /api/revalidate` con el Bearer del tenant), siembra de publicaciones por la API real y el
 * bloqueo de lo que el navegador de la prueba no debe pedir a internet (fotos de Cloudinary, teselas del mapa).
 */
export type TenantKey = "A" | "B";
/** Sitios de la corrida: A y B (API real, sin features) y Omega (F: produccion, con features; ver `support/omega.ts`). */
export type SiteKey = TenantKey | "F";

export const siteUrlOf = (key: SiteKey): string =>
  key === "A" ? URLS.siteA : key === "B" ? URLS.siteB : URLS.siteF;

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
  key: SiteKey,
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
  recordRevalidation(siteUrlOf(key));
}

/**
 * Compuerta entre el sitio de A y la API (`support/api-gate.mjs`): retiene la RESPUESTA de los pedidos que coinciden con la
 * regla hasta `release()`. La API ya contesto con los datos de ese instante; el sitio los recibe despues. Sirve para provocar
 * a proposito la carrera de ISR: un render que leyo los datos ANTES de un cambio y termina DESPUES de la invalidacion.
 * Mientras hay una regla activa afecta a cualquier pedido que coincida (por eso las reglas llevan un marcador unico).
 */
export const apiGate = {
  /** Retiene las respuestas de `GET <path>` cuya URL contiene `includes`, dejando pasar los primeros `skip` que coinciden. */
  async hold(rule: { path: string; includes: string; skip?: number }): Promise<void> {
    const response = await fetch(`${URLS.apiGate}/__gate/hold`, {
      method: "POST",
      body: JSON.stringify(rule),
    });
    expect(response.status, "compuerta: retener").toBe(204);
  },
  async state(): Promise<{ holding: boolean; held: number }> {
    return (await (await fetch(`${URLS.apiGate}/__gate/state`)).json()) as {
      holding: boolean;
      held: number;
    };
  },
  /** Libera lo retenido y deja de retener. */
  async release(): Promise<void> {
    const response = await fetch(`${URLS.apiGate}/__gate/release`, { method: "POST" });
    expect(response.status, "compuerta: liberar").toBe(204);
  },
};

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

/**
 * Huella de lo que el SITIO de un tenant lee: inmuebles, publicaciones, traducciones, su configuracion y sus
 * trabajos de revalidacion. Dos huellas iguales = nada de lo que el sitio sirve cambio. Es mas estrecha que
 * `TestDb.fingerprint` (que incluye usuarios y auditoria, que una prueba de login puede mover en paralelo).
 */
export async function siteDataFingerprint(db: TestDb, tenantId: string): Promise<string> {
  const parts: unknown[] = [];
  for (const table of [
    "Property",
    "Listing",
    "ListingTranslation",
    "PropertyMedia",
    "TenantSite",
    "OutboxJob",
  ]) {
    parts.push(
      await db.rows(
        `SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text), '[]'::jsonb) AS rows
         FROM "${table}" t WHERE t."tenantId" = $1`,
        [tenantId],
      ),
    );
  }
  return JSON.stringify(parts);
}

/**
 * Huella de la configuracion publicada de un tenant (`TenantSite`): ninguna prueba que no sea de edicion la escribe, asi
 * que sirve para comprobar "B no cambio" aun cuando otras pruebas escriben inventario de B en paralelo.
 */
export async function siteConfigFingerprint(db: TestDb, tenantId: string): Promise<string> {
  return JSON.stringify(
    await db.rows(`SELECT to_jsonb(t) AS row FROM "TenantSite" t WHERE t."tenantId" = $1`, [
      tenantId,
    ]),
  );
}

/** Alternativas `hreflang` declaradas en el `<head>` de la pagina actual (`es-AR`, `pt-BR`, `x-default`). */
export async function hreflangLinks(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const out: Record<string, string> = {};
    for (const link of document.querySelectorAll('link[rel="alternate"][hreflang]')) {
      out[link.getAttribute("hreflang") ?? ""] = link.getAttribute("href") ?? "";
    }
    return out;
  });
}

/** URLs (`<loc>`) de un sitemap en texto, y las alternativas `hreflang` de cada una. */
export function parseSitemap(xml: string): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>();
  for (const block of xml.split("<url>").slice(1)) {
    const loc = /<loc>([^<]+)<\/loc>/.exec(block)?.[1];
    if (!loc) continue;
    const alternates: Record<string, string> = {};
    for (const m of block.matchAll(/<xhtml:link[^>]*hreflang="([^"]+)"[^>]*href="([^"]+)"/g)) {
      alternates[m[1]!] = m[2]!;
    }
    for (const m of block.matchAll(/<xhtml:link[^>]*href="([^"]+)"[^>]*hreflang="([^"]+)"/g)) {
      alternates[m[2]!] = m[1]!;
    }
    out.set(loc, alternates);
  }
  return out;
}

/**
 * HTML de una pagina 404 en forma comparable: sin los `<script>` (el flujo RSC de Next reparte sus chunks en un orden que
 * no es determinista) y con el slug pedido normalizado. Dos 404 con la misma forma comparable son indistinguibles
 * para quien los pide (mismo texto, mismos estilos, misma estructura).
 */
export function comparableNotFound(html: string, requestedSlug: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/g, "")
    .split(requestedSlug)
    .join("X");
}

/**
 * Titulos de TODAS las paginas del listado en la URL actual (sigue el enlace «Siguiente»). El listado se ordena por mas recientes y 12
 * por pagina, y otras pruebas siembran publicaciones en A al mismo tiempo (con el mismo precio por defecto): una publicacion de esta
 * prueba puede no estar en la primera pagina sin que el filtro falle. Cada pagina se pide con `goto` al `href` del enlace.
 */
export async function listedTitlesAcrossPages(page: Page): Promise<string[]> {
  const titles: string[] = [];
  // Tras un envio del formulario la URL cambia antes de que llegue el listado nuevo (mientras tanto la pantalla no trae las tarjetas
  // del filtro): se pide la URL de nuevo y se lee el HTML del servidor, no una transicion a medias.
  await page.goto(page.url());
  for (let visited = 0; visited < 50; visited += 1) {
    await expect(
      page
        .getByRole("article")
        .first()
        .or(page.getByText("No encontramos propiedades con estos filtros")),
    ).toBeVisible();
    titles.push(
      ...(await page.getByRole("article").getByRole("heading", { level: 2 }).allTextContents()),
    );
    const next = page.getByRole("link", { name: "Siguiente" });
    if ((await next.count()) === 0) return titles;
    const href = await next.getAttribute("href");
    await page.goto(new URL(href ?? "", page.url()).href);
  }
  throw new Error("El listado tiene mas de 50 paginas");
}
