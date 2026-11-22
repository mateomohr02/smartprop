import { describe, expect, it } from "vitest";
import { buildRobots } from "@/app/robots";
import { buildSitemap } from "@/app/sitemap";
import { COMMERCIAL_PATHS } from "../content/site";
import { absoluteUrl, commercialMetadata, publicBaseUrl } from "./seo";

describe("seo", () => {
  it("usa NEXT_PUBLIC_APP_URL (con basePath) o el dominio publico por defecto", () => {
    expect(publicBaseUrl({})).toBe("https://smartbusiness.ar/smartprop");
    expect(publicBaseUrl({ NEXT_PUBLIC_APP_URL: "http://x.test/smartprop/" })).toBe(
      "http://x.test/smartprop",
    );
    expect(absoluteUrl(COMMERCIAL_PATHS.plans, {})).toBe(
      "https://smartbusiness.ar/smartprop/planes",
    );
    expect(absoluteUrl(COMMERCIAL_PATHS.home, {})).toBe("https://smartbusiness.ar/smartprop/");
  });

  it("la metadata lleva canonica y Open Graph en espanol, y no pone noindex", () => {
    const meta = commercialMetadata({
      path: COMMERCIAL_PATHS.plans,
      title: "Planes y precios",
      description: "Descripcion",
    });
    expect(meta.title).toBe("Planes y precios");
    expect(meta.alternates?.canonical).toBe("https://smartbusiness.ar/smartprop/planes");
    expect(meta.openGraph).toMatchObject({
      locale: "es_AR",
      url: "https://smartbusiness.ar/smartprop/planes",
      title: "Planes y precios | SmartProp",
    });
    expect(meta.robots).toBeUndefined();
  });

  it("el sitemap lista SOLO las rutas comerciales", () => {
    const urls = buildSitemap({}).map((entry) => entry.url);
    expect(urls).toEqual([
      "https://smartbusiness.ar/smartprop/",
      "https://smartbusiness.ar/smartprop/planes",
      "https://smartbusiness.ar/smartprop/como-funciona",
      "https://smartbusiness.ar/smartprop/contacto",
      "https://smartbusiness.ar/smartprop/privacidad",
    ]);
    for (const url of urls) {
      expect(url).not.toMatch(/panel|admin|ingresar|recuperar|restablecer|invitacion|sesion/);
    }
  });

  it("robots de produccion apunta al sitemap y sigue bloqueando panel y admin", () => {
    const robots = buildRobots("production");
    expect(robots.sitemap).toMatch(/\/sitemap\.xml$/);
    expect(robots.rules).toMatchObject({ disallow: ["/smartprop/panel", "/smartprop/admin"] });
  });
});
