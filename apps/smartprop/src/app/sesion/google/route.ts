import { GOOGLE_BINDING_REGEX, ROLE_HOME_PATHS } from "@smartprop/shared";
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/config/env";
import { ROUTES } from "@/config/routes";
import { googleExchangeRequest } from "@/lib/api/server/auth-api";
import { authCallContext } from "@/lib/api/server/context";
import { appRedirect } from "@/lib/auth/app-redirect";
import { COOKIE, writeCookies, type ParsedCookie } from "@/lib/auth/cookies";
import { buildHandoffPage } from "@/lib/auth/handoff-page";

export const dynamic = "force-dynamic";

/** Destino de cualquier fallo: mensaje generico en el login, sin motivo. */
const FAILURE = `${ROUTES.login}?error=google`;

/** La cookie del `binding` es de un solo uso: se borra en TODA respuesta de esta ruta, salga bien o mal. */
const CLEAR_BINDING: ParsedCookie = { name: COOKIE.googleBind, value: "", maxAge: 0 };

/**
 * D28 · fin del inicio de sesion con Google. La API ya valido a Google y redirigio aca con un ticket de un solo uso
 * (`?ticket=`). Este servidor lo canjea de servidor a servidor JUNTO CON el `binding` que `/sesion/google/inicio` dejo en la
 * cookie `sp_google_bind` de ESTE navegador (anti login CSRF: un ticket ajeno no sirve en otro navegador). Fija las cookies de
 * sesion en el dominio del panel (la API no puede) y responde con una pagina de carga que navega al panel. Sin la cookie del `binding` falla sin llamar a la API. Esta via
 * solo admite usuarios de inmobiliaria: el destino es el area del panel que corresponde al rol, nunca un parametro del pedido.
 */
export async function GET(request: NextRequest) {
  const ticket = request.nextUrl.searchParams.get("ticket");
  const binding = request.cookies.get(COOKIE.googleBind)?.value;
  if (
    ticket === null ||
    ticket.length === 0 ||
    ticket.length > 400 ||
    binding === undefined ||
    !GOOGLE_BINDING_REGEX.test(binding)
  ) {
    return appRedirect(FAILURE, [CLEAR_BINDING]);
  }
  const result = await googleExchangeRequest(ticket, binding, await authCallContext());
  if (!result.ok) return appRedirect(FAILURE, [CLEAR_BINDING]);
  const home = ROLE_HOME_PATHS[result.data.session.role];
  if (home === ROUTES.adminHome) return appRedirect(FAILURE, [CLEAR_BINDING]);
  return handoffResponse(home, [...result.cookies, CLEAR_BINDING]);
}

/**
 * Exito: en vez de un 307 directo (el navegador queda congelado en la pantalla de Google mientras arranca la funcion del
 * panel), responde 200 con una pagina de carga que navega al destino. Misma URL publica que `appRedirect`: el destino sale solo
 * de `ROLE_HOME_PATHS` + `NEXT_PUBLIC_APP_URL`. Es una ruta con token: sin cache y sin referrer.
 */
function handoffResponse(path: string, cookies: readonly ParsedCookie[]): NextResponse {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    throw new Error("handoffResponse: la ruta debe ser interna (empezar con una sola /)");
  }
  const base = getEnv().NEXT_PUBLIC_APP_URL.replace(/\/+$/, "");
  const response = new NextResponse(buildHandoffPage(new URL(`${base}${path}`).toString()), {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
  writeCookies(response.cookies, cookies);
  return response;
}
