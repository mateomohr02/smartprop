import { PublicSiteDtoSchema } from "@smartprop/shared/site";
import { NextResponse, type NextRequest } from "next/server";
import { getPublicEnv } from "@/config/env";
import { apiFetch } from "@/lib/api/client";
import { ApiGoneError } from "@/lib/api/errors";
import { decideCanonicalRedirect } from "@/lib/routing/canonical-redirect";
import { createGoneGate, type GoneGateDeps } from "@/lib/routing/gone-gate";
import { canonicalizeListingSearch, isListingPathname } from "@/lib/routing/listing-query-redirect";

/**
 * Proxy del sitio:
 *  1. 301 al dominio canonico (solo en produccion) y a la URL canonica del listado (filtros invalidos, repetidos o
 *     en otra forma). No consulta la API.
 *  2. 410 para una publicacion cerrada (`gone-gate.ts`): Next no deja que una pagina elija su codigo HTTP.
 * La reescritura del idioma principal (sin prefijo) vive en `next.config.ts` (`localeRewrites`).
 */
const deps: GoneGateDeps = {
  async lookup(locale, slug) {
    try {
      await apiFetch(`/public/listings/${encodeURIComponent(locale)}/${encodeURIComponent(slug)}`);
      return "other";
    } catch (error) {
      return error instanceof ApiGoneError ? "gone" : "other";
    }
  },
  async locales() {
    try {
      return (await apiFetch("/public/site", { schema: PublicSiteDtoSchema })).locales;
    } catch {
      return null;
    }
  },
  now: () => Date.now(),
};
const goneGate = createGoneGate(deps);

/** Marca de la subpeticion interna que pide el aviso: no vuelve a pasar por la compuerta. */
const INTERNAL_HEADER = "x-sp-internal";
/** Cabeceras de la pagina del aviso que no se copian al 410 (el cuerpo llega ya descomprimido). */
const SKIPPED_HEADERS = new Set([
  "content-length",
  "content-encoding",
  "transfer-encoding",
  "connection",
  "set-cookie",
]);

function isDocumentRequest(request: NextRequest): boolean {
  const safeMethod = request.method === "GET" || request.method === "HEAD";
  return (
    safeMethod &&
    !request.headers.has("rsc") &&
    !request.headers.has("next-router-prefetch") &&
    !request.headers.has(INTERNAL_HEADER)
  );
}

/**
 * Respuesta 410 con la pagina del aviso (S4). El origen sale SOLO del entorno del servidor (`NEXT_PUBLIC_SITE_URL`),
 * nunca de la cabecera `Host` del visitante: no hay SSRF. Si la subpeticion falla, la pagina responde normalmente.
 */
async function goneResponse(
  request: NextRequest,
  noticePath: string,
): Promise<NextResponse | null> {
  try {
    const origin = getPublicEnv().NEXT_PUBLIC_SITE_URL;
    const inner = await fetch(`${origin}${noticePath}`, {
      headers: { [INTERNAL_HEADER]: "1", accept: "text/html" },
      redirect: "manual",
      signal: AbortSignal.timeout(5_000),
    });
    if (inner.status !== 200) return null;
    const headers = new Headers();
    inner.headers.forEach((value, name) => {
      if (!SKIPPED_HEADERS.has(name.toLowerCase())) headers.set(name, value);
    });
    headers.set("cache-control", "public, max-age=0, s-maxage=60");
    return new NextResponse(request.method === "HEAD" ? null : await inner.arrayBuffer(), {
      status: 410,
      headers,
    });
  } catch {
    return null;
  }
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const env = getPublicEnv();
  const { pathname } = request.nextUrl;
  const safeMethod = request.method === "GET" || request.method === "HEAD";

  // URL canonica del listado: se resuelve junto con el dominio canonico (una sola redireccion).
  const listingSearch =
    safeMethod && isListingPathname(pathname)
      ? canonicalizeListingSearch(request.nextUrl.search)
      : null;
  const search = listingSearch ?? request.nextUrl.search;

  const redirect = decideCanonicalRedirect({
    method: request.method,
    host: request.headers.get("host") ?? request.nextUrl.host,
    pathname,
    search,
    canonicalOrigin: env.isProduction ? env.NEXT_PUBLIC_SITE_URL : null,
  });
  if (redirect) return NextResponse.redirect(redirect.location, redirect.status);
  if (listingSearch !== null) {
    const url = request.nextUrl.clone();
    url.search = listingSearch;
    return NextResponse.redirect(url, 301);
  }

  if (isDocumentRequest(request)) {
    const decision = await goneGate(pathname);
    if (decision) {
      const response = await goneResponse(request, decision.noticePath);
      if (response) return response;
    }
  }
  return NextResponse.next();
}

export const config = {
  // Los assets de `_next/static` y `_next/image` no pasan por el proxy.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
