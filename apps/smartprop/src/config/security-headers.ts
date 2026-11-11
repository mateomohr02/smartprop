/**
 * Cabeceras de seguridad de la app. Sin dependencias para poder usarlas desde next.config.ts.
 *
 * CSP: Next inyecta scripts en linea para hidratar (`self.__next_f.push(...)`), por eso `script-src`
 * mantiene `'unsafe-inline'`. Quitarlo exige una CSP con nonce por request (proxy + render dinamico de todo
 * el sitio), lo que se pierde en el sitio comercial estatico; queda como mejora futura. `style-src` mantiene
 * `'unsafe-inline'` por los estilos en linea de Next. `'unsafe-eval'` solo existe en desarrollo (React Refresh).
 * El navegador no llama a la API ni a terceros: todo va por Server Actions (`connect-src 'self'`). Cada
 * pantalla que necesite un origen externo (teselas del mapa, fotos de Cloudinary) lo agrega aca.
 */
export interface HeaderRule {
  source: string;
  headers: { key: string; value: string }[];
}

export function buildCsp(isDev: boolean): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ];
  if (!isDev) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

/** Rutas cuya URL lleva un token de un solo uso: nunca se manda `Referer` desde ellas. */
export const TOKEN_ROUTES = ["/restablecer", "/invitacion"] as const;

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

export function securityHeaderRules(isDev: boolean): HeaderRule[] {
  return [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: buildCsp(isDev) },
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
  ];
}
