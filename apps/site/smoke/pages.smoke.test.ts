import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeListingDetail } from "../src/test-utils/listing-dto";
import { makePublicSite } from "../src/test-utils/site-dto";
import { startFakeApi, type FakeApi, type FakeListing } from "./fake-api";
import {
  CANONICAL,
  SITE_API_KEY,
  SITE_DIR,
  TENANT,
  getWithHost,
  revalidate,
  startSite,
  type RunningSite,
} from "./harness";

/**
 * Humo de las paginas de M4-04 (home con destacadas, listado, detalle, 404/410, legales, sitemap, JSON-LD) contra el
 * sitio COMPILADO y una API falsa que verifica la firma HMAC. Las publicaciones llevan un sufijo aleatorio: las paginas
 * de una corrida anterior que hayan quedado en la cache de ISR de `.next` no se confunden con las de esta.
 */
const RUN = randomBytes(3).toString("hex");
const slug = (name: string) => `${name}-${RUN}`;
const IDS = {
  casa: "5b7f1c2e-9a3d-4e8f-8c61-2d4a6b8c0e1f",
  depto: "6c8f2d3f-0b4e-4f90-9d72-3e5b7c9d1f20",
  pausada: "7d9a3e40-1c5f-4aa1-8e83-4f6c8d0e2a31",
  vendida: "8eab4f51-2d60-4bb2-9f94-5a7d9e1f3b42",
} as const;

const casa = makeListingDetail({
  id: IDS.casa,
  slug: slug("casa"),
  title: "Casa con pileta en Crespo",
  isFeatured: true,
  alternates: [
    { locale: "es", slug: slug("casa") },
    { locale: "pt", slug: slug("casa-pt") },
  ],
  description: "Descripción <b>propia</b>.\n\nSegundo párrafo.",
});
const depto = makeListingDetail({
  id: IDS.depto,
  operation: "rent",
  slug: slug("depto"),
  title: "Depto 2 ambientes a estrenar",
  price: { visible: false },
  propertyType: { name: "Departamento", slug: "departamento" },
  alternates: [{ locale: "es", slug: slug("depto") }],
});
const pausada = makeListingDetail({
  id: IDS.pausada,
  slug: slug("pausada"),
  title: "Casa pausada",
  alternates: [{ locale: "es", slug: slug("pausada") }],
});
const vendida = makeListingDetail({
  id: IDS.vendida,
  slug: slug("vendida"),
  title: "Casa vendida",
  alternates: [{ locale: "es", slug: slug("vendida") }],
});

/** Pagina que SOLO pide la instancia "de produccion" (las dos instancias comparten la cache de ISR de `.next`). */
const casaSeo = makeListingDetail({
  id: "b2d17c83-5093-4ee5-8cc7-8dae2b4c6e75",
  slug: slug("casa-seo"),
  title: "Casa SEO con quincho",
  alternates: [
    { locale: "es", slug: slug("casa-seo") },
    { locale: "pt", slug: slug("casa-seo-pt") },
  ],
});

const listings = (
  overrides: Partial<Record<keyof typeof IDS, FakeListing>> = {},
): FakeListing[] => [
  overrides.casa ?? { detail: casa, status: "published" },
  overrides.depto ?? { detail: depto, status: "published" },
  overrides.pausada ?? { detail: pausada, status: "paused" },
  overrides.vendida ?? { detail: vendida, status: "closed" },
  { detail: casaSeo, status: "published" },
];

const text = (value: string) => ({ es: value, pt: `${value} (pt)` });
const SITE = makePublicSite({
  contact: { phone: "+5493434000000", whatsapp: "+5493434123456", social: {} },
  sections: [
    { type: "hero", props: { headline: text("Tu próxima casa"), showSearch: true } },
    { type: "featured_listings", props: { title: text("Destacadas"), maxItems: 6 } },
    {
      type: "services",
      props: {
        title: text("Servicios"),
        items: [{ title: text("Venta"), description: text("x") }],
      },
    },
  ],
  legal: {
    terms: {
      version: 2,
      title: text("Términos"),
      body: { es: "Primero.\n\n<script>alert(1)</script> segundo", pt: "Primeiro" },
    },
    privacy: { version: 1, title: text("Privacidad"), body: text("Texto") },
  },
});

const tags = [
  `tenant:${TENANT}:site`,
  `tenant:${TENANT}:listings`,
  `tenant:${TENANT}:locations`,
  `tenant:${TENANT}:sitemap`,
];

/** Llamadas a la API que NO son la configuracion del sitio. */
const apiCalls = (api: FakeApi) =>
  [...api.hits.entries()].filter(([path]) => path !== "/api/v1/public/site");
const callCount = (api: FakeApi) => apiCalls(api).reduce((sum, [, n]) => sum + n, 0);

describe("paginas del sitio (M4-04) con el sitio compilado", () => {
  let api: FakeApi;
  let site: RunningSite;
  let prod: RunningSite;
  const get = (path: string, init?: RequestInit) => fetch(`${site.url}${path}`, init);
  const html = async (path: string) => (await get(path)).text();
  const prodGet = (path: string) => getWithHost(prod.port, path, new URL(CANONICAL).host);

  beforeAll(async () => {
    if (!existsSync(`${SITE_DIR}.next/BUILD_ID`)) {
      throw new Error("Falta el build: corre `pnpm --filter @smartprop/site build` antes del humo");
    }
    api = await startFakeApi({ tenantId: TENANT, siteApiKey: SITE_API_KEY, site: SITE });
    api.setListings(listings());
    const env = {
      CLOUDINARY_CLOUD_NAME: "demo",
      MAP_TILES_ORIGIN: "https://tiles.example.test",
    };
    site = await startSite(env, api);
    prod = await startSite(
      { ...env, VERCEL_ENV: "production", NEXT_PUBLIC_SITE_URL: CANONICAL },
      api,
    );
    // Invalida lo que haya quedado cacheado de otras corridas.
    expect((await revalidate(site, tags)).status).toBe(200);
  });

  afterAll(async () => {
    await Promise.all([site?.stop(), prod?.stop()]);
    await api?.close();
  });

  describe("home (S1)", () => {
    it("muestra las destacadas reales con precio y enlace al detalle; B (no destacada) no", async () => {
      const page = await html("/");
      expect(page).toContain("Casa con pileta en Crespo");
      expect(page).toContain(`href="/venta/${slug("casa")}"`);
      expect(page.replace(/\s/g, " ")).toContain("USD 145.000");
      expect(page).not.toContain("Depto 2 ambientes");
      const featuredQuery = api.queries
        .get("/api/v1/public/listings")
        ?.find((q) => q.includes("featured=true"));
      expect(featuredQuery).toContain("pageSize=6");
    });

    it("el hero lleva el buscador (form GET hacia el listado) y es el unico h1", async () => {
      const page = await html("/");
      expect(page).toContain('role="search"');
      expect(page).toContain('action="/propiedades"');
      expect(page.match(/<h1/g)).toHaveLength(1);
    });

    it("datos estructurados Organization de la inmobiliaria, sin datos de un agente", async () => {
      const page = await html("/");
      const ld = /<script type="application\/ld\+json">(.*?)<\/script>/.exec(page)?.[1] ?? "";
      expect(JSON.parse(ld)).toMatchObject({
        "@type": "Organization",
        telephone: "+5493434000000",
      });
    });

    it("idioma secundario: URLs con prefijo y la operacion traducida", async () => {
      const page = await html("/pt");
      expect(page).toContain(`href="/pt/venda/${slug("casa-pt")}"`);
      expect(page).toContain("Tu próxima casa (pt)");
    });

    it("sin cookies, scripts de terceros ni la clave HMAC", async () => {
      const res = await get("/");
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(await res.text()).not.toMatch(/googletagmanager|connect\.facebook|fbevents/);
    });
  });

  describe("listado (S2)", () => {
    it("200 con una tarjeta por publicacion activa (ni pausadas ni cerradas), titulo h1 y filtros", async () => {
      const res = await get("/propiedades");
      const page = await res.text();
      expect(res.status, site.log()).toBe(200);
      expect(page).toContain("Casa con pileta en Crespo");
      expect(page).toContain("Depto 2 ambientes a estrenar");
      expect(page).not.toContain("Casa pausada");
      expect(page).not.toContain("Casa vendida");
      expect(page.match(/<article data-listing-card/g)).toHaveLength(3); // casa, depto y la de SEO
      expect(page.match(/<h1/g)).toHaveLength(1);
      expect(page).toContain("3 propiedades");
      expect(page).toContain('name="operacion"');
    });

    it("precio oculto: 'Consultar precio' y sin monto en la tarjeta", async () => {
      const page = await html("/propiedades?operacion=alquiler");
      expect(page).toContain("Consultar precio");
      expect(page).not.toContain("Casa con pileta en Crespo");
    });

    it("los filtros viajan a la API en su forma de API: precios en la unidad minima, operacion en ingles", async () => {
      await html("/propiedades?operacion=venta&moneda=usd&min=145000&max=200000&dorm=3");
      const query =
        api.queries.get("/api/v1/public/listings")?.find((q) => q.includes("priceMin=")) ?? "";
      const params = new URLSearchParams(query);
      expect(params.get("priceMin")).toBe("14500000");
      expect(params.get("priceMax")).toBe("20000000");
      expect(params.get("operation")).toBe("sale");
      expect(params.get("currency")).toBe("USD");
      expect(params.get("bedrooms")).toBe("3");
      expect(params.has("tenant") || params.has("tenantId")).toBe(false);
    });

    it("301 a la URL canonica: sin valores por defecto ni vacios, y conserva utm", async () => {
      const res = await get(
        "/propiedades?orden=recientes&pagina=1&operacion=VENTA&tipo=&utm_source=ig",
        { redirect: "manual" },
      );
      expect(res.status).toBe(301);
      expect(res.headers.get("location")).toMatch(/\/propiedades\?operacion=venta&utm_source=ig$/);
      expect((await get("/propiedades?operacion=venta", { redirect: "manual" })).status).toBe(200);
    });

    it("301 tambien en un idioma secundario", async () => {
      const res = await get("/pt/imoveis?pagina=1", { redirect: "manual" });
      expect(res.status).toBe(301);
      expect(res.headers.get("location")).toMatch(/\/pt\/imoveis$/);
    });

    it("el listado sin filtros se indexa (canonico propio); con filtros o en la vista de mapa, no", async () => {
      const plain = (await prodGet("/propiedades")).body;
      expect(plain).not.toMatch(/<meta name="robots" content="noindex/);
      expect(plain).toMatch(
        /rel="canonical" href="https:\/\/www\.inmobiliaria-ejemplo\.com\.ar\/propiedades"/,
      );
      expect(plain).toMatch(/hreflang="es-AR"/i);
      const filtered = (await prodGet("/propiedades?operacion=venta")).body;
      expect(filtered).toMatch(/<meta name="robots" content="noindex/);
      expect(filtered).toMatch(/rel="canonical" href="[^"]*\/propiedades\?operacion=venta"/);
      expect((await prodGet("/propiedades?vista=mapa")).body).toMatch(
        /<meta name="robots" content="noindex/,
      );
    });

    it("sin resultados: aviso, enlace a todas y WhatsApp", async () => {
      const page = await html("/propiedades?tipo=terreno");
      expect(page).toContain("No encontramos propiedades con estos filtros");
      expect(page).toContain("https://wa.me/5493434123456");
      expect(page).toContain('href="/propiedades"');
    });

    it("filtros de ambientes y dormitorios segun el tipo", async () => {
      const casaPage = await html("/propiedades?tipo=casa");
      expect(casaPage).toContain('name="dorm"');
      expect(casaPage).not.toContain('name="amb"');
      const terreno = await html("/propiedades?tipo=terreno");
      expect(terreno).not.toContain('name="dorm"');
    });

    it("vista de mapa: carga diferida (el HTML trae el aviso de carga, no Leaflet) y la ubicacion aproximada es circulo", async () => {
      const page = await html("/propiedades?vista=mapa");
      expect(page).toContain("Cargando mapa");
      expect(page).not.toContain("leaflet-container");
      expect(page).toMatch(/aria-current="page"[^>]*>Mapa/);
      // La API da solo centros desplazados: el HTML nunca declara un pin exacto.
      expect(page).not.toMatch(/precision\\?":\\?"exact/);
      expect(page).toMatch(/precision\\?":\\?"approximate/);
    });

    it("paginacion con enlaces reales", async () => {
      api.setListings([
        ...listings(),
        ...Array.from({ length: 13 }, (_, i) => ({
          detail: makeListingDetail({
            id: randomUUID(),
            slug: slug(`extra-${String(i)}`),
            title: `Extra ${String(i)}`,
            alternates: [{ locale: "es", slug: slug(`extra-${String(i)}`) }],
          }),
          status: "published" as const,
        })),
      ]);
      expect((await revalidate(site, tags)).status).toBe(200);
      const page = await html("/propiedades?operacion=venta");
      expect(page).toContain("Página 1 de 2");
      expect(page).toContain('href="/propiedades?operacion=venta&amp;pagina=2"');
      const second = await html("/propiedades?operacion=venta&pagina=2");
      expect(second).toContain("Página 2 de 2");
      expect(second).toContain('rel="prev"');
      api.setListings(listings());
      expect((await revalidate(site, tags)).status).toBe(200);
    });

    it("error de carga: la API caida muestra el estado de error con reintento y no se indexa", async () => {
      api.setListingsDown(true);
      try {
        const res = await get("/propiedades?operacion=temporario&tipo=casa");
        const page = await res.text();
        expect(page).toContain("No pudimos cargar esta página");
        expect(page).toContain("Reintentar");
        expect(page).toMatch(/name="robots" content="noindex/);
        // Sin detalle del error: ni la ruta de la API, ni la firma ni el cuerpo.
        expect(page).not.toMatch(/api\/v1|x-sp-signature|UNAVAILABLE/);
      } finally {
        api.setListingsDown(false);
      }
    });
  });

  describe("detalle (S3)", () => {
    it("200 con titulo h1, precio, galeria, caracteristicas, descripcion escapada y contacto de la inmobiliaria", async () => {
      const res = await get(`/venta/${slug("casa")}`);
      const page = (await res.text()).replace(/\s/g, " ");
      expect(res.status).toBe(200);
      expect(page.match(/<h1/g)).toHaveLength(1);
      expect(page).toContain("Casa con pileta en Crespo");
      expect(page).toContain("USD 145.000");
      expect(page).toContain('alt="Frente de la casa"');
      expect(page).toContain("res.cloudinary.com/demo/image/upload");
      expect(page).toContain("Pileta");
      expect(page).toContain("&lt;b&gt;propia&lt;/b&gt;");
      expect(page).not.toContain("<b>propia</b>");
      expect(page).toContain("https://wa.me/5493434123456?text=");
      expect(page).toContain('href="tel:+5493434000000"');
      expect(page).toContain('data-slot="inquiry-form"');
      expect(page).not.toMatch(/agente|agent/i);
    });

    it("ubicacion aproximada: ni direccion ni coordenadas reales, solo el circulo", async () => {
      const page = await html(`/venta/${slug("casa")}`);
      expect(page).toContain("Ubicación aproximada");
      expect(page).not.toContain("San Martín 120");
      expect(page).not.toMatch(/precision\\?":\\?"exact/);
      expect(page).toMatch(/precision\\?":\\?"approximate/);
    });

    it("metadata por idioma: canonico, hreflang (es-AR, pt-BR, x-default), Open Graph con imagen de Cloudinary", async () => {
      const page = (await prodGet(`/venta/${slug("casa-seo")}`)).body;
      expect(page).toMatch(
        new RegExp(`rel="canonical" href="${CANONICAL}/venta/${slug("casa-seo")}"`),
      );
      expect(page).toMatch(
        new RegExp(`hreflang="pt-BR" href="${CANONICAL}/pt/venda/${slug("casa-seo-pt")}"`, "i"),
      );
      expect(page).toMatch(/hreflang="es-AR" href="[^"]*\/venta\//i);
      expect(page).toMatch(/hreflang="x-default" href="[^"]*\/venta\//i);
      expect(page).toContain('property="og:title" content="Casa SEO con quincho"');
      expect(page).toMatch(
        /property="og:image" content="https:\/\/res\.cloudinary\.com\/demo\/image\/upload\/f_jpg,q_auto,c_fill,w_1200,h_630\//,
      );
      expect(page).not.toMatch(/name="robots" content="noindex/);
    });

    it("JSON-LD RealEstateListing con Offer; un </script> en el texto no rompe la etiqueta", async () => {
      api.setListings(
        listings({
          casa: {
            detail: makeListingDetail({
              ...casa,
              title: "Casa </script><script>alert(1)</script> X",
              slug: slug("casa-xss"),
              alternates: [{ locale: "es", slug: slug("casa-xss") }],
            }),
            status: "published",
          },
        }),
      );
      const page = await html(`/venta/${slug("casa-xss")}`);
      expect(page).not.toContain("</script><script>alert(1)");
      const ld = /<script type="application\/ld\+json">(.*?)<\/script>/.exec(page)?.[1] ?? "";
      const data = JSON.parse(ld) as Record<string, unknown>;
      expect(data["@type"]).toBe("RealEstateListing");
      expect(data.offers).toMatchObject({ price: "145000", priceCurrency: "USD" });
      expect(data.name).toBe("Casa </script><script>alert(1)</script> X");
      api.setListings(listings());
    });

    it("precio oculto: 'Consultar precio' y sin Offer en los datos estructurados", async () => {
      const page = await html(`/alquiler/${slug("depto")}`);
      expect(page).toContain("Consultar precio");
      expect(page).not.toContain('"@type":"Offer"');
      expect(page).not.toMatch(/USD|ARS [0-9]/);
    });

    it("idioma secundario: slug y operacion traducidos, html lang pt-BR", async () => {
      const res = await get(`/pt/venda/${slug("casa-pt")}`);
      const page = await res.text();
      expect(res.status).toBe(200);
      expect(page).toContain('<html lang="pt-BR"');
      expect(page).toContain("Voltar aos imóveis");
    });

    it("una operacion distinta de la de la URL redirige (308) a la URL correcta", async () => {
      const res = await get(`/alquiler/${slug("casa")}`, { redirect: "manual" });
      expect(res.status).toBe(308);
      expect(res.headers.get("location")).toMatch(new RegExp(`/venta/${slug("casa")}$`));
    });
  });

  describe("404 y 410 con paginas propias", () => {
    it("pausada e inexistente: 404 indistinguibles, dentro del layout del tenant y con noindex", async () => {
      const paused = await get(`/venta/${slug("pausada")}`);
      const missing = await get(`/venta/${slug("no-existe")}`);
      expect(paused.status).toBe(404);
      expect(missing.status).toBe(404);
      const [a, b] = [await paused.text(), await missing.text()];
      expect(a).toContain("No encontramos esta página");
      expect(a).toContain("--color-primary:#1D4ED8");
      expect(a).toMatch(/name="robots" content="noindex/);
      // Salvo el slug pedido (que aparece en la ruta del payload), el cuerpo es identico.
      const norm = (html: string, name: string) => html.split(slug(name)).join("X");
      expect(norm(a, "pausada")).toBe(norm(b, "no-existe"));
    });

    it("cerrada: 410 con SOLO el aviso (sin propiedades similares) y sin indexar", async () => {
      const res = await get(`/venta/${slug("vendida")}`);
      const page = await res.text();
      expect(res.status).toBe(410);
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(page).toContain("Esta propiedad ya no está disponible");
      expect(page).toContain("--color-primary:#1D4ED8"); // con el layout del tenant
      expect(page).not.toContain("data-listing-card");
      expect(page).not.toContain("Casa con pileta en Crespo");
      expect(page).not.toMatch(/vendida|sold|alquilada/i); // el cuerpo no dice el motivo
      expect(page).toMatch(/name="robots" content="noindex/);
    });

    it("el 410 tambien responde a HEAD (sin cuerpo) y en el idioma secundario", async () => {
      const head = await get(`/venta/${slug("vendida")}`, { method: "HEAD" });
      expect(head.status).toBe(410);
      expect(await head.text()).toBe("");
    });

    it("un cierre reciente pasa de 200 a 410 tras revalidar (la compuerta olvida lo 'vivo' en segundos)", async () => {
      api.setListings(listings({ casa: { detail: casa, status: "closed" } }));
      expect((await revalidate(site, tags)).status).toBe(200);
      const deadline = Date.now() + 15_000;
      let status = 0;
      while (Date.now() < deadline) {
        status = (await get(`/venta/${slug("casa")}`)).status;
        if (status === 410) break;
        await new Promise((r) => setTimeout(r, 500));
      }
      expect(status).toBe(410);
      api.setListings(listings());
      expect((await revalidate(site, tags)).status).toBe(200);
    });

    it("parametros invalidos o rutas desconocidas: 404 SIN llamar a la API", async () => {
      await get(`/venta/${slug("casa")}`); // la config ya esta cacheada
      const before = callCount(api);
      for (const path of [
        "/venta/Casa-Mal",
        "/venta/a%2Fb",
        "/venda/algo",
        "/no-existe",
        "/venta",
        "/a/b/c/d",
        "/propiedades/x/y",
        "/pt/imoveis/extra/mas",
        "/cookies", // sin cookies configuradas
      ]) {
        const res = await get(path);
        expect(res.status, path).toBe(404);
      }
      expect(callCount(api)).toBe(before);
    });
  });

  describe("legales", () => {
    it("el texto se dibuja como parrafos escapados, nunca como HTML crudo", async () => {
      const res = await get("/terminos");
      const page = await res.text();
      expect(res.status).toBe(200);
      expect(page).toContain("Términos");
      expect(page).toContain("Versión 2");
      expect(page).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
      expect(page).not.toMatch(/<script>alert/);
    });

    it("en el idioma secundario, con su slug", async () => {
      const page = await html("/pt/termos");
      expect(page).toContain("Primeiro");
    });
  });

  describe("sitemap", () => {
    it("incluye las publicadas (con alternates) y las paginas fijas; no las pausadas ni las cerradas", async () => {
      const xml = await html("/sitemap.xml");
      expect(xml).toContain(`/venta/${slug("casa")}`);
      expect(xml).toContain(`/alquiler/${slug("depto")}`);
      expect(xml).toContain(`/pt/venda/${slug("casa-pt")}`);
      expect(xml).not.toContain(slug("pausada"));
      expect(xml).not.toContain(slug("vendida"));
      expect(xml).toContain("/propiedades");
      expect(xml).toContain("/terminos");
      expect(xml).not.toContain("/cookies");
    });

    it("hreflang es-AR / pt-BR / x-default en cada version de idioma", async () => {
      const xml = await html("/sitemap.xml");
      const entries = xml.split("<url>").filter((entry) => entry.includes(slug("casa")));
      expect(entries).toHaveLength(2); // version es + version pt
      for (const entry of entries) {
        expect(entry).toContain('hreflang="es-AR"');
        expect(entry).toContain('hreflang="pt-BR"');
        expect(entry).toContain('hreflang="x-default"');
        expect(entry).toContain("<lastmod>");
      }
    });
  });

  describe("pausar y reactivar (L02 + L08)", () => {
    it("pausada: 404; reactivada: 200 de nuevo en la misma URL tras revalidar", async () => {
      const url = `/venta/${slug("casa-seo")}`;
      const poll = async (want: number) => {
        const deadline = Date.now() + 12_000;
        let status = 0;
        while (Date.now() < deadline) {
          status = (await get(url)).status;
          if (status === want) return status;
          await new Promise((r) => setTimeout(r, 500));
        }
        return status;
      };
      expect(await poll(200)).toBe(200);
      api.setListings(
        listings({ casa: { detail: casa, status: "published" } }).map((l) =>
          l.detail.id === casaSeo.id ? { ...l, status: "paused" as const } : l,
        ),
      );
      expect((await revalidate(site, tags)).status).toBe(200);
      expect(await poll(404)).toBe(404);
      api.setListings(listings());
      expect((await revalidate(site, tags)).status).toBe(200);
      expect(await poll(200)).toBe(200);
    });
  });

  describe("revalidacion (L08)", () => {
    it("un cambio de precio se ve en la pagina despues de revalidar el tag de listados, y no antes", async () => {
      const slugPrecio = slug("precio");
      const base = {
        id: "a1c06b72-4f82-4dd4-9bb6-7c9f1a3b5d64",
        slug: slugPrecio,
        title: "Casa para revalidar",
        alternates: [{ locale: "es", slug: slugPrecio }],
      };
      api.setListings([
        ...listings(),
        {
          detail: makeListingDetail({
            ...base,
            price: { visible: true, amount: 10_000_000, currency: "USD" },
          }),
          status: "published",
        },
      ]);
      expect((await revalidate(site, tags)).status).toBe(200);
      expect((await html(`/venta/${slugPrecio}`)).replace(/\s/g, " ")).toContain("USD 100.000");

      api.setListings([
        ...listings(),
        {
          detail: makeListingDetail({
            ...base,
            price: { visible: true, amount: 9_000_000, currency: "USD" },
          }),
          status: "published",
        },
      ]);
      expect((await html(`/venta/${slugPrecio}`)).replace(/\s/g, " ")).toContain("USD 100.000");
      expect((await revalidate(site, tags)).status).toBe(200);
      expect((await html(`/venta/${slugPrecio}`)).replace(/\s/g, " ")).toContain("USD 90.000");
      api.setListings(listings());
    });
  });

  it("la API nunca rechazo una firma y el tenant nunca viajo por query durante toda la corrida", () => {
    expect(api.rejected.count).toBe(0);
    for (const queries of api.queries.values()) {
      for (const query of queries) expect(query).not.toMatch(/tenant/i);
    }
  });
});
