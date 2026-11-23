import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { writeCookies, type ParsedCookie } from "./cookies";

const PROBE_ORIGIN = "http://internal.invalid";

/**
 * Redireccion a una ruta interna (sin basePath, con query opcional) usando el `nextUrl` del pedido, que
 * ya conoce el basePath y el host reales. Nunca arma URLs a partir de datos del usuario sin pasar por aca.
 *
 * SOLO para el proxy (middleware). En un Route Handler el `nextUrl` llega sin basePath y con el host interno del
 * servidor: ahi se usa `appRedirect` (URL publica de la app).
 */
export function redirectTo(
  request: NextRequest,
  target: string,
  cookies: readonly ParsedCookie[] = [],
): NextResponse {
  const parsed = new URL(target, PROBE_ORIGIN);
  const url = request.nextUrl.clone();
  url.pathname = parsed.pathname;
  url.search = parsed.search;
  url.hash = "";
  const response = NextResponse.redirect(url);
  writeCookies(response.cookies, cookies);
  return response;
}
