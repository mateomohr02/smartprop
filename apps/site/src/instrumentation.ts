import { visitorEnvWarnings } from "@/config/env";
import { assertMetricsBeaconConfig } from "@/config/metrics-beacon";

/** Se ejecuta una vez al arrancar el servidor de Next: avisos de configuracion (nunca con valores secretos). */
export function register(): void {
  // Falla al arrancar si `SITE_METRICS_BEACON` convive con `VERCEL_ENV` (solo es para entornos locales).
  assertMetricsBeaconConfig(process.env);
  for (const warning of visitorEnvWarnings(process.env)) console.warn(`[site] ${warning}`);
}
