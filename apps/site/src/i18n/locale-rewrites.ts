import { LOCALES } from "@smartprop/shared/site";
import { DEFAULT_SEGMENT } from "./routing";

/**
 * Reescrituras de idioma (`rewrites().beforeFiles` de next.config.ts). Se hacen en la config y no en el `proxy`
 * porque son internas y sin consultar la API: la reescritura del `proxy` exige un URL absoluto cuyo host debe
 * coincidir con el que Next ve, y Next normaliza `127.0.0.1` a `localhost` (se rompe al servir por IP).
 *
 *  - `/pt/...` (idioma secundario con prefijo) pasa tal cual a `app/[locale]`.
 *  - Toda otra ruta de pagina se reescribe a `/_default/...`: idioma principal, sin prefijo (el layout lo resuelve).
 *  - `/_default/...` pedido a mano es 404 (seria contenido duplicado de `/...`).
 *  - Quedan fuera los handlers (`/api`), los assets (`/_next`, archivos con extension) y los metadatos de raiz
 *    (`robots.txt`, `sitemap.xml`, `favicon.ico`, `manifest.webmanifest`).
 */
const LOCALE_ALTERNATION = LOCALES.join("|");

/** Prefijos de ruta que NO son paginas de `[locale]`. Patron de `path-to-regexp` para el parametro `:path`. */
export const PAGE_PATH_PATTERN =
  `(?!api(?:/|$)|_next(?:/|$)|(?:${LOCALE_ALTERNATION})(?:/|$)|${DEFAULT_SEGMENT}(?:/|$)` +
  `|robots\\.txt$|favicon\\.ico$|manifest\\.webmanifest$|sitemap(?:\\.xml$|/)|[^?]*\\.[A-Za-z0-9]{2,8}$).+`;

export interface LocaleRewrite {
  source: string;
  destination: string;
}

export function localeRewrites(): LocaleRewrite[] {
  return [
    { source: `/${DEFAULT_SEGMENT}/:path*`, destination: `/${DEFAULT_SEGMENT}/404` },
    { source: `/${DEFAULT_SEGMENT}`, destination: `/${DEFAULT_SEGMENT}/404` },
    { source: "/", destination: `/${DEFAULT_SEGMENT}` },
    { source: `/:path(${PAGE_PATH_PATTERN})`, destination: `/${DEFAULT_SEGMENT}/:path` },
  ];
}
