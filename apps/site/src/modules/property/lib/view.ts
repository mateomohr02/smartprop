import type {
  PublicListingDetailDto,
  PublicLocation,
  PublicMapPointDto,
  PublicRef,
  SiteContact,
} from "@smartprop/shared/site";
import { detailPath } from "@/lib/routes/site-routes";
import type { Locale } from "@smartprop/shared/site";

/** "Crespo · Centro": nombres de localidad y barrio (sin direccion: la tarjeta nunca la muestra). */
export function locationLabel(refs: {
  locality: PublicRef | null;
  neighborhood: PublicRef | null;
}): string {
  return [refs.locality?.name, refs.neighborhood?.name].filter(Boolean).join(" · ");
}

/** Punto del mapa en una forma serializable para el componente de cliente (todo texto ya resuelto en el servidor). */
export interface MapPoint {
  id: string;
  lat: number;
  lng: number;
  /** `approximate` se dibuja como circulo de `radiusMeters`, NUNCA como pin. */
  precision: "exact" | "approximate";
  radiusMeters: number | null;
  title: string;
  priceLabel: string;
  href: string;
}

export function toMapPoint(
  point: PublicMapPointDto,
  priceLabel: string,
  locale: Locale,
  defaultLocale: Locale,
): MapPoint {
  return {
    id: point.id,
    lat: point.geo.lat,
    lng: point.geo.lng,
    precision: point.geo.precision,
    radiusMeters: point.geo.precision === "approximate" ? point.geo.radiusMeters : null,
    title: point.title,
    priceLabel,
    href: detailPath(point.operation, point.slug, locale, defaultLocale),
  };
}

/** Mapa del detalle: `null` si la publicacion no tiene coordenadas. Con ubicacion aproximada, circulo y no pin. */
export function detailMapPoint(
  listing: PublicListingDetailDto,
  priceLabel: string,
  defaultLocale: Locale,
): MapPoint | null {
  const location: PublicLocation = listing.location;
  if (!location.geo) return null;
  return {
    id: listing.id,
    lat: location.geo.lat,
    lng: location.geo.lng,
    precision: location.precision,
    radiusMeters: location.precision === "approximate" ? location.radiusMeters : null,
    title: listing.title,
    priceLabel,
    href: detailPath(listing.operation, listing.slug, listing.locale, defaultLocale),
  };
}

/** Enlace de WhatsApp (`wa.me`) con el mensaje ya armado; el numero es el de `TenantSite` (E.164 validado en shared). */
export function whatsappHref(whatsapp: string, message: string): string {
  return `https://wa.me/${whatsapp.slice(1)}?text=${encodeURIComponent(message)}`;
}

export function telHref(phone: string): string {
  return `tel:${phone}`;
}

export interface ContactChannels {
  whatsapp: string | null;
  phone: string | null;
}

/** Canales de contacto de la inmobiliaria (nunca del agente: decision del humano, S3). */
export function contactChannels(contact: SiteContact): ContactChannels {
  return { whatsapp: contact.whatsapp ?? null, phone: contact.phone ?? null };
}
