import "server-only";
import {
  PREVIEW_CACHE_CONTROL,
  PREVIEW_ROBOTS_TAG,
  PreviewTokenSchema,
  type ExchangeSitePreviewDto,
} from "@smartprop/shared/admin";
import { ApiUnauthorizedError } from "@/lib/api/errors";
import { cookieMaxAgeSeconds, isPreviewSessionId, PREVIEW_SESSION_COOKIE } from "./session-cookie";

/** A donde vuelve el visitante: SIEMPRE la home. Nada de la URL decide el destino (sin redireccion abierta). */
const HOME = "/";

export interface PreviewHandlerDeps {
  /** Canje firmado del token en la API (`exchangePreviewToken`). Lanza `ApiUnauthorizedError` si no es valido. */
  exchange: (token: string) => Promise<ExchangeSitePreviewDto>;
  now: () => number;
  /** Revoca la sesion en la API (`revokePreviewSession`). No debe lanzar; si lo hace, se ignora. */
  revokeSession: (sessionId: string) => Promise<unknown>;
  /** `draftMode().enable()` / `.disable()` de Next (inyectables para las pruebas). */
  enableDraftMode: () => Promise<void> | void;
  disableDraftMode: () => Promise<void> | void;
  /** Cookies `Secure` (el sitio se sirve por https segun `NEXT_PUBLIC_SITE_URL`); en local por http se omite. */
  secureCookies: boolean;
}

/**
 * Cabeceras de TODA respuesta de las rutas de la vista previa. `Referrer-Policy: no-referrer` evita que la direccion
 * con el token (credencial de un solo uso) viaje a un tercero; el resto: nunca se cachea ni se indexa.
 */
function previewHeaders(extra: Record<string, string> = {}): Headers {
  const headers = new Headers({
    "cache-control": PREVIEW_CACHE_CONTROL,
    "x-robots-tag": PREVIEW_ROBOTS_TAG,
    "referrer-policy": "no-referrer",
    ...extra,
  });
  return headers;
}

function failure(status: 401 | 503): Response {
  // Mismo cuerpo para todo 401: no dice si el token estaba vencido, usado, mal firmado o era de otro tenant.
  const body =
    status === 401
      ? { status: "fail", message: "No autorizado", code: "UNAUTHORIZED" }
      : { status: "fail", message: "No disponible", code: "UNAVAILABLE" };
  const headers = previewHeaders({ "content-type": "application/json" });
  return new Response(JSON.stringify(body), { status, headers });
}

function sessionCookie(value: string, maxAge: number, secure: boolean): string {
  return [
    `${PREVIEW_SESSION_COOKIE}=${value}`,
    "Path=/",
    `Max-Age=${String(maxAge)}`,
    // Next reserializa las cookies que pasan por su almacen y descarta `Max-Age=0`: al borrar, `Expires` en el pasado.
    ...(maxAge === 0 ? ["Expires=Thu, 01 Jan 1970 00:00:00 GMT"] : []),
    "HttpOnly",
    "SameSite=Lax",
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

/** Valor de una cookie del `Cookie` del request (formato `a=1; b=2`); `undefined` si no esta. */
export function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return undefined;
}

/**
 * `GET /api/preview?token=...` (L07 paso 6-8): canjea el token de la vista previa y abre el draft mode.
 *  1. Un solo `token` con la forma del contrato; si no, 401 sin llamar a la API.
 *  2. Canje en la API con la firma del sitio. El token no se escribe en ningun log ni error de aca; si la API lo rechaza
 *     (invalido, vencido, de otro tenant, reusado) es 401 sin detalle; si no responde, 503.
 *  3. SOLO con el canje hecho: se guarda en la cookie `sp_preview` (httpOnly) SOLO el `sessionId` que devolvio el canje (el
 *     borrador vive en la API, no aca), se habilita el draft mode de Next y se redirige a la home. Sin cookies de datos
 *     personales: el borrador no los tiene y el identificador no dice nada.
 * Toda respuesta (tambien el 401) lleva `no-store`, `noindex` y `Referrer-Policy: no-referrer`.
 */
export async function handlePreview(request: Request, deps: PreviewHandlerDeps): Promise<Response> {
  const tokens = new URL(request.url).searchParams.getAll("token");
  const token = tokens.length === 1 ? PreviewTokenSchema.safeParse(tokens[0]) : null;
  if (!token?.success) return failure(401);

  let exchanged: ExchangeSitePreviewDto;
  try {
    exchanged = await deps.exchange(token.data);
  } catch (error) {
    // Ni el error ni el token se registran: solo se distingue "no autorizado" de "no disponible".
    return failure(error instanceof ApiUnauthorizedError ? 401 : 503);
  }

  try {
    await deps.enableDraftMode();
  } catch {
    return failure(503);
  }
  const headers = previewHeaders({ location: HOME });
  headers.append(
    "set-cookie",
    sessionCookie(
      exchanged.sessionId,
      cookieMaxAgeSeconds(exchanged.sessionExpiresAt, deps.now()),
      deps.secureCookies,
    ),
  );
  return new Response(null, { status: 303, headers });
}

/**
 * `GET /api/preview/exit`: cierra la vista previa. Apaga el draft mode, revoca la sesion en la API (DELETE firmado; si falla igual sigue), borra la cookie y
 * vuelve a la home publicada. Idempotente: sin vista previa abierta tambien redirige.
 */
export async function handlePreviewExit(
  request: Request,
  deps: PreviewHandlerDeps,
): Promise<Response> {
  // Primero se revoca la sesion en la API (si el navegador trae una con forma valida); si falla o no responde, igual se
  // limpia todo y se sigue, sin mostrar nada. El id no se registra en ningun lado.
  const sessionId = readCookie(request, PREVIEW_SESSION_COOKIE);
  if (isPreviewSessionId(sessionId)) {
    try {
      await deps.revokeSession(sessionId);
    } catch {
      // sin error visible
    }
  }
  try {
    await deps.disableDraftMode();
  } catch {
    // Igual se borra la cookie de la sesion: sin ella el borrador ya no se muestra.
  }
  const headers = previewHeaders({ location: HOME });
  headers.append("set-cookie", sessionCookie("", 0, deps.secureCookies));
  return new Response(null, { status: 303, headers });
}
