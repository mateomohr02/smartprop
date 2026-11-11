import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { getServerEnv } from "@/config/env";
import { ROUTES } from "@/config/routes";
import { refreshSession } from "@/lib/api/server/auth-api";
import { buildClientIpHeaders } from "@/lib/api/server/client-ip";
import { decodeAccessClaims } from "@/lib/auth/claims";
import { COOKIE, mergeCookieHeader, writeCookies } from "@/lib/auth/cookies";
import { decideAccess, loginRedirect } from "@/lib/auth/guard";
import { redirectTo } from "@/lib/auth/redirect";

/**
 * Guard de rutas por prefijo y rol (L12). NO es la barrera de seguridad: la API revalida token, rol,
 * tenant y suscripcion en cada request. Evita que se renderice el shell a quien no corresponde y renueva
 * la sesion antes del render (aca si se pueden escribir cookies). Lee los claims del access token sin
 * verificar la firma: solo sirven para enrutar.
 *
 * La renovacion usa un refresh serializado por token dentro de la instancia (`refreshSession`).
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;
  const refreshToken = request.cookies.get(COOKIE.refresh)?.value;
  const nowMs = Date.now();

  const decision = decideAccess({
    pathname,
    search,
    claims: decodeAccessClaims(request.cookies.get(COOKIE.access)?.value),
    hasRefreshToken: refreshToken !== undefined,
    nowSeconds: Math.floor(nowMs / 1000),
  });

  if (decision.type === "allow") return NextResponse.next();
  if (decision.type === "redirect") return redirectTo(request, decision.to);

  // decision.type === "refresh": hay refresh token (lo garantiza `decideAccess`).
  const outcome = await refreshSession(refreshToken ?? "", {
    clientIp: buildClientIpHeaders(request.headers, getServerEnv().SMARTPROP_SERVER_SECRET, nowMs),
  });

  if (outcome.kind === "unavailable") {
    return redirectTo(request, `${ROUTES.login}?error=unavailable`);
  }
  if (outcome.kind === "rejected") {
    return redirectTo(request, loginRedirect(pathname, search), outcome.cookies);
  }
  if (outcome.kind === "raced") {
    // Otro pedido del mismo navegador ya roto el token: la sesion sigue viva, asi que NO se borra nada.
    // Sus cookies nuevas llegan con su respuesta; el login, si ya las tiene, lo manda a su area.
    return redirectTo(request, loginRedirect(pathname, search));
  }

  const renewed = outcome.cookies.find((c) => c.name === COOKIE.access)?.value;
  const next = decideAccess({
    pathname,
    search,
    claims: decodeAccessClaims(renewed),
    hasRefreshToken: false,
    nowSeconds: Math.floor(Date.now() / 1000),
  });
  if (next.type === "redirect") return redirectTo(request, next.to, outcome.cookies);
  if (next.type === "refresh") return redirectTo(request, loginRedirect(pathname, search));

  const headers = new Headers(request.headers);
  headers.set("cookie", mergeCookieHeader(request.headers.get("cookie"), outcome.cookies));
  const response = NextResponse.next({ request: { headers } });
  writeCookies(response.cookies, outcome.cookies);
  return response;
}

// Los patrones son relativos al basePath (`/smartprop`).
export const config = {
  matcher: ["/panel", "/panel/:path*", "/admin", "/admin/:path*"],
};
