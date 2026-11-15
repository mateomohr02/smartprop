import {
  ONBOARDING_STEPS,
  OnboardingStepsSchema,
  failOnboardingStep,
  onboardingStepProgress,
  startOnboardingStep,
  succeedOnboardingStep,
  summarizeOnboarding,
  toOnboardingResult,
  type OnboardingResultDto,
  type OnboardingStep,
  type OnboardingSteps,
} from "@smartprop/shared";
import { assertNewSlug, type OnboardInput } from "./args.js";
import { StepError, UsageError, safeMessage, toStepFailure } from "./errors.js";
import {
  STEP_DESCRIPTIONS,
  createStepHandlers,
  listAssets,
  readSiteConfigFile,
  type OnboardDeps,
  type StepHandler,
  type StepOutcome,
} from "./steps.js";
import { existsSync, statSync } from "node:fs";

export const EXIT = {
  ok: 0,
  stepFailed: 1,
  usage: 2,
  alreadyRunning: 3,
  notProvisioning: 4,
} as const;
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

export interface OnboardReport {
  exitCode: ExitCode;
  tenantId: string | null;
  runId: string | null;
  result: OnboardingResultDto | null;
}

const RESOURCE_ID = /^[A-Za-z0-9_.:/-]+$/;

/** Bajo el candado nadie mas corre: un paso `running` quedo de un proceso que murio y se puede reintentar. */
export function abandonRunning(steps: OnboardingSteps): OnboardingSteps {
  const next: OnboardingSteps = { ...steps };
  for (const step of ONBOARDING_STEPS) {
    const p = onboardingStepProgress(steps, step);
    if (p.status === "running") {
      next[step] = {
        status: "pending",
        attempts: p.attempts,
        startedAt: null,
        finishedAt: null,
        resourceId: p.resourceId,
        errorCode: null,
        errorMessage: null,
      };
    }
  }
  return next;
}

function pendingSteps(steps: OnboardingSteps | null): OnboardingStep[] {
  return ONBOARDING_STEPS.filter(
    (s) => steps === null || onboardingStepProgress(steps, s).status !== "succeeded",
  );
}

/**
 * Valida TODO lo que se necesita para los pasos que faltan ANTES de ejecutar ninguno: un argumento que
 * falta no debe dejar la corrida a medias ni gastar un intento (exit 2).
 */
async function precheck(
  deps: OnboardDeps,
  input: OnboardInput,
  tenantId: string | null,
  steps: OnboardingSteps | null,
): Promise<void> {
  const pending = pendingSteps(steps);
  if (tenantId === null) {
    assertNewSlug(input.slug);
    if (input.timezone === null || input.domain === null) {
      throw new UsageError("El tenant todavia no existe: pase --timezone y --domain");
    }
  }
  if (pending.includes("create_site")) {
    if (input.siteConfigPath !== null) {
      try {
        readSiteConfigFile(input.siteConfigPath);
      } catch (error) {
        throw new UsageError(
          error instanceof StepError ? error.message : "configuracion del sitio invalida",
        );
      }
    } else if (tenantId === null || (await deps.store.readSiteDraft(tenantId)) === null) {
      throw new UsageError(
        "El tenant no tiene configuracion del sitio: pase --site-config <archivo>",
      );
    }
  }
  if (pending.includes("upload_assets") && input.assetsDir !== null) {
    if (!existsSync(input.assetsDir) || !statSync(input.assetsDir).isDirectory()) {
      throw new UsageError("--assets no es una carpeta");
    }
    try {
      listAssets(input.assetsDir);
    } catch (error) {
      throw new UsageError(error instanceof StepError ? error.message : "imagenes invalidas");
    }
  }
  if (pending.includes("invite_owner") && input.owner === null) {
    throw new UsageError("Faltan --owner-email y --owner-name (el dueño todavia no fue invitado)");
  }
  if (
    (pending.includes("generate_secrets") || pending.includes("set_env_vars")) &&
    deps.cipher === null
  ) {
    throw new UsageError("Falta DATA_ENCRYPTION_KEY (clave de cifrado de los secretos del tenant)");
  }
}

function describe(step: OnboardingStep): string {
  return `${step.padEnd(22)} ${STEP_DESCRIPTIONS[step]}`;
}

/**
 * `onboard <slug>` (D1.5, D15 punto 6, L09). Maquina de pasos sobre las funciones puras de `@smartprop/shared`:
 * cada transicion se guarda ANTES de seguir, un paso exitoso no se repite, un fallo corta la corrida con un
 * codigo estable y volver a ejecutar retoma desde ese paso.
 */
export async function runOnboarding(
  deps: OnboardDeps,
  input: OnboardInput,
  log: (line: string) => void,
  handlers: Record<OnboardingStep, StepHandler> = createStepHandlers(),
): Promise<OnboardReport> {
  const { store } = deps;
  try {
    const existing = await store.findTenant(input.slug);
    if (existing && existing.status !== "provisioning") {
      log(
        `El tenant ${input.slug} esta en estado ${existing.status}: onboard solo trabaja sobre tenants en provisioning.`,
      );
      return { exitCode: EXIT.notProvisioning, tenantId: existing.id, runId: null, result: null };
    }
    const savedRun = existing ? await store.findRun(existing.id) : null;
    await precheck(deps, input, existing?.id ?? null, savedRun?.steps ?? null);

    if (input.dryRun) {
      log(`[dry-run] ${input.slug}: no se ejecuta nada ni se escribe nada.`);
      log(
        existing
          ? `[dry-run] tenant existente (provisioning)${savedRun ? `, ${String(savedRun.runs)} corrida(s) previa(s)` : ""}`
          : `[dry-run] tenant nuevo: se crearia en provisioning (${input.domain ?? "-"}, ${input.timezone ?? "-"}, tanda ${String(input.wave)})`,
      );
      const steps = savedRun?.steps ?? null;
      ONBOARDING_STEPS.forEach((step, index) => {
        const done = steps !== null && onboardingStepProgress(steps, step).status === "succeeded";
        log(
          `[dry-run] [${String(index + 1)}/${String(ONBOARDING_STEPS.length)}] ${done ? "se saltea (ya exitoso)  " : "se ejecutaria            "} ${describe(step)}`,
        );
      });
      return {
        exitCode: EXIT.ok,
        tenantId: existing?.id ?? null,
        runId: savedRun?.id ?? null,
        result: null,
      };
    }

    const locked = await store.withRunLock(input.slug, () => execute(deps, input, log, handlers));
    if (!locked.locked) {
      log(`Ya hay otro onboard de ${input.slug} en curso; espere a que termine.`);
      return {
        exitCode: EXIT.alreadyRunning,
        tenantId: existing?.id ?? null,
        runId: null,
        result: null,
      };
    }
    return locked.value;
  } catch (error) {
    if (error instanceof UsageError) {
      log(`Error de uso: ${error.message}`);
      return { exitCode: EXIT.usage, tenantId: null, runId: null, result: null };
    }
    throw error;
  }
}

async function execute(
  deps: OnboardDeps,
  input: OnboardInput,
  log: (line: string) => void,
  handlers: Record<OnboardingStep, StepHandler>,
): Promise<OnboardReport> {
  const { store } = deps;
  const { tenant: initial, created } = await store.ensureTenant({
    slug: input.slug,
    timezone: input.timezone ?? "",
    domain: input.domain ?? "",
    wave: input.wave,
  });
  if (initial.status !== "provisioning") {
    log(
      `El tenant ${input.slug} esta en estado ${initial.status}: onboard solo trabaja sobre tenants en provisioning.`,
    );
    return { exitCode: EXIT.notProvisioning, tenantId: initial.id, runId: null, result: null };
  }
  const run = await store.openRun(initial.id, deps.now());
  let steps: OnboardingSteps = abandonRunning(run.steps);
  log(
    `Tenant ${input.slug} (${created ? "nuevo" : "existente"}), corrida ${String(run.runs)}; progreso previo: ${String(summarizeOnboarding(steps).succeeded)}/${String(ONBOARDING_STEPS.length)} pasos.`,
  );

  const persist = async (): Promise<void> => {
    OnboardingStepsSchema.parse(steps);
    await store.saveSteps(
      run.id,
      steps,
      deps.now(),
      summarizeOnboarding(steps).status === "succeeded",
    );
  };

  for (const [index, step] of ONBOARDING_STEPS.entries()) {
    const label = `[${String(index + 1)}/${String(ONBOARDING_STEPS.length)}] ${step.padEnd(22)}`;
    const started = startOnboardingStep(steps, step, deps.now());
    if (!started.ok) {
      // No deberia pasar (los pasos previos ya terminaron bien o cortamos al fallar).
      log(`${label} no puede empezar (${started.reason})`);
      break;
    }
    if (started.skipped) {
      log(`${label} saltado (ya exitoso)`);
      continue;
    }
    steps = started.steps;
    await persist();

    const tenant = (await store.findTenant(input.slug)) ?? initial;
    let outcome: StepOutcome;
    try {
      outcome = await handlers[step]({
        tenant,
        input,
        progress: onboardingStepProgress(steps, step),
        deps,
      });
    } catch (error) {
      const failure = toStepFailure(error);
      const failed = failOnboardingStep(steps, step, deps.now(), failure);
      if (failed.ok) steps = failed.steps;
      await persist();
      log(`${label} FALLO ${failure.code}: ${failure.message}`);
      break;
    }
    // Un error al GUARDAR (base caida) no es un fallo del paso: corta el proceso; al volver a ejecutar, el paso
    // quedo `running` y se retoma (los efectos son idempotentes).
    const resourceId =
      outcome.resourceId && RESOURCE_ID.test(outcome.resourceId) && outcome.resourceId.length <= 200
        ? outcome.resourceId
        : null;
    const done = succeedOnboardingStep(steps, step, deps.now(), resourceId);
    if (!done.ok) throw new StepError("INVALID_STEP_STATE", "El paso no estaba en curso");
    steps = done.steps;
    await persist();
    log(`${label} ok${outcome.note ? ` - ${safeMessage(outcome.note)}` : ""}`);
  }

  const result = toOnboardingResult(run.id, steps);
  if (result.status === "succeeded") {
    log(`Onboarding completo (${String(result.succeeded)}/${String(result.total)}).`);
    return { exitCode: EXIT.ok, tenantId: initial.id, runId: run.id, result };
  }
  log(
    `Onboarding incompleto (${String(result.succeeded)}/${String(result.total)}). Vuelva a ejecutar el mismo comando: retoma desde ${result.failedStep ?? result.nextStep ?? "el ultimo paso exitoso"}.`,
  );
  return { exitCode: EXIT.stepFailed, tenantId: initial.id, runId: run.id, result };
}
