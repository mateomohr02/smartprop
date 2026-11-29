import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { ROUTES } from "@/config/routes";
import { downloadFromApi } from "@/lib/api/server/raw-download";
import { appRedirect } from "@/lib/auth/app-redirect";
import { COOKIE } from "@/lib/auth/cookies";
import {
  csvTarget,
  parseReportSearch,
  reportHref,
} from "@/modules/management/reports/lib/report-query";
import type { DownloadNotice } from "@/modules/management/reports/messages";

export const dynamic = "force-dynamic";

/** Origenes de pedido que pueden bajar un reporte: la propia app, o el usuario escribiendo la URL. */
const ALLOWED_FETCH_SITES = new Set(["same-origin", "none"]);

/** Una descarga del libro cuenta contra el tope de 5 por hora y deja `AuditLog`: nunca la dispara un sitio ajeno. */
function noticeFor(status: number, code: string | undefined): DownloadNotice {
  if (status === 429) return "limite";
  if (status === 422) return "rango";
  if (status === 403) return code === "FEATURE_NOT_AVAILABLE" ? "plan" : "permiso";
  return "falla";
}

/**
 * Proxy autenticado de los CSV de G13 (morosidad, contratos vigentes y libro diario). Lee el access token de la cookie
 * httpOnly, pide el archivo a la API y lo entrega como descarga (`attachment`): el panel no arma ni toca el CSV, la API ya
 * neutraliza las formulas (`csvSafeCell`). Los filtros se validan con los schemas compartidos (el rango del libro: hasta
 * 366 dias) antes de llamar a la API. Ante cualquier fallo vuelve a la pantalla con un aviso (`?aviso=`).
 *
 * - Sesion vencida (sin token o 401): pasa por `/sesion/renovar` y vuelve a la pantalla (no repite la descarga sola).
 * - 403 `SUBSCRIPTION_BLOCKED`: lleva a la pantalla de pago.
 */
export async function GET(request: NextRequest) {
  const search = parseReportSearch(Object.fromEntries(request.nextUrl.searchParams));
  const back = (notice?: DownloadNotice) =>
    appRedirect(reportHref(search, notice ? { notice } : {}));

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === null || !ALLOWED_FETCH_SITES.has(fetchSite)) return back();

  const target = csvTarget(search);
  if (target === null) return back("rango");

  const access = (await cookies()).get(COOKIE.access)?.value;
  if (!access) {
    return appRedirect(`${ROUTES.renewSession}?next=${encodeURIComponent(reportHref(search))}`);
  }

  const result = await downloadFromApi(target.endpoint, access);
  if (result.kind === "network") return back("red");
  if (result.kind === "http") {
    if (result.status === 401) {
      return appRedirect(`${ROUTES.renewSession}?next=${encodeURIComponent(reportHref(search))}`);
    }
    if (result.status === 403 && result.code === "SUBSCRIPTION_BLOCKED") {
      return appRedirect(ROUTES.subscriptionBlocked);
    }
    return back(noticeFor(result.status, result.code));
  }

  return new Response(result.body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${target.fileName}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
