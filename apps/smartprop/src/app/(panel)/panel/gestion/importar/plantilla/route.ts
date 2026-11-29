import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { ImportFormatSchema } from "@smartprop/shared";
import { ROUTES } from "@/config/routes";
import { appRedirect } from "@/lib/auth/app-redirect";
import { COOKIE } from "@/lib/auth/cookies";
import {
  IMPORT_ROUTE,
  importHref,
  type TemplateNotice,
} from "@/modules/management/imports/lib/paths";
import {
  TEMPLATE_CONTENT_TYPES,
  downloadImportTemplate,
} from "@/modules/management/imports/server/template-download";

export const dynamic = "force-dynamic";

/** Origenes de pedido que pueden bajar la plantilla: la propia app, o el usuario escribiendo la URL. */
const ALLOWED_FETCH_SITES = new Set(["same-origin", "none"]);

const FILE_NAMES = {
  csv: "plantilla-importacion.csv",
  xlsx: "plantilla-importacion.xlsx",
} as const;

function noticeFor(status: number, code: string | undefined): TemplateNotice {
  if (status === 403) return code === "FEATURE_NOT_AVAILABLE" ? "plan" : "permiso";
  return "falla";
}

/**
 * Proxy autenticado de la plantilla de G14 (CSV o Excel). Lee el access token de la cookie httpOnly, pide el archivo a la API y
 * lo entrega como descarga: el panel no arma ni toca la plantilla. Ante cualquier fallo vuelve a la pantalla con un aviso.
 *
 * - Sesion vencida (sin token o 401): pasa por `/sesion/renovar` y vuelve a la pantalla.
 * - 403 `SUBSCRIPTION_BLOCKED`: lleva a la pantalla de pago.
 */
export async function GET(request: NextRequest) {
  const back = (notice?: TemplateNotice) => appRedirect(importHref(undefined, notice));
  const renew = () =>
    appRedirect(`${ROUTES.renewSession}?next=${encodeURIComponent(IMPORT_ROUTE)}`);

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === null || !ALLOWED_FETCH_SITES.has(fetchSite)) return back();

  const format = ImportFormatSchema.safeParse(request.nextUrl.searchParams.get("formato"));
  if (!format.success) return back();

  const access = (await cookies()).get(COOKIE.access)?.value;
  if (!access) return renew();

  const result = await downloadImportTemplate(format.data, access);
  if (result.kind === "network") return back("red");
  if (result.kind === "http") {
    if (result.status === 401) return renew();
    if (result.status === 403 && result.code === "SUBSCRIPTION_BLOCKED") {
      return appRedirect(ROUTES.subscriptionBlocked);
    }
    return back(noticeFor(result.status, result.code));
  }

  return new Response(result.body, {
    status: 200,
    headers: {
      "Content-Type": TEMPLATE_CONTENT_TYPES[format.data],
      "Content-Disposition": `attachment; filename="${FILE_NAMES[format.data]}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
