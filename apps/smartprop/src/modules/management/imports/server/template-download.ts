import "server-only";
import { getEnv } from "@/config/env";
import type { TemplateFormat } from "../lib/paths";

const TIMEOUT_MS = 30_000;

const TYPES: Record<TemplateFormat, string> = {
  csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export type TemplateDownload =
  | { kind: "ok"; body: ReadableStream<Uint8Array>; contentType: string }
  | { kind: "http"; status: number; code: string | undefined }
  | { kind: "network" };

/**
 * Baja la plantilla de la API (`GET /management/imports/template?format=`) con el access token. El cuerpo se entrega tal
 * cual: lo arma la API a partir de `packages/shared`, el panel no lo toca. Solo se acepta el tipo que corresponde al
 * formato pedido; cualquier otra respuesta 200 es un fallo de la API. Un error llega como JSON: se lee solo su `code`.
 */
export async function downloadImportTemplate(
  format: TemplateFormat,
  bearer: string,
): Promise<TemplateDownload> {
  const url = `${getEnv().NEXT_PUBLIC_API_URL.replace(/\/+$/, "")}/management/imports/template?format=${format}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${bearer}`, Accept: TYPES[format] },
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { kind: "network" };
  }

  const type = (response.headers.get("content-type") ?? "").toLowerCase();
  if (response.status === 200 && type.startsWith(TYPES[format]) && response.body) {
    return { kind: "ok", body: response.body, contentType: TYPES[format] };
  }
  if (response.status === 200) return { kind: "http", status: 502, code: undefined };

  let code: string | undefined;
  try {
    const body: unknown = JSON.parse(await response.text());
    if (typeof body === "object" && body !== null && "code" in body) {
      code = typeof body.code === "string" ? body.code : undefined;
    }
  } catch {
    code = undefined;
  }
  return { kind: "http", status: response.status, code };
}
