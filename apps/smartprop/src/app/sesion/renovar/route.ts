import type { NextRequest } from "next/server";
import { ROUTES } from "@/config/routes";
import { refreshSession } from "@/lib/api/server/auth-api";
import { authCallContext } from "@/lib/api/server/context";
import { clearSessionCookies, COOKIE } from "@/lib/auth/cookies";
import { redirectTo } from "@/lib/auth/redirect";
import { sanitizeNext } from "@/lib/auth/safe-next";

/** Segundos que dura la marca anti-bucle: si se vuelve a pedir renovar en este lapso, la sesion no sirve. */
const RENEWED_MARK_SECONDS = 15;

export const dynamic = "force-dynamic";

/** Origenes de pedido que pueden renovar la sesion: la propia app, o el usuario escribiendo la URL. */
const ALLOWED_FETCH_SITES = new Set(["same-origin", "none"]);

/**
 * Renueva la sesion cuando un Server Component recibio 401 (ahi no se pueden escribir cookies) y vuelve
 * a la pantalla pedida. `next` pasa por `sanitizeNext`.
 *
 * - Un GET que no viene de la propia app (`Sec-Fetch-Site` distinto de `same-origin`/`none`, o ausente) se
 *   rechaza con una redireccion al login SIN tocar cookies: un sitio ajeno no puede forzar renovaciones ni
 *   cierres de sesion.
 * - Refresh rechazado por la API: borra las cookies y va al login. Carrera con otro pedido: no borra nada.
 */
export async function GET(request: NextRequest) {
  const next = sanitizeNext(request.nextUrl.searchParams.get("next")) ?? ROUTES.panelHome;
  const toLogin = `${ROUTES.login}?next=${encodeURIComponent(next)}`;

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === null || !ALLOWED_FETCH_SITES.has(fetchSite)) {
    // `error=session`: sin esto el login rebota al panel (claims vigentes) y se arma un bucle de redirecciones.
    return redirectTo(request, `${toLogin}&error=session`);
  }

  const refresh = request.cookies.get(COOKIE.refresh)?.value;
  if (!refresh) return redirectTo(request, toLogin, clearSessionCookies());

  // Ya se renovo hace segundos y la API sigue diciendo 401: no se vuelve a renovar. NO se borran cookies
  // (podria ser una carrera con otro pedido); `error=session` hace que el login no rebote al panel.
  if (request.cookies.get(COOKIE.renewed)?.value !== undefined) {
    return redirectTo(request, `${toLogin}&error=session`);
  }

  const outcome = await refreshSession(refresh, await authCallContext());
  if (outcome.kind === "ok") {
    return redirectTo(request, next, [
      ...outcome.cookies,
      { name: COOKIE.renewed, value: "1", maxAge: RENEWED_MARK_SECONDS },
    ]);
  }
  if (outcome.kind === "rejected") return redirectTo(request, toLogin, outcome.cookies);
  if (outcome.kind === "raced") {
    // Otro pedido ya roto el token: si sus cookies llegaron, el login manda a cada uno a su area. La marca
    // corta el bucle si no (la proxima vez cae en la rama `error=session`).
    return redirectTo(request, toLogin, [
      { name: COOKIE.renewed, value: "1", maxAge: RENEWED_MARK_SECONDS },
    ]);
  }
  return redirectTo(request, `${ROUTES.login}?error=unavailable`);
}
