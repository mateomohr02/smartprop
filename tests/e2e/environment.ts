import { TENANT_A, TENANT_B, type TestTenant } from "@smartprop/test-seed";
import { TEST_KEYS } from "../../infra/fakes/src/services.js";
import { HOST, PORTS } from "./support/ports";
import { REVALIDATE_FOLLOW_UP_MS } from "./support/revalidation-ledger";
import { loadWorld } from "./support/world";

/**
 * Entorno E2E: puertos derivados de `E2E_PORT_BASE` (distintos de los de desarrollo y del compose de pruebas) y
 * variables de las 4 piezas. Se usa desde `playwright.config.ts` (webServer) y desde las fixtures.
 */
// Los puertos salen de UNA base (`E2E_PORT_BASE`, por defecto 4100): ver `support/ports.ts` y tests/README.md.
export { HOST, PORTS } from "./support/ports";

export const URLS = {
  api: `http://${HOST}:${PORTS.api}`,
  siteA: `http://${HOST}:${PORTS.siteA}`,
  siteB: `http://${HOST}:${PORTS.siteB}`,
  apiFeatures: `http://${HOST}:${PORTS.apiFeatures}`,
  /** API de los cobros D43: Mercado Pago contra el simulador del servidor de fakes (ver `apiBillingEnv`). */
  apiBilling: `http://${HOST}:${PORTS.apiBilling}`,
  /** Compuerta delante de `api` SOLO para el sitio de A (`support/api-gate.mjs`): reenvia todo y retiene a pedido. */
  apiGate: `http://${HOST}:${PORTS.apiGate}`,
  siteF: `http://${HOST}:${PORTS.siteF}`,
  smartprop: `http://${HOST}:${PORTS.smartprop}`,
  fakes: `http://${HOST}:${PORTS.fakes}`,
  /** El basePath de apps/smartprop es /smartprop. */
  smartpropBase: `http://${HOST}:${PORTS.smartprop}/smartprop`,
  /** Panel y backoffice que hablan con `apiBilling` (D43). */
  smartpropBillingBase: `http://${HOST}:${PORTS.smartpropBilling}/smartprop`,
} as const;

function revalidateKeyFor(key: "A" | "B"): string {
  const secret = loadWorld().tenants[key].revalidateSecret;
  if (!secret)
    throw new Error(`El tenant ${key} no tiene REVALIDATE_SECRET en el mundo de la corrida`);
  return secret;
}

/** Lo que comparten todas las instancias del sitio (fotos de Cloudinary falso, mapa de prueba, sin telemetria). */
function commonSiteEnv(): Record<string, string> {
  return {
    NODE_ENV: "production",
    // Fotos (Cloudinary falso: el navegador de la prueba intercepta `res.cloudinary.com`) y mapa (proveedor de
    // teselas de prueba, interceptado por el navegador). El origen se agrega a la CSP en RUNTIME (proxy del sitio): ver
    // `e2e-02-sitio-csp-mapa`.
    CLOUDINARY_CLOUD_NAME: TEST_KEYS.cloudinaryCloudName,
    MAP_TILES_ORIGIN: "https://tiles.example.test",
    // Formulario de consulta (M5-04): clave de sitio de PRUEBA de Cloudflare (siempre pasa; el navegador de la prueba
    // reemplaza el script por uno falso, ver `e2e-01-sitio-formulario`). La IP del visitante la fija la plataforma en
    // produccion (`x-vercel-forwarded-for`); en la prueba no hay plataforma, asi que se lee `x-real-ip`, que la prueba
    // manda distinta por test para que los contadores por IP no se pisen.
    TURNSTILE_SITE_KEY: "1x00000000000000000000BB",
    CLIENT_IP_HEADER: "x-real-ip",
    NEXT_TELEMETRY_DISABLED: "1",
    // Segunda invalidacion de cada `POST /api/revalidate` (descarta una pagina de ISR cuyo render empezo antes de la
    // invalidacion): 4 s en vez de los 15 s de produccion, para que las pruebas no esperen de mas.
    REVALIDATE_FOLLOW_UP_MS: String(REVALIDATE_FOLLOW_UP_MS),
  };
}

/** Variables de entorno del sitio de un tenant: cada instancia carga SU `TENANT_ID` y SU clave. */
export function siteEnv(tenant: TestTenant): Record<string, string> {
  return {
    ...commonSiteEnv(),
    // El sitio de A habla con la API a traves de la compuerta (reenvia todo; la prueba de la carrera de ISR retiene respuestas).
    API_URL: tenant.key === "A" ? URLS.apiGate : URLS.api,
    TENANT_ID: tenant.id,
    SITE_API_KEY: tenant.siteApiKey,
    // Secreto con el que el worker llama a POST /api/revalidate del sitio: el mismo que Tenant.revalidateSecretEnc.
    REVALIDATE_SECRET: revalidateKeyFor(tenant.key),
    NEXT_PUBLIC_SITE_URL: tenant.key === "A" ? URLS.siteA : URLS.siteB,
  };
}

/**
 * La API corre con el rol `app` (RLS activo) contra el Postgres real de la corrida y con secretos
 * explicitos y aleatorios (sin `ALLOW_EPHEMERAL_SECRETS`): son los mismos que ve la prueba cuando
 * necesita calcular un hash de rate limit. `SMARTPROP_SERVER_SECRET` es el MISMO que recibe smartprop.
 */
export function apiEnv(): Record<string, string> {
  const { db, secrets } = loadWorld();
  return {
    NODE_ENV: "test",
    PORT: String(PORTS.api),
    LOG_LEVEL: "silent",
    CORS_ORIGINS: [URLS.siteA, URLS.siteB, URLS.smartprop].join(","),
    DATABASE_URL: db.appUri,
    JWT_ACCESS_SECRET: secrets.jwt,
    DATA_ENCRYPTION_KEY: secrets.encryption,
    RATE_LIMIT_HASH_SALT: secrets.rateLimitSalt,
    SMARTPROP_SERVER_SECRET: secrets.smartpropServer,
    // Cloudinary: la API usa la implementacion REAL (`CloudinaryStorage`) contra el Cloudinary FALSO del servidor
    // de fakes (por HTTP, con firma, carpeta y formatos validados). Ninguna llamada sale a internet. El navegador
    // sube a `https://api.cloudinary.com` (URL fija del panel): las pruebas de fotos reenvian esa subida al
    // fake (`support/cloudinary.ts`).
    CLOUDINARY_CLOUD_NAME: TEST_KEYS.cloudinaryCloudName,
    CLOUDINARY_API_KEY: TEST_KEYS.cloudinaryApiKey,
    CLOUDINARY_API_SECRET: TEST_KEYS.cloudinaryApiSecret,
    CLOUDINARY_API_BASE_URL: `${URLS.fakes}/cloudinary`,
    // Las miniaturas del panel apuntan a un host que no resuelve (y la CSP del panel solo admite
    // res.cloudinary.com): el navegador de la prueba nunca pide una imagen a internet.
    CLOUDINARY_DELIVERY_BASE_URL: "https://res.cloudinary.fake",
    // E2E-08 hace decenas de altas y busquedas con las mismas cuentas en una corrida corta: los limites por
    // defecto (10 altas/hora por usuario, 20 por tenant, 120 busquedas/min) se elevan SOLO para esta API de
    // prueba. Los limites reales se prueban en `catalog.int` (integracion).
    CATALOG_NEIGHBORHOOD_RATE_LIMIT_TENANT_PER_HOUR: "500",
    CATALOG_NEIGHBORHOOD_RATE_LIMIT_USER_PER_HOUR: "500",
    CATALOG_SEARCH_RATE_LIMIT_TENANT_PER_MINUTE: "5000",
    CATALOG_SEARCH_RATE_LIMIT_USER_PER_MINUTE: "5000",
    // Lo mismo para el inventario (L02/L08 hacen decenas de escrituras y fotos con las mismas cuentas, en
    // paralelo): los limites reales se prueban en `inventory-hardening.int` y `media-hardening.int`.
    INVENTORY_WRITE_RATE_LIMIT_TENANT_PER_MINUTE: "5000",
    INVENTORY_WRITE_RATE_LIMIT_USER_PER_MINUTE: "3000",
    MEDIA_RATE_LIMIT_TENANT_PER_HOUR: "5000",
    MEDIA_RATE_LIMIT_USER_PER_HOUR: "3000",
    MEDIA_GLOBAL_RATE_LIMIT_PER_HOUR: "20000",
    // Y el CRM (M5-06): la matriz de L04 (42 combinaciones) y E2E-03 hacen cientos de altas y transiciones con la misma
    // cuenta en pocos minutos. Solo los limites de ESCRITURA del panel; los de los formularios publicos (por contacto,
    // por IP de visitante, por inmobiliaria) quedan en sus valores reales porque E2E-01 los ejercita. Los limites reales
    // de escritura se prueban en `leads-public-limits.int` y `leads-panel.int`.
    LEADS_WRITE_RATE_LIMIT_TENANT_PER_MINUTE: "20000",
    LEADS_WRITE_RATE_LIMIT_USER_PER_MINUTE: "10000",
  };
}

/**
 * Segunda API: el mismo codigo y la misma base (rol `app`, RLS activo), pero la fuente de features sale del archivo
 * que escriben las pruebas (`support/features.ts`). La instancia se arranca con el enlazador
 * `support/features-loader`: ver su cabecera. Solo la usa el sitio de Omega.
 */
export function apiFeaturesEnv(): Record<string, string> {
  const file = process.env.E2E_FEATURES_FILE;
  if (!file) throw new Error("Falta E2E_FEATURES_FILE: ver tests/e2e/run-e2e.ts");
  return {
    ...apiEnv(),
    PORT: String(PORTS.apiFeatures),
    E2E_FEATURES_FILE: file,
    ...googleEnv(),
  };
}

/**
 * D28 · inicio de sesion con Google, SOLO en la API a la que habla el panel (`apiFeatures`): la API real (`GoogleOidcProvider`)
 * contra el proveedor OIDC falso del servidor de fakes. La otra API (`api`) queda SIN Google a proposito: ahi se prueba el
 * apagado (la ruta de inicio responde 404 y `providers` dice `false`). El redirect URI es el de ESTA API.
 */
function googleEnv(): Record<string, string> {
  return {
    GOOGLE_CLIENT_ID: TEST_KEYS.googleClientId,
    GOOGLE_CLIENT_SECRET: TEST_KEYS.googleClientSecret,
    GOOGLE_REDIRECT_URI: `${URLS.apiFeatures}/api/v1/auth/google/callback`,
    GOOGLE_OIDC_BASE_URL: `${URLS.fakes}/google`,
    APP_BASE_URL: URLS.smartprop,
  };
}

/**
 * D43 · tercera API: el mismo codigo y la misma base (rol `app`, RLS activo), pero con el cliente HTTP REAL de Mercado Pago
 * apuntando al simulador del servidor de fakes (`<fakes>/mercadopago`): las preferencias, preaprobaciones y pagos viven en el
 * simulador, que se maneja desde `/__control/mercadopago/*` y firma sus webhooks con la clave de prueba (que la API verifica
 * con `MP_WEBHOOK_SECRET`). Cada objeto lleva la `notification_url` de ESTA API, asi que los webhooks llegan de verdad. Ninguna
 * llamada sale a internet. Las otras APIs siguen con el Mercado Pago falso en memoria (NODE_ENV=test sin credenciales).
 */
export function apiBillingEnv(): Record<string, string> {
  return {
    ...apiEnv(),
    PORT: String(PORTS.apiBilling),
    // Valor de prueba del simulador (no es una credencial): se arma en tiempo de ejecucion para el escaner.
    MP_ACCESS_TOKEN: ["TEST", "e2e", "simulador", "mercadopago"].join("-"),
    MP_API_BASE_URL: `${URLS.fakes}/mercadopago`,
    MP_WEBHOOK_SECRET: TEST_KEYS.mercadopagoWebhookSecret,
    MP_NOTIFICATION_URL: `${URLS.apiBilling}/api/v1/webhooks/mercadopago`,
  };
}

/** Segunda instancia de `apps/smartprop` (mismo build): su API es `apiBilling`, para que el panel y el backoffice cobren contra el simulador. */
export function smartpropBillingEnv(): Record<string, string> {
  return {
    ...smartpropEnv(),
    NEXT_PUBLIC_API_URL: `${URLS.apiBilling}/api/v1`,
    NEXT_PUBLIC_APP_URL: URLS.smartpropBillingBase,
  };
}

export function smartpropEnv(): Record<string, string> {
  return {
    NODE_ENV: "production",
    // El panel habla con la API que toma las features de un archivo (`apiFeatures`, ver `support/features.ts`): es el mismo
    // codigo y la misma base que `api`, y los tenants que no estan en el archivo (A, B, C...) quedan SIN features, igual que
    // en la API real hasta M8. Asi las pruebas del panel (P6, M6-05) ejercitan el plan completo y el plan basico con el
    // mismo servidor; los planes se cambian con `setFeatures`, no con codigo de prueba en la app.
    NEXT_PUBLIC_API_URL: `${URLS.apiFeatures}/api/v1`,
    NEXT_PUBLIC_APP_URL: URLS.smartpropBase,
    NEXT_TELEMETRY_DISABLED: "1",
    SMARTPROP_SERVER_SECRET: loadWorld().secrets.smartpropServer,
    // Formulario de contacto comercial (M10-01): clave de sitio de PRUEBA de Cloudflare (el navegador de la prueba
    // reemplaza el script por uno falso) y la API de consultas FALSA, porque `POST /public/commercial-inquiries` lo
    // construye backend en M10-02. Cuando exista, E2E-11 (QA, M10-03) quita `COMMERCIAL_INQUIRY_DRIVER` y apunta a la real.
    TURNSTILE_SITE_KEY: "1x00000000000000000000BB",
    COMMERCIAL_INQUIRY_DRIVER: "fake",
    CLIENT_IP_HEADER: "x-real-ip",
  };
}

/**
 * Sitio de Omega: el mismo build, pero en MODO PRODUCCION (`VERCEL_ENV=production`: sin noindex, 301 al dominio
 * canonico, robots de produccion) y contra la API con features. Su origen canonico es su propia URL; un host
 * distinto (`localhost`, un `*.vercel.app`) recibe el 301.
 */
function omegaSiteEnv(): Record<string, string> {
  const omega = loadWorld().tenants.F;
  if (!omega.siteApiKey || !omega.revalidateSecret)
    throw new Error("Omega sin clave de sitio en el mundo");
  return {
    ...commonSiteEnv(),
    API_URL: URLS.apiFeatures,
    TENANT_ID: omega.id,
    SITE_API_KEY: omega.siteApiKey,
    REVALIDATE_SECRET: omega.revalidateSecret,
    NEXT_PUBLIC_SITE_URL: URLS.siteF,
    VERCEL_ENV: "production",
  };
}

export const SITE_ENVS = {
  A: siteEnv(TENANT_A),
  B: siteEnv(TENANT_B),
  F: omegaSiteEnv(),
} as const;
