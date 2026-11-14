import {
  CONSENT_SET_ATTRIBUTE,
  clearConsentCookie,
  consentCookie,
  readConsent,
  trackerCookieDeletions,
  type ConsentChoice,
  type ConsentState,
} from "./consent";

/**
 * Almacen externo de la eleccion (para `useSyncExternalStore`): la fuente de verdad es la cookie `sp_consent`;
 * los componentes se enteran de un cambio por los suscriptores de este modulo. Solo se usa en el navegador.
 */
const listeners = new Set<() => void>();

function notify(): void {
  // El script del <head> marca <html> si ya hay eleccion (CSS oculta el banner): se mantiene al dia con la cookie.
  document.documentElement.toggleAttribute(
    CONSENT_SET_ATTRIBUTE,
    readConsent(document.cookie) !== null,
  );
  for (const listener of listeners) listener();
}

export function subscribeConsent(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getConsentSnapshot(): ConsentState {
  return readConsent(document.cookie) ?? "unset";
}

/**
 * En el servidor (y en el primer render de hidratacion) no se sabe quien mira: el HTML trae el banner, igual para
 * todos (es ISR), y el CSS lo oculta si el visitante ya eligio. Al hidratar se lee la cookie y, si hay eleccion,
 * el banner se quita del DOM.
 */
export function getServerConsentSnapshot(): ConsentState {
  return "unset";
}

const isSecure = (): boolean => window.location.protocol === "https:";

/** Borra las cookies de GA4/GTM/Pixel de una aceptacion anterior (al rechazar o revocar). */
export function clearTrackerCookies(): void {
  for (const deletion of trackerCookieDeletions(document.cookie, window.location.hostname)) {
    document.cookie = deletion;
  }
}

export function saveConsent(choice: ConsentChoice): void {
  if (choice === "rejected") clearTrackerCookies();
  document.cookie = consentCookie(choice, isSecure());
  notify();
}

/** Borra la eleccion para volver a preguntar. Si habia aceptado, recarga: un script ya cargado no se descarga. */
export function resetConsent(): void {
  const hadAccepted = readConsent(document.cookie) === "accepted";
  document.cookie = clearConsentCookie(isSecure());
  clearTrackerCookies();
  if (hadAccepted) window.location.reload();
  else notify();
}
