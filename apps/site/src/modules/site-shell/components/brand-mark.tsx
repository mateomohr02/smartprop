import { resolveLocalizedText, type Locale, type PublicSiteDto } from "@smartprop/shared/site";
import Image from "next/image";
import Link from "next/link";
import { localizedPath } from "@/i18n/routing";
import { mediaBaseUrl } from "@/lib/images/media-url";

/**
 * Marca de la inmobiliaria sobre el chasis de color: el logo (Cloudinary) en una placa del color de fondo del tema,
 * para que se lea igual sobre cualquier primario; sin logo, el nombre en la misma placa. Es un enlace a la home.
 * Es un componente de servidor: se pasa como ranura al menu y al panel de filtros (que son de cliente).
 */
export function BrandMark({
  site,
  locale,
  className = "",
}: {
  site: PublicSiteDto;
  locale: Locale;
  className?: string;
}) {
  const def = site.locales.default;
  const logo = site.brand.logo?.light;
  const logoSrc = logo ? mediaBaseUrl(logo.cloudinaryId) : null;
  const logoAlt = (logo && resolveLocalizedText(logo.alt, locale, def)) || site.brand.name;
  return (
    <Link
      href={localizedPath("/", locale, def)}
      className={`bg-background text-foreground font-heading inline-flex h-12 max-w-[11rem] items-center justify-center rounded-md px-2.5 text-base leading-tight font-bold tracking-tight sm:max-w-[16rem] ${className}`}
    >
      {logoSrc ? (
        // SVG de marca: se entrega tal cual (sin transformaciones raster), con la altura fija de la placa.
        <Image
          src={logoSrc}
          alt={logoAlt}
          width={160}
          height={40}
          unoptimized
          className="h-9 w-auto"
        />
      ) : (
        <span className="line-clamp-2 px-1">{site.brand.name}</span>
      )}
    </Link>
  );
}
