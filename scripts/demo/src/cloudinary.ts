import { CLOUDINARY_ROOT_FOLDER } from "@smartprop/shared";
import type { DemoCloudinaryReal } from "./accounts.js";

/**
 * Cloudinary REAL de la demo (D30). Las fotos del seed se suben por la firma de la API a `smartprop/<tenantId>/...`
 * (la carpeta la arma la API desde la sesion). `pnpm demo:reset` borra los archivos de ESAS carpetas y nada mas: una
 * por cada inmobiliaria de ESTA instalacion de la demo (ids aleatorios que salen de `state.json`), con el prefijo
 * completo y la barra final. Nunca se lista ni se borra por otro prefijo, ni la cuenta entera.
 */
export const CLOUDINARY_REAL_API_ORIGIN = "https://api.cloudinary.com";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_PAGES = 50;

/** `smartprop/<uuid>/` o `null` si el id no es un UUID (jamas se arma un prefijo corto o vacio). */
export function demoFolderPrefix(tenantId: string): string | null {
  const id = tenantId.toLowerCase();
  return UUID.test(id) ? `${CLOUDINARY_ROOT_FOLDER}/${id}/` : null;
}

export interface CleanupResult {
  /** Archivos borrados (los que Cloudinary informo). */
  deleted: number;
  /** Carpetas cuya limpieza fallo (se informa la cantidad, no el motivo: puede nombrar la cuenta). */
  failedFolders: number;
}

/** Borra los archivos de imagen de las carpetas de la demo (Admin API, `DELETE /resources/image/upload?prefix=`). */
export async function deleteDemoFolders(
  cloud: DemoCloudinaryReal,
  tenantIds: readonly string[],
  fetchImpl: typeof fetch = fetch,
): Promise<CleanupResult> {
  const basic = Buffer.from(`${cloud.apiKey}:${cloud.apiSecret}`).toString("base64");
  const result: CleanupResult = { deleted: 0, failedFolders: 0 };
  for (const tenantId of tenantIds) {
    const prefix = demoFolderPrefix(tenantId);
    if (prefix === null) {
      result.failedFolders += 1;
      continue;
    }
    try {
      let cursor: string | undefined;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const query = new URLSearchParams({ prefix });
        if (cursor) query.set("next_cursor", cursor);
        const response = await fetchImpl(
          `${CLOUDINARY_REAL_API_ORIGIN}/v1_1/${encodeURIComponent(cloud.cloudName)}/resources/image/upload?${query.toString()}`,
          {
            method: "DELETE",
            redirect: "error",
            headers: { Authorization: `Basic ${basic}`, Accept: "application/json" },
            signal: AbortSignal.timeout(30_000),
          },
        );
        if (response.status !== 200) throw new Error("rechazado");
        const body = (await response.json()) as {
          deleted?: Record<string, string>;
          partial?: boolean;
          next_cursor?: string;
        };
        result.deleted += Object.values(body.deleted ?? {}).filter((v) => v === "deleted").length;
        // `partial`: quedan mas archivos; se repite el pedido (con el cursor, si Cloudinary lo informa).
        if (!body.partial) break;
        cursor = body.next_cursor;
      }
    } catch {
      result.failedFolders += 1;
    }
  }
  return result;
}
