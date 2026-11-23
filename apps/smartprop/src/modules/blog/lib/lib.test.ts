import { describe, expect, it } from "vitest";
import { firstMessage, localesWithErrors } from "./form-errors";
import { cloudNameFromUrl, deliveryUrl } from "./images";
import { apiPostQuery, hasPostFilters, parsePostSearch, postListHref } from "./list-query";
import { publishChecklist, toPostPublishIssues } from "./publish-issues";
import { apiFieldToForm, emptyTranslation, postToForm } from "../schemas/post-form.schema";

describe("blog · filtros de la URL", () => {
  it("la URL es entrada no confiable: valores invalidos se ignoran", () => {
    const parsed = parsePostSearch({
      q: "x".repeat(200),
      estado: "<script>",
      idioma: "fr",
      pagina: "-3",
    });
    expect(parsed.filters).toEqual({ q: "", status: "", locale: "", table: "" });
    expect(parsed.page).toBe(1);
    expect(apiPostQuery(parsed.query)).toBe("");
  });

  it("filtros validos viajan a la API y vuelven a la URL del panel", () => {
    const parsed = parsePostSearch({ q: " casa ", estado: "published", idioma: "pt", pagina: "3" });
    expect(parsed.filters).toEqual({
      q: "casa",
      status: "published",
      locale: "pt",
      table: "",
    });
    expect(apiPostQuery(parsed.query)).toBe("?q=casa&status=published&locale=pt&page=3");
    expect(postListHref(parsed.filters, parsed.page)).toBe(
      "?q=casa&estado=published&idioma=pt&pagina=3",
    );
    expect(hasPostFilters(parsed.filters)).toBe(true);
    expect(hasPostFilters({ q: "", status: "", locale: "" })).toBe(false);
  });

  it("los filtros vacios de un formulario GET se descartan", () => {
    const parsed = parsePostSearch({ q: "", estado: "", idioma: "" });
    expect(hasPostFilters(parsed.filters)).toBe(false);
    expect(postListHref(parsed.filters, 1)).toBe("");
  });
});

describe("blog · imagenes de la vista previa", () => {
  it("el nombre de la cuenta sale solo de una URL de entrega de Cloudinary", () => {
    expect(cloudNameFromUrl("https://res.cloudinary.com/demo/image/upload/x.jpg")).toBe("demo");
    expect(cloudNameFromUrl("https://evil.example/res.cloudinary.com/demo/x")).toBeNull();
    expect(cloudNameFromUrl("http://res.cloudinary.com/demo/x")).toBeNull();
    expect(cloudNameFromUrl(null)).toBeNull();
  });

  it("la URL de entrega se arma solo con una cuenta valida y escapa el id", () => {
    const id = "smartprop/11111111-1111-4111-8111-111111111111/blog/a b";
    expect(deliveryUrl("demo", id)).toContain("/demo/image/upload/c_limit,w_960");
    expect(deliveryUrl("demo", id)).toContain("/blog/a%20b");
    expect(deliveryUrl(null, id)).toBeNull();
    expect(deliveryUrl("de/mo", id)).toBeNull();
    expect(deliveryUrl("demo?x=1", id)).toBeNull();
  });
});

describe("blog · errores del formulario", () => {
  it("firstMessage encuentra el primer mensaje dentro de un arbol de errores", () => {
    expect(firstMessage({ content: { 1: { attrs: { alt: { message: "Falta el alt" } } } } })).toBe(
      "Falta el alt",
    );
    expect(firstMessage(undefined)).toBeUndefined();
    expect(firstMessage({ ref: { message: "no" } })).toBeUndefined();
  });

  it("localesWithErrors marca los indices con problemas", () => {
    expect([...localesWithErrors({ 1: { title: { message: "x" } }, 0: {} })]).toEqual([1]);
  });

  it("apiFieldToForm lleva el campo de la API al del formulario y junta los del documento", () => {
    expect(apiFieldToForm("translations.1.title")).toBe("translations.1.title");
    expect(apiFieldToForm("translations.0.contentJson.content.2.attrs.alt")).toBe(
      "translations.0.contentJson",
    );
    expect(apiFieldToForm("coverCloudinaryId")).toBe("coverCloudinaryId");
    expect(apiFieldToForm("listingIds.3")).toBe("listingIds");
    expect(apiFieldToForm("otra.cosa")).toBeNull();
  });
});

describe("blog · publicar", () => {
  it("el 422 por campo se ubica en el idioma y el campo del editor", () => {
    const issues = toPostPublishIssues([
      { field: "post.coverCloudinaryId", code: "COVER_REQUIRED", message: "Elegí una portada" },
      { field: "post.translations.es.title", code: "TITLE_TOO_SHORT", message: "Corto" },
      { field: "post.translations.pt", code: "TRANSLATION_INCOMPLETE", message: "Incompleta" },
    ]);
    expect(issues?.map((i) => [i.locale, i.target])).toEqual([
      [null, "cover"],
      ["es", "title"],
      ["pt", "translation"],
    ]);
  });

  it("un cuerpo que no tiene la forma del 422 no se interpreta", () => {
    expect(toPostPublishIssues([{ field: "x", message: "y" }])).toBeNull();
    expect(toPostPublishIssues([])).toBeNull();
  });

  it("la lista 'para publicar' usa la misma regla compartida que la API", () => {
    const empty = postToForm(null);
    const targets = publishChecklist(empty).map((i) => i.code);
    expect(targets).toEqual(
      expect.arrayContaining([
        "TITLE_REQUIRED",
        "EXCERPT_REQUIRED",
        "CONTENT_REQUIRED",
        "COVER_REQUIRED",
      ]),
    );
  });

  it("una traduccion nueva en un idioma secundario nace en borrador; la principal, aprobada", () => {
    expect(emptyTranslation("es").status).toBe("approved");
    expect(emptyTranslation("pt").status).toBe("draft");
  });
});
