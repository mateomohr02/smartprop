import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import es from "@/messages/es.json";
import { makeListingDetail, toCard } from "@/test-utils/listing-dto";
import { makePostCard, makePostDetail } from "@/test-utils/post-dto";
import { renderIntl } from "@/test-utils/render-intl";
import { makePublicSite } from "@/test-utils/site-dto";
import { classicTemplate } from "../classic";
import { essentialTemplate as t } from ".";

// `next/image` valida el host contra la config de Next (en pruebas no hay): se reemplaza por un <img>.
vi.mock("next/image", () => ({
  default: ({ src, alt, loading }: { src: string; alt: string; loading?: string }) => (
    <img src={src} alt={alt} {...(loading ? { "data-loading": loading } : {})} />
  ),
}));

// La URL de las imagenes sale de la configuracion del servidor (en pruebas no hay cuenta): se fija una.
vi.mock("@/lib/images/media-url", () => ({
  mediaBaseUrl: (id: string) => `https://res.cloudinary.com/demo/image/upload/${id}`,
}));

const text = (value: string) => ({ es: value, pt: `${value} (pt)` });
const site = makePublicSite({
  contact: { phone: "+5493434123456", whatsapp: "+5493434123456", social: {} },
  capabilities: { blog: true },
});
const listing = makeListingDetail({ isFeatured: true, financingAvailable: true });
const card = toCard(listing);
const IMG = "https://res.cloudinary.com/demo/image/upload/tenant-x/frente";
const here = fileURLToPath(new URL(".", import.meta.url));

describe("essential: vistas propias", () => {
  it("ninguna vista reutiliza la de classic y expone fuentes propias", () => {
    expect(t.id).toBe("essential");
    expect(t.fontClassName).not.toBe("");
    for (const key of Object.keys(classicTemplate) as Array<keyof typeof t>) {
      if (key === "id" || key === "fontClassName" || key === "sections") continue;
      expect(t[key], key).not.toBe(classicTemplate[key]);
    }
    for (const key of Object.keys(classicTemplate.sections) as Array<keyof typeof t.sections>) {
      expect(t.sections[key], `sections.${key}`).not.toBe(classicTemplate.sections[key]);
    }
  });
});

describe("essential: tarjeta de propiedad", () => {
  const render = (over: Partial<typeof card> = {}, imageSrc: string | null = IMG) =>
    renderIntl(
      <t.ListingCard
        item={{ ...card, ...over }}
        imageSrc={imageSrc}
        locale="es"
        defaultLocale="es"
        heading="h3"
      />,
    );

  it("conserva el atributo de tracking, un solo enlace y las cifras en la fuente mono", () => {
    const html = render();
    expect(html).toContain('data-listing-card=""');
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain("ess-num");
    expect(html).toContain("<h3");
    expect(html).toContain("Destacada");
    expect(html).toContain("Financiación disponible");
  });

  it("sin precio publico dice «Consultar precio» y sin foto no pide ninguna imagen", () => {
    const html = render({ price: { visible: false } }, null);
    expect(html).toContain("Consultar precio");
    expect(html).not.toContain("<img");
  });

  it("sin datos de superficie ni ambientes no dibuja la fila de cifras", () => {
    const html = render({
      coveredM2: null,
      totalM2: null,
      rooms: null,
      bedrooms: null,
      bathrooms: null,
    });
    expect(html).not.toContain("<ul");
  });
});

describe("essential: secciones", () => {
  it("hero: un h1, buscador dominante, imagen perezosa (no es el LCP en mobile)", () => {
    const html = renderIntl(
      <t.sections.hero
        props={{ headline: text("Tu proxima casa"), showSearch: true }}
        locale="es"
        defaultLocale="es"
        imageSrc={IMG}
        search={<form action="/propiedades" />}
      />,
    );
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('data-section="hero"');
    expect(html).toContain("data-has-search");
    expect(html).toContain('data-loading="lazy"');
    expect(html).toContain('action="/propiedades"');
  });

  it("hero sin buscador ni imagen: solo el titular", () => {
    const html = renderIntl(
      <t.sections.hero
        props={{ headline: text("Hola"), showSearch: false }}
        locale="es"
        defaultLocale="es"
        imageSrc={null}
        search={null}
      />,
    );
    expect(html).not.toContain("data-has-search");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<img");
  });

  it("servicios, nosotros y blog marcan su `data-section`", () => {
    const services = renderIntl(
      <t.sections.services
        props={{
          title: text("Servicios"),
          items: [{ title: text("Venta"), description: text("x") }],
        }}
        locale="es"
        defaultLocale="es"
      />,
    );
    expect(services).toContain('data-section="services"');
    expect(services).toContain("<h3");
    const about = renderIntl(
      <t.sections.about
        props={{ title: text("Nosotros"), body: text("<script>alert(1)</script>\n\nDos") }}
        locale="es"
        defaultLocale="es"
      />,
    );
    expect(about).toContain('data-section="about"');
    expect(about).not.toContain("<script");
    expect(about.match(/<p /g)).toHaveLength(2);
    const blog = renderIntl(
      <t.sections.blog_latest
        title="Blog"
        posts={[makePostCard()]}
        locale="es"
        defaultLocale="es"
        viewAllHref="/blog"
        viewAllLabel="Ver todas"
      />,
    );
    expect(blog).toContain('data-section="blog_latest"');
    expect(blog).toContain('data-post-card=""');
  });

  it("destacadas: una tarjeta por item y el enlace «Ver todas»", () => {
    const html = renderIntl(
      <t.sections.featured_listings
        title="Destacadas"
        items={[card, card]}
        locale="es"
        defaultLocale="es"
        viewAllHref="/propiedades"
        viewAllLabel="Ver todas"
      />,
    );
    expect(html).toContain('data-section="featured_listings"');
    expect(html.match(/data-listing-card/g)).toHaveLength(2);
    expect(html).toContain('href="/propiedades"');
  });
});

describe("essential: cascaron", () => {
  const nav = [{ href: "/propiedades", label: "Propiedades" }];
  it("cabecera sin canal de contacto y con un solo idioma", () => {
    const html = renderIntl(
      <t.Header
        site={site}
        locale="es"
        defaultLocale="es"
        nav={nav}
        languages={[]}
        cta={null}
        menuContact={undefined}
        menuLabels={es.layout}
        labels={{ mainNavigation: "Principal", languageNav: "Idioma" }}
      />,
    );
    expect(html).toContain('aria-label="Principal"');
    expect(html).not.toContain('aria-label="Idioma"');
    expect(html).not.toContain("sp-btn-primary");
  });

  it("pie: contacto, legales y preferencias de cookies tal cual", () => {
    const html = renderIntl(
      <t.Footer
        site={site}
        locale="es"
        defaultLocale="es"
        nav={nav}
        legalLinks={[{ href: "/terminos", label: "Terminos" }]}
        hours={null}
        cookiePreferences={<button type="button">Cookies</button>}
      />,
    );
    expect(html).toContain('id="contacto"');
    expect(html).toContain("tel:+5493434123456");
    expect(html).toContain("Cookies");
  });
});

describe("essential: listado, ficha y paginas", () => {
  const props = {
    site,
    locale: "es" as const,
    defaultLocale: "es" as const,
    filters: { sort: "recent", page: 1 } as const,
    view: "list" as const,
    showMap: false,
    activeFilterCount: 0,
    filterOptions: { locationOptions: [], types: [], amenities: [] },
    sort: {
      action: "/propiedades",
      name: "orden",
      value: "recientes",
      options: [],
      keptParams: [],
    },
    mapConfig: null,
    map: null,
    ui: es as never,
  };

  it("estado vacio con aviso, enlace a todas y WhatsApp", () => {
    const html = renderIntl(
      <t.ListingsResults {...props} results={{ items: [], total: 0, page: 1, totalPages: 0 }} />,
    );
    expect(html).toContain('role="status"');
    expect(html).toContain(es.listings.empty.title);
    expect(html).toContain("wa.me");
    expect(html).not.toContain("data-listing-card");
  });

  it("mapa sin puntos muestra el aviso de mapa vacio", () => {
    const html = renderIntl(
      <t.ListingsResults
        {...props}
        showMap
        view="map"
        mapConfig={{ tileUrl: "https://t.example.test/{z}/{x}/{y}.png", attribution: "x" }}
        map={{ points: [], truncated: false }}
        results={{ items: [card], total: 1, page: 1, totalPages: 1 }}
      />,
    );
    expect(html).toContain(es.listings.mapEmpty);
    expect(html).not.toContain('<nav aria-label="Paginación"');
  });

  it("esqueleto: anuncia la carga y reserva la forma final", () => {
    const html = renderIntl(<t.ListingsLoading loadingLabel="Cargando" mapView={false} />);
    expect(html).toContain('role="status"');
    expect(html.match(/sp-skeleton/g)!.length).toBeGreaterThan(6);
  });

  it("ficha sin precio, sin mapa, sin comodidades ni ambientes", () => {
    const html = renderIntl(
      <t.PropertyDetail
        site={site}
        locale="es"
        defaultLocale="es"
        listing={makeListingDetail({ amenities: [], roomDetails: [], financingAvailable: false })}
        pageUrl="https://www.ejemplo.com.ar/venta/casa"
        backHref="/propiedades"
        images={[]}
        priceText={null}
        where={null}
        address={null}
        map={null}
        otherLanguages={[]}
        inquiry={{
          listingId: listing.id,
          locale: "es",
          consentTextVersion: 1,
          privacyHref: "/privacidad",
          turnstileSiteKey: "0x4AAAAAAAtestsitekey",
        }}
        ui={es as never}
      />,
    );
    expect(html).toContain("Consultar precio");
    expect(html).not.toContain("amenities-title");
    expect(html).not.toContain("rooms-title");
    expect(html).not.toContain("map-title");
    expect(html).toContain('data-slot="inquiry-form"');
    expect(html.match(/<h1/g)).toHaveLength(1);
  });

  it("blog vacio, nota y legal escapan el texto del tenant", () => {
    const empty = renderIntl(
      <t.BlogIndex
        posts={[]}
        locale="es"
        defaultLocale="es"
        page={1}
        totalPages={1}
        prevHref={null}
        nextHref={null}
      />,
    );
    expect(empty).toContain(es.blog.empty);
    const post = renderIntl(
      <t.BlogPost
        site={site}
        locale="es"
        defaultLocale="es"
        post={makePostDetail({ title: "<b>x</b>" })}
        pageUrl="https://www.ejemplo.com.ar/blog/x"
        backHref="/blog"
        listingsHref="/propiedades"
        coverSrc={null}
        siteHost="www.ejemplo.com.ar"
        otherLanguages={[]}
        renderListing={() => null}
      />,
    );
    expect(post).not.toContain("<b>x</b>");
    expect(post).toContain('data-track="post_share"');
    const legal = renderIntl(
      <t.LegalPage
        doc={{ version: 2, title: text("Terminos"), body: text("<script>1</script>\n\nDos") }}
        locale="es"
        defaultLocale="es"
      />,
    );
    expect(legal).not.toContain("<script");
    expect(legal).toContain("Versión 2");
  });

  it("410 muestra solo el aviso y 404 vuelve al inicio", () => {
    const gone = renderIntl(<t.GoneNotice />);
    expect(gone).toContain(es.gone.title);
    expect(gone).not.toContain("<a ");
    const nf = renderIntl(<t.NotFound homeHref="/" />);
    expect(nf).toContain('href="/"');
    expect(nf.match(/<h1/g)).toHaveLength(1);
  });
});

describe("essential: reglas de la variante", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      if (statSync(full).isDirectory())
        return name === "fonts" || name === "screenshots" ? [] : files(full);
      return /\.(tsx?|css)$/.test(name) && !name.endsWith(".test.tsx") ? [full] : [];
    });

  it("no fija colores: ni hexadecimales ni funciones de color fuera de las variables del tema", () => {
    for (const file of files(here)) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toMatch(/#[0-9a-fA-F]{3,8}\b(?![\w-])(?<![&\w]#\d+)/);
      expect(source, file).not.toMatch(/\b(?:rgb|hsl|oklch)a?\(/);
    }
  });

  it("no usa HTML crudo, scripts ni librerias de animacion", () => {
    for (const file of files(here)) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toContain("dangerouslySetInnerHTML");
      expect(source, file).not.toContain("framer-motion");
      expect(source, file).not.toMatch(/<script/);
    }
  });

  it("styles.css: acotado por data-template (salvo @keyframes), bajo el presupuesto y sin URLs externas", () => {
    const css = readFileSync(join(here, "styles.css"), "utf8");
    expect(css.length).toBeLessThanOrEqual(8 * 1024);
    const code = css
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
    expect(code).not.toMatch(/@import|https?:\/\//);
    const rules = code.match(/[^{}]+(?=\{)/g) ?? [];
    for (const selector of rules) {
      const sel = selector.trim();
      if (sel.startsWith("@")) continue;
      expect(sel, sel).toContain('[data-template="essential"]');
    }
  });

  it("entre editorial y essential no pasan de 8 KB", () => {
    const own = readFileSync(join(here, "styles.css"), "utf8");
    const editorial = readFileSync(join(here, "../editorial/styles.css"), "utf8");
    expect(own.length + editorial.length).toBeLessThanOrEqual(8 * 1024);
  });

  it("el movimiento propio (la cota que se redibuja) respeta prefers-reduced-motion", () => {
    const css = readFileSync(join(here, "styles.css"), "utf8");
    expect(css).toMatch(
      /prefers-reduced-motion: no-preference\)\s*\{\s*\[data-template="essential"\] \[data-listing-card\]:hover \.ess-dim/,
    );
  });

  it("fuentes propias: latin-1, sin precarga y con los pesos que se usan", () => {
    const fonts = readFileSync(join(here, "fonts.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(fonts.match(/preload: false/g)).toHaveLength(2);
    expect(fonts).toContain("schibsted-grotesk-latin1.woff2");
    expect(fonts).toContain("geist-mono-latin1.woff2");
    expect(fonts.match(/weight: "400 700"/g)).toHaveLength(2);
    for (const name of ["schibsted-grotesk-latin1.woff2", "geist-mono-latin1.woff2"]) {
      expect(statSync(join(here, "fonts", name)).size, name).toBeLessThan(40 * 1024);
    }
  });
});

describe("essential: la cota y la adaptacion al panel", () => {
  it("la ficha rotula su foto con la superficie en una cota; sin superficie no hay cota", () => {
    const withArea = renderIntl(
      <t.ListingCard item={card} imageSrc={IMG} locale="es" defaultLocale="es" heading="h3" />,
    );
    expect(withArea).toContain("ess-dim");
    expect(withArea).toContain(`${card.coveredM2} m² cub.`);
    const without = renderIntl(
      <t.ListingCard
        item={{ ...card, coveredM2: null, totalM2: null }}
        imageSrc={IMG}
        locale="es"
        defaultLocale="es"
        heading="h3"
      />,
    );
    expect(without).not.toContain("ess-dim");
  });

  it("las destacadas reparten las columnas segun la cantidad (nunca media fila vacia)", () => {
    const grid = (n: number) =>
      renderIntl(
        <t.sections.featured_listings
          title="Destacadas"
          items={Array.from({ length: n }, (_, i) => ({ ...card, id: `${card.id}-${String(i)}` }))}
          locale="es"
          defaultLocale="es"
          viewAllHref="/propiedades"
          viewAllLabel="Ver todas"
        />,
      );
    expect(grid(1)).toContain("max-w-4xl");
    expect(grid(2)).toContain("lg:grid-cols-2");
    expect(grid(3)).toContain("lg:grid-cols-3");
    expect(grid(4)).toContain("xl:grid-cols-4");
  });

  it("un titular largo baja de escalon y la bajada ausente deja el titular a todo el ancho", () => {
    const hero = (headline: string, imageSrc: string | null) =>
      renderIntl(
        <t.sections.hero
          props={{ headline: text(headline), showSearch: false }}
          locale="es"
          defaultLocale="es"
          imageSrc={imageSrc}
          search={null}
        />,
      );
    expect(hero("Corto", null)).toContain("6rem");
    expect(hero("x".repeat(110), null)).toContain("3.25rem");
    expect(hero("Con foto", IMG)).toContain("lg:grid-cols-[minmax(0,1fr)_24rem]");
  });

  it("la marca usa el logo oscuro con tema oscuro y, sin el, apoya el claro en una placa clara", () => {
    const logo = (id: string) => ({ cloudinaryId: id, alt: { es: "Logo" } });
    const dark = (brand: object) =>
      makePublicSite({
        brand: { name: "Marca", ...brand } as never,
        theme: {
          ...site.theme,
          colors: {
            primary: "#E8C547",
            onPrimary: "#111111",
            secondary: "#7FB7A4",
            onSecondary: "#0B1411",
            background: "#14110F",
            foreground: "#F3EEE6",
            surface: "#201B18",
            tertiary: "#C9774A",
            onTertiary: "#140C08",
            contrast: "#050403",
            onContrast: "#F3EEE6",
          },
        },
      });
    const both = renderIntl(
      <t.Brand
        site={dark({ logo: { light: logo("tenant-x/claro"), dark: logo("tenant-x/oscuro") } })}
        locale="es"
      />,
    );
    expect(both).toContain("tenant-x/oscuro");
    expect(both).not.toContain("tenant-x/claro");
    const onlyLight = renderIntl(
      <t.Brand site={dark({ logo: { light: logo("tenant-x/claro") } })} locale="es" />,
    );
    expect(onlyLight).toContain("tenant-x/claro");
    expect(onlyLight).toContain("bg-foreground");
  });
});
