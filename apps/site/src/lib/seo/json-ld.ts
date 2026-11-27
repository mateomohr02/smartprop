import type { PublicPostDetailDto } from "@smartprop/shared/blog";
import {
  LOCALE_HREFLANG,
  type PublicListingDetailDto,
  type PublicSiteDto,
} from "@smartprop/shared/site";
import { listingDescriptionOrTitle } from "@/modules/property/lib/description";

export interface PostJsonLdInput {
  post: PublicPostDetailDto;
  /** URL absoluta canonica de la nota. */
  url: string;
  /** URL absoluta de la portada (Open Graph), o `null`. */
  imageUrl: string | null;
  /** Nombre de la inmobiliaria: autor y editor del `Article` (el contrato no publica al autor de la nota). */
  publisherName: string;
  logoUrl: string | null;
}

/** `Article` de una nota del blog (S5). Autor y editor son la inmobiliaria; nunca una persona. */
export function buildPostJsonLd({
  post,
  url,
  imageUrl,
  publisherName,
  logoUrl,
}: PostJsonLdInput): object {
  const organization = { "@type": "Organization", name: publisherName };
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: post.title.slice(0, 110),
    description: post.metaDescription,
    inLanguage: LOCALE_HREFLANG[post.locale],
    datePublished: post.publishedAt,
    dateModified: post.updatedAt,
    mainEntityOfPage: { "@type": "WebPage", "@id": url },
    url,
    ...(imageUrl ? { image: [imageUrl] } : {}),
    author: organization,
    publisher: {
      ...organization,
      ...(logoUrl ? { logo: { "@type": "ImageObject", url: logoUrl } } : {}),
    },
  };
}

/**
 * Datos estructurados schema.org (D1.2). `serializeJsonLd` es lo UNICO que arma el texto de un
 * `<script type="application/ld+json">`: el contenido sale de datos del tenant, asi que se escapan `<`, `>` y `&`
 * (un `</script>` o `<!--` en un titulo no puede cerrar la etiqueta ni abrir HTML).
 */
export function serializeJsonLd(data: unknown): string {
  return (
    JSON.stringify(data)
      .replace(/</g, "\\u003c")
      .replace(/>/g, "\\u003e")
      .replace(/&/g, "\\u0026")
      // U+2028 y U+2029 son validos en JSON pero cortan una cadena en JavaScript antiguo: se escapan como el resto.
      .replace(/\u2028/g, "\\u2028")
      .replace(/\u2029/g, "\\u2029")
  );
}

/** Monto en unidad minima -> decimal de schema.org (`"145000"`, `"1450.50"`), sin pasar por `float`. */
export function minorToDecimal(minor: number): string {
  const whole = Math.trunc(minor / 100);
  const cents = minor % 100;
  return cents === 0 ? String(whole) : `${String(whole)}.${String(cents).padStart(2, "0")}`;
}

/** Texto plano corto para `description` y Open Graph: espacios colapsados, cortado en una palabra, con puntos suspensivos. */
export function plainSummary(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.;:]+$/, "")}…`;
}

/** Meta description, Open Graph y Twitter de una publicacion (D46: sin descripcion, el titulo). */
export function listingMetaDescription(listing: {
  title: string;
  description?: string | null;
}): string {
  return plainSummary(listingDescriptionOrTitle(listing));
}

const BUSINESS_FUNCTION = {
  sale: "http://purl.org/goodrelations/v1#Sell",
  rent: "http://purl.org/goodrelations/v1#LeaseOut",
  temporary: "http://purl.org/goodrelations/v1#LeaseOut",
} as const;

export interface ListingJsonLdInput {
  listing: PublicListingDetailDto;
  /** URL absoluta canonica de esta pagina. */
  url: string;
  /** URLs absolutas de las fotos (ya armadas; vacias si no hay cuenta de Cloudinary). */
  images: readonly string[];
}

/**
 * `RealEstateListing` con su `Offer` (solo si el precio es visible) y el `Place`. Con ubicacion aproximada NO se
 * publica la direccion ni las coordenadas: solo la localidad y el barrio por nombre (D9).
 */
export function buildListingJsonLd({ listing, url, images }: ListingJsonLdInput): object {
  const { location } = listing;
  const address: Record<string, string> = { "@type": "PostalAddress", addressCountry: "AR" };
  if (location.locality) address.addressLocality = location.locality.name;
  if (location.precision === "exact") address.streetAddress = location.address;
  const place: Record<string, unknown> = { "@type": "Place", address };
  if (location.neighborhood) place.name = location.neighborhood.name;
  if (location.precision === "exact" && location.geo) {
    place.geo = {
      "@type": "GeoCoordinates",
      latitude: location.geo.lat,
      longitude: location.geo.lng,
    };
  }
  return {
    "@context": "https://schema.org",
    "@type": "RealEstateListing",
    name: listing.title,
    description: plainSummary(listingDescriptionOrTitle(listing), 500),
    url,
    inLanguage: LOCALE_HREFLANG[listing.locale],
    datePosted: listing.publishedAt,
    dateModified: listing.updatedAt,
    ...(images.length > 0 ? { image: [...images] } : {}),
    ...(listing.price.visible
      ? {
          offers: {
            "@type": "Offer",
            price: minorToDecimal(listing.price.amount),
            priceCurrency: listing.price.currency,
            availability: "https://schema.org/InStock",
            businessFunction: BUSINESS_FUNCTION[listing.operation],
            url,
          },
        }
      : {}),
    contentLocation: place,
  };
}

/** `Organization` de la inmobiliaria (home). Sin datos del agente: solo los de contacto del sitio. */
export function buildOrganizationJsonLd(
  site: PublicSiteDto,
  siteUrl: string,
  logoUrl: string | null,
): object {
  const { contact, brand, broker } = site;
  const sameAs = Object.values(contact.social).filter((v): v is string => typeof v === "string");
  const address = contact.address
    ? { "@type": "PostalAddress", streetAddress: contact.address, addressCountry: "AR" }
    : null;
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: broker.legalName ?? brand.name,
    ...(broker.legalName && broker.legalName !== brand.name ? { alternateName: brand.name } : {}),
    url: siteUrl,
    ...(logoUrl ? { logo: logoUrl } : {}),
    ...(contact.phone ? { telephone: contact.phone } : {}),
    ...(address ? { address } : {}),
    ...(sameAs.length > 0 ? { sameAs } : {}),
  };
}
