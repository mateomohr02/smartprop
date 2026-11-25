import { resolveLocalizedText } from "@smartprop/shared/site";
import Image from "next/image";
import Link from "next/link";
import { localizedPath } from "@/i18n/routing";
import { mediaBaseUrl } from "@/lib/images/media-url";
import type { BrandViewProps } from "../types";
import { luminance } from "./parts";

/**
 * Marca: el logo o, sin logo, el nombre con un cuadrado del color primario. Es un enlace a la home.
 *  - Con tema oscuro usa la variante oscura del logo si el panel la cargo; si no, apoya el logo claro sobre una placa
 *    clara para que se lea igual.
 *  - Con `plate` (superficie de contraste: pie, hoja del menu) va en una placa del color de fondo.
 */
export function EssentialBrand({ site, locale, plate = false, className = "" }: BrandViewProps) {
  const def = site.locales.default;
  const darkTheme = (luminance(site.theme.colors.background) ?? 1) < 0.4;
  const darkLogo = darkTheme ? site.brand.logo?.dark : undefined;
  const logo = darkLogo ?? site.brand.logo?.light;
  const logoSrc = logo ? mediaBaseUrl(logo.cloudinaryId) : null;
  const logoAlt = (logo && resolveLocalizedText(logo.alt, locale, def)) || site.brand.name;
  const lightPlate = Boolean(logoSrc) && darkTheme && !darkLogo;
  return (
    <Link
      href={localizedPath("/", locale, def)}
      className={`text-foreground inline-flex h-11 max-w-[12rem] items-center gap-2.5 text-[1.0625rem] leading-tight font-bold tracking-[-0.03em] sm:max-w-[18rem] ${
        lightPlate ? "bg-foreground h-11 px-2" : plate ? "bg-background h-12 px-3" : ""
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
          <span aria-hidden="true" className="bg-primary size-3 shrink-0" />
          <span className="line-clamp-2">{site.brand.name}</span>
        </>
      )}
    </Link>
  );
}
