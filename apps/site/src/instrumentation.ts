import { visitorEnvWarnings } from "@/config/env";
import { assertMetricsBeaconConfig, metricsBeaconMode } from "@/config/metrics-beacon";

/** Se ejecuta una vez al arrancar el servidor de Next: avisos de configuracion (nunca con valores secretos). */
export function register(): void {
  // Falla al arrancar si `SITE_METRICS_BEACON` convive con `VERCEL_ENV` (solo es para entornos locales).
  assertMetricsBeaconConfig(process.env);
  if (metricsBeaconMode(process.env) === "local") {
    console.warn(
      "[site] metricas locales activas (SITE_METRICS_BEACON=local): no usar con trafico real; todas las visitas y consultas comparten la IP 127.0.0.1",
    );
  }
  for (const warning of visitorEnvWarnings(process.env)) console.warn(`[site] ${warning}`);
}
