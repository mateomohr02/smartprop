import { LISTING_SORTS, type Locale, type PublicSiteDto } from "@smartprop/shared/site";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { listingsPath } from "@/lib/routes/site-routes";
import { listingsHref, VIEW_PARAM } from "@/modules/search/lib/filter-ui";
import { MapIcon, SlidersIcon } from "@/modules/ui/icons";

/**
 * Barra de dos acciones bajo la cabecera, solo en pantallas chicas: «Ver mapa» lleva al listado en la vista de
 * mapa (`?vista=mapa`) y «Filtrar» al listado, donde estan los filtros. Los filtros no se abren por URL (no hay
 * parametro para eso: el panel es estado del navegador), asi que no se inventa un contrato: el listado ofrece su
 * boton «Filtros». Solo enlaces: no pesa en el JavaScript.
 */
export async function QuickBar({ site, locale }: { site: PublicSiteDto; locale: Locale }) {
  const t = await getTranslations({ locale, namespace: "layout.quickBar" });
  const def = site.locales.default;
  const action = "sp-btn sp-btn-outline sp-btn-sm flex-1";
  return (
    <nav aria-label={t("label")} className="bg-surface border-line border-b py-2.5 md:hidden">
      <div className="sp-wrap flex gap-3">
        <Link
          href={listingsHref({ sort: LISTING_SORTS[0], page: 1 }, locale, def, {
            [VIEW_PARAM]: "mapa",
          })}
          className={action}
        >
          <MapIcon />
          {t("map")}
        </Link>
        <Link href={listingsPath(locale, def)} className={action}>
          <SlidersIcon />
          {t("filter")}
        </Link>
      </div>
    </nav>
  );
}
