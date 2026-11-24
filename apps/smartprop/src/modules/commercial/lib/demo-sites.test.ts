import { describe, expect, it } from "vitest";
import { DEMO_SITES } from "../content/demos";
import { getDemoSites, parseDemoUrl } from "./demo-sites";

describe("parseDemoUrl", () => {
  it("acepta https y devuelve la URL normalizada", () => {
    expect(parseDemoUrl("https://costa-norte.demo.smartbusiness.ar", true)).toBe(
      "https://costa-norte.demo.smartbusiness.ar/",
    );
    expect(parseDemoUrl("  https://x.demo.smartbusiness.ar/inicio  ", false)).toBe(
      "https://x.demo.smartbusiness.ar/inicio",
    );
  });

  it("rechaza vacio, indefinido y texto que no es una URL", () => {
    for (const value of [undefined, "", "   ", "demo.smartbusiness.ar", "no es url"]) {
      expect(parseDemoUrl(value, false)).toBeNull();
    }
  });

  it("rechaza esquemas peligrosos o no web", () => {
    for (const value of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "ftp://demo.smartbusiness.ar",
      "//demo.smartbusiness.ar",
    ]) {
      expect(parseDemoUrl(value, false)).toBeNull();
    }
  });

  it("http solo hacia localhost o 127.0.0.1 y fuera de produccion", () => {
    expect(parseDemoUrl("http://localhost:3100", false)).toBe("http://localhost:3100/");
    expect(parseDemoUrl("http://127.0.0.1:3100/", false)).toBe("http://127.0.0.1:3100/");
    expect(parseDemoUrl("http://localhost:3100", true)).toBeNull();
    expect(parseDemoUrl("http://demo.smartbusiness.ar", false)).toBeNull();
    expect(parseDemoUrl("http://localhost.evil.com", false)).toBeNull();
    expect(parseDemoUrl("http://costa-norte.localhost:7108", false)).toBe(
      "http://costa-norte.localhost:7108/",
    );
    expect(parseDemoUrl("http://costa-norte.localhost:7108", true)).toBeNull();
    expect(parseDemoUrl("http://localhost.evil.com.localhostx", false)).toBeNull();
  });

  it("rechaza credenciales embebidas", () => {
    expect(parseDemoUrl("https://user:pass@demo.smartbusiness.ar", false)).toBeNull();
  });
});

describe("getDemoSites", () => {
  it("devuelve solo las tres demos de la config, en orden, con su URL", () => {
    const sites = getDemoSites({
      NODE_ENV: "production",
      NEXT_PUBLIC_DEMO_SITE_URL_CLASSIC: "https://smartprop.demo.smartbusiness.ar",
      NEXT_PUBLIC_DEMO_SITE_URL_EDITORIAL: "https://costa-norte.demo.smartbusiness.ar",
      NEXT_PUBLIC_DEMO_SITE_URL_ESSENTIAL: "https://altos-del-valle.demo.smartbusiness.ar",
    });
    expect(sites.map((s) => s.variant)).toEqual(["classic", "editorial", "essential"]);
    expect(sites).toHaveLength(DEMO_SITES.length);
    expect(sites.every((s) => s.url?.startsWith("https://"))).toBe(true);
  });

  it("sin variable o con valor invalido la URL queda en null", () => {
    const sites = getDemoSites({
      NODE_ENV: "production",
      NEXT_PUBLIC_DEMO_SITE_URL_CLASSIC: "javascript:alert(1)",
      NEXT_PUBLIC_DEMO_SITE_URL_EDITORIAL: "http://localhost:3100",
    });
    expect(sites.map((s) => s.url)).toEqual([null, null, null]);
  });

  it("la demo local (next start en un host de loopback) acepta http hacia loopback", () => {
    const sites = getDemoSites({
      NODE_ENV: "production",
      NEXT_PUBLIC_APP_URL: "http://smartprop.localhost:7101/smartprop",
      NEXT_PUBLIC_DEMO_SITE_URL_CLASSIC: "http://smartprop.localhost:7107",
      NEXT_PUBLIC_DEMO_SITE_URL_EDITORIAL: "http://demo.smartbusiness.ar",
    });
    expect(sites.map((s) => s.url)).toEqual(["http://smartprop.localhost:7107/", null, null]);
  });

  it("un despliegue real sigue rechazando http aunque apunte a loopback", () => {
    const sites = getDemoSites({
      NODE_ENV: "production",
      NEXT_PUBLIC_APP_URL: "https://smartbusiness.ar/smartprop",
      NEXT_PUBLIC_DEMO_SITE_URL_CLASSIC: "http://localhost:3100",
    });
    expect(sites[0]?.url).toBeNull();
  });

  it("nunca incluye tenants de prueba", () => {
    const names = DEMO_SITES.map((s) => s.name.toLowerCase());
    expect(names.some((n) => ["norte", "sur"].includes(n))).toBe(false);
    expect(DEMO_SITES).toHaveLength(3);
  });
});
