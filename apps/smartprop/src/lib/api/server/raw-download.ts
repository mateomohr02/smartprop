import "server-only";
import { getEnv } from "@/config/env";

const TIMEOUT_MS = 60_000;

export type RawDownload =
  | { kind: "ok"; body: ReadableStream<Uint8Array> }
  | { kind: "http"; status: number; code: string | undefined }
  | { kind: "network" };

/**
 * Descarga un archivo de texto (CSV) de la API con el access token, sin armar el contenido: el cuerpo se pasa tal cual
 * (la API ya neutraliza las formulas con `csvSafeCell`). El transporte JSON de `callApi` no sirve para esto: parsea el
 * cuerpo. Un error de la API llega como JSON: se lee solo su `code`; nunca se registran cuerpos ni cabeceras.
 */
export async function downloadFromApi(
  endpoint: string,
  bearer: string,
  /** Tipo de contenido esperado (por defecto CSV): se pide con `Accept` y solo se acepta una respuesta de ese tipo. */
  contentType = "text/csv",
): Promise<RawDownload> {
  const url = `${getEnv().NEXT_PUBLIC_API_URL.replace(/\/+$/, "")}/${endpoint.replace(/^\/+/, "")}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${bearer}`, Accept: contentType },
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { kind: "network" };
  }

  const type = response.headers.get("content-type") ?? "";
  if (response.status === 200 && type.toLowerCase().startsWith(contentType) && response.body) {
    return { kind: "ok", body: response.body };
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
