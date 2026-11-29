import "server-only";
import { ManagementStatsDtoSchema, type ManagementStatsDto } from "@smartprop/shared";
import { ApiError } from "@/lib/api/errors";
import { authedRequest } from "@/lib/api/server/authed";

/**
 * Lectura de la tarjeta «Gestion» del backoffice (B4): si la feature esta activa para la inmobiliaria y sus conteos
 * (D47.5, SEC-19). Es la unica lectura de gestion del superadmin; el schema compartido es estricto y no trae nombres,
 * documentos ni importes. `null` si no se pudo leer: la tarjeta lo dice y el resto del detalle sigue.
 */
export async function loadTenantManagement(
  tenantId: string,
  returnTo: string,
): Promise<ManagementStatsDto | null> {
  try {
    return await authedRequest(`/admin/tenants/${tenantId}/management`, {
      schema: ManagementStatsDtoSchema,
      context: "render",
      returnTo,
    });
  } catch (error) {
    if (error instanceof ApiError) return null;
    throw error;
  }
}
