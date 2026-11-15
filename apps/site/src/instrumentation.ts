import { visitorEnvWarnings } from "@/config/env";

/** Se ejecuta una vez al arrancar el servidor de Next: avisos de configuracion (nunca con valores secretos). */
export function register(): void {
  for (const warning of visitorEnvWarnings(process.env)) console.warn(`[site] ${warning}`);
}
