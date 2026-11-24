import { resolveLocalizedText } from "@smartprop/shared/site";
import Image from "next/image";
import Link from "next/link";
import { localizedPath } from "@/i18n/routing";
import { mediaBaseUrl } from "@/lib/images/media-url";
import type { BrandViewProps } from "../types";

/**
 * Marca: el logo (variante para fondo claro) o, sin logo, el nombre con un cuadrado del color primario. Es un enlace
 * a la home. Con `plate` (sobre una superficie oscura) va en una placa del color de fondo.
 */
export function EssentialBrand({ site, locale, plate = false, className = "" }: BrandViewProps) {
  const def = site.locales.default;
  const logo = site.brand.logo?.light;
  const logoSrc = logo ? mediaBaseUrl(logo.cloudinaryId) : null;
  const logoAlt = (logo && resolveLocalizedText(logo.alt, locale, def)) || site.brand.name;
  return (
    <Link
      href={localizedPath("/", locale, def)}
      className={`text-foreground inline-flex h-11 max-w-[12rem] items-center gap-2.5 text-[1.0625rem] leading-tight font-semibold tracking-[-0.02em] sm:max-w-[18rem] ${
        plate ? "bg-background h-12 rounded-sm px-3" : ""
      } ${className}`}
    >
      {logoSrc ? (
        <Image
          src={logoSrc}
          alt={logoAlt}
          width={160}
          height={40}
          unoptimized
          className="h-8 w-auto"
        />
      ) : (
        <>
          <span aria-hidden="true" className="bg-primary size-2.5 shrink-0" />
          <span className="line-clamp-2">{site.brand.name}</span>
        </>
      )}
    </Link>
  );
}
