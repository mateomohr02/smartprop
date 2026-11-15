import { LOCALE_HREFLANG, type Locale } from "@smartprop/shared/site";

/**
 * Fecha larga de una nota ("12 de noviembre de 2026"). Se formatea en UTC a proposito: el sitio no conoce la zona
 * del tenant (`Tenant.timezone` no esta en `PublicSiteDto`) y un formato en la zona del servidor o del navegador daria
 * dias distintos segun donde se renderice. Pregunta de contrato abierta: exponer la zona para mostrar el dia local.
 */
export function formatPostDate(iso: string, locale: Locale): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(LOCALE_HREFLANG[locale], {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}
