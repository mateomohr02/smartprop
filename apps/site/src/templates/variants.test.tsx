import { SITE_TEMPLATES } from "@smartprop/shared/enums";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import es from "@/messages/es.json";
import { makeListingDetail, toCard } from "@/test-utils/listing-dto";
import { makePostDetail } from "@/test-utils/post-dto";
import { renderIntl } from "@/test-utils/render-intl";
import { makePublicSite } from "@/test-utils/site-dto";

// `next/image` valida el host contra la config de Next (en pruebas no hay): se reemplaza por un <img>.
vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));

import { SearchForm } from "@/modules/search/components/search-form";
import { buildLocationOptions } from "@/modules/search/lib/filter-ui";
import { detailMapPoint } from "@/modules/property/lib/view";
import { loadTemplate } from "./registry";
import type { TemplateViews } from "./types";

/**
 * Las tres variantes (D44) cambian SOLO el diseno: lo que leen el tracking de metricas, las pruebas E2E y la
 * navegacion por filtros en la URL tiene que ser identico. Esta prueba renderiza las mismas paginas con cada
 * variante y compara esa "firma" (atributos `data-*`, enlaces del listado y campos del formulario de busqueda).
 * Cuando un diseñador implemente una variante, esta prueba es la que le avisa si rompio algo que no podia tocar.
 */

const text = (value: string) => ({ es: value, pt: `${value} (pt)` });
const site = makePublicSite({
  contact: { phone: "+5493434123456", whatsapp: "+5493434123456", social: {} },
  capabilities: { blog: true },
  sections: [
    { type: "hero", props: { headline: text("Tu proxima casa"), showSearch: true } },
    { type: "featured_listings", props: { title: text("Destacadas"), maxItems: 3 } },
    {
      type: "services",
      props: {
        title: text("Servicios"),
        items: [{ title: text("Venta"), description: text("x") }],
      },
    },
    { type: "about", props: { title: text("Quienes somos"), body: text("Texto propio") } },
    { type: "blog_latest", props: { title: text("Blog"), maxItems: 3 } },
  ],
});
const listing = makeListingDetail({
  isFeatured: true,
  financingAvailable: true,
  alternates: [
    { locale: "es", slug: "casa-3-dormitorios-con-pileta" },
    { locale: "pt", slug: "casa-3-quartos" },
  ],
});
const card = toCard(listing);
const post = makePostDetail();
const locationOptions = buildLocationOptions({
  localities: [{ name: "Crespo", slug: "crespo", count: 12, neighborhoods: [] }],
} as never);
const types = [
  { name: "Casa", slug: "casa" },
  { name: "Terreno", slug: "terreno" },
];
const TILES = { tileUrl: "https://tiles.example.test/{z}/{x}/{y}.png", attribution: "© OSM" };
const filters = { sort: "recent", page: 1, operation: "sale" } as const;
const IMG = "https://res.cloudinary.com/demo/image/upload/tenant-x/frente";

/** Todo lo que el tracking, los E2E y los filtros leen de un HTML. Ordenado: la posicion en la pagina es de diseno. */
function signature(html: string) {
  const attrs = (re: RegExp) => [...html.matchAll(re)].map((m) => m[0]).sort();
  return {
    tracking: attrs(
      /data-(?:track|slot|listing-card|post-card|section|consent-[a-z]+)(?:="[^"]*")?/g,
    ),
    listingLinks: attrs(/href="(?:\/pt)?\/(?:propiedades|imoveis)[^"]*"/g),
    detailLinks: attrs(/href="\/(?:venta|alquiler|pt\/venda)\/[^"]*"/g),
    contactLinks: attrs(/href="(?:tel:|https:\/\/wa\.me\/)[^"]*"/g),
    forms: attrs(/<form[^>]*>/g),
    fields: attrs(/<(?:input|select|textarea)[^>]*\sname="[^"]*"/g).map(
      (tag) => /\sname="[^"]*"/.exec(tag)?.[0].trim() ?? "",
    ),
    h1: html.match(/<h1/g)?.length ?? 0,
  };
}

function pages(t: TemplateViews, detailListing = listing): Record<string, ReactNode> {
  const hero = (
    <t.sections.hero
      props={{ headline: text("Tu proxima casa"), showSearch: true }}
      locale="es"
      defaultLocale="es"
      imageSrc={null}
      search={
        <SearchForm
          variant="hero"
          filters={{ sort: "recent", page: 1 }}
          locale="es"
          defaultLocale="es"
          locationOptions={locationOptions}
          types={types}
        />
      }
    />
  );
  return {
    home: (
      <>
        <t.Header
          site={site}
          locale="es"
          defaultLocale="es"
          nav={[
            { href: "/", label: "Inicio" },
            { href: "/propiedades", label: "Propiedades" },
            { href: "/blog", label: "Blog" },
          ]}
          languages={[
            { href: "/", label: "Español", lang: "es-AR", current: true },
            { href: "/pt", label: "Português", lang: "pt-BR", current: false },
          ]}
          cta={{ href: "https://wa.me/5493434123456", external: true, label: "Contactar" }}
          menuContact={undefined}
          menuLabels={es.layout}
          labels={{ mainNavigation: "Principal", languageNav: "Idioma" }}
        />
        {hero}
        <t.sections.featured_listings
          title="Destacadas"
          items={[card]}
          locale="es"
          defaultLocale="es"
          viewAllHref="/propiedades"
          viewAllLabel="Ver todas"
        />
        <t.sections.services
          props={{
            title: text("Servicios"),
            items: [{ title: text("Venta"), description: text("x") }],
          }}
          locale="es"
          defaultLocale="es"
        />
        <t.sections.about
          props={{ title: text("Quienes somos"), body: text("Texto propio") }}
          locale="es"
          defaultLocale="es"
        />
        <t.Footer
          site={site}
          locale="es"
          defaultLocale="es"
          nav={[{ href: "/propiedades", label: "Propiedades" }]}
          legalLinks={[{ href: "/terminos", label: "Terminos" }]}
          hours={null}
        />
      </>
    ),
    listing: (
      <t.ListingsPage title="Propiedades">
        <t.ListingsResults
          site={site}
          locale="es"
          defaultLocale="es"
          filters={filters}
          view="list"
          showMap={false}
          activeFilterCount={1}
          results={{ items: [card], total: 1, page: 1, totalPages: 2 }}
          filterOptions={{ locationOptions, types, amenities: [] }}
          sort={{
            action: "/propiedades",
            name: "orden",
            value: "recientes",
            options: [{ value: "recientes", label: "Más recientes" }],
            keptParams: [["operacion", "venta"]],
          }}
          mapConfig={TILES}
          map={null}
          ui={es as never}
        />
      </t.ListingsPage>
    ),
    empty: (
      <t.ListingsResults
        site={site}
        locale="es"
        defaultLocale="es"
        filters={filters}
        view="list"
        showMap={false}
        activeFilterCount={1}
        results={{ items: [], total: 0, page: 1, totalPages: 0 }}
        filterOptions={{ locationOptions, types, amenities: [] }}
        sort={{
          action: "/propiedades",
          name: "orden",
          value: "recientes",
          options: [],
          keptParams: [],
        }}
        mapConfig={null}
        map={null}
        ui={es as never}
      />
    ),
    detail: (
      <t.PropertyDetail
        site={site}
        locale="es"
        defaultLocale="es"
        listing={detailListing}
        pageUrl="https://www.ejemplo.com.ar/venta/casa"
        backHref="/propiedades"
        images={[{ src: IMG, alt: "Frente" }]}
        priceText="USD 145.000"
        where="Crespo"
        address={null}
        map={{ ...TILES, point: detailMapPoint(detailListing, "USD 145.000", "es")! }}
        otherLanguages={[{ locale: "pt", href: "/pt/venda/casa-3-quartos" }]}
        inquiry={{
          listingId: detailListing.id,
          locale: "es",
          consentTextVersion: 1,
          privacyHref: "/privacidad",
          turnstileSiteKey: "0x4AAAAAAAtestsitekey",
        }}
        ui={es as never}
      />
    ),
    blogIndex: (
      <t.BlogIndex
        posts={[post]}
        locale="es"
        defaultLocale="es"
        page={1}
        totalPages={2}
        prevHref={null}
        nextHref="/blog?pagina=2"
      />
    ),
    blogPost: (
      <t.BlogPost
        site={site}
        locale="es"
        defaultLocale="es"
        post={post}
        pageUrl="https://www.ejemplo.com.ar/blog/nota"
        backHref="/blog"
        listingsHref="/propiedades"
        coverSrc={IMG}
        siteHost="www.ejemplo.com.ar"
        otherLanguages={[]}
        renderListing={() => null}
      />
    ),
    legal: <t.LegalPage doc={site.legal.terms} locale="es" defaultLocale="es" />,
    notFound: <t.NotFound homeHref="/" />,
    gone: <t.GoneNotice />,
  };
}

// Renderizar todas las paginas de una variante carga sus modulos la primera vez: con la maquina cargada (CI en
// paralelo) supera los 5 s por defecto. Se calcula una sola vez por variante.
vi.setConfig({ testTimeout: 60_000 });
const cache = new Map<string, Promise<Record<string, string>>>();
const rendered = (id: (typeof SITE_TEMPLATES)[number]): Promise<Record<string, string>> => {
  let hit = cache.get(id);
  if (!hit) {
    hit = (async () => {
      const out: Record<string, string> = {};
      for (const [name, node] of Object.entries(pages(await loadTemplate(id)))) {
        out[name] = renderIntl(node);
      }
      return out;
    })();
    cache.set(id, hit);
  }
  return hit;
};

describe("variantes de plantilla: tracking y filtros iguales (D44)", () => {
  it("classic emite lo que el tracking, los E2E y los filtros esperan", async () => {
    const classic = await rendered("classic");
    const home = signature(classic.home!);
    expect(home.tracking).toContain('data-section="hero"');
    expect(home.tracking).toContain('data-section="featured_listings"');
    expect(home.tracking).toContain('data-listing-card=""');
    expect(home.forms.join()).toContain('action="/propiedades"');
    expect(home.fields).toContain('name="operacion"');
    expect(home.h1).toBe(1);

    const detail = signature(classic.detail!);
    expect(detail.tracking).toContain('data-track="whatsapp_click"');
    expect(detail.tracking).toContain('data-track="phone_click"');
    expect(detail.tracking).toContain('data-slot="inquiry-form"');
    expect(detail.h1).toBe(1);

    const listing = signature(classic.listing!);
    expect(listing.listingLinks.length).toBeGreaterThan(0);
    expect(listing.fields).toContain('name="orden"');
    expect(signature(classic.blogPost!).tracking).toContain('data-track="post_share"');
    expect(signature(classic.blogPost!).tracking).toContain('data-track="post_interaction"');
  });

  it.each(SITE_TEMPLATES.filter((id) => id !== "classic"))(
    "%s: cada pagina tiene la misma firma que classic",
    async (id) => {
      const [classic, variant] = await Promise.all([rendered("classic"), rendered(id)]);
      for (const name of Object.keys(classic)) {
        expect(signature(variant[name]!), `${id}: ${name}`).toEqual(signature(classic[name]!));
      }
    },
  );

  it.each(SITE_TEMPLATES)(
    "%s: un solo h1 por pagina, sin enlaces ni formularios de mas",
    async (id) => {
      const out = await rendered(id);
      for (const name of [
        "home",
        "listing",
        "detail",
        "blogIndex",
        "blogPost",
        "legal",
        "notFound",
        "gone",
      ]) {
        expect(signature(out[name]!).h1, `${id}: ${name}`).toBe(1);
      }
      // Las variantes no sacan datos del tenant del navegador: nada de `tenantId` en el HTML.
      for (const html of Object.values(out)) expect(html).not.toMatch(/tenantId|x-sp-/i);
    },
  );
});

describe("D46: publicacion sin descripcion", () => {
  it.each(SITE_TEMPLATES)(
    "%s: la ficha muestra el titulo donde iria la descripcion",
    async (id) => {
      const empty = makeListingDetail({ description: "  \n  ", title: "Titulo unico de prueba" });
      const html = renderIntl(pages(await loadTemplate(id), empty).detail as ReactNode);
      const block = html.slice(html.indexOf('id="description-title"'));
      expect(block).toMatch(/<p[^>]*>[^<]*Titulo unico de prueba/);
      expect(html).not.toContain("undefined");
    },
  );

  it.each(SITE_TEMPLATES)("%s: con descripcion presente no se reemplaza", async (id) => {
    const html = renderIntl(pages(await loadTemplate(id)).detail as ReactNode);
    expect(html).toContain("Casa amplia en barrio tranquilo.");
  });
});
