import { SECTION_TYPES, visibleSections, type Section } from "@smartprop/shared/site";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { makePublicSite } from "@/test-utils/site-dto";
import { SECTION_COMPONENTS, SectionRenderer } from "./registry";

const site = makePublicSite();
const render = (locale: "es" | "pt" | "en", sections = site.sections) =>
  renderToStaticMarkup(
    <SectionRenderer sections={sections} locale={locale} defaultLocale={site.locales.default} />,
  );

describe("registro de secciones", () => {
  it("tiene un componente por cada tipo de shared (ni mas ni menos)", () => {
    expect(Object.keys(SECTION_COMPONENTS).sort()).toEqual([...SECTION_TYPES].sort());
  });

  it("dibuja las secciones en el orden en que llegan", () => {
    const html = render("es");
    expect(html.indexOf('data-section="hero"')).toBeGreaterThan(-1);
    expect(html.indexOf('data-section="hero"')).toBeLessThan(
      html.indexOf('data-section="services"'),
    );
    const reversed = render("es", [...site.sections].reverse());
    expect(reversed.indexOf('data-section="services"')).toBeLessThan(
      reversed.indexOf('data-section="hero"'),
    );
  });

  it("el hero es el unico h1 y las demas secciones usan h2", () => {
    const html = render("es");
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain("<h2");
  });

  it("muestra el texto en el idioma pedido", () => {
    expect(render("es")).toContain("Tu proxima casa");
    expect(render("pt")).toContain("Tu proxima casa (pt)");
  });

  it("sin traduccion cae al idioma principal (nunca queda vacio)", () => {
    expect(render("en")).toContain("Tu proxima casa");
    expect(render("en")).not.toContain("(pt)");
  });

  it("las secciones de M4-04/M7 no rompen la home ni dibujan nada todavia", () => {
    const sections = [
      { type: "featured_listings", props: { title: { es: "Destacadas" }, maxItems: 6 } },
      { type: "blog_latest", props: { title: { es: "Blog" }, maxItems: 3 } },
    ] as const;
    expect(render("es", [...sections])).toBe("");
  });

  it("escapa el texto del tenant (T5): no se interpreta HTML", () => {
    const evil = makePublicSite({
      sections: [
        {
          type: "about",
          props: {
            title: { es: "<img src=x onerror=alert(1)>" },
            body: { es: "<script>alert(1)</script>\n\nSegundo parrafo" },
          },
        },
      ],
    });
    const html = render("es", evil.sections);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
    expect(html.match(/<p/g)).toHaveLength(2);
  });
});

describe("visibilidad (D1.1: el plan habilita Y el tenant activa)", () => {
  const sections: Section[] = [
    {
      type: "hero",
      enabled: true,
      props: { headline: { es: "Hero" }, showSearch: true },
    },
    {
      type: "about",
      enabled: false,
      props: { title: { es: "Oculta" }, body: { es: "Texto" } },
    },
    { type: "blog_latest", enabled: true, props: { title: { es: "Blog" }, maxItems: 3 } },
  ];

  it("solo se dibujan las que `visibleSections` deja pasar", () => {
    const withoutBlog = visibleSections(sections, []);
    const html = render("es", withoutBlog);
    expect(withoutBlog.map((s) => s.type)).toEqual(["hero"]);
    expect(html).toContain("Hero");
    expect(html).not.toContain("Oculta");
  });

  it("con la feature blog el plan habilita la seccion", () => {
    expect(visibleSections(sections, ["blog"]).map((s) => s.type)).toEqual(["hero", "blog_latest"]);
  });
});
