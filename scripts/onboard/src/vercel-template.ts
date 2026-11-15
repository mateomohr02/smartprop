/**
 * Plantilla del proyecto de Vercel de cada tenant (D4 "Configuracion de cada proyecto de Vercel"). Es la UNICA
 * fuente: la usa el paso `create_vercel_project` / `set_env_vars` y la prueba de `infra/vercel/project.template.json`
 * (el documento que lee una persona) la compara con esto para que no se desincronicen.
 *
 * Reglas:
 *  - Los secretos (`REVALIDATE_SECRET`, `SITE_API_KEY`) van como `sensitive` y NUNCA con prefijo `NEXT_PUBLIC_`
 *    (el prefijo los expondria al navegador). Solo se cargan por variable de entorno del proyecto, nunca en archivos.
 *  - Vercel arma `VERCEL_ENV` solo; el sitio decide produccion con ella.
 */
export const VERCEL_PROJECT_SETTINGS = {
  framework: "nextjs",
  rootDirectory: "apps/site",
  commandForIgnoringBuildStep: "npx turbo-ignore @smartprop/site",
} as const;

export const PRODUCTION_BRANCH_BY_WAVE = { 0: "main", 1: "release" } as const;

export type SiteEnvKey =
  "TENANT_ID" | "API_URL" | "REVALIDATE_SECRET" | "SITE_API_KEY" | "NEXT_PUBLIC_SITE_URL";

export interface SiteEnvSpec {
  key: SiteEnvKey;
  type: "plain" | "sensitive";
  target: readonly ("production" | "preview")[];
  /** De donde sale el valor (documentacion; el codigo lo resuelve en `steps.ts`). */
  source: string;
}

export const SITE_ENV_VARS: readonly SiteEnvSpec[] = [
  { key: "TENANT_ID", type: "plain", target: ["production", "preview"], source: "Tenant.id" },
  {
    key: "API_URL",
    type: "plain",
    target: ["production", "preview"],
    source: "variable API_URL del script (https en --real)",
  },
  {
    key: "REVALIDATE_SECRET",
    type: "sensitive",
    target: ["production", "preview"],
    source: "Tenant.revalidateSecretEnc, descifrado (lo genera el script)",
  },
  {
    key: "SITE_API_KEY",
    type: "sensitive",
    target: ["production", "preview"],
    source: "Tenant.siteApiKeyEnc, descifrado (lo genera el script)",
  },
  {
    key: "NEXT_PUBLIC_SITE_URL",
    type: "plain",
    target: ["production"],
    source: "https://<Tenant.domain> (el sitio la exige en produccion)",
  },
];
