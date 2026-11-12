import type { NextRequest } from "next/server";
import { ROUTES } from "@/config/routes";
import { blockedProfileCookie, COOKIE, readProfile } from "@/lib/auth/cookies";
import { redirectTo } from "@/lib/auth/redirect";

export const dynamic = "force-dynamic";

/** Origenes de pedido que pueden marcar el bloqueo: la propia app (redireccion interna) o el usuario. */
const ALLOWED_FETCH_SITES = new Set(["same-origin", "none"]);

/**
 * Destino de la redireccion cuando la API contesta 403 `SUBSCRIPTION_BLOCKED` (L12 H2, D11). Un Server
 * Component no puede escribir cookies, asi que aca se marca la inmobiliaria como bloqueada en `sp_profile`
 * (dato de pantalla; la API ya decidio) y se lleva a la pantalla de pago. Asi el shell deja solo
 * "Suscripcion" aunque el dato de la cookie estuviera desactualizado. La proxima renovacion de la sesion
 * lo vuelve a fijar con el estado real.
 *
 * Un GET que no viene de la propia app no toca cookies: un sitio ajeno no puede alterar la pantalla.
 */
export function GET(request: NextRequest) {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === null || !ALLOWED_FETCH_SITES.has(fetchSite)) {
    return redirectTo(request, ROUTES.panelHome);
  }
  const profile = readProfile(request.cookies.get(COOKIE.profile)?.value);
  const cookie = profile === null ? null : blockedProfileCookie(profile);
  return redirectTo(request, ROUTES.panelSubscription, cookie === null ? [] : [cookie]);
}
