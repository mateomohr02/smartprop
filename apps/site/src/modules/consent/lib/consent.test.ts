import { describe, expect, it } from "vitest";
import {
  CONSENT_COOKIE,
  clearConsentCookie,
  consentCookie,
  readConsent,
  requiresCookieConsent,
  trackerCookieDeletions,
  trackersToLoad,
} from "./consent";

const ALL = {
  ga4MeasurementId: "G-ABCD1234",
  metaPixelId: "123456789012",
  gtmContainerId: "GTM-ABC123",
};

describe("requiresCookieConsent (el banner solo aparece si el tenant activa GA4/Pixel/GTM)", () => {
  it("sin ids no hay banner", () => {
    expect(requiresCookieConsent({})).toBe(false);
    expect(requiresCookieConsent(undefined)).toBe(false);
  });

  it.each([
    [{ ga4MeasurementId: "G-ABCD1234" }],
    [{ metaPixelId: "123456789012" }],
    [{ gtmContainerId: "GTM-ABC123" }],
  ])("con %j hay banner", (tracking) => {
    expect(requiresCookieConsent(tracking)).toBe(true);
  });
});

describe("trackersToLoad (nada se carga hasta aceptar)", () => {
  it.each(["pending", "unset", "rejected"] as const)(
    "con la eleccion %s no se carga nada",
    (state) => {
      expect(trackersToLoad(ALL, state)).toEqual([]);
    },
  );

  it("aceptado carga todos los configurados", () => {
    expect(trackersToLoad(ALL, "accepted")).toEqual([
      { kind: "gtm", id: "GTM-ABC123" },
      { kind: "ga4", id: "G-ABCD1234" },
      { kind: "meta_pixel", id: "123456789012" },
    ]);
  });

  it("aceptado carga solo lo que el tenant activo", () => {
    expect(trackersToLoad({ ga4MeasurementId: "G-ABCD1234" }, "accepted")).toEqual([
      { kind: "ga4", id: "G-ABCD1234" },
    ]);
    expect(trackersToLoad({}, "accepted")).toEqual([]);
    expect(trackersToLoad(undefined, "accepted")).toEqual([]);
  });

  it("un id invalido (no podria ir a una URL) anula la carga", () => {
    expect(trackersToLoad({ ga4MeasurementId: "G-1&evil=1" }, "accepted")).toEqual([]);
    expect(trackersToLoad({ metaPixelId: "x" }, "accepted")).toEqual([]);
  });
});

describe("cookie de eleccion", () => {
  it("lee accepted y rejected entre otras cookies", () => {
    expect(readConsent(`a=1; ${CONSENT_COOKIE}=accepted; b=2`)).toBe("accepted");
    expect(readConsent(`${CONSENT_COOKIE}=rejected`)).toBe("rejected");
  });

  it.each([
    "",
    "a=1",
    `${CONSENT_COOKIE}=`,
    `${CONSENT_COOKIE}=yes`,
    `x${CONSENT_COOKIE}=accepted`,
  ])("%j es sin elegir", (cookie) => {
    expect(readConsent(cookie)).toBeNull();
  });

  it("la cookie es tecnica: sin dominio, SameSite=Lax, 180 dias, Secure solo bajo https", () => {
    const https = consentCookie("accepted", true);
    expect(https).toBe("sp_consent=accepted; Path=/; Max-Age=15552000; SameSite=Lax; Secure");
    expect(consentCookie("rejected", false)).not.toContain("Secure");
    expect(https).not.toMatch(/Domain=/i);
  });

  it("borrar la cookie la vence", () => {
    expect(clearConsentCookie(true)).toBe("sp_consent=; Path=/; Max-Age=0; SameSite=Lax; Secure");
    expect(readConsent(clearConsentCookie(false))).toBeNull();
  });
});

describe("trackerCookieDeletions (rechazar o revocar borra lo que dejo una aceptacion previa)", () => {
  const cookies =
    "sp_consent=accepted; _ga=GA1.1.1; _ga_ABCD1234=GS2.1; _fbp=fb.1; sesion=1; _gid=x";

  it("borra solo las cookies de terceros, nunca la tecnica ni las ajenas", () => {
    const names = trackerCookieDeletions(cookies, "www.ejemplo.com.ar").map((d) => d.split("=")[0]);
    expect(new Set(names)).toEqual(new Set(["_ga", "_ga_ABCD1234", "_fbp", "_gid"]));
  });

  it("prueba el host y cada dominio padre (GA escribe en el dominio raiz), sin el TLD", () => {
    expect(trackerCookieDeletions("_ga=1", "www.ejemplo.com.ar")).toEqual([
      "_ga=; Path=/; Max-Age=0; SameSite=Lax",
      "_ga=; Path=/; Max-Age=0; SameSite=Lax; Domain=www.ejemplo.com.ar",
      "_ga=; Path=/; Max-Age=0; SameSite=Lax; Domain=ejemplo.com.ar",
      "_ga=; Path=/; Max-Age=0; SameSite=Lax; Domain=com.ar",
    ]);
  });

  it("en localhost o por IP no manda Domain", () => {
    expect(trackerCookieDeletions("_ga=1", "localhost")).toEqual([
      "_ga=; Path=/; Max-Age=0; SameSite=Lax",
    ]);
    expect(trackerCookieDeletions("_ga=1", "127.0.0.1")).toHaveLength(1);
  });

  it("sin cookies de terceros no hay nada que borrar", () => {
    expect(trackerCookieDeletions("sp_consent=accepted; a=1", "x.example.com")).toEqual([]);
  });
});
