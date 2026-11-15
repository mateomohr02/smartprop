import { describe, expect, it } from "vitest";
import { siteConfig, uuid } from "@/test/admin";
import { formatPrice } from "./money";
import {
  apiErrorQuery,
  apiOutboxQuery,
  apiTenantQuery,
  hasErrorFilters,
  parseReviewSearch,
  parseTenantSearch,
  reviewHref,
  tenantsHref,
} from "./list-query";
import { cleanSiteConfig, editableLocales, SiteFormResolverSchema } from "./site-config";
import { formatSince } from "./datetime";

describe("B1 · filtros de la lista de inmobiliarias en la URL", () => {
  it("sin parametros: pagina 1, sin filtros y consulta vacia", () => {
    const { filters, page, query, ignored } = parseTenantSearch({});
    expect(filters).toEqual({ q: "", status: "", plan: "", wave: "", email: "" });
    expect(page).toBe(1);
    expect(ignored).toBe(false);
    expect(apiTenantQuery(query)).toBe("");
  });

  it("filtros validos viajan a la API con sus nombres y vuelven a la URL con los de la pantalla", () => {
    const { filters, query } = parseTenantSearch({
      q: "mohr",
      estado: "past_due",
      plan: "base",
      tanda: "0",
      email: "unverified",
      pagina: "3",
    });
    expect(apiTenantQuery(query)).toBe(
      "?search=mohr&status=past_due&planSlug=base&wave=0&emailDomainStatus=unverified&page=3",
    );
    expect(tenantsHref(filters, 3)).toBe(
      "?q=mohr&estado=past_due&plan=base&tanda=0&email=unverified&pagina=3",
    );
  });

  it("la URL es entrada no confiable: valores invalidos se ignoran y se avisa", () => {
    const { filters, query, ignored } = parseTenantSearch({
      estado: "<script>",
      plan: "gold",
      tanda: "7",
      pagina: "-3",
    });
    expect(filters).toEqual({ q: "", status: "", plan: "", wave: "", email: "" });
    expect(apiTenantQuery(query)).toBe("");
    expect(ignored).toBe(true);
  });
});

describe("B3 · filtros de errores, envios y ubicaciones", () => {
  it("por defecto: errores abiertos, sin filtros y paginas en 1", () => {
    const { filters, errorQuery, outboxQuery } = parseReviewSearch({});
    expect(filters.errorStatus).toBe("open");
    expect(hasErrorFilters(filters)).toBe(false);
    expect(apiErrorQuery(errorQuery)).toBe("?status=open");
    expect(apiOutboxQuery(outboxQuery)).toBe("?status=failed");
    expect(reviewHref(filters)).toBe("");
  });

  it("filtra por estado, app, inmobiliaria y busqueda; `sin` pide los errores sin inmobiliaria", () => {
    const withTenant = parseReviewSearch({
      estado: "resolved",
      app: "api",
      inmobiliaria: uuid(2),
      q: "TypeError",
      pagina: "2",
    });
    expect(apiErrorQuery(withTenant.errorQuery)).toBe(
      `?status=resolved&search=TypeError&source=api&tenantId=${uuid(2)}&page=2`,
    );
    expect(hasErrorFilters(withTenant.filters)).toBe(true);
    const without = parseReviewSearch({ inmobiliaria: "sin" });
    expect(apiErrorQuery(without.errorQuery)).toBe("?status=open&withoutTenant=true");
  });

  it("cada seccion conserva su pagina y sus filtros al cambiar la otra", () => {
    const { filters } = parseReviewSearch({
      ub_pagina: "2",
      env_tipo: "email",
      env_pagina: "4",
      q: "x",
    });
    expect(reviewHref(filters)).toBe("?ub_pagina=2&q=x&env_tipo=email&env_pagina=4");
    expect(reviewHref({ ...filters, errorsPage: 3 })).toContain("pagina=3");
  });

  it("filtra los errores por dia (zona de Argentina) y manda instantes UTC a la API", () => {
    const { filters, errorQuery } = parseReviewSearch({ desde: "2026-11-10", hasta: "2026-11-12" });
    expect(filters.errorFrom).toBe("2026-11-10");
    expect(apiErrorQuery(errorQuery)).toBe(
      "?status=open&from=2026-11-10T03%3A00%3A00.000Z&to=2026-11-13T02%3A59%3A59.999Z",
    );
    expect(hasErrorFilters(filters)).toBe(true);
    expect(reviewHref(filters)).toBe("?desde=2026-11-10&hasta=2026-11-12");
  });

  it("un rango invertido o de mas de 90 dias, o un dia invalido, se descarta sin romper", () => {
    for (const raw of [
      { desde: "2026-11-12", hasta: "2026-11-01" },
      { desde: "2026-01-01", hasta: "2026-11-01" },
      { desde: "2026-13-45", hasta: "x" },
    ]) {
      const { filters, errorQuery } = parseReviewSearch(raw);
      expect(filters.errorFrom).toBe("");
      expect(filters.errorTo).toBe("");
      expect(apiErrorQuery(errorQuery)).toBe("?status=open");
    }
  });

  it("valores invalidos de la URL no rompen la pantalla", () => {
    const { filters, errorQuery, outboxQuery } = parseReviewSearch({
      estado: "x",
      app: "x",
      inmobiliaria: "no-es-uuid",
      env_tipo: "x",
      ub_pagina: "abc",
    });
    expect(filters.errorStatus).toBe("open");
    expect(apiErrorQuery(errorQuery)).toBe("?status=open");
    expect(apiOutboxQuery(outboxQuery)).toBe("?status=failed");
    expect(filters.locationsPage).toBe(1);
  });
});

describe("editor del sitio · limpieza y validacion con el schema compartido", () => {
  it("la configuracion de la API pasa tal cual el resolver (los campos que el formulario no muestra viajan intactos)", () => {
    const config = siteConfig();
    const parsed = SiteFormResolverSchema.safeParse(JSON.parse(JSON.stringify(config)));
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.brand.logo).toEqual(config.brand.logo);
  });

  it("un texto opcional vacio se quita; uno obligatorio vacio falla con el mensaje del schema compartido", () => {
    const config = JSON.parse(JSON.stringify(siteConfig()));
    config.contact.phone = "";
    config.contact.hours = { es: "", pt: "" };
    config.sections[0].props.subheadline = { es: "", pt: "" };
    config.sections[0].props.headline = { es: "", pt: "Sua próxima casa" };
    const parsed = SiteFormResolverSchema.safeParse(config);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const messages = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
      expect(messages).toContain(
        "sections.0.props.headline: Falta el texto en el idioma principal (es)",
      );
      // lo opcional vacio no es un error
      expect(messages.some((m) => m.startsWith("contact.phone"))).toBe(false);
      expect(messages.some((m) => m.startsWith("contact.hours"))).toBe(false);
      expect(messages.some((m) => m.includes("subheadline"))).toBe(false);
    }
  });

  it("el contraste del tema se valida con la regla compartida (AA 4,5:1)", () => {
    const config = JSON.parse(JSON.stringify(siteConfig()));
    config.theme.colors.foreground = "#EEEEEE";
    const parsed = SiteFormResolverSchema.safeParse(config);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => i.message.includes("contraste"))).toBe(true);
    }
  });

  it("cleanSiteConfig no toca numeros ni booleanos", () => {
    expect(cleanSiteConfig({ a: 0, b: false, c: "  ", d: [1, ""] })).toEqual({
      a: 0,
      b: false,
      d: [1, undefined],
    });
  });

  it("idiomas editables: el principal primero, sin repetir, y ante datos raros solo espanol", () => {
    expect(editableLocales({ default: "pt", enabled: ["es", "pt", "pt"] })).toEqual(["pt", "es"]);
    expect(editableLocales({ default: "es", enabled: false })).toEqual(["es"]);
  });
});

describe("formatos", () => {
  it("monto en centavos a pesos es-AR, sin decimales de punto flotante", () => {
    const text = formatPrice({ amount: 1_500_050, currency: "ARS" });
    expect(text.replace(/\s/g, " ")).toMatch(/15\.000,50/);
  });

  it("momento relativo: minutos, horas, dias y fecha para lo lejano", () => {
    const now = Date.parse("2026-11-13T13:42:00.000Z");
    expect(formatSince("2026-11-13T13:37:00.000Z", now)).toBe("hace 5 min");
    expect(formatSince("2026-11-13T10:42:00.000Z", now)).toBe("hace 3 h");
    expect(formatSince("2026-11-11T13:42:00.000Z", now)).toBe("hace 2 días");
    expect(formatSince("2026-09-01T13:42:00.000Z", now)).toBe("01/09/2026");
    expect(formatSince("2026-11-13T13:41:40.000Z", now)).toBe("hace un momento");
  });
});
