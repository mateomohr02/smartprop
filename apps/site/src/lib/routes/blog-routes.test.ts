import { describe, expect, it } from "vitest";
import { buildPageAlternates } from "@/lib/seo/hreflang";
import { blogPath, parseBlogPage, parsePostSlug, postPath, postRoute } from "./blog-routes";

describe("rutas del blog (S5)", () => {
  it("idioma principal sin prefijo, secundarios con prefijo", () => {
    expect(blogPath("es", "es")).toBe("/blog");
    expect(blogPath("pt", "es")).toBe("/pt/blog");
    expect(postPath("valor-de-tu-casa", "es", "es")).toBe("/blog/valor-de-tu-casa");
    expect(postPath("valor-da-sua-casa", "pt", "es")).toBe("/pt/blog/valor-da-sua-casa");
  });

  it("el slug de la URL se valida antes de armar una ruta de la API", () => {
    expect(parsePostSlug("valor-de-tu-casa")).toBe("valor-de-tu-casa");
    for (const bad of ["", "A-B", "con espacio", "a/b", "..", "a--", "x".repeat(300)]) {
      expect(parsePostSlug(bad), bad).toBeNull();
    }
  });

  it("?pagina= acepta solo enteros positivos acotados; todo lo demas es la primera pagina", () => {
    expect(parseBlogPage("3")).toBe(3);
    expect(parseBlogPage(["2", "5"])).toBe(2);
    for (const bad of [undefined, "", "0", "-1", "1.5", "abc", "01", "99999", "1e3", "2 "]) {
      expect(parseBlogPage(bad), String(bad)).toBe(1);
    }
  });
});

describe("hreflang de una nota: solo idiomas con traduccion publica", () => {
  const locales = { default: "es", enabled: ["es", "pt", "en"] } as const;

  it("una nota solo en es no declara hreflang (la pagina existe en un solo idioma)", () => {
    const { canonical, languages } = buildPageAlternates({ es: postRoute("hola") }, "es", locales);
    expect(canonical).toBe("/blog/hola");
    expect(languages).toEqual({});
  });

  it("es + pt aprobado: hreflang es-AR, pt-BR y x-default, sin en", () => {
    const { canonical, languages } = buildPageAlternates(
      { es: postRoute("hola"), pt: postRoute("ola") },
      "pt",
      locales,
    );
    expect(canonical).toBe("/pt/blog/ola");
    expect(languages).toEqual({
      "es-AR": "/blog/hola",
      "pt-BR": "/pt/blog/ola",
      "x-default": "/blog/hola",
    });
  });
});
