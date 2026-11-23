import { resolveLocalizedText, type Locale, type PublicSiteDto } from "@smartprop/shared/site";
import Image from "next/image";
import Link from "next/link";
import { localizedPath } from "@/i18n/routing";
import { mediaBaseUrl } from "@/lib/images/media-url";

/**
 * Marca de la inmobiliaria: el logo (Cloudinary, variante para fondo claro) o, sin logo, el nombre en la tipografia
 * de titulos. Es un enlace a la home. Con `plate` (sobre una superficie oscura: pie, hoja del menu) va en una placa
 * del color de fondo, para que el logo se lea igual sobre cualquier color del tema.
 * Es un componente de servidor: se pasa como ranura al menu y al panel de filtros (que son de cliente).
 */
export function BrandMark({
  site,
  locale,
  plate = false,
  className = "",
}: {
  site: PublicSiteDto;
  locale: Locale;
  plate?: boolean;
  className?: string;
}) {
  const def = site.locales.default;
  const logo = site.brand.logo?.light;
  const logoSrc = logo ? mediaBaseUrl(logo.cloudinaryId) : null;
  const logoAlt = (logo && resolveLocalizedText(logo.alt, locale, def)) || site.brand.name;
  return (
    <Link
      href={localizedPath("/", locale, def)}
      className={`font-heading text-foreground inline-flex h-11 max-w-[12rem] items-center text-lg leading-tight font-bold tracking-tight sm:max-w-[18rem] ${
        plate ? "bg-background h-12 rounded-md px-2.5" : ""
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
