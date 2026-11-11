import { TENANT_A, TENANT_B, type TestTenant } from "@smartprop/test-seed";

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

export const API_ENV: Record<string, string> = {
  NODE_ENV: "test",
  // Sin secretos reales el arnes usa secretos efimeros: exige esta variable explicita, NODE_ENV=test y una
  // base de loopback (la API se niega en cualquier otro caso; ver requireSecurityEnv).
  ALLOW_EPHEMERAL_SECRETS: "1",
  PORT: String(PORTS.api),
  LOG_LEVEL: "silent",
  CORS_ORIGINS: [URLS.siteA, URLS.siteB, URLS.smartprop].join(","),
  // Requerida por el env de la API desde M1-02. Aun no se conecta (M1-03+): apunta al Postgres de docker-compose.test.yml.
  DATABASE_URL: "postgresql://e2e_app:e2e_pass@127.0.0.1:5433/smartprop_test",
};

export const SMARTPROP_ENV: Record<string, string> = {
  NODE_ENV: "production",
  NEXT_PUBLIC_API_URL: URLS.api,
  NEXT_PUBLIC_APP_URL: URLS.smartprop,
  NEXT_TELEMETRY_DISABLED: "1",
};

export const SITE_ENVS = { A: siteEnv(TENANT_A), B: siteEnv(TENANT_B) } as const;
