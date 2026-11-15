import {
  SITE_VERSION_HEADER,
  SMOKE_PROFILES,
  SmokeResultSchema,
  type DeploymentStatus,
  type SmokeCheck,
  type SmokeResult,
} from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import { UsageError } from "./errors.js";
import {
  recordRelease,
  releaseGate,
  updateRelease,
  type DeploymentRow,
  type ReleaseStore,
  type ReleaseTenant,
} from "./release.js";
import { releaseMain } from "./release-main.js";
import { runSmoke, type SmokeTarget } from "./smoke.js";

const NOW = new Date("2026-11-15T12:00:00.000Z");
const V1 = "a1b2c3d4e5f6";

describe("smoke test (NF-06)", () => {
  const target: SmokeTarget = {
    siteUrl: "https://www.inmo.com.ar",
    legacyHost: "smartprop-inmo.vercel.app",
    listingPath: "/es/propiedades/casa-1",
    version: V1,
    attested: new Set<SmokeCheck>(),
  };

  /** Sitio de mentira: responde como un sitio sano salvo lo que se rompa. */
  function site(broken: Partial<Record<SmokeCheck, true>> = {}): typeof fetch {
    return ((url: string, init?: RequestInit) => {
      const u = new URL(String(url));
      const reply = (status: number, body = "", headers: Record<string, string> = {}) =>
        Promise.resolve(new Response(body === "" ? null : body, { status, headers }));
      if (u.host === "smartprop-inmo.vercel.app") {
        return broken.legacy_host_301
          ? reply(200)
          : reply(301, "", { location: "https://www.inmo.com.ar/" });
      }
      if (u.pathname === "/sitemap.xml") {
        return reply(
          200,
          broken.sitemap_real_domain
            ? "<loc>https://x.vercel.app/</loc>"
            : "<loc>https://www.inmo.com.ar/</loc>",
        );
      }
      if (u.pathname === "/robots.txt") {
        return reply(
          200,
          broken.robots_production ? "User-agent: *\nDisallow: /\n" : "User-agent: *\nAllow: /\n",
        );
      }
      if (u.pathname === "/api/e") return reply(init?.method === "POST" ? 204 : 405);
      if (u.pathname.startsWith("/es/propiedades")) return reply(broken.listing_200 ? 404 : 200);
      return reply(broken.home_200 ? 502 : 200, "", {
        [SITE_VERSION_HEADER]: broken.version_header ? "deadbeef" : V1,
      });
    }) as typeof fetch;
  }

  it("perfil release: todo verde y el resultado cumple el contrato", async () => {
    const result = await runSmoke("release", target, site(), () => NOW);
    expect(result.checks.filter((c) => !c.passed)).toEqual([]);
    expect(result.passed).toBe(true);
    expect(SmokeResultSchema.safeParse(result).success).toBe(true);
    expect(result.checks.map((c) => c.check)).toEqual([...SMOKE_PROFILES.release]);
  });

  it.each([
    "home_200",
    "listing_200",
    "sitemap_real_domain",
    "robots_production",
    "version_header",
  ] as const)("perfil release: %s en rojo deja el smoke test en rojo", async (check) => {
    const result = await runSmoke("release", target, site({ [check]: true }), () => NOW);
    expect(result.passed).toBe(false);
    expect(result.checks.find((c) => c.check === check)?.passed).toBe(false);
  });

  it("perfil onboarding: lead y email de prueba NO se automatizan, quedan pendientes hasta confirmarlos", async () => {
    const pending = await runSmoke("onboarding", target, site(), () => NOW);
    expect(pending.passed).toBe(false);
    expect(pending.checks.filter((c) => !c.passed).map((c) => c.check)).toEqual([
      "lead_test_received",
      "email_test_sent",
    ]);

    const confirmed = await runSmoke(
      "onboarding",
      { ...target, attested: new Set<SmokeCheck>(["lead_test_received", "email_test_sent"]) },
      site(),
      () => NOW,
    );
    expect(confirmed.passed).toBe(true);
    expect(confirmed.checks.find((c) => c.check === "email_test_sent")?.detail).toBe(
      "confirmado a mano",
    );
  });

  it("perfil onboarding: el 301 desde *.vercel.app al dominio propio es obligatorio", async () => {
    const result = await runSmoke(
      "onboarding",
      { ...target, attested: new Set<SmokeCheck>(["lead_test_received", "email_test_sent"]) },
      site({ legacy_host_301: true }),
      () => NOW,
    );
    expect(result.checks.find((c) => c.check === "legacy_host_301")?.passed).toBe(false);
  });

  it("un sitio caido es una verificacion en rojo, no una excepcion", async () => {
    const down = (() => Promise.reject(new TypeError("fetch failed"))) as typeof fetch;
    const result = await runSmoke("release", target, down, () => NOW);
    expect(result.passed).toBe(false);
    expect(result.checks.every((c) => c.detail === "sin respuesta")).toBe(true);
  });
});

class MemoryReleaseStore implements ReleaseStore {
  tenants: ReleaseTenant[] = [
    { id: "t-pilot", slug: "piloto", wave: 0 },
    { id: "t-a", slug: "cliente-a", wave: 1 },
    { id: "t-b", slug: "cliente-b", wave: 1 },
  ];
  rows: (DeploymentRow & { smoke?: SmokeResult | null; rolledBackTo?: string | null })[] = [];
  listReleasableTenants() {
    return Promise.resolve(this.tenants);
  }
  listDeployments(version: string) {
    return Promise.resolve(this.rows.filter((r) => r.version === version));
  }
  insertDeployment(tenantId: string, version: string, wave: number) {
    if (this.rows.some((r) => r.tenantId === tenantId && r.version === version))
      return Promise.resolve(false);
    const t = this.tenants.find((x) => x.id === tenantId)!;
    this.rows.push({
      id: `d-${tenantId}-${version}`,
      tenantId,
      tenantSlug: t.slug,
      version,
      wave,
      status: "pending",
    });
    return Promise.resolve(true);
  }
  findDeployment(version: string, slug: string) {
    return Promise.resolve(
      this.rows.find((r) => r.version === version && r.tenantSlug === slug) ?? null,
    );
  }
  updateDeployment(
    id: string,
    patch: { status: DeploymentStatus; smoke: SmokeResult | null; rolledBackTo: string | null },
  ) {
    const row = this.rows.find((r) => r.id === id)!;
    row.status = patch.status;
    row.smoke = patch.smoke;
    row.rolledBackTo = patch.rolledBackTo;
    return Promise.resolve();
  }
  close() {
    return Promise.resolve();
  }
}

async function advance(store: MemoryReleaseStore, slug: string, statuses: DeploymentStatus[]) {
  for (const status of statuses)
    await updateRelease(store, { version: V1, slug, status, smoke: null, rolledBackTo: null }, NOW);
}

describe("liberacion con dos ramas (L10)", () => {
  it("record registra un pending por tenant, es idempotente y puede limitarse a una tanda", async () => {
    const store = new MemoryReleaseStore();
    const first = await recordRelease(store, V1, 0, NOW);
    expect(first.created).toEqual(["piloto"]);
    const all = await recordRelease(store, V1, null, NOW);
    expect(all).toEqual({ created: ["cliente-a", "cliente-b"], existing: ["piloto"] });
    expect(store.rows).toHaveLength(3);
    await expect(recordRelease(store, "no-es-commit", null, NOW)).rejects.toBeInstanceOf(
      UsageError,
    );
  });

  it("solo se puede promover con TODOS los pilotos en verde", async () => {
    const store = new MemoryReleaseStore();
    // Paso 1 de la liberacion: solo la tanda 0 (los pilotos siguen `main`).
    await recordRelease(store, V1, 0, NOW);
    expect((await releaseGate(store, V1)).gate).toBe("pilots_pending");
    await advance(store, "piloto", ["deploying", "verifying"]);
    expect((await releaseGate(store, V1)).canPromote).toBe(false);
    await advance(store, "piloto", ["succeeded"]);
    const ready = await releaseGate(store, V1);
    expect(ready).toMatchObject({
      gate: "ready_to_promote",
      canPromote: true,
      promoteCommand: "git push origin main:release",
    });
    // Paso 3: tras `git push origin main:release` se registra la tanda 1 y la liberacion queda "promoting".
    await recordRelease(store, V1, 1, NOW);
    expect(await releaseGate(store, V1)).toMatchObject({ gate: "promoting", canPromote: false });
  });

  it("si falla un piloto no se promueve y se pide el rollback de los pilotos", async () => {
    const store = new MemoryReleaseStore();
    await recordRelease(store, V1, null, NOW);
    await advance(store, "piloto", ["deploying", "failed"]);
    const gate = await releaseGate(store, V1);
    expect(gate).toMatchObject({
      gate: "pilots_failed",
      canPromote: false,
      promoteCommand: null,
      rollback: ["piloto"],
    });
  });

  it("si falla el resto, el rollback es solo de los sitios que fallaron", async () => {
    const store = new MemoryReleaseStore();
    await recordRelease(store, V1, null, NOW);
    await advance(store, "piloto", ["deploying", "verifying", "succeeded"]);
    await advance(store, "cliente-a", ["deploying", "verifying", "succeeded"]);
    await advance(store, "cliente-b", ["deploying", "failed"]);
    const gate = await releaseGate(store, V1);
    expect(gate).toMatchObject({ gate: "rest_failed", rollback: ["cliente-b"] });
  });

  it("valida las transiciones y el smoke con los contratos compartidos", async () => {
    const store = new MemoryReleaseStore();
    await recordRelease(store, V1, null, NOW);
    // pending -> succeeded no es una arista valida.
    await expect(
      updateRelease(
        store,
        { version: V1, slug: "piloto", status: "succeeded", smoke: null, rolledBackTo: null },
        NOW,
      ),
    ).rejects.toThrow(/Transicion/);
    // Un smoke test en rojo no puede acompañar un despliegue exitoso.
    await advance(store, "piloto", ["deploying", "verifying"]);
    const red = await runSmoke(
      "release",
      {
        siteUrl: "https://x.test",
        legacyHost: null,
        listingPath: null,
        version: V1,
        attested: new Set(),
      },
      (() => Promise.resolve(new Response("", { status: 500 }))) as typeof fetch,
      () => NOW,
    );
    await expect(
      updateRelease(
        store,
        { version: V1, slug: "piloto", status: "succeeded", smoke: red, rolledBackTo: null },
        NOW,
      ),
    ).rejects.toBeInstanceOf(UsageError);
    // rolledBackTo solo con rolled_back.
    await expect(
      updateRelease(
        store,
        { version: V1, slug: "piloto", status: "failed", smoke: null, rolledBackTo: "abcdef1" },
        NOW,
      ),
    ).rejects.toBeInstanceOf(UsageError);
    await expect(
      updateRelease(
        store,
        { version: V1, slug: "inexistente", status: "deploying", smoke: null, rolledBackTo: null },
        NOW,
      ),
    ).rejects.toBeInstanceOf(UsageError);
  });
});

describe("pnpm release (CLI)", () => {
  const env = { MIGRATOR_DATABASE_URL: "postgresql://unused" };

  it("record + gate de punta a punta con exit codes", async () => {
    const store = new MemoryReleaseStore();
    const lines: string[] = [];
    const run = (argv: string[]) =>
      releaseMain(
        argv,
        env,
        "/",
        (l) => void lines.push(l),
        () => store,
        () => NOW,
      );
    expect(await run(["record", "--version", V1])).toBe(0);
    expect(
      await run(["update", "--version", V1, "--tenant", "piloto", "--status", "deploying"]),
    ).toBe(0);
    expect(await run(["update", "--version", V1, "--tenant", "piloto", "--status", "failed"])).toBe(
      0,
    );
    expect(await run(["gate", "--version", V1])).toBe(3);
    expect(lines.join("\n")).toContain("pilots_failed");
    expect(lines.join("\n")).toContain("Instant rollback en Vercel de: piloto");
  });

  it("uso invalido: exit 2 sin tocar la base", async () => {
    const store = new MemoryReleaseStore();
    const run = (argv: string[], e: Record<string, string> = env) =>
      releaseMain(
        argv,
        e,
        "/",
        () => undefined,
        () => store,
        () => NOW,
      );
    expect(await run([])).toBe(2);
    expect(await run(["record"])).toBe(2);
    expect(await run(["record", "--version", "xx"])).toBe(2);
    expect(await run(["record", "--version", V1], {})).toBe(2);
    expect(await run(["borrar", "--version", V1])).toBe(2);
    expect(store.rows).toHaveLength(0);
  });
});
