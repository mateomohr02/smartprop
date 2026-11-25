import { NO_ACCOUNTS, type DemoAccounts } from "./accounts.js";
import { HOST, portsFor, urlsFor } from "./config.js";
import type { DemoGoogleReal } from "./google.js";
import {
  DEMO_ALTOS_TENANT,
  DEMO_COSTA_TENANT,
  DEMO_REAL_TENANT,
  DEMO_SITE_URL_ENV,
  DEMO_SMARTPROP_TENANT,
  DEMO_TENANTS,
  sitePortOf,
} from "./seed-db.js";
import { dbUrls, type DemoState } from "./state.js";

/**
 * Teselas de la demo local (OpenStreetMap; su politica de uso no admite trafico de produccion). El panel las necesita
 * TAMBIEN al compilar: su CSP (`next.config.ts`) toma `MAP_TILES_ORIGIN` en el build.
 */
export const DEMO_MAP_TILES_ORIGIN = "https://tile.openstreetmap.org";

/** Valores PUBLICOS de prueba del servidor de fakes (infra/fakes/src/services.ts); armados aca para no repetir literales con forma de clave. */
export function fakesCloudinary(): { cloudName: string; apiKey: string; apiSecret: string } {
  return {
    cloudName: ["smartprop", "test"].join("-"),
    apiKey: "1".padEnd(14, "0") + "1",
    apiSecret: ["test", "cloudinary", "api", "secret"].join("-"),
  };
}

/**
 * D28 · inicio de sesion con Google. Con credenciales reales: Google de verdad (el redirect URI es el registrado). Sin ellas: la
 * misma implementacion contra el proveedor OIDC falso del servidor de fakes (credenciales publicas de prueba).
 */
export function googleEnv(state: DemoState, real: DemoGoogleReal | null): Record<string, string> {
  const u = urlsFor(state.portBase);
  if (real) {
    return {
      GOOGLE_CLIENT_ID: real.clientId,
      GOOGLE_CLIENT_SECRET: real.clientSecret,
      GOOGLE_REDIRECT_URI: real.redirectUri,
      APP_BASE_URL: u.smartpropOrigin,
    };
  }
  return {
    GOOGLE_CLIENT_ID: ["smartprop-test", "apps", "googleusercontent", "fake"].join("."),
    GOOGLE_CLIENT_SECRET: ["test", "google", "client", "secret"].join("-"),
    GOOGLE_REDIRECT_URI: `${u.api}/api/v1/auth/google/callback`,
    GOOGLE_OIDC_BASE_URL: `${u.fakes}/google`,
    APP_BASE_URL: u.smartpropOrigin,
  };
}

/**
 * D30 · Cloudinary. REAL (cuenta de `apps/api/.env.local`): URLs por defecto del proveedor (`api.cloudinary.com`,
 * entrega por `res.cloudinary.com`, origenes que ya permiten la CSP del sitio y del panel; el nombre de la nube va solo
 * en la ruta y se lee en runtime). FALSO: el servidor de fakes local, con credenciales publicas de prueba.
 */
export function cloudinaryEnv(
  state: DemoState,
  accounts: DemoAccounts,
  target: "api" | "worker",
): Record<string, string> {
  const real = accounts.cloudinary;
  if (real) {
    return {
      CLOUDINARY_CLOUD_NAME: real.cloudName,
      CLOUDINARY_API_KEY: real.apiKey,
      CLOUDINARY_API_SECRET: real.apiSecret,
      // El `upload_preset` firmado solo lo usa la API al firmar las subidas.
      ...(target === "api" && real.uploadPreset
        ? { CLOUDINARY_UPLOAD_PRESET: real.uploadPreset }
        : {}),
    };
  }
  const u = urlsFor(state.portBase);
  const cloud = fakesCloudinary();
  return {
    CLOUDINARY_CLOUD_NAME: cloud.cloudName,
    CLOUDINARY_API_KEY: cloud.apiKey,
    CLOUDINARY_API_SECRET: cloud.apiSecret,
    CLOUDINARY_API_BASE_URL: `${u.fakes}/cloudinary`,
    ...(target === "api" ? { CLOUDINARY_DELIVERY_BASE_URL: "https://res.cloudinary.fake" } : {}),
  };
}

/**
 * D30 · Variables que un servicio en modo REAL no debe heredar del shell: una URL base de fakes (`RESEND_API_BASE_URL`,
 * `CLOUDINARY_API_BASE_URL`, ...) desviaria la clave real hacia otro host, o desactivaria el desvio de emails.
 */
export function inheritedToUnset(accounts: DemoAccounts, target: "api" | "worker"): string[] {
  return [
    ...(accounts.resend && target === "worker" ? ["RESEND_API_BASE_URL", "EMAIL_SENDER"] : []),
    ...(accounts.cloudinary
      ? ["CLOUDINARY_API_BASE_URL", ...(target === "api" ? ["CLOUDINARY_DELIVERY_BASE_URL"] : [])]
      : []),
  ];
}

/**
 * D30 · Emails del worker. REAL: Resend de verdad solo para las direcciones de `EMAIL_ALLOWED_RECIPIENTS`; todo lo demas
 * va al fake de Resend del servidor de fakes, que lo reenvia a Mailpit. FALSO: todo por el fake (Mailpit).
 */
export function emailEnv(state: DemoState, accounts: DemoAccounts): Record<string, string> {
  const u = urlsFor(state.portBase);
  const real = accounts.resend;
  if (real) {
    return {
      RESEND_API_KEY: real.apiKey,
      EMAIL_FALLBACK_FROM_ADDRESS: real.fromAddress,
      EMAIL_ALLOWED_RECIPIENTS: real.allowedRecipients.join(","),
      EMAIL_LOCAL_BASE_URL: `${u.fakes}/resend`,
    };
  }
  return {
    RESEND_API_KEY: "demo-resend-fake",
    RESEND_API_BASE_URL: `${u.fakes}/resend`,
    EMAIL_FALLBACK_FROM_ADDRESS: "demo@smartprop.demo.example.com",
  };
}

/** Variables de la API (mismo patron que el entorno E2E: rol `app` con RLS, secretos explicitos, fakes por HTTP). */
export function apiEnv(
  state: DemoState,
  /** Credenciales reales de Google (de `apps/api/.env.local`); `null` = proveedor OIDC falso del servidor de fakes. */
  realGoogle: DemoGoogleReal | null = null,
  /** D30: cuentas reales de Cloudinary (de `apps/api/.env.local`); sin ellas, el Cloudinary falso del servidor de fakes. */
  accounts: DemoAccounts = NO_ACCOUNTS,
): Record<string, string> {
  const p = portsFor(state.portBase);
  const u = urlsFor(state.portBase);
  return {
    ...googleEnv(state, realGoogle),
    ...cloudinaryEnv(state, accounts, "api"),
    NODE_ENV: "test",
    PORT: String(p.api),
    LOG_LEVEL: "info",
    CORS_ORIGINS: [
      u.siteNorte,
      u.siteSur,
      ...(state.tenants.real ? [u.siteReal] : []),
      ...(state.tenants.smartprop ? [u.siteSmartprop] : []),
      ...(state.tenants.costa ? [u.siteCosta] : []),
      ...(state.tenants.altos ? [u.siteAltos] : []),
      u.smartpropOrigin,
    ].join(","),
    DATABASE_URL: dbUrls(state, p.postgres).app,
    JWT_ACCESS_SECRET: state.secrets.jwt,
    DATA_ENCRYPTION_KEY: state.secrets.encryption,
    RATE_LIMIT_HASH_SALT: state.secrets.rateLimitSalt,
    SMARTPROP_SERVER_SECRET: state.secrets.smartpropServer,
    // Mercado Pago de la demo (scripts/demo/src/mp-server.ts): la API usa su cliente HTTP real contra este servidor local.
    MP_API_BASE_URL: u.mp,
    MP_ACCESS_TOKEN: state.secrets.mpToken,
    MP_WEBHOOK_SECRET: state.secrets.mpWebhook,
    // D43.8: cada preferencia y preaprobacion lleva su `notification_url` (el simulador igual entrega siempre a esta API).
    MP_NOTIFICATION_URL: `${u.api}/api/v1/webhooks/mercadopago`,
    // La demo hace decenas de altas seguidas con las mismas cuentas: se elevan los limites SOLO aca.
    INVENTORY_WRITE_RATE_LIMIT_TENANT_PER_MINUTE: "5000",
    INVENTORY_WRITE_RATE_LIMIT_USER_PER_MINUTE: "3000",
    MEDIA_RATE_LIMIT_TENANT_PER_HOUR: "5000",
    MEDIA_RATE_LIMIT_USER_PER_HOUR: "3000",
    // Los sitios de la demo mandan todos la IP 127.0.0.1 (ver `SITE_METRICS_BEACON=local`): el cupo por IP del visitante
    // (10/h) y por contacto (5/h) se agotaria en la primera pasada. Se elevan SOLO aca; en produccion rigen los defectos.
    LEADS_VISITOR_IP_PER_HOUR: "1000",
    LEADS_CONTACT_PER_HOUR: "100",
    LEADS_WRITE_RATE_LIMIT_TENANT_PER_MINUTE: "20000",
    LEADS_WRITE_RATE_LIMIT_USER_PER_MINUTE: "10000",
  };
}

/**
 * Mapa dominio (ficticio) de cada inmobiliaria -> su sitio local, que lee `worker-preload.mjs`. Depende de los tenants
 * que existen en el estado: si aparece uno nuevo, el worker vivo queda con un mapa viejo (ver `worker-restart.ts`).
 */
export function revalidateMap(state: DemoState): string {
  const p = portsFor(state.portBase);
  return JSON.stringify(
    Object.fromEntries(
      [
        ...DEMO_TENANTS,
        ...(state.tenants.real ? [DEMO_REAL_TENANT] : []),
        ...(state.tenants.smartprop ? [DEMO_SMARTPROP_TENANT] : []),
        ...(state.tenants.costa ? [DEMO_COSTA_TENANT] : []),
        ...(state.tenants.altos ? [DEMO_ALTOS_TENANT] : []),
      ].map((t) => [t.domain, `http://${HOST}:${String(sitePortOf(t.key, p))}`]),
    ),
  );
}

/** Worker: mismo codigo, rol `app`; los emails salen por el fake de Resend, que los reenvia a Mailpit. */
export function workerEnv(
  state: DemoState,
  accounts: DemoAccounts = NO_ACCOUNTS,
): Record<string, string> {
  const p = portsFor(state.portBase);
  const u = urlsFor(state.portBase);
  return {
    NODE_ENV: "test",
    LOG_LEVEL: "info",
    DATABASE_URL: dbUrls(state, p.postgres).app,
    DATA_ENCRYPTION_KEY: state.secrets.encryption,
    ...cloudinaryEnv(state, accounts, "worker"),
    ...emailEnv(state, accounts),
    MP_API_BASE_URL: u.mp,
    MP_ACCESS_TOKEN: state.secrets.mpToken,
    MP_WEBHOOK_SECRET: state.secrets.mpWebhook,
    ADMIN_ALERT_EMAIL: "alertas@smartprop.demo.example.com",
    // D29: base de los enlaces de invitacion y recuperacion. Es el ORIGEN de `apps/smartprop` (sin `/smartprop`: el
    // worker agrega `/smartprop/restablecer` y `/smartprop/invitacion`), asi que los enlaces del email abren la demo.
    APP_BASE_URL: u.smartpropOrigin,
    WORKER_POLL_INTERVAL_MS: "2000",
    // Dominio (ficticio) de cada inmobiliaria -> su sitio local: ver `worker-preload.mjs`.
    DEMO_REVALIDATE_MAP: revalidateMap(state),
  };
}

export function siteEnv(
  state: DemoState,
  key: "norte" | "sur" | "real" | "smartprop" | "costa" | "altos",
  accounts: DemoAccounts = NO_ACCOUNTS,
): Record<string, string> {
  const u = urlsFor(state.portBase);
  const t = state.tenants[key];
  if (!t) throw new Error(`No existe la inmobiliaria ${key} en el estado de la demo`);
  return {
    NODE_ENV: "production",
    // Nombre PUBLICO de la nube (va en la ruta de las URLs de entrega, que la CSP ya permite por `res.cloudinary.com`).
    CLOUDINARY_CLOUD_NAME: accounts.cloudinary?.cloudName ?? fakesCloudinary().cloudName,
    // Teselas reales de OpenStreetMap (ruta por defecto `/{z}/{x}/{y}.png`, atribucion "© OpenStreetMap contributors"). SOLO para la
    // demo local: la politica de uso de OSM no admite trafico de produccion; produccion usa el proveedor comercial
    // configurable. Las pruebas E2E mantienen su origen falso (tests/e2e/environment.ts).
    MAP_TILES_ORIGIN: DEMO_MAP_TILES_ORIGIN,
    // Clave de sitio de PRUEBA de Cloudflare (siempre pasa); la API valida con su verificador falso fuera de produccion.
    TURNSTILE_SITE_KEY: "1x00000000000000000000BB",
    CLIENT_IP_HEADER: "x-real-ip",
    // Metricas de la demo: el sitio corre en `next start` sin `VERCEL_ENV`, asi que solo con esta variable (exclusiva de
    // entornos locales; el sitio se niega a arrancar si convive con `VERCEL_ENV`) el beacon cuenta las visitas.
    SITE_METRICS_BEACON: "local",
    NEXT_TELEMETRY_DISABLED: "1",
    API_URL: u.api,
    TENANT_ID: t.id,
    SITE_API_KEY: t.siteApiKey,
    REVALIDATE_SECRET: t.revalidateSecret,
    NEXT_PUBLIC_SITE_URL:
      key === "norte"
        ? u.siteNorte
        : key === "sur"
          ? u.siteSur
          : key === "real"
            ? u.siteReal
            : key === "costa"
              ? u.siteCosta
              : key === "altos"
                ? u.siteAltos
                : u.siteSmartprop,
    HOSTNAME: HOST,
  };
}

/**
 * D44.2: URL local de cada demo publica para la landing (`NEXT_PUBLIC_DEMO_SITE_URL_CLASSIC`, `_EDITORIAL` y `_ESSENTIAL`).
 * Solo las demos que existen en el estado; los tenants de prueba (norte, sur, piloto, real) no se exponen nunca.
 */
export function demoSiteUrlEnv(state: DemoState): Record<string, string> {
  const u = urlsFor(state.portBase);
  return {
    ...(state.tenants.smartprop ? { [DEMO_SITE_URL_ENV.smartprop]: u.siteSmartprop } : {}),
    ...(state.tenants.costa ? { [DEMO_SITE_URL_ENV.costa]: u.siteCosta } : {}),
    ...(state.tenants.altos ? { [DEMO_SITE_URL_ENV.altos]: u.siteAltos } : {}),
  };
}

export function smartpropEnv(state: DemoState): Record<string, string> {
  const u = urlsFor(state.portBase);
  return {
    ...demoSiteUrlEnv(state),
    NODE_ENV: "production",
    NEXT_PUBLIC_API_URL: `${u.api}/api/v1`,
    NEXT_PUBLIC_APP_URL: u.smartprop,
    // Mismo proveedor de teselas que el sitio de la demo (mapa de la ficha del panel); solo demo local.
    MAP_TILES_ORIGIN: DEMO_MAP_TILES_ORIGIN,
    NEXT_TELEMETRY_DISABLED: "1",
    SMARTPROP_SERVER_SECRET: state.secrets.smartpropServer,
    TURNSTILE_SITE_KEY: "1x00000000000000000000BB",
    CLIENT_IP_HEADER: "x-real-ip",
  };
}
