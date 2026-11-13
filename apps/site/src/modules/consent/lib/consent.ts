import {
  SiteTrackingSchema,
  requiresCookieConsent,
  type SiteTracking,
} from "@smartprop/shared/site";

/**
 * Consentimiento de cookies (RT-07, D3). Solo existe si el tenant activa GA4, Meta Pixel o GTM
 * (`requiresCookieConsent`); sin esos ids el sitio no muestra banner ni carga nada de terceros.
 *
 * La eleccion se guarda en una cookie PROPIA, tecnica y necesaria (`sp_consent`): no es analitica, no lleva
 * identificadores y no se usa para medir. La medicion propia del sitio (D3) no usa cookies ni storage.
 */
export const CONSENT_COOKIE = "sp_consent";
/** 180 dias: pasado ese plazo se vuelve a preguntar. */
export const CONSENT_MAX_AGE_SECONDS = 180 * 24 * 60 * 60;

export type ConsentChoice = "accepted" | "rejected";
/** `pending`: todavia no se leyo la cookie (servidor / primer render); `unset`: el visitante no eligio. */
export type ConsentState = ConsentChoice | "unset" | "pending";

export { requiresCookieConsent };

/** Lee la eleccion de un `document.cookie`. Cualquier valor distinto de los dos validos es "sin elegir". */
export function readConsent(cookieString: string): ConsentChoice | null {
  for (const part of cookieString.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name !== CONSENT_COOKIE) continue;
    const value = rest.join("=");
    if (value === "accepted" || value === "rejected") return value;
  }
  return null;
}

/** Valor de `document.cookie` para guardar la eleccion (`Secure` solo bajo https; `SameSite=Lax`, sin dominio). */
export function consentCookie(choice: ConsentChoice, secure: boolean): string {
  return `${CONSENT_COOKIE}=${choice}; Path=/; Max-Age=${String(CONSENT_MAX_AGE_SECONDS)}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

/** Valor de `document.cookie` que borra la eleccion (para volver a preguntar). */
export function clearConsentCookie(secure: boolean): string {
  return `${CONSENT_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export type Tracker =
  { kind: "ga4"; id: string } | { kind: "meta_pixel"; id: string } | { kind: "gtm"; id: string };

/**
 * Scripts de terceros que corresponde cargar: NINGUNO salvo que el visitante haya aceptado. Los ids se vuelven a
 * validar con el schema de `shared` (van a una URL), y lo invalido se descarta.
 */
export function trackersToLoad(
  tracking: SiteTracking | undefined,
  choice: ConsentState,
): Tracker[] {
  if (choice !== "accepted") return [];
  const parsed = SiteTrackingSchema.safeParse(tracking ?? {});
  if (!parsed.success) return [];
  const trackers: Tracker[] = [];
  if (parsed.data.gtmContainerId) trackers.push({ kind: "gtm", id: parsed.data.gtmContainerId });
  if (parsed.data.ga4MeasurementId)
    trackers.push({ kind: "ga4", id: parsed.data.ga4MeasurementId });
  if (parsed.data.metaPixelId) trackers.push({ kind: "meta_pixel", id: parsed.data.metaPixelId });
  return trackers;
}

/** Cookies que dejan GA4/GTM y Meta Pixel una vez aceptados (`_ga`, `_ga_<id>`, `_gid`, `_gat*`, `_gcl_*`, `_fbp`, `_fbc`). */
const TRACKER_COOKIE = /^(?:_ga|_ga_[A-Za-z0-9]+|_gid|_gat(?:_.*)?|_gcl_.*|_fbp|_fbc)$/;

/**
 * Valores de `document.cookie` que borran las cookies de terceros ya existentes. Se usa al rechazar o revocar:
 * dejar de cargar los scripts no alcanza si las cookies de una aceptacion anterior siguen ahi. Prueba el host y
 * cada dominio padre (GA las escribe en el dominio raiz), siempre con `Path=/`.
 */
export function trackerCookieDeletions(cookieString: string, hostname: string): string[] {
  const names = cookieString
    .split(";")
    .map((part) => part.trim().split("=")[0] ?? "")
    .filter((name) => TRACKER_COOKIE.test(name));
  const labels = hostname.split(".");
  const domains: Array<string | null> = [null];
  if (labels.length > 1 && !/^\d+$/.test(labels.at(-1) ?? "")) {
    for (let i = 0; i < labels.length - 1; i++) domains.push(labels.slice(i).join("."));
  }
  return names.flatMap((name) =>
    domains.map(
      (domain) => `${name}=; Path=/; Max-Age=0; SameSite=Lax${domain ? `; Domain=${domain}` : ""}`,
    ),
  );
}
