/**
 * Cabeceras de toda respuesta del sitio con la vista previa (draft mode) activa. Sin dependencias para poder usarlas
 * desde next.config.ts. Los valores son los de `PREVIEW_CACHE_CONTROL` y `PREVIEW_ROBOTS_TAG` de
 * `@smartprop/shared/admin` (la API los usa en el canje); se repiten porque next.config.ts no importa el paquete y
 * una prueba (`preview-headers.test.ts`) verifica que coinciden.
 */
export const PREVIEW_CACHE_CONTROL_VALUE = "private, no-store";
export const PREVIEW_ROBOTS_VALUE = "noindex, nofollow";

/** Cookie con que Next marca el draft mode (`__prerender_bypass`). Sin ella la vista previa no existe. */
export const DRAFT_MODE_COOKIE = "__prerender_bypass";

/**
 * Regla de `headers()` de next.config.ts: con la cookie del draft mode, la respuesta no se cachea ni se indexa.
 * Va DESPUES de las reglas generales (la ultima que fija una cabecera gana). El camino normal no cambia.
 */
export function previewHeadersRule(): {
  source: string;
  has: Array<{ type: "cookie"; key: string }>;
  headers: Array<{ key: string; value: string }>;
} {
  return {
    source: "/:path*",
    has: [{ type: "cookie", key: DRAFT_MODE_COOKIE }],
    headers: [
      { key: "Cache-Control", value: PREVIEW_CACHE_CONTROL_VALUE },
      { key: "X-Robots-Tag", value: PREVIEW_ROBOTS_VALUE },
    ],
  };
}

/**
 * Regla de `headers()` para `/api/preview` y `/api/preview/exit`: `Referrer-Policy: no-referrer`. La cabecera general de
 * `securityHeaders` pisa la del Route Handler, asi que se fija aca (despues de ella, y la ultima gana): la direccion con
 * el token (credencial de un solo uso) no viaja como referrer a ningun tercero.
 */
export function previewRoutesHeadersRule(): {
  source: string;
  headers: Array<{ key: string; value: string }>;
} {
  return {
    source: "/api/preview/:path*",
    headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
  };
}
