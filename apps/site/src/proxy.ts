import { NextResponse, type NextRequest } from "next/server";
import { getPublicEnv } from "@/config/env";
import { decideCanonicalRedirect } from "@/lib/routing/canonical-redirect";

/**
 * Proxy del sitio: 301 al dominio canonico (solo en produccion). No consulta la API. La reescritura del idioma
 * principal (sin prefijo) vive en `next.config.ts` (`localeRewrites`).
 */
export function proxy(request: NextRequest): NextResponse {
  const env = getPublicEnv();
  const redirect = decideCanonicalRedirect({
    method: request.method,
    host: request.headers.get("host") ?? request.nextUrl.host,
    pathname: request.nextUrl.pathname,
    search: request.nextUrl.search,
    canonicalOrigin: env.isProduction ? env.NEXT_PUBLIC_SITE_URL : null,
  });
  return redirect ? NextResponse.redirect(redirect.location, redirect.status) : NextResponse.next();
}

export const config = {
  // Los assets de `_next/static` y `_next/image` no pasan por el proxy.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
