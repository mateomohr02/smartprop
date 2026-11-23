import { describe, expect, it } from "vitest";
import { isEntryVisit, readEntrySignals } from "./entry-signals";

const HOST = "inmo.example";
const read = (search: string, referrer = "") =>
  readEntrySignals({ search, referrer, hostname: HOST });

describe("readEntrySignals: solo URL y referrer de la carga actual", () => {
  it("entrada directa (sin referrer ni parametros) → {}", () => {
    expect(read("")).toEqual({});
  });

  it("UTM completos", () => {
    expect(
      read(
        "?utm_source=instagram&utm_medium=social&utm_campaign=loteo-norte&utm_content=bio&utm_term=casa",
      ),
    ).toEqual({
      utm: {
        source: "instagram",
        medium: "social",
        campaign: "loteo-norte",
        content: "bio",
        term: "casa",
      },
    });
  });

  it("el click id viaja como TIPO, nunca su valor", () => {
    const gclid = read("?gclid=EAIaIQobChMI-SECRETO");
    expect(gclid).toEqual({ clickId: "gclid" });
    expect(JSON.stringify(gclid)).not.toContain("SECRETO");
    expect(read("?ttclid=abc")).toEqual({ clickId: "ttclid" });
    expect(read("?gclid=1&ttclid=2")).toEqual({ clickId: "gclid" });
  });

  it("referrer externo: solo el dominio, sin ruta ni query", () => {
    expect(read("", "https://www.google.com/search?q=casa+en+crespo&hl=es")).toEqual({
      referrerHost: "www.google.com",
    });
    expect(read("", "https://L.Instagram.com:8443/x?y=1#z")).toEqual({
      referrerHost: "l.instagram.com",
    });
  });

  it("UTM y referrer juntos", () => {
    expect(read("?utm_source=newsletter", "https://mail.example.org/")).toEqual({
      utm: { source: "newsletter" },
      referrerHost: "mail.example.org",
    });
  });

  it("navegacion interna sin UTM ni click id → undefined (no es una entrada)", () => {
    expect(read("", `https://${HOST}/propiedades`)).toBeUndefined();
    expect(read("?pagina=2", `https://${HOST.toUpperCase()}/`)).toBeUndefined();
  });

  it("referrer propio pero la URL trae UTM: se atribuye el UTM, sin referrerHost", () => {
    expect(read("?utm_source=x", `https://${HOST}/`)).toEqual({ utm: { source: "x" } });
  });

  it("descarta UTM con caracteres de control o demasiado largos, sin romper el resto", () => {
    expect(read(`?utm_source=${encodeURIComponent("a\u0007b")}&utm_medium=social`)).toEqual({
      utm: { medium: "social" },
    });
    expect(read(`?utm_source=${"x".repeat(101)}`)).toEqual({});
    expect(read("?utm_source=%20%20")).toEqual({});
  });

  it("un referrer ilegible se trata como directo (no rompe)", () => {
    expect(read("", "no-es-url")).toEqual({});
  });

  it("ignora parametros que no son de atribucion (filtros, email, telefono)", () => {
    expect(read("?operacion=venta&email=a@b.com&tel=123")).toEqual({});
  });
});

describe("isEntryVisit (D33): la entrada es la primera pagina de la carga, no una recarga ni un atras", () => {
  const entry = (over: Partial<Parameters<typeof isEntryVisit>[0]> = {}) =>
    isEntryVisit({
      initialPage: true,
      referrer: "",
      hostname: HOST,
      navigationType: "navigate",
      ...over,
    });

  it("primera pagina, sin referrer: entrada", () => {
    expect(entry()).toBe(true);
  });

  it("primera pagina con referrer de OTRO sitio: entrada", () => {
    expect(entry({ referrer: "https://www.google.com/search?q=casas" })).toBe(true);
  });

  it("primera pagina con referrer del MISMO host: no es entrada", () => {
    expect(entry({ referrer: `https://${HOST}/propiedades` })).toBe(false);
    expect(entry({ referrer: `https://${HOST.toUpperCase()}/` })).toBe(false);
  });

  it("una navegacion del cliente (no es la primera pagina de la carga): no es entrada", () => {
    expect(entry({ initialPage: false })).toBe(false);
    expect(entry({ initialPage: false, referrer: "https://www.google.com/" })).toBe(false);
  });

  it("una recarga o un atras/adelante no es entrada, aunque el referrer sea externo o este vacio", () => {
    expect(entry({ navigationType: "reload" })).toBe(false);
    expect(entry({ navigationType: "back_forward", referrer: "https://www.google.com/" })).toBe(
      false,
    );
  });

  it("otros tipos de navegacion (prerender) o sin dato siguen contando", () => {
    expect(entry({ navigationType: "prerender" })).toBe(true);
    expect(entry({ navigationType: undefined })).toBe(true);
  });

  it("un referrer ilegible cuenta como externo (no es el mismo sitio)", () => {
    expect(entry({ referrer: "no es una url" })).toBe(true);
  });
});
