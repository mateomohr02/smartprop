/**
 * Cabeceras de seguridad de la app. Sin dependencias para poder usarlas desde next.config.ts.
 *
 * CSP: Next inyecta scripts en linea para hidratar (`self.__next_f.push(...)`), por eso `script-src`
 * mantiene `'unsafe-inline'`. Quitarlo exige una CSP con nonce por request (proxy + render dinamico de todo
 * el sitio), lo que se pierde en el sitio comercial estatico; queda como mejora futura. `style-src` mantiene
 * `'unsafe-inline'` por los estilos en linea de Next. `'unsafe-eval'` solo existe en desarrollo (React Refresh).
 * El navegador no llama a la API: todo va por Server Actions. El unico tercero es Cloudinary (P3: la foto
 * se sube directo con la firma de la API y se muestra desde su CDN). Cada pantalla que necesite otro origen
 * externo (teselas del mapa) lo agrega aca. Cloudflare Turnstile (M10-01) solo se admite en `/contacto`.
 */
export interface HeaderRule {
  source: string;
  headers: { key: string; value: string }[];
}

/** Subida directa de fotos (firma de la API) y entrega de las fotos ya subidas: unicos origenes externos del panel. */
export const CLOUDINARY_UPLOAD_ORIGIN = "https://api.cloudinary.com";
export const CLOUDINARY_DELIVERY_ORIGIN = "https://res.cloudinary.com";

/**
 * Cloudflare Turnstile (formulario de contacto comercial, M10-01): solo la ruta `/contacto` lo permite, en script,
 * frame y conexion. El resto de la app (panel, backoffice, login) no abre ese origen.
 */
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

/** Ruta (relativa al basePath) cuya CSP admite Turnstile. */
export const TURNSTILE_ROUTE = "/contacto";

/**
 * Origen de teselas del mapa del panel (`MAP_TILES_ORIGIN`): solo `https://host` con host seguro (letras, digitos,
 * puntos y guiones: un `;` o `,` agregaria directivas a la CSP). Cualquier otra cosa se descarta (falla cerrado).
 */
function safeTileOrigin(value: string): string | undefined {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      /^[a-z0-9.-]+(:\d+)?$/i.test(url.host)
      ? url.origin
      : undefined;
  } catch {
    return undefined;
  }
}

export function buildCsp(
  isDev: boolean,
  options: { turnstile?: boolean; tileOrigin?: string | undefined } = {},
): string {
  const turnstile = options.turnstile === true;
  const tileOrigin = options.tileOrigin ? safeTileOrigin(options.tileOrigin) : undefined;
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}${turnstile ? ` ${TURNSTILE_ORIGIN}` : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${CLOUDINARY_DELIVERY_ORIGIN}${tileOrigin ? ` ${tileOrigin}` : ""}`,
    "font-src 'self' data:",
    `connect-src 'self' ${CLOUDINARY_UPLOAD_ORIGIN}${turnstile ? ` ${TURNSTILE_ORIGIN}` : ""}${isDev ? " ws: wss:" : ""}`,
    ...(turnstile ? [`frame-src ${TURNSTILE_ORIGIN}`] : []),
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ];
  if (!isDev) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

/** Rutas cuya URL lleva un token de un solo uso: nunca se manda `Referer` desde ellas. */
export const TOKEN_ROUTES = ["/restablecer", "/invitacion", "/sesion/google"] as const;

/** Rutas con sesion o con datos de sesion: jamas se guardan en caches compartidos ni del navegador. */
export const NO_STORE_SOURCES = [
  "/panel",
  "/panel/:path*",
  "/admin",
  "/admin/:path*",
  "/ingresar",
  "/ingresar/:path*",
  "/recuperar",
  "/restablecer",
  "/invitacion",
  "/sesion/:path*",
];

/** HSTS de dos anos con subdominios. Sin `preload`: entrar a la lista es una decision aparte. */
export const HSTS_VALUE = "max-age=63072000; includeSubDomains";

export function securityHeaderRules(isDev: boolean, tileOrigin?: string): HeaderRule[] {
  return [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: buildCsp(isDev, { tileOrigin }) },
        { key: "Strict-Transport-Security", value: HSTS_VALUE },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        {
          key: "Permissions-Policy",
          value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
        },
      ],
    },
    // Referrer-Policy: `no-referrer` en las rutas con token; `strict-origin-when-cross-origin` en el resto.
    // Reglas disjuntas para no mandar la cabecera dos veces.
    {
      source: `/((?!${TOKEN_ROUTES.map((r) => r.slice(1)).join("|")}).*)`,
      headers: [{ key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }],
    },
    ...TOKEN_ROUTES.map((source) => ({
      source,
      headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
    })),
    ...NO_STORE_SOURCES.map((source) => ({
      source,
      headers: [{ key: "Cache-Control", value: "no-store" }],
    })),
    // Ultima, a proposito: cuando dos reglas fijan la misma cabecera para una ruta, Next deja la ULTIMA. Asi
    // `/contacto` reemplaza la CSP general por la que admite Turnstile, sin regex de exclusion en el resto.
    {
      source: TURNSTILE_ROUTE,
      headers: [
        { key: "Content-Security-Policy", value: buildCsp(isDev, { turnstile: true, tileOrigin }) },
      ],
    },
  ];
}
