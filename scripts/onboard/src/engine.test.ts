import { ONBOARDING_STEPS, onboardStepIdempotencyKey } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import { createAesGcmCipher } from "./crypto.js";
import { EXIT, runOnboarding } from "./engine.js";
import { createStepHandlers } from "./steps.js";
import { baseInput, makeWorkspace, memoryDeps } from "./testing/fixtures.js";

function setup() {
  const ws = makeWorkspace();
  const ctx = memoryDeps();
  const lines: string[] = [];
  return { ws, ...ctx, lines, log: (l: string) => void lines.push(l) };
}

describe("onboard: corrida completa", () => {
  it("recorre los 8 pasos en orden, crea el tenant en provisioning y deja todo guardado", async () => {
    const { ws, deps, store, integrations, key, log } = setup();
    const report = await runOnboarding(deps, baseInput(ws, { wave: 0 }), log);

    expect(report.exitCode).toBe(EXIT.ok);
    expect(report.result?.status).toBe("succeeded");
    expect(report.result?.succeeded).toBe(ONBOARDING_STEPS.length);

    const tenant = [...store.tenants.values()][0]!;
    expect(tenant).toMatchObject({ status: "provisioning", wave: 0, slug: "inmo-ejemplo" });
    expect(store.sites.get(tenant.id)).toBeTruthy();

    // Secretos: cifrados con el id del tenant como AAD, el sitio exige >= 32 caracteres.
    const cipher = createAesGcmCipher(key);
    const revalidate = cipher.decrypt(tenant.revalidateSecretEnc!, tenant.id);
    const siteKey = cipher.decrypt(tenant.siteApiKeyEnc!, tenant.id);
    expect(revalidate.length).toBeGreaterThanOrEqual(32);
    expect(siteKey).not.toBe(revalidate);

    // Vercel: configuracion de D4 y rama segun la tanda (0 = piloto = main).
    const project = [...integrations.vercel.projects.values()][0]!;
    expect(project.spec).toMatchObject({
      name: "smartprop-inmo-ejemplo",
      rootDirectory: "apps/site",
      productionBranch: "main",
      ignoreCommand: "npx turbo-ignore @smartprop/site",
    });
    expect(tenant.vercelProjectId).toBe(project.id);
    expect([...project.env.keys()].sort()).toEqual(
      ["API_URL", "NEXT_PUBLIC_SITE_URL", "REVALIDATE_SECRET", "SITE_API_KEY", "TENANT_ID"].sort(),
    );
    expect(project.env.get("SITE_API_KEY")).toMatchObject({ value: siteKey, type: "sensitive" });
    expect(project.env.get("TENANT_ID")?.value).toBe(tenant.id);
    expect(project.env.get("NEXT_PUBLIC_SITE_URL")).toMatchObject({
      value: "https://inmobiliaria-ejemplo.com.ar",
      target: ["production"],
    });

    // Assets: solo imagenes, bajo smartprop/<tenantId>/site/ y con nombre normalizado.
    expect([...integrations.assets.stored.keys()].sort()).toEqual([
      `smartprop/${tenant.id}/site/hero-principal`,
      `smartprop/${tenant.id}/site/logo`,
    ]);

    // Invitacion del dueño por outbox con la clave de idempotencia del paso.
    expect(store.invitations).toHaveLength(1);
    expect([...store.outbox.keys()]).toEqual([
      `${tenant.id}:${onboardStepIdempotencyKey(tenant.id, "invite_owner")}`,
    ]);
    expect(integrations.vercel.deployments.size).toBe(1);
  });

  it("el email del dueño y los secretos no aparecen en el progreso guardado ni en la salida", async () => {
    const { ws, deps, store, key, log, lines } = setup();
    await runOnboarding(deps, baseInput(ws), log);
    const tenant = [...store.tenants.values()][0]!;
    const cipher = createAesGcmCipher(key);
    const progress = JSON.stringify([...store.runs.values()]);
    const output = lines.join("\n");
    for (const forbidden of [
      "dueno.ejemplo@example.com",
      "Dueño Ejemplo",
      cipher.decrypt(tenant.siteApiKeyEnc!, tenant.id),
      cipher.decrypt(tenant.revalidateSecretEnc!, tenant.id),
      key,
    ]) {
      expect(progress.toLowerCase()).not.toContain(forbidden.toLowerCase());
      expect(output.toLowerCase()).not.toContain(forbidden.toLowerCase());
    }
  });
});

describe("onboard: idempotencia (FUN-12)", () => {
  it("volver a ejecutar una corrida completa no repite ningun efecto", async () => {
    const { ws, deps, store, integrations, log } = setup();
    await runOnboarding(deps, baseInput(ws), log);
    const tenant = [...store.tenants.values()][0]!;
    const before = {
      secrets: [tenant.revalidateSecretEnc, tenant.siteApiKeyEnc],
      calls: integrations.vercel.calls.length,
      uploads: integrations.assets.uploads,
      projects: integrations.vercel.projects.size,
    };

    // Sin los argumentos del dueño: el paso ya termino, no los necesita.
    const again = await runOnboarding(deps, baseInput(ws, { owner: null }), log);

    expect(again.exitCode).toBe(EXIT.ok);
    expect([...store.runs.values()][0]!.runs).toBe(2);
    expect([tenant.revalidateSecretEnc, tenant.siteApiKeyEnc]).toEqual(before.secrets);
    expect(integrations.vercel.calls.length).toBe(before.calls);
    expect(integrations.assets.uploads).toBe(before.uploads);
    expect(integrations.vercel.projects.size).toBe(before.projects);
    expect(store.invitations).toHaveLength(1);
    expect(store.outbox.size).toBe(1);
    expect(store.tenants.size).toBe(1);
  });

  it("un fallo corta en ese paso, guarda el codigo y al reintentar retoma sin repetir los exitosos", async () => {
    const { ws, deps, store, integrations, log } = setup();
    integrations.vercel.failNext.add("ensureProject");

    const first = await runOnboarding(deps, baseInput(ws), log);
    expect(first.exitCode).toBe(EXIT.stepFailed);
    expect(first.result).toMatchObject({
      status: "failed",
      failedStep: "create_vercel_project",
      error: { code: "VERCEL_UNAVAILABLE" },
      retryable: true,
      succeeded: 5,
    });
    const run = [...store.runs.values()][0]!;
    expect(run.steps.create_vercel_project).toMatchObject({ status: "failed", attempts: 1 });
    expect(run.steps.set_env_vars?.status ?? "pending").toBe("pending");
    const uploadsAfterFailure = integrations.assets.uploads;

    const second = await runOnboarding(deps, baseInput(ws, { owner: null }), log);
    expect(second.exitCode).toBe(EXIT.ok);
    expect([...store.runs.values()][0]!.steps.create_vercel_project).toMatchObject({
      status: "succeeded",
      attempts: 2,
    });
    expect(integrations.assets.uploads).toBe(uploadsAfterFailure);
    expect(store.invitations).toHaveLength(1);
    expect(integrations.vercel.projects.size).toBe(1);
  });

  it("un proceso que muere a mitad de un paso lo retoma sin duplicar (paso en curso abandonado)", async () => {
    const { ws, deps, store, integrations, log } = setup();
    // Guardados: 2 por paso. El 8 es el cierre de `upload_assets`: el efecto ya ocurrio pero no quedo registrado.
    store.crashOnSave = 8;
    await expect(runOnboarding(deps, baseInput(ws), log)).rejects.toThrow("interrumpido");
    const run = [...store.runs.values()][0]!;
    expect(run.steps.upload_assets?.status).toBe("running");
    expect(integrations.assets.stored.size).toBe(2);
    const uploads = integrations.assets.uploads;

    store.crashOnSave = null;
    const resumed = await runOnboarding(deps, baseInput(ws), log);
    expect(resumed.exitCode).toBe(EXIT.ok);
    expect(integrations.assets.uploads).toBe(uploads); // ya estaban: no se vuelven a subir
    expect(integrations.assets.stored.size).toBe(2);
    expect(store.invitations).toHaveLength(1);
    expect([...store.runs.values()][0]!.steps.upload_assets).toMatchObject({
      status: "succeeded",
      attempts: 2,
    });
  });

  it("una subida que falla a la mitad no deja un paso exitoso y al reintentar solo sube lo que falta", async () => {
    const { ws, deps, integrations, log } = setup();
    integrations.assets.failOnUploadNumber = 2;
    const first = await runOnboarding(deps, baseInput(ws), log);
    expect(first.result?.failedStep).toBe("upload_assets");
    expect(first.result?.error?.code).toBe("CLOUDINARY_UNAVAILABLE");
    expect(integrations.assets.stored.size).toBe(1);

    const second = await runOnboarding(deps, baseInput(ws), log);
    expect(second.exitCode).toBe(EXIT.ok);
    expect(integrations.assets.stored.size).toBe(2);
    expect(integrations.assets.uploads).toBe(3); // 1 + el que fallo + el que faltaba, nunca el primero otra vez
  });
});

describe("onboard: --dry-run", () => {
  it("no escribe nada ni llama a ninguna integracion y lista cada paso", async () => {
    const { ws, deps, store, integrations, log, lines } = setup();
    const report = await runOnboarding(deps, baseInput(ws, { dryRun: true }), log);
    expect(report.exitCode).toBe(EXIT.ok);
    expect(store.tenants.size).toBe(0);
    expect(store.runs.size).toBe(0);
    expect(store.saves).toHaveLength(0);
    expect(integrations.vercel.calls).toHaveLength(0);
    expect(integrations.assets.uploads).toBe(0);
    for (const step of ONBOARDING_STEPS) {
      expect(lines.some((l) => l.includes("[dry-run]") && l.includes(step))).toBe(true);
    }
  });

  it("sobre una corrida a medias muestra que se saltea y que falta", async () => {
    const { ws, deps, integrations, log, lines } = setup();
    integrations.vercel.failNext.add("ensureProject");
    await runOnboarding(deps, baseInput(ws), log);
    lines.length = 0;
    await runOnboarding(deps, baseInput(ws, { dryRun: true, owner: null }), log);
    expect(lines.filter((l) => l.includes("se saltea"))).toHaveLength(5);
    expect(lines.filter((l) => l.includes("se ejecutaria"))).toHaveLength(3);
  });
});

describe("onboard: validacion previa y salidas", () => {
  it("faltan los datos del dueño: exit 2 y NO se ejecuta ni se crea nada", async () => {
    const { ws, deps, store, integrations, log } = setup();
    const report = await runOnboarding(deps, baseInput(ws, { owner: null }), log);
    expect(report.exitCode).toBe(EXIT.usage);
    expect(store.tenants.size).toBe(0);
    expect(integrations.assets.uploads).toBe(0);
  });

  it("tenant nuevo sin zona horaria o dominio: exit 2", async () => {
    const { ws, deps, log } = setup();
    const report = await runOnboarding(deps, baseInput(ws, { timezone: null }), log);
    expect(report.exitCode).toBe(EXIT.usage);
  });

  it("sin clave de cifrado: exit 2 antes de generar secretos", async () => {
    const { ws, deps, store, log } = setup();
    const report = await runOnboarding({ ...deps, cipher: null }, baseInput(ws), log);
    expect(report.exitCode).toBe(EXIT.usage);
    expect(store.tenants.size).toBe(0);
  });

  it("slug reservado para un tenant nuevo: exit 2", async () => {
    const { ws, deps, log } = setup();
    const report = await runOnboarding(deps, baseInput(ws, { slug: "admin" }), log);
    expect(report.exitCode).toBe(EXIT.usage);
  });

  it("un tenant que no esta en provisioning: exit 4 y no toca nada", async () => {
    const { ws, deps, store, integrations, log } = setup();
    await runOnboarding(deps, baseInput(ws), log);
    [...store.tenants.values()][0]!.status = "active";
    const calls = integrations.vercel.calls.length;
    const report = await runOnboarding(deps, baseInput(ws), log);
    expect(report.exitCode).toBe(EXIT.notProvisioning);
    expect(integrations.vercel.calls.length).toBe(calls);
  });

  it("dos onboard del mismo slug a la vez: el segundo sale con exit 3 sin tocar nada", async () => {
    const { ws, deps, store, log } = setup();
    let nested: number | null = null;
    const handlers = createStepHandlers();
    const original = handlers.create_site;
    handlers.create_site = async (ctx) => {
      const other = await runOnboarding(deps, baseInput(ws), log, handlers);
      nested = other.exitCode;
      return original(ctx);
    };
    const report = await runOnboarding(deps, baseInput(ws), log, handlers);
    expect(nested).toBe(EXIT.alreadyRunning);
    expect(report.exitCode).toBe(EXIT.ok);
    expect([...store.runs.values()][0]!.runs).toBe(1);
  });

  it("un borrador distinto del archivo no se pisa (puede venir del editor)", async () => {
    const { ws, deps, store, log } = setup();
    await runOnboarding(deps, baseInput(ws), log);
    const run = [...store.runs.values()][0]!;
    // Se fuerza el paso a pendiente y el borrador a otro contenido.
    run.steps.create_site = {
      ...run.steps.create_site!,
      status: "pending",
      finishedAt: null,
      startedAt: null,
    };
    for (const step of ONBOARDING_STEPS.slice(3)) {
      run.steps[step] = {
        ...run.steps[step]!,
        status: "pending",
        finishedAt: null,
        startedAt: null,
        resourceId: null,
      };
    }
    const tenant = [...store.tenants.values()][0]!;
    store.sites.set(tenant.id, { ...(store.sites.get(tenant.id) as object), edited: true });
    // generate_secrets queda exitoso (pendiente=false) para aislar el caso: lo ponemos pendiente tambien.
    run.steps.generate_secrets = {
      ...run.steps.generate_secrets!,
      status: "pending",
      finishedAt: null,
      startedAt: null,
    };
    const report = await runOnboarding(deps, baseInput(ws), log);
    expect(report.result?.error?.code).toBe("SITE_CONFIG_CONFLICT");
  });
});

describe("onboard: vista previa", () => {
  it("en modo real exige proteger la vista previa con contraseña", async () => {
    const { ws, deps, log } = setup();
    const strict = { ...deps, settings: { ...deps.settings, requirePreviewProtection: true } };
    const report = await runOnboarding(strict, baseInput(ws), log);
    expect(report.result?.failedStep).toBe("deploy_preview");
    expect(report.result?.error?.code).toBe("PREVIEW_PROTECTION_MISSING");
  });

  it("espera a que el despliegue este listo y falla con codigo si Vercel responde ERROR", async () => {
    const { ws, deps, integrations, log } = setup();
    integrations.vercel.deploymentStates = ["BUILDING", "BUILDING", "READY"];
    expect((await runOnboarding(deps, baseInput(ws), log)).exitCode).toBe(EXIT.ok);

    const other = setup();
    other.integrations.vercel.deploymentStates = ["BUILDING", "ERROR"];
    const report = await runOnboarding(other.deps, baseInput(other.ws), other.log);
    expect(report.result?.error?.code).toBe("DEPLOY_FAILED");
  });
});
