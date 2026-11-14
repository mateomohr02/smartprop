import { SECTION_TYPES, visibleSections, type Section } from "@smartprop/shared/site";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { makePublicSite } from "@/test-utils/site-dto";
import { SECTION_COMPONENTS, SectionRenderer } from "./registry";

// Hero y destacadas son componentes ASINCRONOS (leen la API): se prueban aparte (`hero-section.test.tsx`,
// `featured-listings-section.test.tsx`). Aca, las secciones sincronas.
const text = (value: string) => ({ es: value, pt: `${value} (pt)` });
const site = makePublicSite({
  sections: [
    { type: "about", props: { title: text("Quienes somos"), body: text("Texto propio") } },
    {
      type: "services",
      props: {
        title: text("Servicios"),
        items: [{ title: text("Venta"), description: text("Acompanamos la venta") }],
      },
    },
  ],
});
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
    expect(html.indexOf('data-section="about"')).toBeGreaterThan(-1);
    expect(html.indexOf('data-section="about"')).toBeLessThan(
      html.indexOf('data-section="services"'),
    );
    const reversed = render("es", [...site.sections].reverse());
    expect(reversed.indexOf('data-section="services"')).toBeLessThan(
      reversed.indexOf('data-section="about"'),
    );
  });

  it("las secciones (salvo el hero) usan h2: no hay un segundo h1", () => {
    const html = render("es");
    expect(html).not.toContain("<h1");
    expect(html).toContain("<h2");
  });

  it("muestra el texto en el idioma pedido", () => {
    expect(render("es")).toContain("Servicios");
    expect(render("pt")).toContain("Servicios (pt)");
  });

  it("sin traduccion cae al idioma principal (nunca queda vacio)", () => {
    expect(render("en")).toContain("Servicios");
    expect(render("en")).not.toContain("(pt)");
  });

  it("'Del blog' (M7) no rompe la home ni dibuja nada todavia", () => {
    const sections = [
      { type: "blog_latest", props: { title: { es: "Blog" }, maxItems: 3 } },
    ] as const;
    expect(render("es", [...sections])).toBe("");
  });

  it("hero y destacadas son componentes de servidor asincronos (leen la API); el registro los resuelve por tipo", () => {
    expect(SECTION_COMPONENTS.hero.constructor.name).toBe("AsyncFunction");
    expect(SECTION_COMPONENTS.featured_listings.constructor.name).toBe("AsyncFunction");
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
      type: "services",
      enabled: true,
      props: {
        title: { es: "Servicios visibles" },
        items: [{ title: { es: "Venta" }, description: { es: "Texto" } }],
      },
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
    expect(withoutBlog.map((s) => s.type)).toEqual(["services"]);
    expect(html).toContain("Servicios visibles");
    expect(html).not.toContain("Oculta");
  });

  it("con la feature blog el plan habilita la seccion", () => {
    expect(visibleSections(sections, ["blog"]).map((s) => s.type)).toEqual([
      "services",
      "blog_latest",
    ]);
  });
});
