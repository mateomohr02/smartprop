/**
 * El pedido viene de una pagina del propio sitio (formulario y beacon). No hay cookies de sesion que proteger: es
 * una defensa en profundidad para que otro sitio no use el navegador de un visitante como proxy de envios. Un
 * cliente que no es un navegador puede mandar lo que quiera: el limite real son Turnstile y los limites de la API.
 *  - `Sec-Fetch-Site` (lo fija el navegador): solo `same-origin`.
 *  - `Origin`, si viene, debe tener el mismo host que el pedido.
 */
export function isSameOriginRequest(request: Request): boolean {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite !== null && fetchSite !== "same-origin") return false;
  const origin = request.headers.get("origin");
  if (origin === null) return true;
  try {
    const host = request.headers.get("host") ?? new URL(request.url).host;
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * Lee el cuerpo como texto con un tope REAL de bytes: se consume el stream de a trozos y se cancela al pasarlo (un
 * `Content-Length` ausente, falso o un cuerpo chunked no evita el tope). `null` si lo excede o falla.
 */
export async function readBodyText(request: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}
