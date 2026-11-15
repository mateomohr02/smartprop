import { z } from "zod";

/** Nivel de salud técnica de un tenant en el backoffice (B2). */
export const HEALTH_LEVELS = ["ok", "warning", "critical"] as const;
export const HealthLevelSchema = z.enum(HEALTH_LEVELS, "El nivel de salud no es válido");
export type HealthLevel = z.infer<typeof HealthLevelSchema>;

/**
 * Señales que componen la salud de un tenant (B2). Solo cuentan cosas que el superadmin puede leer (D20:
 * `ErrorLog`, `OutboxJob`, `Deployment`, `OnboardingRun`, `Tenant`); nunca contenido de leads ni contactos.
 *  - `open_errors`: errores abiertos del tenant en `ErrorLog`.
 *  - `failed_jobs`: jobs del outbox que agotaron sus reintentos.
 *  - `deployment_failed`: el último despliegue falló.
 *  - `onboarding_failed`: un paso de `onboard` falló.
 *  - `email_unverified`: tenant activo sin dominio de email verificado (los avisos salen del respaldo).
 */
export const HEALTH_SIGNALS = [
  "open_errors",
  "failed_jobs",
  "deployment_failed",
  "onboarding_failed",
  "email_unverified",
] as const;
export const HealthSignalSchema = z.enum(HEALTH_SIGNALS, "La señal de salud no es válida");
export type HealthSignal = z.infer<typeof HealthSignalSchema>;
