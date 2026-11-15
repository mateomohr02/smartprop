import { z } from "zod";
import { CONTROL_CHARS } from "../common/text.schema.js";
import {
  ONBOARDING_STEPS,
  OnboardingRunStatusSchema,
  OnboardingStepSchema,
  OnboardingStepStatusSchema,
  type OnboardingRunStatus,
  type OnboardingStep,
} from "../enums/onboarding.enum.js";
import { apiSuccessSchema } from "../http/api-response.schema.js";
import { TENANT_SLUG_REGEX } from "../tenants/tenant-slug.schema.js";

/**
 * Script `onboard <slug>` (D1.5, D15 punto 6, L09, RT-18, FUN-12). Idempotente y re-ejecutable: guarda el
 * progreso POR PASO (`OnboardingRun.steps`) y al volver a correr retoma desde el último paso exitoso sin
 * duplicar proyecto de Vercel, usuarios ni secretos. Todo acá son funciones puras: las usan el script
 * (platform), la API del backoffice y el panel, y se prueban sin infraestructura.
 *
 * Lo que se guarda es técnico (⚪): ids de recursos externos y códigos de error. NUNCA secretos ni datos
 * personales (el email del dueño no se guarda en la corrida: viaja como argumento del comando, ver informe).
 */

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/** Un paso `running` sin novedades hace más de esto se considera abandonado (el proceso murió): se puede reintentar. */
export const ONBOARDING_STEP_STALE_MS = 15 * 60 * 1000;
export const ONBOARDING_MAX_ATTEMPTS_PER_STEP = 20;

/** Estado de un paso. Los invariantes por estado se validan abajo (`superRefine`). */
export const OnboardingStepProgressSchema = z
  .strictObject({
    status: OnboardingStepStatusSchema,
    /** Cuántas veces se intentó (se suma al pasar a `running`). */
    attempts: z.number().int().min(0).max(ONBOARDING_MAX_ATTEMPTS_PER_STEP),
    startedAt: UtcInstantSchema.nullable(),
    finishedAt: UtcInstantSchema.nullable(),
    /** Id del recurso externo creado (proyecto de Vercel, publicId de Cloudinary...). Sin secretos. */
    resourceId: z
      .string()
      .max(200)
      .regex(/^[A-Za-z0-9_.:/-]+$/, "El id del recurso tiene caracteres no permitidos")
      .nullable()
      .default(null),
    /** Código estable del fallo (`VERCEL_RATE_LIMITED`). */
    errorCode: z
      .string()
      .regex(/^[A-Z][A-Z0-9_]{1,59}$/, "El código de error no es válido")
      .nullable()
      .default(null),
    /** Mensaje ya filtrado (sin secretos ni datos personales). Solo texto plano de una línea corta. */
    errorMessage: z
      .string()
      .max(300, "El mensaje de error es demasiado largo")
      .refine(
        (v) => !CONTROL_CHARS.test(v),
        "El mensaje de error contiene caracteres no permitidos",
      )
      .nullable()
      .default(null),
  })
  .superRefine((p, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    const failedInfo = p.errorCode !== null || p.errorMessage !== null;
    switch (p.status) {
      case "pending":
        if (p.startedAt !== null || p.finishedAt !== null || failedInfo) {
          issue("status", "Un paso pendiente no puede tener fechas ni errores");
        }
        break;
      case "running":
        if (p.startedAt === null) issue("startedAt", "Un paso en curso debe tener fecha de inicio");
        if (p.finishedAt !== null || failedInfo) {
          issue("status", "Un paso en curso no puede estar terminado ni tener errores");
        }
        break;
      case "succeeded":
        if (p.finishedAt === null) issue("finishedAt", "Un paso exitoso debe tener fecha de fin");
        if (failedInfo) issue("status", "Un paso exitoso no puede tener errores");
        break;
      case "failed":
        if (p.finishedAt === null) issue("finishedAt", "Un paso fallido debe tener fecha de fin");
        if (p.errorCode === null) issue("errorCode", "Un paso fallido debe tener código de error");
        break;
    }
  });
export type OnboardingStepProgress = z.infer<typeof OnboardingStepProgressSchema>;

const PENDING: OnboardingStepProgress = {
  status: "pending",
  attempts: 0,
  startedAt: null,
  finishedAt: null,
  resourceId: null,
  errorCode: null,
  errorMessage: null,
};

/**
 * `OnboardingRun.steps`: progreso por paso. Parcial a propósito (*expand*, D4): una corrida guardada antes de
 * que existiera un paso nuevo no lo tiene y se lee como `pending`. Invariante de orden: ningún paso avanza
 * (`running`, `succeeded` o `failed`) si un paso anterior no terminó bien.
 */
export const OnboardingStepsSchema = z
  .partialRecord(OnboardingStepSchema, OnboardingStepProgressSchema)
  .superRefine((steps, ctx) => {
    let blocked: OnboardingStep | null = null;
    for (const step of ONBOARDING_STEPS) {
      const status = (steps[step] ?? PENDING).status;
      if (blocked !== null && status !== "pending") {
        ctx.addIssue({
          code: "custom",
          path: [step],
          message: `El paso «${step}» no puede avanzar antes de que termine «${blocked}»`,
        });
      }
      if (blocked === null && status !== "succeeded") blocked = step;
    }
  });
export type OnboardingSteps = z.infer<typeof OnboardingStepsSchema>;

/** Corrida nueva: todos los pasos pendientes. */
export function initialOnboardingSteps(): Record<OnboardingStep, OnboardingStepProgress> {
  return Object.fromEntries(ONBOARDING_STEPS.map((s) => [s, { ...PENDING }])) as Record<
    OnboardingStep,
    OnboardingStepProgress
  >;
}

export function onboardingStepProgress(
  steps: OnboardingSteps,
  step: OnboardingStep,
): OnboardingStepProgress {
  return steps[step] ?? PENDING;
}

/**
 * Clave de idempotencia de un paso: estable entre reintentos, única por tenant y paso. La usan los recursos
 * externos que admiten una clave (Vercel, el proveedor de email) y el `OutboxJob` del paso `invite_owner`.
 */
export function onboardStepIdempotencyKey(tenantId: string, step: OnboardingStep): string {
  return `onboard:${tenantId.toLowerCase()}:${step}`;
}

const STEP_KEY = new RegExp(
  `^onboard:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(${ONBOARDING_STEPS.join("|")})$`,
);

/** Inversa de `onboardStepIdempotencyKey`; `null` si la clave no es de un paso de onboarding. */
export function parseOnboardStepIdempotencyKey(
  key: string,
): { tenantId: string; step: OnboardingStep } | null {
  const m = STEP_KEY.exec(key);
  return m ? { tenantId: m[1]!, step: m[2] as OnboardingStep } : null;
}

/**
 * Comando que el backoffice muestra al dar de alta (prototipo B1: "Alta (genera comando onboard)"). El slug
 * se valida con la regla de `Tenant.slug` Y no puede empezar con `-` (no se confunde con una opción del CLI).
 */
export function buildOnboardCommand(slug: string): string {
  if (!TENANT_SLUG_REGEX.test(slug) || slug.startsWith("-")) {
    throw new Error("El identificador no es válido para el comando onboard");
  }
  return `pnpm onboard ${slug}`;
}

/* ---------------------------------------------------------------------------------------------------------
 * Resumen y transiciones (puras).
 * ------------------------------------------------------------------------------------------------------- */

export interface OnboardingSummary {
  status: OnboardingRunStatus;
  succeeded: number;
  total: number;
  /** Primer paso que todavía no terminó bien (`null` si la corrida terminó). */
  nextStep: OnboardingStep | null;
  failedStep: OnboardingStep | null;
  runningStep: OnboardingStep | null;
}

/**
 * Estado de la corrida deducido de sus pasos: `succeeded` (todos), `failed` (alguno), `running` (alguno en
 * curso o a mitad de camino), `pending` (ninguno empezó).
 */
export function summarizeOnboarding(steps: OnboardingSteps): OnboardingSummary {
  let succeeded = 0;
  let nextStep: OnboardingStep | null = null;
  let failedStep: OnboardingStep | null = null;
  let runningStep: OnboardingStep | null = null;
  for (const step of ONBOARDING_STEPS) {
    const { status } = onboardingStepProgress(steps, step);
    if (status === "succeeded") succeeded += 1;
    else if (nextStep === null) nextStep = step;
    if (status === "failed" && failedStep === null) failedStep = step;
    if (status === "running" && runningStep === null) runningStep = step;
  }
  const total = ONBOARDING_STEPS.length;
  const status: OnboardingRunStatus =
    succeeded === total
      ? "succeeded"
      : failedStep !== null
        ? "failed"
        : runningStep !== null || succeeded > 0
          ? "running"
          : "pending";
  return { status, succeeded, total, nextStep, failedStep, runningStep };
}

export type OnboardingStepChange =
  | { ok: true; steps: Record<OnboardingStep, OnboardingStepProgress>; skipped: boolean }
  | { ok: false; reason: "previous_step_pending" | "already_running" | "not_running" };

function completeSteps(steps: OnboardingSteps): Record<OnboardingStep, OnboardingStepProgress> {
  return Object.fromEntries(
    ONBOARDING_STEPS.map((s) => [s, { ...onboardingStepProgress(steps, s) }]),
  ) as Record<OnboardingStep, OnboardingStepProgress>;
}

/** `true` si un paso `running` quedó abandonado (el proceso murió sin cerrarlo). */
export function isStaleRunningStep(progress: OnboardingStepProgress, now: Date): boolean {
  return (
    progress.status === "running" &&
    progress.startedAt !== null &&
    now.getTime() - new Date(progress.startedAt).getTime() >= ONBOARDING_STEP_STALE_MS
  );
}

/**
 * Empieza un paso. Idempotencia de la re-ejecución (FUN-12): un paso ya `succeeded` NO se vuelve a correr
 * (`skipped: true`, los pasos quedan igual). Un paso `pending` o `failed` empieza si todos los anteriores
 * terminaron bien; uno `running` solo se retoma si quedó abandonado (`isStaleRunningStep`).
 */
export function startOnboardingStep(
  steps: OnboardingSteps,
  step: OnboardingStep,
  now: Date,
): OnboardingStepChange {
  const next = completeSteps(steps);
  const current = next[step];
  if (current.status === "succeeded") return { ok: true, steps: next, skipped: true };
  if (current.status === "running" && !isStaleRunningStep(current, now)) {
    return { ok: false, reason: "already_running" };
  }
  for (const previous of ONBOARDING_STEPS) {
    if (previous === step) break;
    if (next[previous].status !== "succeeded")
      return { ok: false, reason: "previous_step_pending" };
  }
  next[step] = {
    status: "running",
    attempts: Math.min(current.attempts + 1, ONBOARDING_MAX_ATTEMPTS_PER_STEP),
    startedAt: now.toISOString(),
    finishedAt: null,
    resourceId: current.resourceId,
    errorCode: null,
    errorMessage: null,
  };
  return { ok: true, steps: next, skipped: false };
}

/** Cierra un paso `running` como exitoso, con el id del recurso externo si creó uno. */
export function succeedOnboardingStep(
  steps: OnboardingSteps,
  step: OnboardingStep,
  now: Date,
  resourceId: string | null = null,
): OnboardingStepChange {
  const next = completeSteps(steps);
  const current = next[step];
  if (current.status !== "running") return { ok: false, reason: "not_running" };
  next[step] = {
    ...current,
    status: "succeeded",
    finishedAt: now.toISOString(),
    resourceId: resourceId ?? current.resourceId,
    errorCode: null,
    errorMessage: null,
  };
  return { ok: true, steps: next, skipped: false };
}

/** Cierra un paso `running` como fallido. El mensaje debe venir ya filtrado. */
export function failOnboardingStep(
  steps: OnboardingSteps,
  step: OnboardingStep,
  now: Date,
  error: { code: string; message?: string | null },
): OnboardingStepChange {
  const next = completeSteps(steps);
  const current = next[step];
  if (current.status !== "running") return { ok: false, reason: "not_running" };
  next[step] = {
    ...current,
    status: "failed",
    finishedAt: now.toISOString(),
    errorCode: error.code,
    errorMessage: error.message ?? null,
  };
  return { ok: true, steps: next, skipped: false };
}

/**
 * Prepara el reintento: los pasos `failed` (y los `running` abandonados) vuelven a `pending` conservando el
 * contador de intentos y el `resourceId` ya creado (para no duplicar el recurso). Los exitosos no se tocan:
 * "retoma desde el último paso OK".
 */
export function retryOnboardingSteps(
  steps: OnboardingSteps,
  now: Date,
): Record<OnboardingStep, OnboardingStepProgress> {
  const next = completeSteps(steps);
  for (const step of ONBOARDING_STEPS) {
    const p = next[step];
    if (p.status === "failed" || isStaleRunningStep(p, now)) {
      next[step] = { ...PENDING, attempts: p.attempts, resourceId: p.resourceId };
    }
  }
  return next;
}

/* ---------------------------------------------------------------------------------------------------------
 * DTOs.
 * ------------------------------------------------------------------------------------------------------- */

/** `OnboardingRun` hacia el backoffice. El tenant va en la ruta; sin secretos ni datos personales. */
export const OnboardingRunDtoSchema = z.object({
  id: z.uuid(),
  tenantId: z.uuid(),
  status: OnboardingRunStatusSchema,
  steps: OnboardingStepsSchema,
  /** Cuántas veces se lanzó el script para este tenant. */
  runs: z.number().int().min(1),
  startedAt: UtcInstantSchema,
  finishedAt: UtcInstantSchema.nullable(),
  updatedAt: UtcInstantSchema,
});
export type OnboardingRunDto = z.infer<typeof OnboardingRunDtoSchema>;
export const OnboardingRunResponseSchema = apiSuccessSchema(OnboardingRunDtoSchema);
export type OnboardingRunResponse = z.infer<typeof OnboardingRunResponseSchema>;

/**
 * `GET /admin/tenants/:id/onboarding`: la corrida del tenant, o 200 con `data: null` si todavía no se corrió
 * `onboard` (no es un 404: el tenant existe). Expand: `OnboardingRunResponseSchema` no cambia.
 */
export const OnboardingRunNullableResponseSchema = apiSuccessSchema(
  OnboardingRunDtoSchema.nullable(),
);
export type OnboardingRunNullableResponse = z.infer<typeof OnboardingRunNullableResponseSchema>;

/** Resumen corto (B1 "Ver onboarding", B2). */
export const OnboardingSummaryDtoSchema = z.object({
  status: OnboardingRunStatusSchema,
  succeeded: z.number().int().min(0),
  total: z.number().int().min(1),
  nextStep: OnboardingStepSchema.nullable(),
  failedStep: OnboardingStepSchema.nullable(),
});
export type OnboardingSummaryDto = z.infer<typeof OnboardingSummaryDtoSchema>;

export function toOnboardingSummaryDto(steps: OnboardingSteps): OnboardingSummaryDto {
  const s = summarizeOnboarding(steps);
  return {
    status: s.status,
    succeeded: s.succeeded,
    total: s.total,
    nextStep: s.nextStep,
    failedStep: s.failedStep,
  };
}

/**
 * Resultado de una corrida para quien la lanzó (el script o el backoffice): qué terminó, qué falló y si se
 * puede reintentar. `retryable` es `true` mientras no haya terminado (re-ejecutar retoma desde el último OK).
 */
export const OnboardingResultDtoSchema = z.object({
  runId: z.uuid(),
  status: OnboardingRunStatusSchema,
  succeeded: z.number().int().min(0),
  total: z.number().int().min(1),
  failedStep: OnboardingStepSchema.nullable(),
  nextStep: OnboardingStepSchema.nullable(),
  error: z.object({ code: z.string(), message: z.string().nullable() }).nullable(),
  retryable: z.boolean(),
});
export type OnboardingResultDto = z.infer<typeof OnboardingResultDtoSchema>;

export function toOnboardingResult(runId: string, steps: OnboardingSteps): OnboardingResultDto {
  const s = summarizeOnboarding(steps);
  const failed = s.failedStep ? onboardingStepProgress(steps, s.failedStep) : null;
  return {
    runId,
    status: s.status,
    succeeded: s.succeeded,
    total: s.total,
    failedStep: s.failedStep,
    nextStep: s.nextStep,
    error:
      failed && failed.errorCode !== null
        ? { code: failed.errorCode, message: failed.errorMessage }
        : null,
    retryable: s.status !== "succeeded",
  };
}

/** `POST /admin/tenants/:id/onboarding/retry`: sin parámetros (retoma desde el último paso OK). Estricto. */
export const RetryOnboardingRequestSchema = z.strictObject({});
export type RetryOnboardingRequest = z.infer<typeof RetryOnboardingRequestSchema>;
