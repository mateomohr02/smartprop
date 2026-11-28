import "server-only";
import {
  AdminIndexSeriesDtoSchema,
  type AdminIndexSeriesDto,
  type IndexSeries,
} from "@smartprop/shared";
import { ApiError } from "@/lib/api/errors";
import { authedRequest } from "@/lib/api/server/authed";
import type { Loaded } from "@/modules/admin/server/loaders";

/**
 * `GET /admin/indexes/:series?from&to`: valores del rango y fecha del ultimo valor del proveedor (B5). Solo atrapa
 * los errores de la API: un redirect (sesion, 2FA) tiene que seguir de largo.
 */
export async function loadIndexSeries(
  series: IndexSeries,
  range: { from: string; to?: string | undefined },
  returnTo: string,
): Promise<Loaded<AdminIndexSeriesDto>> {
  const query = new URLSearchParams({ from: range.from });
  if (range.to) query.set("to", range.to);
  try {
    const data = await authedRequest(`/admin/indexes/${series}?${query.toString()}`, {
      schema: AdminIndexSeriesDtoSchema,
      context: "render",
      returnTo,
    });
    return { ok: true, data };
  } catch (error) {
    if (error instanceof ApiError) return { ok: false, statusCode: error.statusCode };
    throw error;
  }
}
