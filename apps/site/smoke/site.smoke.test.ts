import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makePublicSite } from "../src/test-utils/site-dto";
import { startFakeApi, type FakeApi } from "./fake-api";
import {
  CANONICAL,
  OTHER_TENANT,
  REVALIDATE_SECRET,
  SITE_API_KEY,
  SITE_DIR,
  TENANT,
  getWithHost,
  revalidate,
  siteHits,
  startSite,
  type RunningSite,
} from "./harness";

/**
 * Prueba de humo del sitio COMPILADO contra una API falsa que verifica la firma HMAC: proxy firmado, ISR con
 * tags, `/api/revalidate`, idiomas, 404, noindex, 301 al dominio canonico y que el HTML no traiga scripts de
 * terceros. Requiere `next build` previo. Las paginas de M4-04 (listado, detalle, 410, sitemap) estan en
 * `pages.smoke.test.ts`.
 */
describe("sitio compilado (humo)", () => {
  let api: FakeApi;
  let site: RunningSite;
  let prod: RunningSite;

  beforeAll(async () => {
    if (!existsSync(`${SITE_DIR}.next/BUILD_ID`)) {
      throw new Error(
        "Falta el build: corre `pnpm --filter @smartprop/site build` antes de la prueba de humo",
      );
    }
    api = await startFakeApi({
      tenantId: TENANT,
      siteApiKey: SITE_API_KEY,
      site: makePublicSite(),
    });
    site = await startSite({}, api);
    prod = await startSite({ VERCEL_ENV: "production", NEXT_PUBLIC_SITE_URL: CANONICAL }, api);
    // Las paginas de otras corridas o de otros archivos de humo comparten la cache de ISR de `.next`: se invalida.
    await revalidate(site, [
      `tenant:${TENANT}:site`,
      `tenant:${TENANT}:listings`,
      `tenant:${TENANT}:locations`,
    ]);
  });

  afterAll(async () => {
    await Promise.all([site?.stop(), prod?.stop()]);
    await api?.close();
  });

  describe("proxy firmado e ISR", () => {
    it("la home sale de la API firmada, con tema, idioma, marca y secciones", async () => {
      const res = await fetch(`${site.url}/`);
      const html = await res.text();
      if (res.status !== 200) await new Promise((r) => setTimeout(r, 2000));
      expect(res.status, site.log()).toBe(200);
      expect(html).toContain('<html lang="es-AR"');
      expect(html).toContain("Inmobiliaria Ejemplo");
      expect(html).toContain("Tu proxima casa");
      expect(html).toContain("--color-primary:#1D4ED8");
      expect(html).toContain('href="#contenido"');
      expect(html).toContain('<main id="contenido"');
      // Sin precarga de las 5 fuentes del catalogo (ver lib/theme/fonts.ts).
      expect(html).not.toContain('as="font"');
      // (Sin asertar la cantidad de llamadas: una cache de ISR de una corrida anterior en .next puede servir la home.)
      expect(api.rejected.count).toBe(0);
    });

    it("una segunda visita se sirve de la cache de ISR: no vuelve a llamar a la API", async () => {
      await fetch(`${site.url}/`);
      const before = siteHits(api);
      for (let i = 0; i < 3; i++) expect((await fetch(`${site.url}/`)).status).toBe(200);
      expect(siteHits(api)).toBe(before);
    });

    it("ni la clave HMAC, ni el secreto, ni el tenant llegan al navegador", async () => {
      const html = await (await fetch(`${site.url}/`)).text();
      for (const secret of [SITE_API_KEY, REVALIDATE_SECRET, TENANT])
        expect(html).not.toContain(secret);
    });

    it("sin tracking el HTML no trae banner, scripts de terceros ni cookies", async () => {
      const res = await fetch(`${site.url}/`);
      const html = await res.text();
      expect(html).not.toMatch(
        /googletagmanager|google-analytics|connect\.facebook|fbevents|sp_consent/,
      );
      expect(res.headers.get("set-cookie")).toBeNull();
    });
  });

  describe("cabeceras", () => {
    it("fuera de produccion: noindex, CSP y seguridad; robots bloquea todo", async () => {
      const res = await fetch(`${site.url}/`);
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      const csp = res.headers.get("content-security-policy") ?? "";
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("https://res.cloudinary.com");
      expect(csp).not.toContain("'unsafe-eval'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("x-powered-by")).toBeNull();
      const robots = await (await fetch(`${site.url}/robots.txt`)).text();
      expect(robots).toMatch(/User-Agent: \*\s+Disallow: \//i);
      expect(robots).not.toContain("Sitemap");
    });
  });

  describe("idiomas (D1.4)", () => {
    it("el idioma secundario va con prefijo, en su idioma y con hreflang", async () => {
      const res = await fetch(`${site.url}/pt`);
      const html = await res.text();
      expect(res.status).toBe(200);
      expect(html).toContain('<html lang="pt-BR"');
      expect(html).toContain("Tu proxima casa (pt)");
      expect(html).toContain("Ir para o conteúdo");
      expect(html).toMatch(/hrefLang="es-AR"|hreflang="es-AR"/);
      expect(html).toMatch(/hrefLang="pt-BR"|hreflang="pt-BR"/);
      expect(html).toMatch(/hrefLang="x-default"|hreflang="x-default"/);
      expect(html).toMatch(/rel="canonical" href="[^"]*\/pt"/);
    });

    it("el canonico del idioma principal no lleva prefijo", async () => {
      const html = await (await fetch(`${site.url}/`)).text();
      expect(html).toMatch(/rel="canonical" href="http:\/\/127\.0\.0\.1:\d+\/?"/);
    });

    it("un idioma no habilitado es 404", async () => {
      expect((await fetch(`${site.url}/en`)).status).toBe(404);
    });

    it("/_default pedido a mano es 404 (contenido duplicado)", async () => {
      expect((await fetch(`${site.url}/_default`)).status).toBe(404);
      expect((await fetch(`${site.url}/_default/x`)).status).toBe(404);
    });

    it("una ruta desconocida es 404 dentro del layout del tenant", async () => {
      const res = await fetch(`${site.url}/no-existe/en-ningun-lado`);
      const html = await res.text();
      expect(res.status).toBe(404);
      expect(html).toContain("No encontramos esta página");
      expect(html).toContain("--color-primary:#1D4ED8");
    });
  });

  describe("una llamada firmada a la API por request? (ISR / Data Cache)", () => {
    // Los headers x-sp-nonce/timestamp/signature cambian en cada fetch y Next los incluye en la clave del Data
    // Cache (el fetch nunca acierta): la config se cachea con unstable_cache y las paginas con ISR (lib/api/public.ts).
    it.each([
      ["home", "/"],
      ["idioma secundario", "/pt"],
      ["ruta desconocida", "/no-existe/ruta-uno"],
      ["ruta desconocida profunda", "/a/b/c/d"],
      ["segmento interno", "/_default/cualquiera"],
      ["idioma no habilitado", "/en"],
    ])(
      "%s: el segundo y siguientes pedidos al mismo recurso no llaman a la API",
      async (_n, path) => {
        await fetch(`${site.url}${path}`);
        const before = siteHits(api);
        for (let i = 0; i < 5; i++) await fetch(`${site.url}${path}`);
        expect(siteHits(api)).toBe(before);
      },
    );

    it("URLs desconocidas NUEVAS (infinitas para un bot) no llaman a la API: la config esta en unstable_cache", async () => {
      await fetch(`${site.url}/`); // la config ya esta cacheada
      const before = siteHits(api);
      const unique = String(Date.now());
      for (let i = 0; i < 8; i++) {
        const res = await fetch(`${site.url}/ruta-${unique}-${String(i)}/x`);
        expect(res.status).toBe(404);
      }
      expect(siteHits(api)).toBe(before);
    });

    it("la home en un idioma que aun no se pidio tampoco llama a la API", async () => {
      const before = siteHits(api);
      await fetch(`${site.url}/pt`);
      expect(siteHits(api)).toBe(before);
    });
  });

  describe("POST /api/revalidate", () => {
    const siteTag = `tenant:${TENANT}:site`;

    it("sin secreto o con secreto incorrecto: 401 sin detalle", async () => {
      for (const authorization of [undefined, "Bearer incorrecto", `Basic ${REVALIDATE_SECRET}`]) {
        const res = await revalidate(
          site,
          [siteTag],
          authorization ? { authorization } : { authorization: "" },
        );
        expect(res.status).toBe(401);
        expect(await res.json()).toEqual({
          status: "fail",
          message: "No autorizado",
          code: "UNAUTHORIZED",
        });
      }
    });

    it("rechaza tags de otro tenant y tags desconocidos (400)", async () => {
      expect((await revalidate(site, [`tenant:${OTHER_TENANT}:site`])).status).toBe(400);
      expect((await revalidate(site, ["cualquier-cosa"])).status).toBe(400);
    });

    it("solo acepta POST", async () => {
      const res = await fetch(`${site.url}/api/revalidate`, {
        headers: { authorization: `Bearer ${REVALIDATE_SECRET}` },
      });
      expect(res.status).toBe(405);
    });

    it("FUN-06 (parte sitio): invalidar `tenant:<id>:site` hace que la proxima visita muestre la config nueva", async () => {
      await fetch(`${site.url}/`);
      expect(await (await fetch(`${site.url}/`)).text()).toContain("Tu proxima casa");

      api.setSite(
        makePublicSite({
          version: 4,
          sections: [
            { type: "hero", props: { headline: { es: "Titular NUEVO" }, showSearch: true } },
          ],
        }),
      );
      // Antes de revalidar se sigue sirviendo la version cacheada.
      expect(await (await fetch(`${site.url}/`)).text()).toContain("Tu proxima casa");

      const before = siteHits(api);
      const res = await revalidate(site, [siteTag]);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: "success", data: { revalidated: 1 } });

      const html = await (await fetch(`${site.url}/`)).text();
      expect(html).toContain("Titular NUEVO");
      expect(html).not.toContain("Tu proxima casa");
      expect(siteHits(api)).toBeGreaterThan(before);
    });

    it("repetir la misma Idempotency-Key es 200", async () => {
      const key = { "idempotency-key": "smoke-repetida" };
      expect((await revalidate(site, [siteTag], key)).status).toBe(200);
      expect((await revalidate(site, [siteTag], key)).status).toBe(200);
    });
  });

  describe("301 al dominio canonico (produccion)", () => {
    it.each([
      ["*.vercel.app", "inmobiliaria-ejemplo-abc.vercel.app"],
      ["sin www", "inmobiliaria-ejemplo.com.ar"],
    ])("%s redirige 301 con ruta y query", async (_name, host) => {
      const res = await getWithHost(prod.port, "/pt/venda/casa?x=1", host);
      expect(res.status).toBe(301);
      expect(res.location).toBe(`${CANONICAL}/pt/venda/casa?x=1`);
    });

    it("el host canonico no redirige", async () => {
      const res = await getWithHost(prod.port, "/robots.txt", new URL(CANONICAL).host);
      expect(res.status).toBe(200);
    });

    it("/api/revalidate no se redirige aunque llegue por otro host", async () => {
      const res = await getWithHost(prod.port, "/api/revalidate", "x.vercel.app");
      expect(res.status).toBe(405);
    });
  });

  describe("tenant con tracking (RT-07)", () => {
    it("el HTML inicial no incluye ningun script de terceros aunque el tenant tenga ids; el banner es de cliente", async () => {
      api.setSite(
        makePublicSite({
          tracking: {
            ga4MeasurementId: "G-ABCD1234",
            metaPixelId: "123456789012",
            gtmContainerId: "GTM-ABC123",
          },
        }),
      );
      expect((await revalidate(site, [`tenant:${TENANT}:site`])).status).toBe(200);
      const res = await fetch(`${site.url}/`);
      const html = await res.text();
      expect(res.status).toBe(200);
      expect(html).not.toMatch(
        /googletagmanager\.com\/(gtag|gtm)|connect\.facebook\.net\/[^"]*fbevents/,
      );
      // Los ids son publicos (van en las props del cliente), pero ninguna etiqueta ni host de terceros.
      expect(html).not.toMatch(/googletagmanager|google-analytics|connect.facebook|fbevents/);
      expect(res.headers.get("set-cookie")).toBeNull();
    });
  });
});
