import { z } from "zod";
import { paginationShape } from "../common/pagination.schema.js";
import {
  DeploymentStatusSchema,
  ReleaseBranchSchema,
  ReleaseGateSchema,
  type DeploymentStatus,
  type ReleaseBranch,
  type ReleaseGate,
} from "../enums/deployment.enum.js";
import type { ErrorCode } from "../enums/error-code.enum.js";
import { apiSuccessSchema } from "../http/api-response.schema.js";
import { paginatedSchema } from "../inventory/paginated.dto.js";
import { TenantSlugSchema } from "../tenants/tenant-slug.schema.js";
import { SmokeResultSchema } from "./smoke.js";

/**
 * `Deployment` y liberación de la plantilla (D4 "Liberación — MVP (dos ramas)", L10, UC-16). SOLO lo que el
 * diseño define para el MVP-A: los pilotos siguen `main`, el resto `release`; verificación en pilotos, luego
 * `git push origin main:release`; rollback con el instant rollback de Vercel. NO existe la liberación por
 * tandas con GitHub Actions (evolución de D4, fuera del MVP-A): `wave` solo distingue 0 = piloto (canary) de
 * 1 = resto.
 */

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/** Commit liberado: `Deployment.version` y valor del header `x-smartprop-version`. */
export const GitCommitSchema = z
  .string("La versión es obligatoria")
  .regex(
    /^[0-9a-f]{7,40}$/,
    "La versión debe ser un commit (7 a 40 caracteres hexadecimales en minúsculas)",
  );
export type GitCommit = z.infer<typeof GitCommitSchema>;

/** `Tenant.wave` en el MVP-A: 0 = piloto (canary, sigue `main`), 1 = resto (sigue `release`). */
export const MVP_WAVES = [0, 1] as const;
export const WaveSchema = z
  .number("La tanda debe ser un número")
  .int("La tanda debe ser un entero")
  .refine(
    (w) => (MVP_WAVES as readonly number[]).includes(w),
    "La tanda debe ser 0 (piloto) o 1 (resto)",
  );
export type Wave = z.infer<typeof WaveSchema>;

export function releaseBranchForWave(wave: number): ReleaseBranch {
  return wave === 0 ? "main" : "release";
}

/** Un sitio es canary (se libera primero y gatea al resto) si es de la tanda 0. */
export function isCanaryWave(wave: number): boolean {
  return wave === 0;
}

/* ---------------------------------------------------------------------------------------------------------
 * Estados del despliegue.
 * ------------------------------------------------------------------------------------------------------- */

export const DEPLOYMENT_TRANSITIONS: Readonly<
  Record<DeploymentStatus, readonly DeploymentStatus[]>
> = {
  pending: ["deploying", "failed"],
  deploying: ["verifying", "failed"],
  verifying: ["succeeded", "failed"],
  succeeded: ["rolled_back"],
  failed: ["rolled_back"],
  rolled_back: [],
};

export type DeploymentTransitionCheck =
  | { ok: true; next: DeploymentStatus }
  | { ok: false; code: Extract<ErrorCode, "INVALID_TRANSITION"> };

export function checkDeploymentTransition(
  from: DeploymentStatus,
  to: DeploymentStatus,
): DeploymentTransitionCheck {
  return DEPLOYMENT_TRANSITIONS[from].includes(to)
    ? { ok: true, next: to }
    : { ok: false, code: "INVALID_TRANSITION" };
}

const FINAL_STATUSES: readonly DeploymentStatus[] = ["succeeded", "failed", "rolled_back"];

/* ---------------------------------------------------------------------------------------------------------
 * DTOs.
 * ------------------------------------------------------------------------------------------------------- */

/**
 * `Deployment (tenantId, version, wave, status, startedAt, finishedAt)` (D4) hacia el backoffice. Sin tokens
 * de Vercel ni URLs de build. Invariantes: la rama sigue a la tanda; un despliegue terminado tiene
 * `finishedAt`; el smoke test adjunto es el perfil `release`.
 */
export const DeploymentDtoSchema = z
  .object({
    id: z.uuid(),
    tenantId: z.uuid(),
    tenantSlug: TenantSlugSchema,
    version: GitCommitSchema,
    branch: ReleaseBranchSchema,
    wave: WaveSchema,
    status: DeploymentStatusSchema,
    startedAt: UtcInstantSchema,
    finishedAt: UtcInstantSchema.nullable(),
    smoke: SmokeResultSchema.nullable(),
    /** Commit al que se volvió si el estado es `rolled_back` (si había uno anterior). */
    rolledBackTo: GitCommitSchema.nullable(),
  })
  .superRefine((d, ctx) => {
    if (d.branch !== releaseBranchForWave(d.wave)) {
      ctx.addIssue({
        code: "custom",
        path: ["branch"],
        message: "La rama no corresponde a la tanda",
      });
    }
    const final = FINAL_STATUSES.includes(d.status);
    if (final !== (d.finishedAt !== null)) {
      ctx.addIssue({
        code: "custom",
        path: ["finishedAt"],
        message: final
          ? "Un despliegue terminado debe tener fecha de fin"
          : "Un despliegue en curso no puede tener fecha de fin",
      });
    }
    if (d.smoke !== null && d.smoke.profile !== "release") {
      ctx.addIssue({
        code: "custom",
        path: ["smoke", "profile"],
        message: "El smoke test de un despliegue debe ser el de liberación",
      });
    }
    if (d.rolledBackTo !== null && d.status !== "rolled_back") {
      ctx.addIssue({
        code: "custom",
        path: ["rolledBackTo"],
        message: "Solo un despliegue revertido indica la versión a la que volvió",
      });
    }
  });
export type DeploymentDto = z.infer<typeof DeploymentDtoSchema>;

/** `GET /admin/deployments?version&status&branch&tenantId&page&pageSize&order`. */
export const DeploymentListQuerySchema = z.object({
  version: GitCommitSchema.optional(),
  status: DeploymentStatusSchema.optional(),
  branch: ReleaseBranchSchema.optional(),
  tenantId: z.uuid("El identificador de la inmobiliaria no es válido").optional(),
  page: paginationShape.page,
  pageSize: paginationShape.pageSize,
  order: paginationShape.order,
});
export type DeploymentListQuery = z.infer<typeof DeploymentListQuerySchema>;
export const DeploymentListDtoSchema = paginatedSchema(DeploymentDtoSchema);
export type DeploymentListDto = z.infer<typeof DeploymentListDtoSchema>;
export const DeploymentListResponseSchema = apiSuccessSchema(DeploymentListDtoSchema);
export type DeploymentListResponse = z.infer<typeof DeploymentListResponseSchema>;

/**
 * Registrar un despliegue (lo hace el script de liberación de platform; el tenant va en la ruta
 * `/admin/tenants/:id/deployments`). Estricto: nace `pending`; la rama y la tanda salen del tenant.
 */
export const RecordDeploymentSchema = z.strictObject({ version: GitCommitSchema });
export type RecordDeployment = z.infer<typeof RecordDeploymentSchema>;

/**
 * Avance del despliegue (`PATCH /admin/deployments/:id`). La API valida la arista con
 * `checkDeploymentTransition`. El smoke test solo acompaña a `succeeded` o `failed` (y debe ser el de
 * liberación); `rolledBackTo` solo a `rolled_back`.
 */
export const UpdateDeploymentSchema = z
  .strictObject({
    status: DeploymentStatusSchema,
    smoke: SmokeResultSchema.nullable().default(null),
    rolledBackTo: GitCommitSchema.nullable().default(null),
  })
  .superRefine((u, ctx) => {
    if (u.smoke !== null) {
      if (u.status !== "succeeded" && u.status !== "failed") {
        ctx.addIssue({
          code: "custom",
          path: ["smoke"],
          message: "El smoke test solo acompaña a un despliegue terminado",
        });
      }
      if (u.smoke.profile !== "release") {
        ctx.addIssue({
          code: "custom",
          path: ["smoke", "profile"],
          message: "El smoke test de un despliegue debe ser el de liberación",
        });
      }
      if (u.status === "succeeded" && !u.smoke.passed) {
        ctx.addIssue({
          code: "custom",
          path: ["status"],
          message: "Un despliegue con el smoke test en rojo no puede quedar exitoso",
        });
      }
    }
    if (u.rolledBackTo !== null && u.status !== "rolled_back") {
      ctx.addIssue({
        code: "custom",
        path: ["rolledBackTo"],
        message: "Solo un despliegue revertido indica la versión a la que volvió",
      });
    }
  });
export type UpdateDeployment = z.infer<typeof UpdateDeploymentSchema>;

/** `GET /admin/deploy-targets` (arquitectura): destinos de despliegue de cada tenant. Sin secretos. */
export const DeployTargetDtoSchema = z.object({
  tenantId: z.uuid(),
  vercelProjectId: z.string().min(1).max(200),
  siteUrl: z.url({ protocol: /^https$/, message: "La dirección del sitio debe ser https" }),
  wave: WaveSchema,
  branch: ReleaseBranchSchema,
});
export type DeployTargetDto = z.infer<typeof DeployTargetDtoSchema>;
export const DeployTargetsResponseSchema = apiSuccessSchema(z.array(DeployTargetDtoSchema));
export type DeployTargetsResponse = z.infer<typeof DeployTargetsResponseSchema>;

/* ---------------------------------------------------------------------------------------------------------
 * Liberación (L10): pilotos primero, luego el resto.
 * ------------------------------------------------------------------------------------------------------- */

type ReleaseDeployment = Pick<DeploymentDto, "tenantId" | "wave" | "status">;

export interface ReleaseCounts {
  total: number;
  succeeded: number;
  failed: number;
  inProgress: number;
  rolledBack: number;
}

function countOf(list: readonly ReleaseDeployment[]): ReleaseCounts {
  return {
    total: list.length,
    succeeded: list.filter((d) => d.status === "succeeded").length,
    failed: list.filter((d) => d.status === "failed").length,
    inProgress: list.filter((d) => ["pending", "deploying", "verifying"].includes(d.status)).length,
    rolledBack: list.filter((d) => d.status === "rolled_back").length,
  };
}

/**
 * Estado de una liberación a partir de los despliegues de UNA versión (L10). Pilotos = tanda 0. Un piloto
 * `failed` o `rolled_back` frena la liberación; con todos los pilotos en verde está lista para promover; con
 * despliegues de la tanda 1 está en curso, completa o fallida. Sin pilotos registrados, `pilots_pending`.
 * Un resto parcialmente `rolled_back` cuenta como fallido (hubo que revertir).
 */
export function computeReleaseGate(deployments: readonly ReleaseDeployment[]): ReleaseGate {
  const pilots = countOf(deployments.filter((d) => isCanaryWave(d.wave)));
  const rest = countOf(deployments.filter((d) => !isCanaryWave(d.wave)));
  if (pilots.failed > 0 || pilots.rolledBack > 0) return "pilots_failed";
  if (pilots.total === 0 || pilots.succeeded < pilots.total) return "pilots_pending";
  if (rest.total === 0) return "ready_to_promote";
  if (rest.failed > 0 || rest.rolledBack > 0) return "rest_failed";
  return rest.succeeded === rest.total ? "promoted" : "promoting";
}

/** ¿Se puede hacer `git push origin main:release`? Solo con todos los pilotos en verde (L10). */
export function canPromoteRelease(deployments: readonly ReleaseDeployment[]): boolean {
  return computeReleaseGate(deployments) === "ready_to_promote";
}

/**
 * A qué tenants hay que hacerles instant rollback (L10): si fallan los pilotos, todos los pilotos de la
 * versión que todavía no se revirtieron; si falla el resto, solo los sitios que fallaron. Salida estable.
 */
export function releaseRollbackTargets(deployments: readonly ReleaseDeployment[]): string[] {
  const gate = computeReleaseGate(deployments);
  const targets =
    gate === "pilots_failed"
      ? deployments.filter(
          (d) => isCanaryWave(d.wave) && d.status !== "rolled_back" && d.status !== "pending",
        )
      : gate === "rest_failed"
        ? deployments.filter((d) => !isCanaryWave(d.wave) && d.status === "failed")
        : [];
  return [...new Set(targets.map((d) => d.tenantId))].sort();
}

/** `GET /admin/releases/:version`: resumen de una liberación. */
export const ReleaseDtoSchema = z.object({
  version: GitCommitSchema,
  gate: ReleaseGateSchema,
  canPromote: z.boolean(),
  pilots: z.object({
    total: z.number().int().min(0),
    succeeded: z.number().int().min(0),
    failed: z.number().int().min(0),
    inProgress: z.number().int().min(0),
    rolledBack: z.number().int().min(0),
  }),
  rest: z.object({
    total: z.number().int().min(0),
    succeeded: z.number().int().min(0),
    failed: z.number().int().min(0),
    inProgress: z.number().int().min(0),
    rolledBack: z.number().int().min(0),
  }),
});
export type ReleaseDto = z.infer<typeof ReleaseDtoSchema>;

export function toReleaseDto(
  version: string,
  deployments: readonly ReleaseDeployment[],
): ReleaseDto {
  return {
    version,
    gate: computeReleaseGate(deployments),
    canPromote: canPromoteRelease(deployments),
    pilots: countOf(deployments.filter((d) => isCanaryWave(d.wave))),
    rest: countOf(deployments.filter((d) => !isCanaryWave(d.wave))),
  };
}
export const ReleaseResponseSchema = apiSuccessSchema(ReleaseDtoSchema);
export type ReleaseResponse = z.infer<typeof ReleaseResponseSchema>;
