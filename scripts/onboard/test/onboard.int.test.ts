import { setTimeout as delay } from "node:timers/promises";
import {
  ONBOARDING_STEPS,
  OnboardingStepsSchema,
  onboardStepIdempotencyKey,
} from "@smartprop/shared";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseOnboardArgs } from "../src/args.js";
import { resolveSettings } from "../src/config.js";
import { createAesGcmCipher } from "../src/crypto.js";
import { EXIT, runOnboarding } from "../src/engine.js";
import { onboardMain } from "../src/onboard-main.js";
import { releaseMain } from "../src/release-main.js";
import { PgOnboardingStore } from "../src/store.pg.js";
import type { OnboardDeps } from "../src/steps.js";
import { makeWorkspace, randomEncryptionKey, type Workspace } from "../src/testing/fixtures.js";
import {
  API_AES_GCM,
  startDatabase,
  startFakes,
  type FakesServer,
  type TestDatabase,
} from "./support.js";

let db: TestDatabase;
let fakes: FakesServer;
let ws: Workspace;
const KEY = randomEncryptionKey();

const env = (extra: Record<string, string> = {}): Record<string, string> => ({
  MIGRATOR_DATABASE_URL: db.migratorUri,
  DATA_ENCRYPTION_KEY: KEY,
  FAKES_URL: fakes.origin,
  ...extra,
});

const args = (slug: string, more: string[] = []): string[] => [
  slug,
  "--timezone",
  "America/Argentina/Cordoba",
  "--domain",
  `${slug}.com.ar`,
  "--site-config",
  ws.siteConfigPath,
  "--assets",
  ws.assetsDir,
  "--owner-email",
  "Dueno.Real@Example.com",
  "--owner-name",
  "Dueño Real",
  ...more,
];

async function onboard(argv: string[], extra: Record<string, string> = {}) {
  const lines: string[] = [];
  const code = await onboardMain(argv, env(extra), ws.dir, (l) => void lines.push(l));
  return { code, lines, output: lines.join("\n") };
}

async function query<T extends pg.QueryResultRow>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const client = await db.migrator();
  try {
    return (await client.query<T>(sql, params)).rows;
  } finally {
    await client.end();
  }
}

interface FakeVercel {
  projects: {
    id: string;
    name: string;
    env: { key: string; value: string; target: string[] }[];
    settings?: Record<string, unknown>;
    previewPasswordProtected?: boolean;
  }[];
  deployments: { id: string; target: string }[];
}
const vercelState = (): Promise<FakeVercel> => fakes.inspect<FakeVercel>("/__inspect/vercel");
const cloudinaryState = () =>
  fakes.inspect<{ uploads: { public_id: string }[] }>("/__inspect/cloudinary");

async function counts(tenantId: string) {
  const one = async (sql: string): Promise<number> =>
    Number((await query<{ n: string }>(sql, [tenantId]))[0]!.n);
  return {
    tenants: Number((await query<{ n: string }>(`SELECT count(*) AS n FROM "Tenant"`))[0]!.n),
    runs: await one(`SELECT count(*) AS n FROM "OnboardingRun" WHERE "tenantId" = $1`),
    invitations: await one(`SELECT count(*) AS n FROM "Invitation" WHERE "tenantId" = $1`),
    outbox: await one(`SELECT count(*) AS n FROM "OutboxJob" WHERE "tenantId" = $1`),
    sites: await one(`SELECT count(*) AS n FROM "TenantSite" WHERE "tenantId" = $1`),
  };
}

beforeAll(async () => {
  ws = makeWorkspace();
  [db, fakes] = await Promise.all([startDatabase(), startFakes()]);
});

afterAll(async () => {
  await Promise.all([db?.stop(), fakes?.stop()]);
});

beforeEach(async () => {
  await fakes.control("DELETE", "/__control/faults");
  await fakes.control("POST", "/__control/reset");
});

describe("pnpm onboard contra Postgres real y los fakes de infra", () => {
  it("corrida completa: tenant provisioning, sitio, secretos que la API sabe descifrar, assets, invitacion y Vercel", async () => {
    const { code, output } = await onboard(args("inmo-uno", ["--wave", "0"]));
    expect(code, output).toBe(0);

    const [tenant] = await query<{
      id: string;
      status: string;
      wave: string;
      domain: string;
      vercelProjectId: string;
      revalidateSecretEnc: string;
      siteApiKeyEnc: string;
    }>(`SELECT * FROM "Tenant" WHERE "slug" = 'inmo-uno'`);
    expect(tenant).toMatchObject({ status: "provisioning", domain: "inmo-uno.com.ar" });
    expect(Number(tenant!.wave)).toBe(0);

    const [site] = await query<{
      draftConfig: unknown;
      publishedConfig: unknown;
      publishedVersion: number;
    }>(`SELECT * FROM "TenantSite" WHERE "tenantId" = $1`, [tenant!.id]);
    expect(site!.draftConfig).toBeTruthy();
    expect(site!.publishedConfig).toBeNull(); // nunca se publica desde el script

    // Compatibilidad con la API: su implementacion de AES-GCM descifra lo que cifro el script (AAD = id del tenant).
    const api = (await import(API_AES_GCM)) as {
      createAesGcmCipher: (keys: string[]) => { decrypt(p: string, aad: string): string };
    };
    const apiCipher = api.createAesGcmCipher([KEY]);
    const siteKey = apiCipher.decrypt(tenant!.siteApiKeyEnc, tenant!.id);
    const revalidate = apiCipher.decrypt(tenant!.revalidateSecretEnc, tenant!.id);
    expect(siteKey).not.toBe(revalidate);
    expect(siteKey.length).toBeGreaterThanOrEqual(32);

    // Progreso persistido: los 8 pasos exitosos y valido contra el contrato.
    const [run] = await query<{ steps: unknown; runs: number; finishedAt: Date | null }>(
      `SELECT * FROM "OnboardingRun" WHERE "tenantId" = $1`,
      [tenant!.id],
    );
    const steps = OnboardingStepsSchema.parse(run!.steps);
    expect(ONBOARDING_STEPS.every((s) => steps[s]?.status === "succeeded")).toBe(true);
    expect(run).toMatchObject({ runs: 1 });
    expect(run!.finishedAt).not.toBeNull();

    // Invitacion del dueño + email por outbox con la clave del paso; el email NO esta en el progreso.
    const [invitation] = await query<{ id: string; role: string; emailNorm: string }>(
      `SELECT * FROM "Invitation" WHERE "tenantId" = $1`,
      [tenant!.id],
    );
    expect(invitation).toMatchObject({ role: "owner", emailNorm: "dueno.real@example.com" });
    const [job] = await query<{
      type: string;
      payload: unknown;
      idempotencyKey: string;
      status: string;
    }>(`SELECT * FROM "OutboxJob" WHERE "tenantId" = $1`, [tenant!.id]);
    expect(job).toMatchObject({
      type: "email",
      status: "pending",
      payload: { template: "user_invitation", invitationId: invitation!.id },
      idempotencyKey: `${tenant!.id}:${onboardStepIdempotencyKey(tenant!.id, "invite_owner")}`,
    });
    expect(JSON.stringify(run!.steps).toLowerCase()).not.toContain("dueno.real");

    // Vercel (fake): configuracion de D4, rama de la tanda 0 y variables con los MISMOS secretos.
    const vercel = await vercelState();
    const project = vercel.projects.find((p) => p.name === "smartprop-inmo-uno")!;
    expect(project.id).toBe(tenant!.vercelProjectId);
    expect(project.settings).toMatchObject({
      rootDirectory: "apps/site",
      productionBranch: "main",
      commandForIgnoringBuildStep: "npx turbo-ignore @smartprop/site",
    });
    const vars = Object.fromEntries(project.env.map((e) => [e.key, e.value]));
    expect(vars).toMatchObject({
      TENANT_ID: tenant!.id,
      SITE_API_KEY: siteKey,
      REVALIDATE_SECRET: revalidate,
    });
    expect(vars["NEXT_PUBLIC_SITE_URL"]).toBe("https://inmo-uno.com.ar");
    expect(vercel.deployments.map((d) => d.target)).toEqual(["preview"]); // nunca produccion

    // Cloudinary (fake): carpeta del tenant.
    const { uploads } = await cloudinaryState();
    expect(uploads.map((u) => u.public_id).sort()).toEqual([
      `smartprop/${tenant!.id}/site/hero-principal`,
      `smartprop/${tenant!.id}/site/logo`,
    ]);
  });

  it("repetida: sin efectos duplicados en la base ni en Vercel/Cloudinary, y sin pedir otra vez los datos del dueño", async () => {
    expect((await onboard(args("inmo-dos"))).code).toBe(0);
    const [tenant] = await query<{
      id: string;
      revalidateSecretEnc: string;
      siteApiKeyEnc: string;
    }>(`SELECT * FROM "Tenant" WHERE "slug" = 'inmo-dos'`);
    const before = {
      counts: await counts(tenant!.id),
      vercel: await vercelState(),
      cloud: await cloudinaryState(),
    };

    const again = await onboard(["inmo-dos"]);
    expect(again.code, again.output).toBe(0);
    expect(again.output).toContain("saltado (ya exitoso)");

    expect(await counts(tenant!.id)).toEqual(before.counts);
    expect((await vercelState()).projects).toHaveLength(before.vercel.projects.length);
    expect((await vercelState()).deployments).toHaveLength(before.vercel.deployments.length);
    expect((await cloudinaryState()).uploads).toHaveLength(before.cloud.uploads.length);
    const [after] = await query<{ revalidateSecretEnc: string; siteApiKeyEnc: string }>(
      `SELECT * FROM "Tenant" WHERE "slug" = 'inmo-dos'`,
    );
    expect(after).toMatchObject({
      revalidateSecretEnc: tenant!.revalidateSecretEnc,
      siteApiKeyEnc: tenant!.siteApiKeyEnc,
    });
    const [run] = await query<{ runs: number }>(
      `SELECT "runs" FROM "OnboardingRun" WHERE "tenantId" = $1`,
      [tenant!.id],
    );
    expect(run!.runs).toBe(2);
  });

  it("un paso falla (Vercel caido), queda registrado con su codigo y al reintentar retoma desde ese paso", async () => {
    await fakes.control("POST", "/__control/faults", {
      service: "vercel",
      status: 503,
      times: 1,
      pathContains: "/v10/projects",
    });
    const first = await onboard(args("inmo-tres"));
    expect(first.code).toBe(EXIT.stepFailed);
    expect(first.output).toContain("FALLO VERCEL_UNAVAILABLE");
    const [tenant] = await query<{ id: string; vercelProjectId: string | null }>(
      `SELECT * FROM "Tenant" WHERE "slug" = 'inmo-tres'`,
    );
    expect(tenant!.vercelProjectId).toBeNull();
    const [run1] = await query<{
      steps: Record<string, { status: string; attempts: number; errorCode: string | null }>;
    }>(`SELECT "steps" FROM "OnboardingRun" WHERE "tenantId" = $1`, [tenant!.id]);
    expect(run1!.steps["create_vercel_project"]).toMatchObject({
      status: "failed",
      attempts: 1,
      errorCode: "VERCEL_UNAVAILABLE",
    });
    expect(run1!.steps["invite_owner"]!.status).toBe("succeeded");
    const uploads = (await cloudinaryState()).uploads.length;

    const second = await onboard(["inmo-tres"]);
    expect(second.code, second.output).toBe(0);
    const [run2] = await query<{ steps: Record<string, { status: string; attempts: number }> }>(
      `SELECT "steps" FROM "OnboardingRun" WHERE "tenantId" = $1`,
      [tenant!.id],
    );
    expect(run2!.steps["create_vercel_project"]).toMatchObject({
      status: "succeeded",
      attempts: 2,
    });
    expect(run2!.steps["upload_assets"]!.attempts).toBe(1);
    expect((await cloudinaryState()).uploads).toHaveLength(uploads);
    expect((await counts(tenant!.id)).invitations).toBe(1);
    expect(
      (await vercelState()).projects.filter((p) => p.name === "smartprop-inmo-tres"),
    ).toHaveLength(1);
  });

  it("FUN-12: interrumpido a mitad de un paso y vuelto a ejecutar, no duplica proyecto, usuarios ni recursos", async () => {
    class DiesAtSave extends PgOnboardingStore {
      saves = 0;
      constructor(
        url: string,
        private readonly dieAt: number,
      ) {
        super(url);
      }
      override async saveSteps(...a: Parameters<PgOnboardingStore["saveSteps"]>): Promise<void> {
        this.saves += 1;
        if (this.saves === this.dieAt) throw new Error("proceso interrumpido (simulado)");
        return super.saveSteps(...a);
      }
    }
    const input = parseOnboardArgs(args("inmo-cuatro"), ws.dir);
    const { settings, integrations } = resolveSettings("fakes", env());
    const mk = (store: PgOnboardingStore): OnboardDeps => ({
      store,
      integrations,
      cipher: createAesGcmCipher(KEY),
      settings,
      now: () => new Date(),
      sleep: (ms) => delay(ms),
    });

    // Se corta justo despues de crear el proyecto de Vercel y ANTES de guardar que ese paso termino.
    const crashing = new DiesAtSave(db.migratorUri, 12);
    await expect(runOnboarding(mk(crashing), input, () => undefined)).rejects.toThrow(
      "interrumpido",
    );
    await crashing.close();
    const [tenant] = await query<{ id: string }>(
      `SELECT "id" FROM "Tenant" WHERE "slug" = 'inmo-cuatro'`,
    );
    const [mid] = await query<{ steps: Record<string, { status: string }> }>(
      `SELECT "steps" FROM "OnboardingRun" WHERE "tenantId" = $1`,
      [tenant!.id],
    );
    expect(mid!.steps["create_vercel_project"]!.status).toBe("running");
    expect(
      (await vercelState()).projects.filter((p) => p.name === "smartprop-inmo-cuatro"),
    ).toHaveLength(1);

    const resumed = await onboard(["inmo-cuatro"]);
    expect(resumed.code, resumed.output).toBe(0);
    expect(
      (await vercelState()).projects.filter((p) => p.name === "smartprop-inmo-cuatro"),
    ).toHaveLength(1);
    expect((await cloudinaryState()).uploads).toHaveLength(2);
    expect(await counts(tenant!.id)).toMatchObject({
      invitations: 1,
      outbox: 1,
      sites: 1,
      runs: 1,
    });
  });

  it("--dry-run no escribe nada: ni tenant, ni corrida, ni llamadas a las integraciones", async () => {
    const before = (await fakes.inspect<{ requests: unknown[] }>("/__inspect/requests")).requests
      .length;
    const runsBefore = await query(`SELECT 1 FROM "OnboardingRun"`);
    const { code, output } = await onboard(args("inmo-cinco", ["--dry-run"]));
    expect(code, output).toBe(0);
    expect(output).toContain("[dry-run]");
    expect(await query(`SELECT 1 FROM "Tenant" WHERE "slug" = 'inmo-cinco'`)).toHaveLength(0);
    expect(await query(`SELECT 1 FROM "OnboardingRun"`)).toHaveLength(runsBefore.length);
    expect(
      (await fakes.inspect<{ requests: unknown[] }>("/__inspect/requests")).requests,
    ).toHaveLength(before);
  });

  it("dos onboard del mismo slug a la vez: el segundo sale con 3 (candado de Postgres) y no toca nada", async () => {
    // Quien tiene el candado es OTRA conexion (otro proceso de `pnpm onboard`).
    const holder = await db.migrator();
    try {
      await holder.query(`SELECT pg_advisory_lock(hashtextextended('onboard:inmo-seis', 0))`);
      const blocked = await onboard(args("inmo-seis"));
      expect(blocked.code).toBe(EXIT.alreadyRunning);
      expect(await query(`SELECT 1 FROM "Tenant" WHERE "slug" = 'inmo-seis'`)).toHaveLength(0);
    } finally {
      await holder.query(`SELECT pg_advisory_unlock_all()`);
      await holder.end();
    }
    expect((await onboard(args("inmo-seis"))).code).toBe(0);
  });

  it("un tenant que ya no esta en provisioning: exit 4 y nada cambia", async () => {
    expect((await onboard(args("inmo-siete"))).code).toBe(0);
    const superuser = await db.superuser();
    try {
      // El trigger de Tenant solo deja cambiar el estado al contexto de superadmin.
      await superuser.query(`SELECT set_config('app.role', 'superadmin', false)`);
      await superuser.query(`UPDATE "Tenant" SET "status" = 'active' WHERE "slug" = 'inmo-siete'`);
    } finally {
      await superuser.end();
    }
    const requests = (await fakes.inspect<{ requests: unknown[] }>("/__inspect/requests")).requests
      .length;
    expect((await onboard(["inmo-siete"])).code).toBe(EXIT.notProvisioning);
    expect(
      (await fakes.inspect<{ requests: unknown[] }>("/__inspect/requests")).requests,
    ).toHaveLength(requests);
  });

  it("--real sin credenciales: exit 2 y no se conecta a nada (ni a la base)", async () => {
    const result = await onboardMain(
      [
        "inmo-ocho",
        "--real",
        "--timezone",
        "America/Argentina/Cordoba",
        "--domain",
        "inmo-ocho.com.ar",
      ],
      { MIGRATOR_DATABASE_URL: db.migratorUri },
      ws.dir,
      () => undefined,
    );
    expect(result).toBe(EXIT.usage);
    expect(await query(`SELECT 1 FROM "Tenant" WHERE "slug" = 'inmo-ocho'`)).toHaveLength(0);
  });

  it("la salida de una corrida no contiene secretos, la URL de la base ni el email del dueño", async () => {
    const { output } = await onboard(args("inmo-nueve"));
    for (const forbidden of [
      KEY,
      db.migratorUri,
      "migrator",
      "dueno.real@example.com",
      "Dueño Real",
    ]) {
      expect(output.toLowerCase()).not.toContain(forbidden.toLowerCase());
    }
    const [tenant] = await query<{ id: string; siteApiKeyEnc: string }>(
      `SELECT * FROM "Tenant" WHERE "slug" = 'inmo-nueve'`,
    );
    const api = (await import(API_AES_GCM)) as {
      createAesGcmCipher: (keys: string[]) => { decrypt(p: string, aad: string): string };
    };
    expect(output).not.toContain(
      api.createAesGcmCipher([KEY]).decrypt(tenant!.siteApiKeyEnc, tenant!.id),
    );
  });
});

describe("pnpm release contra Postgres real", () => {
  const V1 = "0123abc4567";
  const run = async (argv: string[]) => {
    const lines: string[] = [];
    const code = await releaseMain(
      argv,
      { MIGRATOR_DATABASE_URL: db.migratorUri },
      ws.dir,
      (l) => void lines.push(l),
    );
    return { code, out: lines.join("\n") };
  };

  beforeAll(async () => {
    const superuser = await db.superuser();
    try {
      // Dos activos con proyecto de Vercel (uno piloto, uno del resto) y uno en provisioning que NO se libera.
      await superuser.query(
        `INSERT INTO "Tenant" ("slug", "timezone", "domain", "status", "wave", "vercelProjectId") VALUES
         ('rel-piloto', 'America/Argentina/Cordoba', 'rel-piloto.com.ar', 'active', '0', 'prj_a'),
         ('rel-cliente', 'America/Argentina/Cordoba', 'rel-cliente.com.ar', 'active', '1', 'prj_b'),
         ('rel-nuevo', 'America/Argentina/Cordoba', 'rel-nuevo.com.ar', 'provisioning', '1', 'prj_c')`,
      );
    } finally {
      await superuser.end();
    }
  });

  it("registra, avanza y decide la promocion con el rol de migraciones", async () => {
    expect((await run(["record", "--version", V1, "--wave", "0"])).code).toBe(0);
    expect((await run(["record", "--version", V1, "--wave", "0"])).out).toContain(
      "0 despliegue(s) registrado(s), 1 ya existian",
    );
    expect((await run(["gate", "--version", V1])).out).toContain("pilots_pending");

    for (const status of ["deploying", "verifying"]) {
      expect(
        (await run(["update", "--version", V1, "--tenant", "rel-piloto", "--status", status])).code,
      ).toBe(0);
    }
    // pending -> succeeded no es una transicion valida, y el smoke en rojo no puede acompañar un `succeeded`.
    expect(
      (await run(["update", "--version", V1, "--tenant", "rel-cliente", "--status", "succeeded"]))
        .code,
    ).toBe(2);
    expect(
      (await run(["update", "--version", V1, "--tenant", "rel-piloto", "--status", "succeeded"]))
        .code,
    ).toBe(0);
    const gate = await run(["gate", "--version", V1]);
    expect(gate.out).toContain("ready_to_promote");
    expect(gate.out).toContain("git push origin main:release");

    expect((await run(["record", "--version", V1, "--wave", "1"])).code).toBe(0);
    const rows = await query<{
      slug: string;
      status: string;
      wave: number;
      finishedAt: Date | null;
    }>(
      `SELECT t."slug", d."status", d."wave", d."finishedAt" FROM "Deployment" d JOIN "Tenant" t ON t."id" = d."tenantId" WHERE d."version" = $1 AND t."slug" LIKE 'rel-%' ORDER BY t."slug"`,
      [V1],
    );
    expect(rows.map((r) => [r.slug, r.status, r.wave])).toEqual([
      ["rel-cliente", "pending", 1],
      ["rel-piloto", "succeeded", 0],
    ]); // el tenant en provisioning no se libera
    expect(rows.find((r) => r.slug === "rel-piloto")!.finishedAt).not.toBeNull();
    expect(rows.find((r) => r.slug === "rel-cliente")!.finishedAt).toBeNull();
  });

  it("si falla el resto: exit 3 y rollback solo del sitio que fallo", async () => {
    expect(
      (await run(["update", "--version", V1, "--tenant", "rel-cliente", "--status", "deploying"]))
        .code,
    ).toBe(0);
    expect(
      (await run(["update", "--version", V1, "--tenant", "rel-cliente", "--status", "failed"]))
        .code,
    ).toBe(0);
    const gate = await run(["gate", "--version", V1]);
    expect(gate.code).toBe(3);
    expect(gate.out).toContain("rest_failed");
    expect(gate.out).toContain("Instant rollback en Vercel de: rel-cliente");
  });
});
