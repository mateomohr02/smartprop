import { IndexProviderError } from "./index-provider.js";

export interface FetchTextOptions {
  fetchImpl: typeof fetch;
  timeoutMs: number;
  maxBytes: number;
}

export const DEFAULT_TIMEOUT_MS = 20_000;
export const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Valida la URL de una fuente: https obligatorio, sin credenciales ni fragmento. El host queda fijo: se pide con
 * `redirect: "error"`, asi una redireccion (a otro host o al mismo) falla en vez de seguirse.
 */
export function parseSourceUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new IndexProviderError("unavailable", "URL de la fuente de indices invalida");
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.hash !== "") {
    throw new IndexProviderError(
      "unavailable",
      "la fuente de indices debe ser https y sin credenciales",
    );
  }
  return url;
}

/**
 * GET con tiempo y tamano acotados. Toda falla (red, timeout, redireccion, estado no 2xx, cuerpo demasiado grande) es
 * `unavailable`; el mensaje nunca lleva la URL, el cuerpo ni cabeceras. El cuerpo se lee en streaming y se corta al pasar el tope.
 */
export async function fetchText(url: URL, options: FetchTextOptions): Promise<string> {
  let response: Response;
  try {
    response = await options.fetchImpl(url.toString(), {
      method: "GET",
      headers: { accept: "application/json, text/csv;q=0.9, */*;q=0.1" },
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs),
    });
  } catch {
    throw new IndexProviderError("unavailable", "fuente de indices no disponible");
  }
  const tooBig = (): IndexProviderError =>
    new IndexProviderError(
      "unavailable",
      "la respuesta de la fuente de indices es demasiado grande",
    );
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new IndexProviderError(
      "unavailable",
      `fuente de indices respondio ${String(response.status)}`,
    );
  }
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > options.maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw tooBig();
  }
  try {
    const reader = response.body?.getReader();
    if (!reader) {
      const text = await response.text();
      if (text.length > options.maxBytes) throw tooBig();
      return text;
    }
    const chunks: Buffer[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > options.maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw tooBig();
      }
      chunks.push(Buffer.from(value));
    }
    return new TextDecoder("utf-8").decode(Buffer.concat(chunks));
  } catch (error) {
    if (error instanceof IndexProviderError) throw error;
    throw new IndexProviderError("unavailable", "fuente de indices no disponible");
  }
}
