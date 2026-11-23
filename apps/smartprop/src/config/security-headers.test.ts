import { describe, expect, it } from "vitest";
import { buildCsp, securityHeaderRules } from "./security-headers";

function valueOf(rules: ReturnType<typeof securityHeaderRules>, source: string, key: string) {
  return rules
    .filter((r) => r.source === source)
    .flatMap((r) => r.headers)
    .find((h) => h.key === key)?.value;
}

describe("buildCsp", () => {
  it("en produccion no permite eval y solo abre Cloudinary como origen externo y prohibe ser embebida", () => {
    const csp = buildCsp(false);
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("connect-src 'self' https://api.cloudinary.com");
    expect(csp).toContain("img-src 'self' data: blob: https://res.cloudinary.com");
    // Solo Cloudinary como tercero (subida directa y entrega de fotos): nada mas.
    expect(csp.match(/https?:\/\/[^\s;]+/g)).toEqual([
      "https://res.cloudinary.com",
      "https://api.cloudinary.com",
    ]);
    expect(csp).toContain("upgrade-insecure-requests");
  });

  it("agrega el origen de teselas a img-src solo si esta configurado y es seguro", () => {
    const withTiles = buildCsp(false, { tileOrigin: "https://tiles.example.com" });
    expect(withTiles).toContain(
      "img-src 'self' data: blob: https://res.cloudinary.com https://tiles.example.com;",
    );
    expect(withTiles).not.toContain("connect-src 'self' https://api.cloudinary.com https://tiles");
    expect(buildCsp(false, { tileOrigin: "http://tiles.example.com" })).toBe(buildCsp(false));
    expect(buildCsp(false, { tileOrigin: "https://a.com; script-src *" })).toBe(buildCsp(false));
    expect(buildCsp(false, { tileOrigin: "" })).toBe(buildCsp(false));
    const rules = securityHeaderRules(false, "https://tiles.example.com");
    expect(valueOf(rules, "/:path*", "Content-Security-Policy")).toContain(
      "https://tiles.example.com",
    );
  });

  it("solo en desarrollo permite eval y websockets (React Refresh)", () => {
    const csp = buildCsp(true);
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain("ws:");
  });
});

describe("securityHeaderRules", () => {
  const rules = securityHeaderRules(false);

  it("aplica las cabeceras de seguridad a todo el sitio", () => {
    const keys = rules.find((r) => r.source === "/:path*")?.headers.map((h) => h.key);
    expect(keys).toEqual([
      "Content-Security-Policy",
      "Strict-Transport-Security",
      "X-Frame-Options",
      "X-Content-Type-Options",
      "Permissions-Policy",
    ]);
    expect(valueOf(rules, "/:path*", "Strict-Transport-Security")).toBe(
      "max-age=63072000; includeSubDomains",
    );
    expect(valueOf(rules, "/:path*", "X-Frame-Options")).toBe("DENY");
    expect(valueOf(rules, "/:path*", "X-Content-Type-Options")).toBe("nosniff");
  });

  it("solo /contacto admite Turnstile: su regla va ultima y reemplaza la CSP general", () => {
    const cspRules = rules.filter((r) =>
      r.headers.some((h) => h.key === "Content-Security-Policy"),
    );
    expect(cspRules.map((r) => r.source)).toEqual(["/:path*", "/contacto"]);
    expect(rules.at(-1)?.source).toBe("/contacto");
    const general = cspRules[0]?.headers.find((h) => h.key === "Content-Security-Policy")?.value;
    const contact = cspRules[1]?.headers[0]?.value ?? "";

    expect(contact).toContain(
      "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
    );
    expect(contact).toContain("frame-src https://challenges.cloudflare.com");
    expect(contact).toContain(
      "connect-src 'self' https://api.cloudinary.com https://challenges.cloudflare.com",
    );
    // Ningun otro origen externo nuevo: solo Cloudinary y Turnstile.
    expect(new Set(contact.match(/https?:\/\/[^\s;]+/g))).toEqual(
      new Set([
        "https://challenges.cloudflare.com",
        "https://res.cloudinary.com",
        "https://api.cloudinary.com",
      ]),
    );

    expect(general).not.toContain("challenges.cloudflare.com");
    expect(general).not.toContain("frame-src");
  });

  it("las rutas con token mandan Referrer-Policy: no-referrer", () => {
    expect(valueOf(rules, "/restablecer", "Referrer-Policy")).toBe("no-referrer");
    expect(valueOf(rules, "/invitacion", "Referrer-Policy")).toBe("no-referrer");
  });

  it("el resto usa una politica distinta y no se solapa con las rutas con token", () => {
    const general = rules.find((r) => r.headers[0]?.value === "strict-origin-when-cross-origin");
    expect(general?.source).toContain("restablecer|invitacion");
    expect(general?.source).toMatch(/^\/\(\(\?!/);
  });

  it("panel, admin y las pantallas de sesion nunca se cachean", () => {
    for (const source of [
      "/panel",
      "/panel/:path*",
      "/admin",
      "/admin/:path*",
      "/ingresar/:path*",
      "/restablecer",
    ]) {
      expect(valueOf(rules, source, "Cache-Control")).toBe("no-store");
    }
  });
});
