import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { BASE_PATH } from "@/config/routes";
import { writeCookies, type ParsedCookie } from "./cookies";

const PROBE_ORIGIN = "http://internal.invalid";

/**
 * Redireccion (307) a una ruta interna (sin basePath, con query opcional). El `Location` es RELATIVO y lleva el basePath
 * fijo de la app: en los Route Handlers el `nextUrl` del pedido llega SIN basePath y con el host interno del servidor
 * (`localhost`), asi que no se usa para armar el destino. Del destino solo se toman ruta y query (nunca host ni esquema),
 * y nunca sale de datos del usuario sin pasar por `sanitizeNext`.
 */
export function redirectTo(
  _request: NextRequest,
  target: string,
  cookies: readonly ParsedCookie[] = [],
): NextResponse {
  const parsed = new URL(target, PROBE_ORIGIN);
  const response = new NextResponse(null, {
    status: 307,
    headers: { Location: `${BASE_PATH}${parsed.pathname}${parsed.search}` },
  });
  writeCookies(response.cookies, cookies);
  return response;
}
