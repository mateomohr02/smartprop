import { z } from "zod";
import type { DeploymentStatus } from "../enums/deployment.enum.js";
import { DeploymentStatusSchema } from "../enums/deployment.enum.js";
import type { EmailDomainStatus } from "../enums/email-domain-status.enum.js";
import {
  HealthLevelSchema,
  HealthSignalSchema,
  type HealthLevel,
  type HealthSignal,
} from "../enums/health-level.enum.js";
import type { TenantStatus } from "../enums/tenant-status.enum.js";

/**
 * Salud de un tenant en B2. Solo CONTADORES y estados: nunca el texto de un error (puede arrastrar datos de
 * una consulta) ni nada de leads o contactos (D20). Los umbrales son una propuesta (ver informe de M9-01):
 * `critical` = despliegue o onboarding fallidos; `warning` = errores abiertos, jobs agotados o dominio de
 * email sin verificar en un tenant activo.
 */
export const TenantHealthDtoSchema = z.object({
  level: HealthLevelSchema,
  signals: z.array(HealthSignalSchema),
  openErrors: z.number().int().min(0),
  failedJobs: z.number().int().min(0),
  lastDeploymentStatus: DeploymentStatusSchema.nullable(),
});
export type TenantHealthDto = z.infer<typeof TenantHealthDtoSchema>;

const CRITICAL: readonly HealthSignal[] = ["deployment_failed", "onboarding_failed"];

export interface TenantHealthInput {
  tenantStatus: TenantStatus;
  openErrors: number;
  failedJobs: number;
  lastDeploymentStatus: DeploymentStatus | null;
  onboardingFailed: boolean;
  emailDomainStatus: EmailDomainStatus;
}

/** Calcula la salud. Función pura; las señales salen en un orden estable. */
export function computeTenantHealth(input: TenantHealthInput): TenantHealthDto {
  const signals: HealthSignal[] = [];
  if (input.openErrors > 0) signals.push("open_errors");
  if (input.failedJobs > 0) signals.push("failed_jobs");
  if (input.lastDeploymentStatus === "failed") signals.push("deployment_failed");
  if (input.onboardingFailed) signals.push("onboarding_failed");
  if (input.tenantStatus === "active" && input.emailDomainStatus !== "verified") {
    signals.push("email_unverified");
  }
  const level: HealthLevel = signals.some((s) => CRITICAL.includes(s))
    ? "critical"
    : signals.length > 0
      ? "warning"
      : "ok";
  return {
    level,
    signals,
    openErrors: input.openErrors,
    failedJobs: input.failedJobs,
    lastDeploymentStatus: input.lastDeploymentStatus,
  };
}
