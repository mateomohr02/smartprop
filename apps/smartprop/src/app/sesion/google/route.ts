import { ROLE_HOME_PATHS } from "@smartprop/shared";
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/config/env";
import { ROUTES } from "@/config/routes";
import { googleExchangeRequest } from "@/lib/api/server/auth-api";
import { authCallContext } from "@/lib/api/server/context";
import { writeCookies, type ParsedCookie } from "@/lib/auth/cookies";

export const dynamic = "force-dynamic";

/** Destino de cualquier fallo: mensaje generico en el login, sin motivo. */
const FAILURE = `${ROUTES.login}?error=google`;

/**
 * Redireccion a una ruta INTERNA armada sobre la URL publica de la app (`NEXT_PUBLIC_APP_URL`, con su basePath). Esta
 * ruta la visita el navegador al volver de la API (otro dominio): la URL del pedido que ve el servidor puede traer otro
 * host o no traer el basePath, asi que no se usa; el destino nunca sale de un dato del pedido.
 */
function appRedirect(path: string, cookies: readonly ParsedCookie[] = []): NextResponse {
  const base = getEnv().NEXT_PUBLIC_APP_URL.replace(/\/+$/, "");
  const response = NextResponse.redirect(new URL(`${base}${path}`));
  writeCookies(response.cookies, cookies);
  return response;
}

/**
 * D28 · fin del inicio de sesion con Google. La API ya valido a Google y redirigio aca con un ticket de un solo uso
 * (`?ticket=`). Este servidor lo canjea de servidor a servidor, fija las cookies de sesion en el dominio del panel (la API
 * no puede) y redirige. Esta via solo admite usuarios de inmobiliaria (el superadmin lo rechaza la API): el destino es el
 * area del panel que corresponde al rol, nunca un parametro del pedido.
 */
export async function GET(request: NextRequest) {
  const ticket = request.nextUrl.searchParams.get("ticket");
  if (ticket === null || ticket.length === 0 || ticket.length > 300) return appRedirect(FAILURE);
  const result = await googleExchangeRequest(ticket, await authCallContext());
  if (!result.ok) return appRedirect(FAILURE);
  const home = ROLE_HOME_PATHS[result.data.session.role];
  return appRedirect(home === ROUTES.adminHome ? FAILURE : home, result.cookies);
}
