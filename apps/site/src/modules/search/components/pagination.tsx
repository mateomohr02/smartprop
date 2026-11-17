import type { ListingFilters, Locale } from "@smartprop/shared/site";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { listingsHref, VIEW_PARAM, type ListingView } from "../lib/filter-ui";

/**
 * Paginacion con enlaces reales (rastreables y compartibles): anterior / siguiente y "Pagina X de Y". Cada enlace
 * lleva la URL canonica de los filtros (`pagina=N`). El prototipo (S2) muestra "Cargar mas"; un boton que carga
 * sin cambiar la URL no se puede indexar ni compartir, por eso se usa paginacion (diferencia reportada).
 */
export function Pagination({
  filters,
  page,
  totalPages,
  locale,
  defaultLocale,
  view,
}: {
  filters: ListingFilters;
  page: number;
  totalPages: number;
  locale: Locale;
  defaultLocale: Locale;
  view: ListingView;
}) {
  const t = useTranslations("listings.pagination");
  if (totalPages <= 1) return null;
  const extra = view === "map" ? { [VIEW_PARAM]: "mapa" } : {};
  const href = (target: number) =>
    listingsHref({ ...filters, page: target }, locale, defaultLocale, extra);
  const link =
    "border-line hover:bg-surface inline-flex min-h-11 items-center rounded-md border px-5 font-semibold transition-colors";
  return (
    <nav aria-label={t("label")} className="mt-8 flex items-center justify-between gap-4">
      {page > 1 ? (
        <Link href={href(page - 1)} rel="prev" className={link}>
          {t("prev")}
        </Link>
      ) : (
        <span />
      )}
      <p className="sp-num text-muted text-sm">{t("page", { page, pages: totalPages })}</p>
      {page < totalPages ? (
        <Link href={href(page + 1)} rel="next" className={link}>
          {t("next")}
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}
