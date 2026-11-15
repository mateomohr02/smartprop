import { describe, expect, it } from "vitest";
import { buildCsp, sanitizeOrigins, securityHeaders } from "./security-headers";

const prod = { isDev: false, isDeployed: true } as const;
const directive = (csp: string, name: string) =>
  csp
    .split("; ")
    .find((d) => d.startsWith(`${name} `))
    ?.split(" ")
    .slice(1) ?? [];

describe("buildCsp", () => {
  const csp = buildCsp(prod);

  it("nunca permite eval en produccion y si en desarrollo", () => {
    expect(directive(csp, "script-src")).not.toContain("'unsafe-eval'");
    expect(directive(buildCsp({ ...prod, isDev: true }), "script-src")).toContain("'unsafe-eval'");
  });

  it("con SRI de Next se quita 'unsafe-inline' de los scripts", () => {
    expect(directive(csp, "script-src")).toContain("'unsafe-inline'");
    expect(directive(buildCsp({ ...prod, useSri: true }), "script-src")).not.toContain(
      "'unsafe-inline'",
    );
  });

  it("permite imagenes de Cloudinary y bloquea el resto de origenes", () => {
    const img = directive(csp, "img-src");
    expect(img).toContain("https://res.cloudinary.com");
    expect(img).not.toContain("*");
    expect(img).not.toContain("https:");
  });

  it("no permite objetos ni ser embebido, fija base y formularios, y el unico frame es el de Turnstile", () => {
    expect(directive(csp, "frame-src")).toEqual(["https://challenges.cloudflare.com"]);
    expect(directive(csp, "object-src")).toEqual(["'none'"]);
    expect(directive(csp, "frame-ancestors")).toEqual(["'none'"]);
    expect(directive(csp, "base-uri")).toEqual(["'self'"]);
    expect(directive(csp, "form-action")).toEqual(["'self'"]);
    expect(directive(csp, "default-src")).toEqual(["'self'"]);
  });

  it("los scripts de terceros se limitan a Google Tag Manager y Meta (RT-07: su carga la decide el consentimiento) y a Turnstile (control de seguridad del formulario)", () => {
    expect(directive(csp, "script-src").filter((v) => v.startsWith("https://"))).toEqual([
      "https://www.googletagmanager.com",
      "https://connect.facebook.net",
      "https://challenges.cloudflare.com",
    ]);
  });

  it("Turnstile (M5-04) exige script, frame y conexion de challenges.cloudflare.com: solo ese origen, sin comodines", () => {
    for (const name of ["script-src", "frame-src", "connect-src"]) {
      expect(directive(csp, name), name).toContain("https://challenges.cloudflare.com");
    }
    for (const name of ["default-src", "style-src", "img-src", "font-src", "object-src"]) {
      expect(directive(csp, name), name).not.toContain("https://challenges.cloudflare.com");
    }
    expect(csp).not.toMatch(/\*\.cloudflare\.com/);
  });

  it("agrega el origen de las teselas del mapa y descarta origenes invalidos", () => {
    const withTiles = buildCsp({
      ...prod,
      extraImgOrigins: [
        "https://tiles.example.com/path",
        "http://inseguro.example",
        "no-es-url",
        "https://u:p@x.example",
      ],
    });
    const img = directive(withTiles, "img-src");
    expect(img).toContain("https://tiles.example.com");
    expect(img.join(" ")).not.toContain("inseguro");
    expect(img.join(" ")).not.toContain("x.example");
  });

  it("upgrade-insecure-requests solo cuando esta desplegado (https)", () => {
    expect(csp).toContain("upgrade-insecure-requests");
    expect(buildCsp({ isDev: false, isDeployed: false })).not.toContain(
      "upgrade-insecure-requests",
    );
  });
});

describe("securityHeaders", () => {
  it("incluye CSP y las cabeceras basicas", () => {
    const names = securityHeaders(prod).map((h) => h.key);
    expect(names).toEqual(
      expect.arrayContaining([
        "Content-Security-Policy",
        "X-Content-Type-Options",
        "X-Frame-Options",
        "Referrer-Policy",
        "Permissions-Policy",
        "Strict-Transport-Security",
      ]),
    );
  });

  it("HSTS solo desplegado y sin includeSubDomains (los subdominios del cliente no son nuestros)", () => {
    const hsts = securityHeaders(prod).find((h) => h.key === "Strict-Transport-Security");
    expect(hsts?.value).not.toContain("includeSubDomains");
    expect(
      securityHeaders({ isDev: false, isDeployed: false }).some(
        (h) => h.key === "Strict-Transport-Security",
      ),
    ).toBe(false);
  });
});

describe("sanitizeOrigins", () => {
  it("normaliza a origen y quita duplicados", () => {
    expect(sanitizeOrigins(["https://a.example/x", "https://a.example", undefined, ""])).toEqual([
      "https://a.example",
    ]);
  });
});
