import { describe, expect, it } from "vitest";
import {
  CHECKLIST_ITEM_GROUP,
  CHECKLIST_ITEM_LABELS,
  ChecklistItemDtoSchema,
  IdempotencyKeySchema,
  ONBOARDING_CHECKLIST_ITEMS,
  ONBOARDING_MAX_ATTEMPTS_PER_STEP,
  ONBOARDING_STEPS,
  ONBOARDING_STEP_STALE_MS,
  OnboardingChecklistDtoSchema,
  OnboardingResultDtoSchema,
  OnboardingRunDtoSchema,
  OnboardingStepProgressSchema,
  OnboardingStepsSchema,
  RetryOnboardingRequestSchema,
  SMOKE_CHECKS,
  SMOKE_PROFILES,
  SmokeResultSchema,
  UpdateChecklistItemSchema,
  buildChecklistDto,
  buildOnboardCommand,
  buildSmokeResult,
  failOnboardingStep,
  initialOnboardingSteps,
  onboardStepIdempotencyKey,
  parseOnboardStepIdempotencyKey,
  pendingChecklistItems,
  retryOnboardingSteps,
  startOnboardingStep,
  succeedOnboardingStep,
  summarizeOnboarding,
  toOnboardingResult,
  toOnboardingSummaryDto,
  type OnboardingStep,
  type OnboardingSteps,
} from "../index.js";
import {
  NOW,
  NOW_ISO,
  RUN_ID,
  T_ID,
  T_ID_B,
  USER_ID,
  allStepsSucceeded,
} from "./admin.fixtures.js";

const later = (ms: number) => new Date(NOW.getTime() + ms);

describe("pasos del script onboard (D1.5, D15, RT-18)", () => {
  it("el orden de los pasos es el de D1.5 y nada de DNS/email/Search Console se automatiza (RT-18)", () => {
    expect([...ONBOARDING_STEPS]).toEqual([
      "create_tenant",
      "create_site",
      "generate_secrets",
      "upload_assets",
      "invite_owner",
      "create_vercel_project",
      "set_env_vars",
      "deploy_preview",
    ]);
    for (const step of ONBOARDING_STEPS) {
      expect(step).not.toMatch(/dns|email|search|console/i);
    }
  });

  it("corrida nueva: todo pendiente y válida", () => {
    const steps = initialOnboardingSteps();
    expect(OnboardingStepsSchema.safeParse(steps).success).toBe(true);
    expect(summarizeOnboarding(steps)).toMatchObject({
      status: "pending",
      succeeded: 0,
      nextStep: "create_tenant",
      failedStep: null,
    });
  });

  it("una corrida guardada sin los pasos nuevos (expand) se lee como pendiente", () => {
    const old: OnboardingSteps = {
      create_tenant: {
        ...initialOnboardingSteps().create_tenant,
        status: "succeeded",
        attempts: 1,
        startedAt: NOW_ISO,
        finishedAt: NOW_ISO,
      },
    };
    expect(OnboardingStepsSchema.safeParse(old).success).toBe(true);
    expect(summarizeOnboarding(old)).toMatchObject({
      status: "running",
      succeeded: 1,
      nextStep: "create_site",
    });
  });

  it("un paso desconocido en la corrida se rechaza", () => {
    expect(
      OnboardingStepsSchema.safeParse({ configure_dns: initialOnboardingSteps().create_tenant })
        .success,
    ).toBe(false);
  });

  it("ningún paso avanza si uno anterior no terminó bien", () => {
    const steps = initialOnboardingSteps();
    const done = {
      ...steps.create_tenant,
      status: "succeeded" as const,
      attempts: 1,
      startedAt: NOW_ISO,
      finishedAt: NOW_ISO,
    };
    expect(OnboardingStepsSchema.safeParse({ ...steps, create_site: done }).success).toBe(false);
    expect(
      OnboardingStepsSchema.safeParse({
        ...steps,
        create_tenant: done,
        generate_secrets: { ...done },
      }).success,
    ).toBe(false);
    expect(OnboardingStepsSchema.safeParse({ ...steps, create_tenant: done }).success).toBe(true);
  });

  const progress = (patch: Record<string, unknown>) => ({
    ...initialOnboardingSteps().create_tenant,
    ...patch,
  });

  it.each([
    ["pendiente con fecha de inicio", { startedAt: NOW_ISO }],
    ["pendiente con error", { errorCode: "BOOM" }],
    ["en curso sin fecha de inicio", { status: "running" }],
    ["en curso ya terminado", { status: "running", startedAt: NOW_ISO, finishedAt: NOW_ISO }],
    ["exitoso sin fecha de fin", { status: "succeeded", startedAt: NOW_ISO }],
    [
      "exitoso con error",
      { status: "succeeded", startedAt: NOW_ISO, finishedAt: NOW_ISO, errorCode: "BOOM" },
    ],
    ["fallido sin código de error", { status: "failed", startedAt: NOW_ISO, finishedAt: NOW_ISO }],
    [
      "código de error en minúsculas",
      { status: "failed", startedAt: NOW_ISO, finishedAt: NOW_ISO, errorCode: "boom" },
    ],
    [
      "mensaje con caracteres de control",
      {
        status: "failed",
        startedAt: NOW_ISO,
        finishedAt: NOW_ISO,
        errorCode: "BOOM",
        errorMessage: "a\u0000b",
      },
    ],
    [
      "mensaje larguísimo",
      {
        status: "failed",
        startedAt: NOW_ISO,
        finishedAt: NOW_ISO,
        errorCode: "BOOM",
        errorMessage: "x".repeat(301),
      },
    ],
    ["id de recurso con espacios", { resourceId: "prj 123" }],
    ["id de recurso con inyección", { resourceId: "prj;rm -rf /" }],
    ["demasiados intentos", { attempts: ONBOARDING_MAX_ATTEMPTS_PER_STEP + 1 }],
    ["campo de más (un secreto)", { secret: "x" }],
  ])("rechaza un paso %s", (_caso, patch) => {
    expect(OnboardingStepProgressSchema.safeParse(progress(patch)).success).toBe(false);
  });

  it("acepta un paso fallido bien formado", () => {
    expect(
      OnboardingStepProgressSchema.safeParse(
        progress({
          status: "failed",
          attempts: 1,
          startedAt: NOW_ISO,
          finishedAt: NOW_ISO,
          errorCode: "VERCEL_RATE_LIMITED",
          errorMessage: "429 de Vercel",
        }),
      ).success,
    ).toBe(true);
  });
});

describe("idempotencia por paso y re-ejecución (FUN-12)", () => {
  it("clave por paso: estable, única por tenant y paso, válida como clave de outbox", () => {
    const key = onboardStepIdempotencyKey(T_ID, "create_vercel_project");
    expect(key).toBe(onboardStepIdempotencyKey(T_ID, "create_vercel_project"));
    expect(key).not.toBe(onboardStepIdempotencyKey(T_ID, "set_env_vars"));
    expect(key).not.toBe(onboardStepIdempotencyKey(T_ID_B, "create_vercel_project"));
    expect(IdempotencyKeySchema.safeParse(key).success).toBe(true);
    expect(parseOnboardStepIdempotencyKey(key)).toEqual({
      tenantId: T_ID,
      step: "create_vercel_project",
    });
  });

  it.each([
    "onboard:x:create_tenant",
    `onboard:${T_ID}:configure_dns`,
    `lead:${T_ID}:notify`,
    "",
    `onboard:${T_ID}:create_tenant:extra`,
  ])("parseOnboardStepIdempotencyKey rechaza %s", (key) => {
    expect(parseOnboardStepIdempotencyKey(key)).toBeNull();
  });

  /**
   * Simula el script: cada paso ejecuta un "efecto externo" (crear proyecto, invitar...) y cuenta cuántas veces
   * se produjo. `failAt` hace fallar un paso en esa corrida. Re-ejecutar NO debe repetir efectos de pasos ya hechos.
   */
  function runScript(
    initial: OnboardingSteps,
    now: Date,
    effects: Map<OnboardingStep, number>,
    failAt: OnboardingStep | null,
  ): OnboardingSteps {
    let steps = initial;
    for (const step of ONBOARDING_STEPS) {
      const started = startOnboardingStep(steps, step, now);
      if (!started.ok) throw new Error(`no pudo empezar ${step}: ${started.reason}`);
      steps = started.steps;
      if (started.skipped) continue;
      if (step === failAt) {
        const failed = failOnboardingStep(steps, step, now, {
          code: "VERCEL_DOWN",
          message: "503",
        });
        if (!failed.ok) throw new Error("no pudo fallar");
        return failed.steps;
      }
      effects.set(step, (effects.get(step) ?? 0) + 1);
      const done = succeedOnboardingStep(steps, step, now, `res-${step}`);
      if (!done.ok) throw new Error("no pudo terminar");
      steps = done.steps;
    }
    return steps;
  }

  it("interrumpido a mitad y vuelto a ejecutar no duplica proyecto, usuarios ni secretos", () => {
    const effects = new Map<OnboardingStep, number>();
    const first = runScript(initialOnboardingSteps(), NOW, effects, "create_vercel_project");
    expect(summarizeOnboarding(first)).toMatchObject({
      status: "failed",
      succeeded: 5,
      failedStep: "create_vercel_project",
    });
    expect(OnboardingStepsSchema.safeParse(first).success).toBe(true);

    const retried = retryOnboardingSteps(first, NOW);
    const second = runScript(retried, later(60_000), effects, null);

    expect(summarizeOnboarding(second).status).toBe("succeeded");
    expect(OnboardingStepsSchema.safeParse(second).success).toBe(true);
    for (const step of ONBOARDING_STEPS) {
      expect(effects.get(step), `efectos de ${step}`).toBe(1);
    }
    expect(second.create_vercel_project?.attempts).toBe(2);
    expect(second.invite_owner?.attempts).toBe(1);
    expect(second.generate_secrets?.resourceId).toBe("res-generate_secrets");
  });

  it("volver a correr una corrida terminada no hace nada", () => {
    const effects = new Map<OnboardingStep, number>();
    const done = runScript(initialOnboardingSteps(), NOW, effects, null);
    const again = runScript(done, later(1000), effects, null);
    expect(again).toEqual(done);
    expect([...effects.values()].every((n) => n === 1)).toBe(true);
  });

  it("un paso exitoso se saltea (skipped) y deja los pasos iguales", () => {
    const done = allStepsSucceeded();
    const r = startOnboardingStep(done, "create_tenant", later(5000));
    expect(r).toMatchObject({ ok: true, skipped: true });
    if (r.ok) expect(r.steps).toEqual(done);
  });

  it("no se puede empezar un paso si falta uno anterior", () => {
    expect(startOnboardingStep(initialOnboardingSteps(), "create_vercel_project", NOW)).toEqual({
      ok: false,
      reason: "previous_step_pending",
    });
  });

  it("dos procesos a la vez: el segundo ve el paso en curso", () => {
    const first = startOnboardingStep(initialOnboardingSteps(), "create_tenant", NOW);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(startOnboardingStep(first.steps, "create_tenant", later(1000))).toEqual({
      ok: false,
      reason: "already_running",
    });
  });

  it("un paso en curso abandonado (el proceso murió) se retoma pasado el plazo y suma un intento", () => {
    const first = startOnboardingStep(initialOnboardingSteps(), "create_tenant", NOW);
    if (!first.ok) throw new Error("fixture");
    const early = startOnboardingStep(
      first.steps,
      "create_tenant",
      later(ONBOARDING_STEP_STALE_MS - 1),
    );
    expect(early).toMatchObject({ ok: false, reason: "already_running" });
    const resumed = startOnboardingStep(
      first.steps,
      "create_tenant",
      later(ONBOARDING_STEP_STALE_MS),
    );
    expect(resumed).toMatchObject({ ok: true, skipped: false });
    if (resumed.ok) expect(resumed.steps.create_tenant.attempts).toBe(2);
  });

  it("terminar o fallar un paso que no está en curso es un error", () => {
    expect(succeedOnboardingStep(initialOnboardingSteps(), "create_tenant", NOW)).toEqual({
      ok: false,
      reason: "not_running",
    });
    expect(
      failOnboardingStep(initialOnboardingSteps(), "create_tenant", NOW, { code: "X_ERR" }),
    ).toEqual({
      ok: false,
      reason: "not_running",
    });
  });

  it("el reintento deja los exitosos intactos y conserva el recurso ya creado del paso fallido", () => {
    let steps = initialOnboardingSteps() as OnboardingSteps;
    for (const step of [
      "create_tenant",
      "create_site",
      "generate_secrets",
      "upload_assets",
      "invite_owner",
    ] as const) {
      const s = startOnboardingStep(steps, step, NOW);
      if (!s.ok) throw new Error("fixture");
      const d = succeedOnboardingStep(s.steps, step, NOW, `res-${step}`);
      if (!d.ok) throw new Error("fixture");
      steps = d.steps;
    }
    const s = startOnboardingStep(steps, "create_vercel_project", NOW);
    if (!s.ok) throw new Error("fixture");
    const withId = {
      ...s.steps,
      create_vercel_project: { ...s.steps.create_vercel_project!, resourceId: "prj_abc" },
    };
    const f = failOnboardingStep(withId, "create_vercel_project", NOW, { code: "VERCEL_DOWN" });
    if (!f.ok) throw new Error("fixture");
    const retried = retryOnboardingSteps(f.steps, NOW);
    expect(retried.create_vercel_project).toMatchObject({
      status: "pending",
      attempts: 1,
      resourceId: "prj_abc",
      errorCode: null,
      startedAt: null,
    });
    expect(retried.invite_owner.status).toBe("succeeded");
  });

  it("resumen y resultado: fallido es reintentable; terminado no", () => {
    const effects = new Map<OnboardingStep, number>();
    const failed = runScript(initialOnboardingSteps(), NOW, effects, "set_env_vars");
    const result = toOnboardingResult(RUN_ID, failed);
    expect(OnboardingResultDtoSchema.safeParse(result).success).toBe(true);
    expect(result).toMatchObject({
      status: "failed",
      failedStep: "set_env_vars",
      nextStep: "set_env_vars",
      retryable: true,
      error: { code: "VERCEL_DOWN", message: "503" },
    });
    const ok = toOnboardingResult(RUN_ID, allStepsSucceeded());
    expect(ok).toMatchObject({
      status: "succeeded",
      retryable: false,
      error: null,
      nextStep: null,
    });
    expect(toOnboardingSummaryDto(failed)).toMatchObject({
      status: "failed",
      failedStep: "set_env_vars",
    });
  });

  it("DTO de la corrida válido; reintento estricto", () => {
    const run = {
      id: RUN_ID,
      tenantId: T_ID,
      status: "succeeded",
      steps: allStepsSucceeded(),
      runs: 2,
      startedAt: NOW_ISO,
      finishedAt: NOW_ISO,
      updatedAt: NOW_ISO,
    };
    expect(OnboardingRunDtoSchema.safeParse(run).success).toBe(true);
    expect(OnboardingRunDtoSchema.safeParse({ ...run, runs: 0 }).success).toBe(false);
    expect(OnboardingRunDtoSchema.safeParse({ ...run, status: "done" }).success).toBe(false);
    expect(RetryOnboardingRequestSchema.safeParse({}).success).toBe(true);
    expect(RetryOnboardingRequestSchema.safeParse({ fromStep: "create_tenant" }).success).toBe(
      false,
    );
  });

  it("buildOnboardCommand: solo slugs seguros (no se confunde con una opción ni inyecta shell)", () => {
    expect(buildOnboardCommand("mohr")).toBe("pnpm onboard mohr");
    for (const bad of ["-ab", "--help", "mohr; rm -rf /", "Mohr", "a b", "", "ab"]) {
      expect(() => buildOnboardCommand(bad)).toThrow();
    }
  });

  it("la corrida no guarda datos personales ni secretos: solo ids y códigos", () => {
    const keys = Object.keys(OnboardingStepProgressSchema.shape);
    expect(keys.sort()).toEqual([
      "attempts",
      "errorCode",
      "errorMessage",
      "finishedAt",
      "resourceId",
      "startedAt",
      "status",
    ]);
  });
});

describe("checklist guiada de DNS, email y Search Console (RT-18)", () => {
  it("cada ítem tiene grupo y texto; cubre DNS, email y Search Console", () => {
    for (const item of ONBOARDING_CHECKLIST_ITEMS) {
      expect(CHECKLIST_ITEM_GROUP[item]).toBeDefined();
      expect(CHECKLIST_ITEM_LABELS[item].length).toBeGreaterThan(5);
    }
    const groups = new Set(Object.values(CHECKLIST_ITEM_GROUP));
    expect(groups).toEqual(new Set(["dns", "email", "search_console", "review"]));
    expect(ONBOARDING_CHECKLIST_ITEMS).toContain("email_spf");
    expect(CHECKLIST_ITEM_LABELS.email_spf).toMatch(/fusionado/);
  });

  it("marcar un ítem: hecho, no aplica (con nota) o deshacer", () => {
    expect(UpdateChecklistItemSchema.safeParse({ status: "done" }).success).toBe(true);
    expect(
      UpdateChecklistItemSchema.safeParse({ status: "done", note: "Verificado en Resend" }).success,
    ).toBe(true);
    expect(
      UpdateChecklistItemSchema.safeParse({
        status: "not_applicable",
        note: "El cliente ya lo tenía",
      }).success,
    ).toBe(true);
    expect(UpdateChecklistItemSchema.safeParse({ status: "pending" }).success).toBe(true);
  });

  it.each([
    ["no aplica sin nota", { status: "not_applicable" }],
    ["no aplica con nota corta", { status: "not_applicable", note: "no" }],
    ["pendiente con nota", { status: "pending", note: "volver a mirar" }],
    ["estado inexistente", { status: "skipped" }],
    ["nota enorme", { status: "done", note: "x".repeat(501) }],
    ["nota con caracteres de control", { status: "done", note: "a\u0000b" }],
    ["campo de más", { status: "done", tenantId: T_ID }],
    ["sin estado", {}],
  ])("rechaza %s", (_caso, body) => {
    expect(UpdateChecklistItemSchema.safeParse(body).success).toBe(false);
  });

  it("una checklist vacía muestra los 14 ítems pendientes", () => {
    const dto = buildChecklistDto([]);
    expect(OnboardingChecklistDtoSchema.safeParse(dto).success).toBe(true);
    expect(dto).toMatchObject({ done: 0, total: 14, complete: false });
    expect(dto.items.map((i) => i.item)).toEqual([...ONBOARDING_CHECKLIST_ITEMS]);
    expect(pendingChecklistItems([])).toEqual([...ONBOARDING_CHECKLIST_ITEMS]);
  });

  it("avance parcial y completo; 'no aplica' cuenta como resuelto", () => {
    const rows = ONBOARDING_CHECKLIST_ITEMS.map((item, i) => ({
      item,
      status: i === 0 ? ("not_applicable" as const) : ("done" as const),
      note: i === 0 ? "No hace falta" : null,
      completedAt: NOW_ISO,
      completedBy: USER_ID,
    }));
    const full = buildChecklistDto(rows);
    expect(OnboardingChecklistDtoSchema.safeParse(full).success).toBe(true);
    expect(full.complete).toBe(true);
    const partial = buildChecklistDto(rows.slice(0, 5));
    expect(partial).toMatchObject({ done: 5, complete: false });
    expect(pendingChecklistItems(rows.slice(0, 5))).toHaveLength(9);
  });

  it("los ítems de la checklist deben ser exactamente 14, sin repetir", () => {
    const dto = buildChecklistDto([]);
    expect(
      OnboardingChecklistDtoSchema.safeParse({ ...dto, items: dto.items.slice(1) }).success,
    ).toBe(false);
  });

  const item = (patch: Record<string, unknown> = {}) => ({
    item: "email_dkim",
    group: "email",
    label: "x",
    status: "done",
    note: null,
    completedAt: NOW_ISO,
    completedBy: USER_ID,
    ...patch,
  });

  it.each([
    ["grupo que no corresponde al ítem", { group: "dns" }],
    ["ítem pendiente ya completado", { status: "pending" }],
    ["ítem resuelto sin fecha", { completedAt: null }],
    ["ítem inexistente", { item: "email_bimi" }],
    ["quien lo marcó no es un id", { completedBy: "Ana" }],
  ])("DTO de ítem: rechaza %s", (_caso, patch) => {
    expect(ChecklistItemDtoSchema.safeParse(item(patch)).success).toBe(false);
  });

  it("DTO de ítem válido", () => {
    expect(ChecklistItemDtoSchema.safeParse(item()).success).toBe(true);
    expect(
      ChecklistItemDtoSchema.safeParse(
        item({ status: "pending", completedAt: null, completedBy: null }),
      ).success,
    ).toBe(true);
  });
});

describe("smoke test (NF-06)", () => {
  it("cada perfil usa solo verificaciones conocidas y sin repetir", () => {
    for (const checks of Object.values(SMOKE_PROFILES)) {
      expect(new Set(checks).size).toBe(checks.length);
      for (const c of checks) expect(SMOKE_CHECKS).toContain(c);
    }
  });

  it("onboarding (D1.5): home, sitemap, robots, 301, lead de prueba, email de prueba; liberación (D4): home, propiedad, sitemap, robots, evento, versión", () => {
    expect([...SMOKE_PROFILES.onboarding].sort()).toEqual(
      [
        "email_test_sent",
        "home_200",
        "lead_test_received",
        "legacy_host_301",
        "robots_production",
        "sitemap_real_domain",
      ].sort(),
    );
    expect([...SMOKE_PROFILES.release].sort()).toEqual(
      [
        "event_ingest",
        "home_200",
        "listing_200",
        "robots_production",
        "sitemap_real_domain",
        "version_header",
      ].sort(),
    );
  });

  const all = (profile: "onboarding" | "release", failing: string[] = []) =>
    buildSmokeResult(
      profile,
      SMOKE_PROFILES[profile].map((check) => ({
        check,
        passed: !failing.includes(check),
        detail: failing.includes(check) ? "HTTP 502" : null,
      })),
      NOW,
    );

  it("resultado verde y rojo válidos; passed es el AND de las verificaciones", () => {
    expect(SmokeResultSchema.safeParse(all("onboarding")).success).toBe(true);
    const red = all("release", ["version_header"]);
    expect(red.passed).toBe(false);
    expect(SmokeResultSchema.safeParse(red).success).toBe(true);
  });

  it("un 'verde' incoherente se rechaza", () => {
    expect(
      SmokeResultSchema.safeParse({ ...all("release", ["home_200"]), passed: true }).success,
    ).toBe(false);
    expect(SmokeResultSchema.safeParse({ ...all("release"), passed: false }).success).toBe(false);
  });

  it("faltan, sobran o se repiten verificaciones: rechazado", () => {
    const ok = all("onboarding");
    expect(SmokeResultSchema.safeParse({ ...ok, checks: ok.checks.slice(1) }).success).toBe(false);
    expect(
      SmokeResultSchema.safeParse({
        ...ok,
        checks: [...ok.checks, { check: "version_header", passed: true, detail: null }],
      }).success,
    ).toBe(false);
    expect(
      SmokeResultSchema.safeParse({ ...ok, checks: [...ok.checks, ok.checks[0]] }).success,
    ).toBe(false);
    expect(SmokeResultSchema.safeParse({ ...ok, profile: "release" }).success).toBe(false);
  });

  it("detalle con caracteres de control o inventado: rechazado", () => {
    const ok = all("release");
    const checks = ok.checks.map((c, i) => (i === 0 ? { ...c, detail: "a\u0000b" } : c));
    expect(SmokeResultSchema.safeParse({ ...ok, checks }).success).toBe(false);
    expect(SmokeResultSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});
