import "server-only";
import {
  MetricRejectionsDtoSchema,
  MetricsLeadsDtoSchema,
  MetricsListingDtoSchema,
  MetricsListingFunnelDtoSchema,
  MetricsOverviewDtoSchema,
  MetricsTrafficDtoSchema,
  UnmetDemandDtoSchema,
  type MetricRejectionsDto,
  type MetricsLeadsDto,
  type MetricsListingDto,
  type MetricsListingFunnelDto,
  type MetricsOverviewDto,
  type MetricsTrafficView,
  type UnmetDemandDto,
} from "@smartprop/shared";
import { ApiError } from "@/lib/api/errors";
import { authedRequest } from "@/lib/api/server/authed";

/**
 * Lecturas de P1, P6 y de la columna "Visitas 30d" de P2 (Server Components) por el cliente autenticado: la sesion
 * vive en cookies httpOnly y la API decide el tenant, los permisos y el plan. Cada seccion se carga por separado
 * para que una que falle no tire abajo a las demas.
 *
 * `locked` es el 403 `FEATURE_NOT_AVAILABLE` de la API (la seccion no esta en el plan): es un estado de la
 * pantalla ("disponible en otro plan"), no un error. El plan lo decide la API; el panel solo lo dibuja.
 */

export type MetricLoaded<T> =
  | { ok: true; data: T }
  | { ok: false; locked: true; statusCode: number }
  | { ok: false; locked: false; statusCode: number };

/** Atrapa solo los errores de la API: un redirect (sesion, pago) tiene que seguir de largo. */
async function load<T>(read: () => Promise<T>): Promise<MetricLoaded<T>> {
  try {
    return { ok: true, data: await read() };
  } catch (error) {
    if (error instanceof ApiError) {
      const locked = error.statusCode === 403 && error.code === "FEATURE_NOT_AVAILABLE";
      return locked
        ? { ok: false, locked: true, statusCode: error.statusCode }
        : { ok: false, locked: false, statusCode: error.statusCode };
    }
    throw error;
  }
}

/** `rangeQuery` es `preset=last_30_days` o `from=AAAA-MM-DD&to=AAAA-MM-DD` (ver `lib/range.ts`). */
export function loadOverview(
  rangeQuery: string,
  granularity: string,
  returnTo: string,
): Promise<MetricLoaded<MetricsOverviewDto>> {
  return load(() =>
    authedRequest(`/metrics/overview?${rangeQuery}&granularity=${granularity}`, {
      schema: MetricsOverviewDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadTraffic(
  rangeQuery: string,
  groupBy: string,
  returnTo: string,
): Promise<MetricLoaded<MetricsTrafficView>> {
  return load(() =>
    authedRequest(`/metrics/traffic?${rangeQuery}&groupBy=${groupBy}&limit=50`, {
      schema: MetricsTrafficDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadFunnel(
  listingId: string,
  rangeQuery: string,
  returnTo: string,
): Promise<MetricLoaded<MetricsListingFunnelDto>> {
  return load(() =>
    authedRequest(`/metrics/listings/${listingId}/funnel?${rangeQuery}`, {
      schema: MetricsListingFunnelDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

/** D34 · `GET /metrics/listings/:id?from&to`: metricas de una publicacion (la ficha de la propiedad). */
export function loadListingMetrics(
  listingId: string,
  from: string,
  to: string,
  returnTo: string,
): Promise<MetricLoaded<MetricsListingDto>> {
  return load(() =>
    authedRequest(`/metrics/listings/${listingId}?from=${from}&to=${to}`, {
      schema: MetricsListingDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadLeadMetrics(
  rangeQuery: string,
  returnTo: string,
): Promise<MetricLoaded<MetricsLeadsDto>> {
  return load(() =>
    authedRequest(`/metrics/leads?${rangeQuery}`, {
      schema: MetricsLeadsDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadUnmet(
  rangeQuery: string,
  page: number,
  pageSize: number,
  returnTo: string,
  /** D40: orden y filtros por columna (`sort=...&f.operation=in:sale`), validados con `unmetDemandTable`. */
  tableQs = "",
): Promise<MetricLoaded<UnmetDemandDto>> {
  const table = tableQs === "" ? "" : `&${tableQs}`;
  return load(() =>
    authedRequest(
      `/metrics/searches/unmet?${rangeQuery}&page=${page}&pageSize=${pageSize}${table}`,
      {
        schema: UnmetDemandDtoSchema,
        context: "render",
        returnTo,
      },
    ),
  );
}

export function loadRejections(
  rangeQuery: string,
  returnTo: string,
): Promise<MetricLoaded<MetricRejectionsDto>> {
  return load(() =>
    authedRequest(`/metrics/rejections?${rangeQuery}`, {
      schema: MetricRejectionsDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}
