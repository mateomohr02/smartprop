/**
 * Cabeceras de seguridad y CSP del sitio. Sin dependencias para poder usarlo desde next.config.ts.
 *
 * CSP estatica (no por request): las paginas son ISR, y un nonce por request las volveria dinamicas. Por eso:
 *  - `script-src` lleva `'unsafe-inline'` SOLO mientras el HTML de Next incluya scripts en linea de hidratacion
 *    (ver `useSri`: con SRI de Next, los scripts propios se autorizan por hash y desaparece). Nunca `'unsafe-eval'`
 *    fuera de desarrollo.
 *  - Los hosts de GA4/GTM/Meta Pixel estan permitidos de forma fija: la CSP no sabe que tenant los activa. No
 *    alcanza para cargarlos: el sitio no incluye esas etiquetas hasta que el visitante acepta (RT-07).
 *  - `style-src 'unsafe-inline'`: el tema del tenant va en un `<style>` y React usa `style=""`. Los valores del
 *    tema son un conjunto cerrado validado (`buildThemeCss`).
 *  - Imagenes: Cloudinary (D8) y, si se configura, el origen de las teselas del mapa.
 *  - Cloudflare Turnstile (formulario de consulta, M5-04): `challenges.cloudflare.com` en `script-src`, `frame-src`
 *    (el widget es un iframe) y `connect-src`. Es el unico origen de frames permitido. El script NO se carga con la
 *    pagina: lo descarga el formulario al primer toque (ver `modules/inquiry/lib/turnstile.ts`).
 */
export interface SecurityHeaderOptions {
  /** `next dev`: necesita `'unsafe-eval'`. */
  isDev: boolean;
  /** Desplegado en Vercel (https): habilita HSTS y `upgrade-insecure-requests`. */
  isDeployed: boolean;
  /** Origenes extra para `img-src` (teselas del mapa). */
  extraImgOrigins?: ReadonlyArray<string | undefined>;
  /** SRI de Next activo: los scripts propios se autorizan por hash y se quita `'unsafe-inline'` de `script-src`. */
  useSri?: boolean;
}

const CLOUDINARY = "https://res.cloudinary.com";
const GOOGLE_TAG = "https://www.googletagmanager.com";
const GOOGLE_ANALYTICS = ["https://*.google-analytics.com", "https://*.analytics.google.com"];
const META = ["https://connect.facebook.net", "https://www.facebook.com"];
const TURNSTILE = "https://challenges.cloudflare.com";

/**
 * Opciones de la CSP segun el entorno. Las usan `next.config.ts` (CSP base, fijada en el build) y el proxy (CSP de
 * runtime). `isDev`/`isDeployed` coinciden en ambos; el origen de teselas SOLO lo pasa el proxy.
 */
export function cspOptionsFromEnv(
  source: Record<string, string | undefined>,
): Pick<SecurityHeaderOptions, "isDev" | "isDeployed"> {
  return { isDev: source.NODE_ENV !== "production", isDeployed: Boolean(source.VERCEL_ENV) };
}

/**
 * CSP de runtime (proxy). Igual que la del build mas el origen de teselas de `MAP_TILES_ORIGIN`, leido al atender la
 * peticion: un mismo build sirve a varios tenants y entornos. Sin origen (o invalido, o `http:`) es identica a la base.
 */
export function buildRuntimeCsp(source: Record<string, string | undefined>): string {
  return buildCsp({ ...cspOptionsFromEnv(source), extraImgOrigins: [source.MAP_TILES_ORIGIN] });
}

/**
 * Host apto para la CSP: letras, digitos, puntos y guiones, con puerto opcional. `new URL` acepta `;`, `,` o `*` en el
 * host, y eso agregaria directivas o una segunda politica a la CSP.
 */
export function isSafeHost(host: string): boolean {
  return /^[a-z0-9.-]+(:\d+)?$/i.test(host);
}

/** Acepta solo un origen `https://host` (sin ruta ni credenciales, host seguro); descarta el resto. */
export function sanitizeOrigins(values: ReadonlyArray<string | undefined>): string[] {
  const origins: string[] = [];
  for (const value of values) {
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol === "https:" && !url.username && !url.password && isSafeHost(url.host))
        origins.push(url.origin);
    } catch {
      // origen invalido: se ignora (falla cerrado, no se agrega a la CSP)
    }
  }
  return [...new Set(origins)];
}

export function buildCsp(options: SecurityHeaderOptions): string {
  const imgExtra = sanitizeOrigins(options.extraImgOrigins ?? []);
  const scriptSrc = [
    "'self'",
    ...(options.useSri ? [] : ["'unsafe-inline'"]),
    ...(options.isDev ? ["'unsafe-eval'"] : []),
    GOOGLE_TAG,
    META[0]!,
    TURNSTILE,
  ];
  const directives: Array<[string, string[]]> = [
    ["default-src", ["'self'"]],
    ["script-src", scriptSrc],
    ["style-src", ["'self'", "'unsafe-inline'"]],
    [
      "img-src",
      [
        "'self'",
        "data:",
        "blob:",
        CLOUDINARY,
        GOOGLE_TAG,
        ...GOOGLE_ANALYTICS,
        META[1]!,
        ...imgExtra,
      ],
    ],
    ["font-src", ["'self'"]],
    ["connect-src", ["'self'", GOOGLE_TAG, ...GOOGLE_ANALYTICS, ...META, TURNSTILE]],
    ["frame-src", [TURNSTILE]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'"]],
    ["frame-ancestors", ["'none'"]],
  ];
  const parts = directives.map(([name, values]) => `${name} ${values.join(" ")}`);
  if (options.isDeployed) parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}

export function securityHeaders(
  options: SecurityHeaderOptions,
): Array<{ key: string; value: string }> {
  const headers = [
    { key: "Content-Security-Policy", value: buildCsp(options) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];
  if (options.isDeployed) {
    headers.push({ key: "Strict-Transport-Security", value: "max-age=63072000" });
  }
  return headers;
}
