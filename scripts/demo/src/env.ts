import { HOST, portsFor, urlsFor } from "./config.js";
import type { DemoGoogleReal } from "./google.js";
import { DEMO_TENANTS } from "./seed-db.js";
import { dbUrls, type DemoState } from "./state.js";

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

/** Variables de la API (mismo patron que el entorno E2E: rol `app` con RLS, secretos explicitos, fakes por HTTP). */
export function apiEnv(
  state: DemoState,
  /** Credenciales reales de Google (de `apps/api/.env.local`); `null` = proveedor OIDC falso del servidor de fakes. */
  realGoogle: DemoGoogleReal | null = null,
): Record<string, string> {
  const p = portsFor(state.portBase);
  const u = urlsFor(state.portBase);
  const cloud = fakesCloudinary();
  return {
    ...googleEnv(state, realGoogle),
    NODE_ENV: "test",
    PORT: String(p.api),
    LOG_LEVEL: "info",
    CORS_ORIGINS: [u.siteNorte, u.siteSur, u.smartpropOrigin].join(","),
    DATABASE_URL: dbUrls(state, p.postgres).app,
    JWT_ACCESS_SECRET: state.secrets.jwt,
    DATA_ENCRYPTION_KEY: state.secrets.encryption,
    RATE_LIMIT_HASH_SALT: state.secrets.rateLimitSalt,
    SMARTPROP_SERVER_SECRET: state.secrets.smartpropServer,
    CLOUDINARY_CLOUD_NAME: cloud.cloudName,
    CLOUDINARY_API_KEY: cloud.apiKey,
    CLOUDINARY_API_SECRET: cloud.apiSecret,
    CLOUDINARY_API_BASE_URL: `${u.fakes}/cloudinary`,
    // Mercado Pago de la demo (scripts/demo/src/mp-server.ts): la API usa su cliente HTTP real contra este servidor local.
    MP_API_BASE_URL: u.mp,
    MP_ACCESS_TOKEN: state.secrets.mpToken,
    MP_WEBHOOK_SECRET: state.secrets.mpWebhook,
    CLOUDINARY_DELIVERY_BASE_URL: "https://res.cloudinary.fake",
    // La demo hace decenas de altas seguidas con las mismas cuentas: se elevan los limites SOLO aca.
    INVENTORY_WRITE_RATE_LIMIT_TENANT_PER_MINUTE: "5000",
    INVENTORY_WRITE_RATE_LIMIT_USER_PER_MINUTE: "3000",
    MEDIA_RATE_LIMIT_TENANT_PER_HOUR: "5000",
    MEDIA_RATE_LIMIT_USER_PER_HOUR: "3000",
    LEADS_WRITE_RATE_LIMIT_TENANT_PER_MINUTE: "20000",
    LEADS_WRITE_RATE_LIMIT_USER_PER_MINUTE: "10000",
  };
}

/** Worker: mismo codigo, rol `app`; los emails salen por el fake de Resend, que los reenvia a Mailpit. */
export function workerEnv(state: DemoState): Record<string, string> {
  const p = portsFor(state.portBase);
  const u = urlsFor(state.portBase);
  const cloud = fakesCloudinary();
  return {
    NODE_ENV: "test",
    LOG_LEVEL: "info",
    DATABASE_URL: dbUrls(state, p.postgres).app,
    DATA_ENCRYPTION_KEY: state.secrets.encryption,
    CLOUDINARY_CLOUD_NAME: cloud.cloudName,
    CLOUDINARY_API_KEY: cloud.apiKey,
    CLOUDINARY_API_SECRET: cloud.apiSecret,
    CLOUDINARY_API_BASE_URL: `${u.fakes}/cloudinary`,
    MP_API_BASE_URL: u.mp,
    MP_ACCESS_TOKEN: state.secrets.mpToken,
    MP_WEBHOOK_SECRET: state.secrets.mpWebhook,
    RESEND_API_KEY: "demo-resend-fake",
    RESEND_API_BASE_URL: `${u.fakes}/resend`,
    EMAIL_FALLBACK_FROM_ADDRESS: "demo@smartprop.demo.example.com",
    ADMIN_ALERT_EMAIL: "alertas@smartprop.demo.example.com",
    // D29: base de los enlaces de invitacion y recuperacion. Es el ORIGEN de `apps/smartprop` (sin `/smartprop`: el
    // worker agrega `/smartprop/restablecer` y `/smartprop/invitacion`), asi que los enlaces del email abren la demo.
    APP_BASE_URL: u.smartpropOrigin,
    WORKER_POLL_INTERVAL_MS: "2000",
    // Dominio (ficticio) de cada inmobiliaria -> su sitio local: ver `worker-preload.mjs`.
    DEMO_REVALIDATE_MAP: JSON.stringify(
      Object.fromEntries(
        DEMO_TENANTS.map((t) => [
          t.domain,
          `http://${HOST}:${String(t.key === "norte" ? p.siteNorte : p.siteSur)}`,
        ]),
      ),
    ),
  };
}

export function siteEnv(state: DemoState, key: "norte" | "sur"): Record<string, string> {
  const u = urlsFor(state.portBase);
  const t = state.tenants[key];
  return {
    NODE_ENV: "production",
    CLOUDINARY_CLOUD_NAME: fakesCloudinary().cloudName,
    // Teselas reales de OpenStreetMap (ruta por defecto `/{z}/{x}/{y}.png`, atribucion "© OpenStreetMap"). SOLO para la
    // demo local: la politica de uso de OSM no admite trafico de produccion; produccion usa el proveedor comercial
    // configurable. Las pruebas E2E mantienen su origen falso (tests/e2e/environment.ts).
    MAP_TILES_ORIGIN: "https://tile.openstreetmap.org",
    // Clave de sitio de PRUEBA de Cloudflare (siempre pasa); la API valida con su verificador falso fuera de produccion.
    TURNSTILE_SITE_KEY: "1x00000000000000000000BB",
    CLIENT_IP_HEADER: "x-real-ip",
    NEXT_TELEMETRY_DISABLED: "1",
    API_URL: u.api,
    TENANT_ID: t.id,
    SITE_API_KEY: t.siteApiKey,
    REVALIDATE_SECRET: t.revalidateSecret,
    NEXT_PUBLIC_SITE_URL: key === "norte" ? u.siteNorte : u.siteSur,
    HOSTNAME: HOST,
  };
}

export function smartpropEnv(state: DemoState): Record<string, string> {
  const u = urlsFor(state.portBase);
  return {
    NODE_ENV: "production",
    NEXT_PUBLIC_API_URL: `${u.api}/api/v1`,
    NEXT_PUBLIC_APP_URL: u.smartprop,
    NEXT_TELEMETRY_DISABLED: "1",
    SMARTPROP_SERVER_SECRET: state.secrets.smartpropServer,
    TURNSTILE_SITE_KEY: "1x00000000000000000000BB",
    CLIENT_IP_HEADER: "x-real-ip",
  };
}
