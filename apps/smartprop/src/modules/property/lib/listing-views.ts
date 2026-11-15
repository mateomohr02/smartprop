import { MAX_TOP_LISTINGS, type MetricsOverviewDto } from "@smartprop/shared";
import { formatCount } from "@/modules/metric/lib/format";
import { MESSAGES } from "../messages";

type TopListing = MetricsOverviewDto["topListings"][number];

/**
 * Texto de la columna "Visitas 30d" de P2 por publicacion, a partir de las "mas vistas" del resumen de 30 dias (la API no
 * trae las visitas de cada publicacion: pedido de contrato). Solo las `published` llevan numero:
 *  - esta entre las mas vistas: su cantidad exacta;
 *  - no esta y el top no llego a `MAX_TOP_LISTINGS`: nadie mas tuvo visitas, asi que son 0;
 *  - no esta y el top esta lleno: tuvo, como mucho, las visitas de la ultima del top ("hasta N"). Nunca se inventa un numero.
 * Las demas (borrador, pausada, cerrada) no llevan dato.
 */
export function listingViewsLabels(
  top: readonly TopListing[],
  listings: readonly { id: string; status: string }[],
): Record<string, string> {
  const byId = new Map(top.map((item) => [item.listingId, item.views]));
  const full = top.length >= MAX_TOP_LISTINGS;
  const floor = top.length === 0 ? 0 : Math.min(...top.map((item) => item.views));
  const labels: Record<string, string> = {};
  for (const listing of listings) {
    if (listing.status !== "published") continue;
    const exact = byId.get(listing.id);
    if (exact !== undefined) labels[listing.id] = formatCount(exact);
    else labels[listing.id] = full ? MESSAGES.list.viewsAtMost(formatCount(floor)) : "0";
  }
  return labels;
}
