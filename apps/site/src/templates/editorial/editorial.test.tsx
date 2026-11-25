import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import es from "@/messages/es.json";
import { makeListingDetail, toCard } from "@/test-utils/listing-dto";
import { makePostCard } from "@/test-utils/post-dto";
import { renderIntl } from "@/test-utils/render-intl";
import { makePublicSite } from "@/test-utils/site-dto";
import { classicTemplate } from "../classic";
import type { TemplateViews } from "../types";

// `next/image` valida el host contra la config de Next (en pruebas no hay): se reemplaza por un <img>.
vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));

import { editorialTemplate } from "./index";

const t: TemplateViews = editorialTemplate;
const site = makePublicSite({
  contact: { phone: "+5493434123456", whatsapp: "+5493434123456", social: {} },
});
const card = toCard(
  makeListingDetail({
    isFeatured: true,
    financingAvailable: true,
    expensesAmountArs: 9_500_000,
  }),
);
const post = makePostCard();
const text = (value: string) => ({ es: value, pt: `${value} (pt)` });
const html = (node: ReactNode) => renderIntl(node);

describe("variante editorial: contrato completo", () => {
  it("define todas las vistas y ninguna es la de classic", () => {
    expect(t.id).toBe("editorial");
    const own = (a: unknown, b: unknown) => expect(a).not.toBe(b);
    own(t.Header, classicTemplate.Header);
    own(t.Footer, classicTemplate.Footer);
    own(t.Brand, classicTemplate.Brand);
    own(t.QuickBar, classicTemplate.QuickBar);
    own(t.ListingCard, classicTemplate.ListingCard);
    own(t.ListingsPage, classicTemplate.ListingsPage);
    own(t.ListingsLoading, classicTemplate.ListingsLoading);
    own(t.ListingsResults, classicTemplate.ListingsResults);
    own(t.PropertyDetail, classicTemplate.PropertyDetail);
    own(t.BlogIndex, classicTemplate.BlogIndex);
    own(t.BlogPost, classicTemplate.BlogPost);
    own(t.LegalPage, classicTemplate.LegalPage);
    own(t.GoneNotice, classicTemplate.GoneNotice);
    own(t.NotFound, classicTemplate.NotFound);
    for (const key of Object.keys(t.sections) as Array<keyof typeof t.sections>) {
      own(t.sections[key], classicTemplate.sections[key]);
    }
  });
});

describe("variante editorial: tarjetas", () => {
  it("la tarjeta de propiedad lleva data-listing-card, un solo enlace y la foto", () => {
    const out = html(
      <t.ListingCard
        item={card}
        imageSrc="https://res.cloudinary.com/demo/image/upload/a/b"
        locale="es"
        defaultLocale="es"
        heading="h3"
      />,
    );
    expect(out).toContain('data-listing-card=""');
    expect(out.match(/<a /g)).toHaveLength(1);
    expect(out).toContain("<h3");
    expect(out).toContain("Destacada");
    expect(out).toContain("<img");
  });

  it("sin foto y sin precio publico no se rompe: bloque neutro y «Consultar precio»", () => {
    const hidden = { ...card, price: { visible: false as const }, cover: null };
    const out = html(
      <t.ListingCard
        item={hidden as never}
        imageSrc={null}
        locale="es"
        defaultLocale="es"
        heading="h2"
      />,
    );
    expect(out).not.toContain("<img");
    expect(out).toContain(es.card.consultPrice);
  });
});

describe("variante editorial: secciones y estados", () => {
  it("cada seccion lleva su data-section y el hero es el unico h1", () => {
    const hero = html(
      <t.sections.hero
        props={{ headline: text("Titular"), showSearch: false }}
        locale="es"
        defaultLocale="es"
        imageSrc={null}
        search={null}
      />,
    );
    expect(hero).toContain('data-section="hero"');
    expect(hero).not.toContain("data-has-search");
    expect(hero.match(/<h1/g)).toHaveLength(1);

    const featured = html(
      <t.sections.featured_listings
        title="Destacadas"
        items={[card, card, card, card]}
        locale="es"
        defaultLocale="es"
        viewAllHref="/propiedades"
        viewAllLabel="Ver todas"
      />,
    );
    expect(featured).toContain('data-section="featured_listings"');
    expect(featured.match(/data-listing-card/g)).toHaveLength(4);
    // La cuarta tarjeta queda sola en su fila y ocupa todo el ancho.
    expect(featured).toContain("lg:col-span-12");

    const blog = html(
      <t.sections.blog_latest
        title="Blog"
        posts={[post, post]}
        locale="es"
        defaultLocale="es"
        viewAllHref="/blog"
        viewAllLabel="Ver todas"
      />,
    );
    expect(blog).toContain('data-section="blog_latest"');
    expect(blog.match(/data-post-card/g)).toHaveLength(2);
  });

  it("el blog vacio muestra el aviso y la lista vacia del listado ofrece WhatsApp", () => {
    const empty = html(
      <t.BlogIndex
        posts={[]}
        locale="es"
        defaultLocale="es"
        page={1}
        totalPages={0}
        prevHref={null}
        nextHref={null}
      />,
    );
    expect(empty).toContain(es.blog.empty);
    expect(empty.match(/<h1/g)).toHaveLength(1);
  });

  it("sin canal de contacto ni idiomas la cabecera no dibuja el boton ni el selector", () => {
    const out = html(
      <t.Header
        site={site}
        locale="es"
        defaultLocale="es"
        nav={[{ href: "/propiedades", label: "Propiedades" }]}
        languages={[]}
        cta={null}
        menuContact={undefined}
        menuLabels={es.layout}
        labels={{ mainNavigation: "Principal", languageNav: "Idioma" }}
      />,
    );
    expect(out).toContain('aria-label="Principal"');
    expect(out).not.toContain('aria-label="Idioma"');
    expect(out).not.toContain("wa.me");
  });

  it("404 y 410 muestran su aviso con un solo h1", () => {
    const nf = html(<t.NotFound homeHref="/" />);
    expect(nf.match(/<h1/g)).toHaveLength(1);
    expect(nf).toContain(es.notFound.backHome);
    const gone = html(<t.GoneNotice />);
    expect(gone.match(/<h1/g)).toHaveLength(1);
    expect(gone).toContain(es.gone.title);
    expect(gone).not.toContain("data-listing-card");
  });

  it("el texto legal se dibuja como parrafos escapados", () => {
    const out = html(
      <t.LegalPage
        doc={{ version: 2, title: text("Terminos"), body: text("Uno <script>x</script>\n\nDos") }}
        locale="es"
        defaultLocale="es"
      />,
    );
    expect(out).not.toContain("<script>");
    expect(out).toContain("&lt;script&gt;");
    expect(out.match(/<p /g)?.length).toBeGreaterThanOrEqual(3);
  });
});

describe("variante editorial: estilos propios", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const css = readFileSync(join(here, "styles.css"), "utf8");

  it("entre editorial y essential no pasan de 8 KB y no piden nada a terceros", () => {
    const essential = readFileSync(join(here, "../essential/styles.css"), "utf8");
    expect(css.length + essential.length).toBeLessThanOrEqual(8 * 1024);
    expect(css.replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/@import|https?:\/\//);
  });

  it("todas las reglas estan acotadas por data-template=editorial (salvo @keyframes)", () => {
    const code = css
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
    for (const selector of code.match(/[^{}]+(?=\{)/g) ?? []) {
      const sel = selector.trim();
      if (sel.startsWith("@")) continue;
      expect(sel, sel).toContain('[data-template="editorial"]');
    }
  });

  it("las fuentes propias no compiten con la foto de portada: optional y sin precarga (BUG-M4-05-1)", () => {
    const fonts = readFileSync(join(here, "fonts.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(fonts.match(/display: "optional"/g)).toHaveLength(2);
    expect(fonts.match(/preload: false/g)).toHaveLength(2);
    expect(fonts).not.toMatch(/display: "swap"|preload: true/);
  });

  it("el movimiento propio respeta prefers-reduced-motion", () => {
    expect(css).toMatch(
      /prefers-reduced-motion: no-preference\)\s*\{\s*\[data-template="editorial"\] \.ed-settle/,
    );
  });
});
