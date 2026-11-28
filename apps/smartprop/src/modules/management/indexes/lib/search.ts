import { INDEX_SERIES, addMonthsToLocalDay, isLocalDay, type IndexSeries } from "@smartprop/shared";

/** Ruta de B5 (sin basePath). */
export const INDEXES_ROUTE = "/admin/indices";

/** Meses que muestra B5 si no se pide un rango (igual que la ventana por defecto de la API). */
export const DEFAULT_RANGE_MONTHS = 24;

type RawSearch = Record<string, string | string[] | undefined>;

export interface IndexSearch {
  series: IndexSeries;
  /** Lo pedido en la URL (vacio si no hay): sirve para conservarlo en los enlaces y en el formulario. */
  fromParam: string;
  toParam: string;
  /** Rango efectivo que se pide a la API. */
  from: string;
  to: string | undefined;
}

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

/** La URL es entrada no confiable: un valor invalido se ignora y se usa el predeterminado. */
export function parseIndexSearch(raw: RawSearch, today: string): IndexSearch {
  const serie = first(raw.serie);
  const series = (INDEX_SERIES as readonly string[]).includes(serie)
    ? (serie as IndexSeries)
    : "icl";
  let fromParam = isLocalDay(first(raw.desde)) ? first(raw.desde) : "";
  let toParam = isLocalDay(first(raw.hasta)) ? first(raw.hasta) : "";
  if (fromParam !== "" && toParam !== "" && fromParam > toParam) {
    fromParam = "";
    toParam = "";
  }
  return {
    series,
    fromParam,
    toParam,
    from: fromParam || addMonthsToLocalDay(today, -DEFAULT_RANGE_MONTHS),
    to: toParam || undefined,
  };
}

/** URL de B5 con la serie y el rango pedidos. */
export function indexesHref(
  series: IndexSeries,
  range: { fromParam: string; toParam: string },
): string {
  const params = new URLSearchParams({ serie: series });
  if (range.fromParam) params.set("desde", range.fromParam);
  if (range.toParam) params.set("hasta", range.toParam);
  return `${INDEXES_ROUTE}?${params.toString()}`;
}
