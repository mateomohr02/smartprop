import { PublicSiteDtoSchema } from "@smartprop/shared/site";
import { NextResponse, type NextRequest } from "next/server";
import { getPublicEnv } from "@/config/env";
import { buildRuntimeCsp } from "@/config/security-headers";
import { apiFetch } from "@/lib/api/client";
import { ApiGoneError } from "@/lib/api/errors";
import { decideCanonicalRedirect } from "@/lib/routing/canonical-redirect";
import { createGoneGate, createLocalesReader, type GoneGateDeps } from "@/lib/routing/gone-gate";
import { createLocaleGate } from "@/lib/routing/locale-gate";
import { canonicalizeListingSearch, isListingPathname } from "@/lib/routing/listing-query-redirect";

/**
 * Proxy del sitio:
 *  1. 301 al dominio canonico (solo en produccion) y a la URL canonica del listado (filtros invalidos, repetidos o
 *     en otra forma). No consulta la API.
 *  2. 410 para una publicacion cerrada (`gone-gate.ts`): Next no deja que una pagina elija su codigo HTTP.
 *  3. 404 para el prefijo de un idioma que el sitio no tiene habilitado (`locale-gate.ts`), aunque la cache de ISR
 *     aun guarde la pagina de cuando estaba activo.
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
// La compuerta del 410 y la de idiomas apagados comparten la lectura (y la cache) de los idiomas del sitio.
const readLocales = createLocalesReader(deps);
const goneGate = createGoneGate(deps, readLocales);
const isDisabledLocalePath = createLocaleGate({ readLocales });

/**
 * Marca de la subpeticion interna que pide el aviso: valor SECRETO del proceso (no adivinable desde afuera). Si la
 * subpeticion cae en otra instancia el valor no coincide y simplemente pasa por la compuerta, que no hace nada con
 * `/no-disponible` (no tiene forma de detalle).
 */
const INTERNAL_HEADER = "x-sp-internal";
const INTERNAL_SECRET = crypto.randomUUID();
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
    request.headers.get(INTERNAL_HEADER) !== INTERNAL_SECRET
  );
}

/**
 * Pagina del aviso (S4) memorizada por ruta (una por idioma): cuerpo y cabeceras, 60 s. Sin esto cada visita a una
 * propiedad cerrada haria una subpeticion al propio sitio (una URL cerrada compartida podria usarse para amplificar
 * carga). Un pedido simultaneo comparte la misma subpeticion. `NextResponse.rewrite(url, { status: 410 })` se
 * probo y Next ignora el `status` de un rewrite: no sirve.
 */
const NOTICE_TTL_MS = 60_000;
const MAX_NOTICES = 8;
interface Notice {
  body: ArrayBuffer;
  headers: Array<[string, string]>;
  expires: number;
}
const notices = new Map<string, Notice>();
const noticesInFlight = new Map<string, Promise<Notice | null>>();

async function loadNotice(noticePath: string, expectedStatus: number): Promise<Notice | null> {
  try {
    // El origen sale SOLO del entorno del servidor (`NEXT_PUBLIC_SITE_URL`), nunca de la cabecera `Host`: sin SSRF.
    const origin = getPublicEnv().NEXT_PUBLIC_SITE_URL;
    const inner = await fetch(`${origin}${noticePath}`, {
      headers: { [INTERNAL_HEADER]: INTERNAL_SECRET, accept: "text/html" },
      redirect: "manual",
      signal: AbortSignal.timeout(5_000),
    });
    if (inner.status !== expectedStatus) return null;
    const headers: Array<[string, string]> = [];
    inner.headers.forEach((value, name) => {
      if (!SKIPPED_HEADERS.has(name.toLowerCase())) headers.push([name, value]);
    });
    return { body: await inner.arrayBuffer(), headers, expires: Date.now() + NOTICE_TTL_MS };
  } catch {
    return null;
  }
}

async function noticeResponse(
  request: NextRequest,
  noticePath: string,
  status: 404 | 410,
): Promise<NextResponse | null> {
  let notice = notices.get(noticePath);
  if (!notice || notice.expires <= Date.now()) {
    let pending = noticesInFlight.get(noticePath);
    if (!pending) {
      pending = loadNotice(noticePath, status === 410 ? 200 : 404).finally(() =>
        noticesInFlight.delete(noticePath),
      );
      noticesInFlight.set(noticePath, pending);
    }
    const loaded = await pending;
    if (!loaded) return null;
    if (notices.size >= MAX_NOTICES) notices.delete(notices.keys().next().value as string);
    notices.set(noticePath, loaded);
    notice = loaded;
  }
  const headers = new Headers(notice.headers);
  // El 410 es definitivo (D15) y se puede cachear en el borde; el 404 de un idioma apagado puede dejar de serlo en
  // cuanto se lo vuelva a encender: no se guarda.
  headers.set(
    "cache-control",
    status === 410
      ? "public, max-age=0, s-maxage=60"
      : "private, no-cache, no-store, max-age=0, must-revalidate",
  );
  return new NextResponse(request.method === "HEAD" ? null : notice.body.slice(0), {
    status,
    headers,
  });
}

/**
 * CSP de runtime: `MAP_TILES_ORIGIN` se lee al atender la peticion (en `next.config` se evaluaria al compilar). Se
 * FIJA (`set`, no `append`) sobre la respuesta: reemplaza a la CSP base de `next.config`, nunca queda una segunda.
 * Sin nonce: las paginas siguen siendo ISR. Sin origen configurado la politica es identica a la base.
 */
function withRuntimeCsp(response: NextResponse): NextResponse {
  response.headers.set("Content-Security-Policy", buildRuntimeCsp(process.env));
  // D44: un sitio de demo (`<slug>.demo.smartbusiness.ar`) lleva `noindex` tambien en produccion. `next.config` no
  // puede ponerlo (se evalua al compilar y un mismo build sirve a varios sitios): se decide aca, con el host del
  // despliegue (`NEXT_PUBLIC_SITE_URL`), no con la cabecera `Host` del pedido.
  if (getPublicEnv().isDemoSite) response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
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
    if (await isDisabledLocalePath(pathname)) {
      // `/_default/...` es 404 para todo pedido externo (ver `localeRewrites`): el aviso es la pagina 404 del sitio.
      const response = await noticeResponse(request, "/_default/404", 404);
      if (response) return withRuntimeCsp(response);
    }
    const decision = await goneGate(pathname);
    if (decision) {
      const response = await noticeResponse(request, decision.noticePath, 410);
      if (response) return withRuntimeCsp(response);
    }
  }
  return withRuntimeCsp(NextResponse.next());
}

export const config = {
  // Los assets de `_next/static` y `_next/image` no pasan por el proxy.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
