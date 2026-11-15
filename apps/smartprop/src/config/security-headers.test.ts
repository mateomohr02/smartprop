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

  it("la CSP se manda una sola vez por ruta y solo /contacto admite Turnstile", () => {
    const cspRules = rules.filter((r) =>
      r.headers.some((h) => h.key === "Content-Security-Policy"),
    );
    expect(cspRules).toHaveLength(2);
    const contact = cspRules.find((r) => r.source === "/contacto");
    const rest = cspRules.find((r) => r.source !== "/contacto");
    const contactCsp = contact?.headers[0]?.value ?? "";
    const restCsp = rest?.headers[0]?.value ?? "";

    expect(contactCsp).toContain(
      "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
    );
    expect(contactCsp).toContain("frame-src https://challenges.cloudflare.com");
    expect(contactCsp).toContain(
      "connect-src 'self' https://api.cloudinary.com https://challenges.cloudflare.com",
    );
    // Ningun otro origen externo nuevo: solo Cloudinary y Turnstile.
    expect(contactCsp.match(/https?:\/\/[^\s;]+/g)).toEqual([
      "https://challenges.cloudflare.com",
      "https://res.cloudinary.com",
      "https://api.cloudinary.com",
      "https://challenges.cloudflare.com",
      "https://challenges.cloudflare.com",
    ]);

    expect(restCsp).not.toContain("challenges.cloudflare.com");
    expect(restCsp).not.toContain("frame-src");
    // La regla general excluye exactamente /contacto (no se solapan).
    expect(rest?.source).toBe("/((?!contacto$).*)");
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
