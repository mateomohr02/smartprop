import { z } from "zod";

/**
 * Estado de un `Deployment` (D4, L10): un despliegue de la plantilla en el proyecto de Vercel de UN tenant.
 *  - `pending`: registrado, todavía no empezó.
 *  - `deploying`: Vercel está construyendo / publicando.
 *  - `verifying`: desplegado; corre el smoke test (home, propiedad, sitemap, robots, versión).
 *  - `succeeded`: smoke test verde, la versión está viva.
 *  - `failed`: falló el despliegue o el smoke test.
 *  - `rolled_back`: se volvió a la versión anterior con el instant rollback de Vercel (estado final).
 */
export const DEPLOYMENT_STATUSES = [
  "pending",
  "deploying",
  "verifying",
  "succeeded",
  "failed",
  "rolled_back",
] as const;
export const DeploymentStatusSchema = z.enum(
  DEPLOYMENT_STATUSES,
  "El estado del despliegue no es válido",
);
export type DeploymentStatus = z.infer<typeof DeploymentStatusSchema>;

/**
 * Rama de producción de la que sigue un proyecto de Vercel (D4, liberación MVP de dos ramas): los pilotos
 * siguen `main` y el resto `release`. Una liberación = merge a `main` -> verificación en pilotos ->
 * fast-forward de `release`.
 */
export const RELEASE_BRANCHES = ["main", "release"] as const;
export const ReleaseBranchSchema = z.enum(RELEASE_BRANCHES, "La rama de liberación no es válida");
export type ReleaseBranch = z.infer<typeof ReleaseBranchSchema>;

/**
 * Estado de una liberación (una versión de la plantilla), deducido de los `Deployment` de esa versión (L10):
 *  - `pilots_pending`: los pilotos (rama `main`, canary) todavía no terminaron.
 *  - `pilots_failed`: algún piloto falló: no se promueve y se hace rollback de los pilotos.
 *  - `ready_to_promote`: todos los pilotos en verde; falta el fast-forward a `release`.
 *  - `promoting`: se promovió a `release` y los demás sitios se están desplegando.
 *  - `promoted`: todos los sitios de `release` en verde: liberación completa.
 *  - `rest_failed`: falló algún sitio de `release`: instant rollback de los que fallaron.
 */
export const RELEASE_GATES = [
  "pilots_pending",
  "pilots_failed",
  "ready_to_promote",
  "promoting",
  "promoted",
  "rest_failed",
] as const;
export const ReleaseGateSchema = z.enum(RELEASE_GATES, "El estado de la liberación no es válido");
export type ReleaseGate = z.infer<typeof ReleaseGateSchema>;
