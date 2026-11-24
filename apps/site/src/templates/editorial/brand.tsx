import { resolveLocalizedText } from "@smartprop/shared/site";
import Image from "next/image";
import Link from "next/link";
import { localizedPath } from "@/i18n/routing";
import { mediaBaseUrl } from "@/lib/images/media-url";
import type { BrandViewProps } from "../types";

/**
 * Marca: el logo (Cloudinary, variante para fondo claro) o, sin logo, el nombre en la serif de titulares. Enlace a
 * la home. Con `plate` (sobre superficie oscura) va en una placa del color de fondo, para que el logo se lea sobre
 * cualquier color del tema.
 */
export function EditorialBrand({ site, locale, plate = false, className = "" }: BrandViewProps) {
  const def = site.locales.default;
  const logo = site.brand.logo?.light;
  const logoSrc = logo ? mediaBaseUrl(logo.cloudinaryId) : null;
  const logoAlt = (logo && resolveLocalizedText(logo.alt, locale, def)) || site.brand.name;
  return (
    <Link
      href={localizedPath("/", locale, def)}
      className={`font-heading text-foreground inline-flex min-h-11 min-w-0 max-w-[14rem] items-center text-[1.5rem] leading-[1.05] font-normal tracking-[-0.02em] sm:max-w-[20rem] sm:text-[1.875rem] ${
        plate ? "bg-background min-h-12 px-3 py-1" : ""
      } ${className}`}
    >
      {logoSrc ? (
        // SVG de marca: se entrega tal cual (sin transformaciones raster), con la altura fija.
        <Image
          src={logoSrc}
          alt={logoAlt}
          width={160}
          height={40}
          unoptimized
          className="h-9 w-auto"
        />
      ) : (
        <span className="line-clamp-2">{site.brand.name}</span>
      )}
    </Link>
  );
}
