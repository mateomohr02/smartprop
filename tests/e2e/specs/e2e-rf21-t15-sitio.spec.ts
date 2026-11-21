import type { BrowserContext, Page } from "@playwright/test";
import { PORTS, URLS } from "../environment";
import { expect, test } from "../fixtures";
import { getWithHost } from "../support/http";
import {
  OMEGA,
  omegaDetailUrl,
  omegaUrl,
  seedOmegaListing,
  uniqueOmegaTitle,
  type OmegaListing,
} from "../support/omega";
import { invalidateSite, stubExternalImages } from "../support/site";

/**
 * M4-05 · RF-21 (consentimiento de cookies y analitica sin cookies), T15 (indexacion de entornos de prueba y de
 * `*.vercel.app`) y schema.org, con el sitio REAL:
 *   - Omega (F): modo produccion, con GA4, Pixel y GTM; la API real le da sus datos.
 *   - A y B: sin tracking y fuera de produccion.
 * El navegador no sale a internet: todo lo de terceros (GTM, GA, Pixel) se intercepta y se CUENTA.
 */

const THIRD_PARTY =
  /^https:\/\/(www\.googletagmanager\.com|www\.google-analytics\.com|region1\.google-analytics\.com|connect\.facebook\.net|www\.facebook\.com)\//;

/** Intercepta (sin red) y registra los pedidos a terceros de analitica y publicidad. */
async function trackThirdParty(page: Page): Promise<string[]> {
  const seen: string[] = [];
  await page.route(THIRD_PARTY, (route) => {
    seen.push(route.request().url());
    return route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: "/* stub */",
    });
  });
  return seen;
}

async function storageOf(
  page: Page,
): Promise<{ local: number; session: number; indexedDb: number }> {
  return page.evaluate(async () => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
    indexedDb: (await indexedDB.databases?.())?.length ?? 0,
  }));
}

const banner = (page: Page) => page.getByRole("region", { name: "Cookies" });

async function ready(page: Page, url: string): Promise<void> {
  await stubExternalImages(page);
  await page.goto(url);
  // El banner viene en el HTML del servidor (no espera a hidratar: ver la prueba "antes de hidratar").
  await expect(banner(page)).toBeVisible();
}

const cookieNames = async (context: BrowserContext): Promise<string[]> =>
  (await context.cookies()).map((c) => `${c.name}=${c.value}`);

test.describe("RF-21 · consentimiento de cookies con GA4, Pixel y GTM (Omega)", () => {
  test("antes de elegir: banner visible, NINGUN pedido a terceros, sin cookies ni storage, en ninguna pagina", async ({
    page,
    context,
    request,
  }) => {
    const thirdParty = await trackThirdParty(page);
    await ready(page, omegaUrl());
    // El HTML crudo no trae etiquetas ni hosts de terceros (aunque el tenant tenga los tres ids).
    const html = await (await request.get(omegaUrl())).text();
    expect(html).not.toMatch(
      /googletagmanager|google-analytics|connect\.facebook|fbevents|gtag\/js/,
    );
    // El banner tiene el mismo peso para aceptar y para rechazar.
    await expect(banner(page).getByRole("button", { name: "Aceptar" })).toBeVisible();
    await expect(banner(page).getByRole("button", { name: "Rechazar" })).toBeVisible();

    for (const url of [`${omegaUrl()}/propiedades`, `${omegaUrl()}/terminos`, omegaUrl()]) {
      await page.goto(url);
      await expect(banner(page)).toBeVisible();
      expect(await cookieNames(context), `${url}: cookies`).toEqual([]);
      expect(await page.evaluate(() => document.cookie), `${url}: document.cookie`).toBe("");
      expect(await storageOf(page), `${url}: storage`).toEqual({
        local: 0,
        session: 0,
        indexedDb: 0,
      });
    }
    expect(thirdParty, "pedidos a terceros antes de elegir").toEqual([]);
  });

  test("rechazar: el banner se va, solo queda la cookie tecnica de la eleccion y nada de terceros carga (ni al navegar ni al recargar)", async ({
    page,
    context,
  }) => {
    const thirdParty = await trackThirdParty(page);
    await ready(page, omegaUrl());
    await banner(page).getByRole("button", { name: "Rechazar" }).click();
    await expect(banner(page)).toHaveCount(0);
    expect(await cookieNames(context)).toEqual(["sp_consent=rejected"]);

    await page.goto(`${omegaUrl()}/propiedades`);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
    expect(await cookieNames(context)).toEqual(["sp_consent=rejected"]);
    expect(await storageOf(page)).toEqual({ local: 0, session: 0, indexedDb: 0 });
    expect(thirdParty).toEqual([]);
  });

  test("aceptar: recien ahora cargan GTM, GA4 y Pixel (con sus ids), sin otras cookies ni storage; la eleccion se recuerda", async ({
    page,
    context,
  }) => {
    const thirdParty = await trackThirdParty(page);
    await ready(page, omegaUrl());
    expect(thirdParty).toEqual([]);
    await banner(page).getByRole("button", { name: "Aceptar" }).click();
    await expect(banner(page)).toHaveCount(0);
    // Esperar por condicion (no por tiempo): los tres scripts de terceros se piden.
    await expect
      .poll(() => thirdParty.some((u) => u.includes(`gtm.js?id=${OMEGA.gtm}`)))
      .toBe(true);
    await expect
      .poll(() => thirdParty.some((u) => u.includes(`gtag/js?id=${OMEGA.ga4}`)))
      .toBe(true);
    await expect.poll(() => thirdParty.some((u) => u.includes("fbevents.js"))).toBe(true);
    // Solo la cookie tecnica propia (los scripts de terceros estan simulados y no escriben nada).
    expect(await cookieNames(context)).toEqual(["sp_consent=accepted"]);
    expect(await storageOf(page)).toEqual({ local: 0, session: 0, indexedDb: 0 });

    // La eleccion persiste: al recargar no hay banner y los scripts se vuelven a cargar.
    thirdParty.length = 0;
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
    await expect
      .poll(() => thirdParty.some((u) => u.includes(`gtag/js?id=${OMEGA.ga4}`)))
      .toBe(true);
  });

  test("'Preferencias de cookies' del pie permite cambiar la eleccion: vuelve a preguntar y deja de cargar terceros", async ({
    page,
    context,
  }) => {
    const thirdParty = await trackThirdParty(page);
    await ready(page, omegaUrl());
    await banner(page).getByRole("button", { name: "Aceptar" }).click();
    // Esperar a que carguen los DOS terceros de este tenant antes de vaciar la lista: con solo el primero, el segundo llegaba
    // despues del vaciado y la prueba lo contaba como "cargado tras revocar" (intermitencia).
    await expect
      .poll(() =>
        [/gtag\/js/, /fbevents\.js/].every((vendor) => thirdParty.some((url) => vendor.test(url))),
      )
      .toBe(true);
    thirdParty.length = 0;
    // Habia aceptado: cambiar la eleccion recarga la pagina (un script ya cargado no se descarga).
    await page
      .getByRole("contentinfo")
      .getByRole("button", { name: "Preferencias de cookies" })
      .click();
    await expect(banner(page)).toBeVisible();
    expect(await cookieNames(context)).toEqual([]);
    expect(thirdParty, "tras revocar y recargar no se carga nada de terceros").toEqual([]);
    await banner(page).getByRole("button", { name: "Rechazar" }).click();
    // Esperar a que el banner se vaya (la eleccion ya se aplico) antes de leer las cookies: leerlas justo despues del
    // clic corria contra el manejador del boton (intermitencia de M5-06, ver la matriz).
    await expect(banner(page)).toHaveCount(0);
    expect(await cookieNames(context)).toEqual(["sp_consent=rejected"]);
  });

  for (const [choice, label] of [
    ["accepted", "Aceptar"],
    ["rejected", "Rechazar"],
  ] as const) {
    test(`el banner viene en el HTML y ${label} responde ANTES de hidratar (sin JavaScript de la pagina): guarda la eleccion, se oculta y no se vuelve a preguntar`, async ({
      page,
      context,
    }) => {
      const thirdParty = await trackThirdParty(page);
      await stubExternalImages(page);
      // Sin los scripts de Next la pagina no hidrata nunca: solo corre el script en linea del <head>.
      await page.route("**/_next/static/**/*.js", (route) => route.abort());
      await page.goto(omegaUrl());
      await expect(banner(page)).toBeVisible();
      expect(await cookieNames(context)).toEqual([]);
      await banner(page).getByRole("button", { name: label }).click();
      expect(await cookieNames(context)).toEqual([`sp_consent=${choice}`]);
      await expect(banner(page)).toBeHidden();
      expect(thirdParty, "sin hidratar no se carga nada de terceros").toEqual([]);

      // Con la pagina normal, la eleccion guardada se respeta: no hay banner y solo carga terceros si acepto.
      await page.unroute("**/_next/static/**/*.js");
      await page.goto(omegaUrl());
      await expect(page.getByRole("contentinfo")).toBeVisible();
      await expect(banner(page)).toBeHidden();
      if (choice === "accepted") await expect.poll(() => thirdParty.length).toBeGreaterThan(0);
      else expect(thirdParty).toEqual([]);
    });
  }
});

test.describe("RF-21 · sin tracking no hay banner, ni cookies, ni storage, ni terceros (A y B)", () => {
  for (const [name, base] of [
    ["A", URLS.siteA],
    ["B", URLS.siteB],
  ] as const) {
    test(`sitio ${name}: home, listado y legales sin banner ni cookies; los pedidos son solo del propio sitio, las fotos y las teselas`, async ({
      page,
      context,
      request,
    }) => {
      const origins = new Set<string>();
      page.on("request", (req) => origins.add(new URL(req.url()).origin));
      await stubExternalImages(page);
      for (const path of [
        "/",
        "/propiedades",
        "/propiedades?vista=mapa",
        "/terminos",
        "/privacidad",
      ]) {
        const response = await page.goto(`${base}${path}`);
        const status = response?.status() ?? 0;
        expect(status, path).toBeLessThan(400);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expect(banner(page)).toHaveCount(0);
        expect(await context.cookies(), `${path}: cookies`).toEqual([]);
        expect(await storageOf(page), `${path}: storage`).toEqual({
          local: 0,
          session: 0,
          indexedDb: 0,
        });
        // Sin "Preferencias de cookies" (no hay nada que elegir).
        await expect(page.getByRole("button", { name: "Preferencias de cookies" })).toHaveCount(0);
        // Ninguna respuesta del sitio fija cookies (sin analitica con cookies, sin IPs).
        const raw = await request.get(`${base}${path}`);
        expect(
          raw.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie"),
          path,
        ).toEqual([]);
      }
      // Los unicos origenes que el navegador contacto: el sitio, las fotos de Cloudinary y las teselas del mapa.
      const allowed = new Set([base, "https://res.cloudinary.com", "https://tiles.example.test"]);
      for (const origin of origins) {
        if (origin.startsWith("data:") || origin.startsWith("blob:")) continue;
        expect(allowed.has(origin), `origen inesperado: ${origin}`).toBe(true);
      }
    });
  }
});

test.describe("T15 · indexacion: fuera de produccion nada se indexa; en produccion si, con politica de bots", () => {
  test("A y B (no produccion): robots.txt bloquea todo, X-Robots-Tag y meta noindex en home, listado, detalle y 404; sin 301 a otro host", async ({
    page,
    request,
  }) => {
    for (const [name, base, port] of [
      ["A", URLS.siteA, PORTS.siteA],
      ["B", URLS.siteB, PORTS.siteB],
    ] as const) {
      const robots = await request.get(`${base}/robots.txt`);
      expect(robots.status(), name).toBe(200);
      const body = (await robots.text()).replace(/\r/g, "");
      expect(body, name).toMatch(/User-Agent: \*\s*\nDisallow: \//i);
      expect(body, `${name}: no permite nada`).not.toMatch(/^Allow:/im);
      expect(body, `${name}: sin sitemap`).not.toMatch(/^Sitemap:/im);
      for (const path of ["/", "/propiedades", "/terminos", "/venta/no-existe-en-ningun-lado"]) {
        const response = await request.get(`${base}${path}`);
        expect(response.headers()["x-robots-tag"], `${name} ${path} X-Robots-Tag`).toMatch(
          /noindex/,
        );
      }
      await stubExternalImages(page);
      for (const path of ["/", "/propiedades", "/venta/no-existe-en-ningun-lado"]) {
        await page.goto(`${base}${path}`);
        await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute(
          "content",
          /noindex/,
        );
      }
      // No hay dominio canonico que forzar: un host cualquiera (p. ej. *.vercel.app) se sirve, noindex, sin 301.
      const vercel = await getWithHost(`${base}/`, "alfa-beta-123.vercel.app");
      expect(vercel.status, `${name}: sin 301 fuera de produccion`).toBe(200);
      expect(vercel.headers["x-robots-tag"]).toMatch(/noindex/);
      void port;
    }
  });

  test("produccion (Omega): robots.txt permite los bots de busqueda y de usuario, bloquea los que solo entrenan y publica el sitemap", async ({
    request,
  }) => {
    const robots = await request.get(`${omegaUrl()}/robots.txt`);
    expect(robots.status()).toBe(200);
    const text = (await robots.text()).replace(/\r/g, "");
    // Grupos: cada bot de busqueda o de accion del usuario con Allow: / y los Disallow repetidos.
    // (varios User-Agent seguidos comparten las reglas que les siguen)
    const groups = parseRobots(text);
    const groupOf = (bot: string): string | undefined =>
      groups.find((g) => g.agents.includes(bot))?.rules;
    for (const bot of [
      "Googlebot",
      "Bingbot",
      "OAI-SearchBot",
      "ChatGPT-User",
      "Claude-SearchBot",
      "Claude-User",
      "PerplexityBot",
      "Perplexity-User",
    ]) {
      const group = groupOf(bot);
      expect(group, `${bot} tiene su grupo; robots.txt:\n${text}`).toBeTruthy();
      expect(group, `${bot} permite el sitio`).toMatch(/^Allow: \/$/m);
      expect(group, `${bot} no entra a /api/`).toMatch(/^Disallow: \/api\/$/m);
      expect(group, `${bot} no indexa URLs con query`).toMatch(/^Disallow: \/\*\?$/m);
    }
    // Bots que solo entrenan modelos: bloqueados por completo (y los de busqueda del mismo proveedor siguen abiertos).
    for (const bot of ["GPTBot", "ClaudeBot", "Google-Extended", "CCBot"]) {
      const group = groupOf(bot);
      expect(group, `${bot} tiene su grupo`).toBeTruthy();
      expect(group, `${bot} bloqueado`).toMatch(/^Disallow: \/$/m);
      expect(group, `${bot} sin Allow`).not.toMatch(/^Allow:/m);
    }
    // El resto: abierto salvo la API y las URLs con query.
    expect(groupOf("*")).toMatch(/^Allow: \/$/m);
    // El sitemap con el origen canonico.
    expect(text).toMatch(
      new RegExp(`^Sitemap: ${omegaUrl().replace(/[.:/]/g, "\\$&")}/sitemap\\.xml$`, "m"),
    );
  });

  test("produccion (Omega): 301 al dominio canonico desde *.vercel.app y desde cualquier host, con ruta y query; el Host nunca se refleja", async () => {
    const canonical = new URL(omegaUrl());
    for (const host of [
      "omega-abc123.vercel.app",
      "omega.example.com",
      "www.otro-dominio.com.ar",
      "evil.example.net",
    ]) {
      const res = await getWithHost(`${omegaUrl()}/pt/venda/casa?x=1`, host);
      expect(res.status, host).toBe(301);
      // Next entrega la ruta relativa cuando el origen canonico coincide con el del propio proceso (aca el puerto de PORTS.siteF);
      // el valor ABSOLUTO contra un dominio distinto del proceso lo verifica el humo del sitio (`site.smoke.test.ts`).
      expect([`${canonical.origin}/pt/venda/casa?x=1`, "/pt/venda/casa?x=1"], host).toContain(
        res.location,
      );
      expect(res.body, `${host}: no se refleja en el cuerpo`).not.toContain(host);
    }
    // En el host canonico no hay redireccion.
    const ok = await getWithHost(`${omegaUrl()}/robots.txt`, canonical.host);
    expect(ok.status).toBe(200);
    // El webhook del worker y los metodos que no son GET/HEAD nunca se redirigen.
    const revalidate = await getWithHost(`${omegaUrl()}/api/revalidate`, "x.vercel.app");
    expect(revalidate.status).not.toBe(301);
    const post = await getWithHost(`${omegaUrl()}/propiedades`, "x.vercel.app", { method: "POST" });
    expect(post.status).not.toBe(301);
  });

  test("produccion (Omega): se indexa (sin noindex en el meta) la home y el detalle; el listado con filtros, el 404 y el aviso 410 no; el canonico sale del origen configurado", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    const listing = await seedOmegaListing(
      { api, world, db },
      { title: uniqueOmegaTitle("Casa indexable") },
    );
    const gone = await seedOmegaListing(
      { api, world, db },
      { title: uniqueOmegaTitle("Casa ya vendida"), final: "closed" },
    );
    await invalidateSite(request, world, "F");
    await stubExternalImages(page);

    for (const url of [omegaUrl(), omegaDetailUrl(listing, "es"), `${omegaUrl()}/propiedades`]) {
      // El sitio de produccion (build propio, `VERCEL_ENV=production`) no manda `X-Robots-Tag`: se indexa.
      expect(
        (await request.get(url)).headers()["x-robots-tag"],
        `${url}: X-Robots-Tag`,
      ).toBeUndefined();
      await page.goto(url);
      const robots = await page.locator('meta[name="robots"]').count();
      if (robots > 0) {
        await expect(page.locator('meta[name="robots"]').first()).not.toHaveAttribute(
          "content",
          /noindex/,
        );
      }
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
        "href",
        new RegExp(`^http://127[.]0[.]0[.]1:${String(PORTS.siteF)}`),
      );
    }
    // No se indexan: listado filtrado, vista de mapa, 404 y 410.
    for (const url of [
      `${omegaUrl()}/propiedades?operacion=venta`,
      `${omegaUrl()}/propiedades?vista=mapa`,
      `${omegaUrl()}/venta/no-existe-en-ningun-lado`,
      omegaDetailUrl(gone, "es"),
    ]) {
      await page.goto(url);
      await expect(page.locator('meta[name="robots"]').first(), url).toHaveAttribute(
        "content",
        /noindex/,
      );
    }
    expect((await request.get(omegaDetailUrl(gone, "es"))).status()).toBe(410);
    expect((await request.get(`${omegaUrl()}/venta/no-existe-en-ningun-lado`)).status()).toBe(404);
    // El sitemap de produccion lleva las publicadas con el origen canonico y NO las cerradas ni las URLs filtradas.
    const xml = await (await request.get(`${omegaUrl()}/sitemap.xml`)).text();
    expect(xml).toContain(omegaDetailUrl(listing, "es"));
    expect(xml).not.toContain(gone.slug.es);
    expect(xml).not.toMatch(/<loc>[^<]*\?/);
    expect(xml).not.toContain("no-disponible");
  });
});

/** Grupos de un robots.txt: los `User-Agent` consecutivos y las reglas (`Allow`/`Disallow`) que les siguen. */
function parseRobots(text: string): { agents: string[]; rules: string }[] {
  const groups: { agents: string[]; rules: string[] }[] = [];
  let current: { agents: string[]; rules: string[] } | null = null;
  let lastWasAgent = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const agent = /^User-Agent:\s*(.+)$/i.exec(line);
    if (agent) {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(agent[1]!.trim());
      lastWasAgent = true;
    } else {
      current?.rules.push(line);
      lastWasAgent = false;
    }
  }
  return groups.map((g) => ({ agents: g.agents, rules: g.rules.join("\n") }));
}

/** Todos los bloques JSON-LD del HTML. */
function jsonLdBlocks(html: string): Record<string, unknown>[] {
  return [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map(
    (m) => JSON.parse(m[1]!) as Record<string, unknown>,
  );
}

test.describe("schema.org del sitio (RF-01, SEO)", () => {
  test.describe.configure({ mode: "serial" });
  let exact: OmegaListing;
  let hostile: OmegaListing;
  const hostileTitle = `Casa </script><script>alert(1)</script> & "comillas" ${Math.random().toString(36).slice(2, 7)}`;

  test("preparacion", async ({ api, world, db, request }) => {
    exact = await seedOmegaListing(
      { api, world, db },
      {
        title: uniqueOmegaTitle("Casa con ubicacion publica"),
        address: "Calle Publica 4321",
        geo: { lat: -32.05, lng: -60.35 },
        showExactLocation: true,
        priceAmount: 17_500_000,
      },
    );
    hostile = await seedOmegaListing(
      { api, world, db },
      {
        title: hostileTitle,
        description:
          "Descripcion con </script><b>html</b> y bastante mas texto para llegar al minimo de caracteres exigido",
      },
    );
    await invalidateSite(request, world, "F");
  });

  test("detalle: RealEstateListing con Offer (precio entero + moneda), url absoluta y lengua; con ubicacion exacta, direccion y coordenadas", async ({
    request,
  }) => {
    const html = await (await request.get(omegaDetailUrl(exact, "es"))).text();
    const [ld] = jsonLdBlocks(html);
    expect(ld).toMatchObject({
      "@context": "https://schema.org",
      "@type": "RealEstateListing",
      inLanguage: "es-AR",
      url: omegaDetailUrl(exact, "es"),
      offers: { "@type": "Offer", price: "175000", priceCurrency: "USD" },
    });
    expect((ld as { name?: string }).name).toContain("Casa con ubicacion publica");
    const text = JSON.stringify(ld);
    expect(text).toContain("Calle Publica 4321");
    expect(text).toMatch(/-32\.05/);
    expect(text).toMatch(/-60\.35/);
  });

  test("un titulo o descripcion con </script> no rompe la etiqueta ni inyecta HTML (los datos van escapados)", async ({
    request,
    page,
  }) => {
    const html = await (await request.get(omegaDetailUrl(hostile, "es"))).text();
    // El unico </script> que cierra cada bloque JSON-LD es el propio: el contenido no puede cerrarlo antes.
    for (const block of html.matchAll(
      /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
    )) {
      expect(block[1]).not.toMatch(/<\/script|<script|<b>/i);
      expect(() => JSON.parse(block[1]!)).not.toThrow();
    }
    expect(html).not.toContain("<script>alert(1)</script>");
    // En el navegador el texto se ve literal y no se ejecuta nada.
    let dialog = false;
    page.on("dialog", () => {
      dialog = true;
    });
    await stubExternalImages(page);
    await page.goto(omegaDetailUrl(hostile, "es"));
    await expect(page.getByRole("heading", { level: 1 })).toContainText("alert(1)");
    expect(dialog).toBe(false);
  });

  test("home: Organization de la inmobiliaria (nombre, url canonica, telefono), sin datos de agentes", async ({
    request,
    world,
  }) => {
    const html = await (await request.get(omegaUrl())).text();
    const org = jsonLdBlocks(html).find(
      (b) => b["@type"] === "RealEstateAgent" || b["@type"] === "Organization",
    );
    expect(org, "hay un bloque Organization").toBeTruthy();
    expect(org).toMatchObject({ name: OMEGA.brand });
    expect(String(org?.url)).toMatch(new RegExp(`^http://127[.]0[.]0[.]1:${String(PORTS.siteF)}`));
    expect(JSON.stringify(org)).toContain(OMEGA.phone);
    for (const user of [world.tenants.F.owner, world.tenants.F.agent!]) {
      expect(html).not.toContain(user.email);
    }
  });
});
