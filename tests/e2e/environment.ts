import { TENANT_A, TENANT_B, type TestTenant } from "@smartprop/test-seed";
import { loadWorld } from "./support/world";

/**
 * Entorno E2E: puertos fijos (distintos de los de desarrollo y del compose de pruebas) y
 * variables de las 4 piezas. Se usa desde `playwright.config.ts` (webServer) y desde las fixtures.
 */
export const HOST = "127.0.0.1";

export const PORTS = {
  api: 4100,
  siteA: 4201,
  siteB: 4202,
  smartprop: 4300,
} as const;

export const URLS = {
  api: `http://${HOST}:${PORTS.api}`,
  siteA: `http://${HOST}:${PORTS.siteA}`,
  siteB: `http://${HOST}:${PORTS.siteB}`,
  smartprop: `http://${HOST}:${PORTS.smartprop}`,
  /** El basePath de apps/smartprop es /smartprop. */
  smartpropBase: `http://${HOST}:${PORTS.smartprop}/smartprop`,
} as const;

/** Variables de entorno del sitio de un tenant: cada instancia carga SU `TENANT_ID` y SU clave. */
export function siteEnv(tenant: TestTenant): Record<string, string> {
  return {
    NODE_ENV: "production",
    API_URL: URLS.api,
    TENANT_ID: tenant.id,
    SITE_API_KEY: tenant.siteApiKey,
    NEXT_PUBLIC_SITE_URL: tenant.key === "A" ? URLS.siteA : URLS.siteB,
    NEXT_TELEMETRY_DISABLED: "1",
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
    // E2E-08 hace decenas de altas y busquedas con las mismas cuentas en una corrida corta: los limites por
    // defecto (10 altas/hora por usuario, 20 por tenant, 120 busquedas/min) se elevan SOLO para esta API de
    // prueba. Los limites reales se prueban en `catalog.int` (integracion).
    CATALOG_NEIGHBORHOOD_RATE_LIMIT_TENANT_PER_HOUR: "500",
    CATALOG_NEIGHBORHOOD_RATE_LIMIT_USER_PER_HOUR: "500",
    CATALOG_SEARCH_RATE_LIMIT_TENANT_PER_MINUTE: "5000",
    CATALOG_SEARCH_RATE_LIMIT_USER_PER_MINUTE: "5000",
  };
}

export function smartpropEnv(): Record<string, string> {
  return {
    NODE_ENV: "production",
    NEXT_PUBLIC_API_URL: `${URLS.api}/api/v1`,
    NEXT_PUBLIC_APP_URL: URLS.smartpropBase,
    NEXT_TELEMETRY_DISABLED: "1",
    SMARTPROP_SERVER_SECRET: loadWorld().secrets.smartpropServer,
  };
}

export const SITE_ENVS = { A: siteEnv(TENANT_A), B: siteEnv(TENANT_B) } as const;
