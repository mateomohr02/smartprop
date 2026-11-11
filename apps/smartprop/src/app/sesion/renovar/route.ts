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

/**
 * Renueva la sesion cuando un Server Component recibio 401 (ahi no se pueden escribir cookies) y vuelve
 * a la pantalla pedida. `next` pasa por `sanitizeNext`. Si el refresh falla, borra las cookies y va al login.
 */
export async function GET(request: NextRequest) {
  const next = sanitizeNext(request.nextUrl.searchParams.get("next")) ?? ROUTES.panelHome;
  const toLogin = `${ROUTES.login}?next=${encodeURIComponent(next)}`;

  const refresh = request.cookies.get(COOKIE.refresh)?.value;
  const alreadyRenewed = request.cookies.get(COOKIE.renewed)?.value !== undefined;
  if (!refresh || alreadyRenewed) {
    return redirectTo(request, toLogin, clearSessionCookies());
  }

  const outcome = await refreshSession(refresh, await authCallContext());
  if (outcome.kind === "ok") {
    return redirectTo(request, next, [
      ...outcome.cookies,
      { name: COOKIE.renewed, value: "1", maxAge: RENEWED_MARK_SECONDS },
    ]);
  }
  if (outcome.kind === "rejected") return redirectTo(request, toLogin, outcome.cookies);
  return redirectTo(request, `${ROUTES.login}?error=unavailable`);
}
