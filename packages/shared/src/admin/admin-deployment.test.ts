import { describe, expect, it } from "vitest";
import {
  DEPLOYMENT_STATUSES,
  DEPLOYMENT_TRANSITIONS,
  DeployTargetDtoSchema,
  DeploymentDtoSchema,
  DeploymentListQuerySchema,
  GitCommitSchema,
  RELEASE_BRANCHES,
  RELEASE_GATES,
  RecordDeploymentSchema,
  ReleaseDtoSchema,
  UpdateDeploymentSchema,
  WaveSchema,
  canPromoteRelease,
  checkDeploymentTransition,
  computeReleaseGate,
  isCanaryWave,
  releaseBranchForWave,
  releaseRollbackTargets,
  toReleaseDto,
  type DeploymentStatus,
} from "../index.js";
import {
  COMMIT_A,
  COMMIT_B,
  T_ID,
  passingOnboardingSmoke,
  passingReleaseSmoke,
  validDeployment,
} from "./admin.fixtures.js";

describe("liberación con dos ramas: tandas y ramas (D4, MVP)", () => {
  it("solo existen las ramas main y release; las tandas son 0 (piloto) y 1 (resto)", () => {
    expect([...RELEASE_BRANCHES]).toEqual(["main", "release"]);
    expect(WaveSchema.safeParse(0).success).toBe(true);
    expect(WaveSchema.safeParse(1).success).toBe(true);
    for (const bad of [2, 3, -1, 0.5, "1", null, Number.NaN]) {
      expect(WaveSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("la rama sigue a la tanda; solo la 0 es canary", () => {
    expect(releaseBranchForWave(0)).toBe("main");
    expect(releaseBranchForWave(1)).toBe("release");
    expect(isCanaryWave(0)).toBe(true);
    expect(isCanaryWave(1)).toBe(false);
  });
});

describe("commit liberado (Deployment.version, x-smartprop-version)", () => {
  it.each([COMMIT_A, COMMIT_B, "abcdef0"])("acepta %s", (v) => {
    expect(GitCommitSchema.safeParse(v).success).toBe(true);
  });

  it.each([
    ["mayúsculas", "A1B2C3D"],
    ["muy corto", "a1b2c3"],
    ["muy largo", "a".repeat(41)],
    ["no hexadecimal", "a1b2c3g"],
    ["con inyección", "a1b2c3d; rm -rf /"],
    ["con espacio", "a1b2c3d "],
    ["etiqueta en vez de commit", "v1.2.3"],
    ["vacío", ""],
  ])("rechaza %s", (_caso, v) => {
    expect(GitCommitSchema.safeParse(v).success).toBe(false);
  });
});

describe("estados del despliegue", () => {
  it("la matriz cubre todos los estados y rolled_back es final", () => {
    expect(Object.keys(DEPLOYMENT_TRANSITIONS).sort()).toEqual([...DEPLOYMENT_STATUSES].sort());
    expect(DEPLOYMENT_TRANSITIONS.rolled_back).toEqual([]);
  });

  it("todas las aristas: solo las de la matriz se aceptan", () => {
    for (const from of DEPLOYMENT_STATUSES) {
      for (const to of DEPLOYMENT_STATUSES) {
        const allowed = DEPLOYMENT_TRANSITIONS[from].includes(to);
        const r = checkDeploymentTransition(from, to);
        expect(r.ok, `${from} -> ${to}`).toBe(allowed);
        if (!r.ok) expect(r.code).toBe("INVALID_TRANSITION");
      }
    }
  });

  it.each([
    ["pending", "deploying"],
    ["deploying", "verifying"],
    ["verifying", "succeeded"],
    ["verifying", "failed"],
    ["failed", "rolled_back"],
    ["succeeded", "rolled_back"],
  ] as const)("camino feliz y rollback: %s -> %s", (from, to) => {
    expect(checkDeploymentTransition(from, to).ok).toBe(true);
  });

  it.each([
    ["pending", "succeeded"],
    ["deploying", "succeeded"],
    ["succeeded", "failed"],
    ["rolled_back", "pending"],
    ["failed", "succeeded"],
  ] as const)("no se salta pasos ni se resucita: %s -> %s", (from, to) => {
    expect(checkDeploymentTransition(from, to).ok).toBe(false);
  });
});

describe("DTO de despliegue", () => {
  it("válido: exitoso en un piloto; fallido en el resto; revertido con la versión a la que volvió", () => {
    expect(DeploymentDtoSchema.safeParse(validDeployment()).success).toBe(true);
    expect(
      DeploymentDtoSchema.safeParse(
        validDeployment({ wave: 1, branch: "release", status: "failed", smoke: null }),
      ).success,
    ).toBe(true);
    expect(
      DeploymentDtoSchema.safeParse(
        validDeployment({ status: "rolled_back", rolledBackTo: COMMIT_B, smoke: null }),
      ).success,
    ).toBe(true);
    expect(
      DeploymentDtoSchema.safeParse(
        validDeployment({ status: "deploying", finishedAt: null, smoke: null }),
      ).success,
    ).toBe(true);
  });

  it.each([
    ["rama que no corresponde a la tanda", { wave: 1, branch: "main" }],
    ["piloto en release", { wave: 0, branch: "release" }],
    ["terminado sin fecha de fin", { finishedAt: null }],
    ["en curso con fecha de fin", { status: "verifying" }],
    ["smoke de onboarding en un despliegue", { smoke: passingOnboardingSmoke() }],
    ["versión a la que volvió sin estar revertido", { rolledBackTo: COMMIT_B }],
    ["estado desconocido", { status: "cancelled" }],
    ["commit inválido", { version: "latest" }],
    ["tanda 2", { wave: 2, branch: "release" }],
  ])("rechaza %s", (_caso, patch) => {
    expect(DeploymentDtoSchema.safeParse(validDeployment(patch)).success).toBe(false);
  });

  it("no expone tokens de Vercel ni URLs de build", () => {
    const parsed = DeploymentDtoSchema.parse({
      ...validDeployment(),
      vercelToken: "tok",
      buildUrl: "https://vercel.com/x",
    });
    expect(parsed).not.toHaveProperty("vercelToken");
    expect(parsed).not.toHaveProperty("buildUrl");
  });

  it("listado: defaults y filtros validados", () => {
    expect(DeploymentListQuerySchema.parse({})).toMatchObject({ page: 1, order: "desc" });
    expect(
      DeploymentListQuerySchema.safeParse({
        version: COMMIT_A,
        status: "failed",
        branch: "release",
        tenantId: T_ID,
      }).success,
    ).toBe(true);
    for (const bad of [
      { version: "xyz" },
      { status: "x" },
      { branch: "develop" },
      { tenantId: "mohr" },
    ]) {
      expect(DeploymentListQuerySchema.safeParse(bad).success).toBe(false);
    }
  });

  it("destinos de despliegue: https y tanda del MVP", () => {
    const target = {
      tenantId: T_ID,
      vercelProjectId: "prj_1",
      siteUrl: "https://mohr.com.ar",
      wave: 0,
      branch: "main",
    };
    expect(DeployTargetDtoSchema.safeParse(target).success).toBe(true);
    expect(
      DeployTargetDtoSchema.safeParse({ ...target, siteUrl: "http://mohr.com.ar" }).success,
    ).toBe(false);
    expect(DeployTargetDtoSchema.safeParse({ ...target, wave: 4 }).success).toBe(false);
  });
});

describe("registrar y avanzar un despliegue", () => {
  it("registrar: solo la versión; el tenant va en la ruta", () => {
    expect(RecordDeploymentSchema.safeParse({ version: COMMIT_A }).success).toBe(true);
    expect(RecordDeploymentSchema.safeParse({ version: COMMIT_A, tenantId: T_ID }).success).toBe(
      false,
    );
    expect(
      RecordDeploymentSchema.safeParse({ version: COMMIT_A, status: "succeeded" }).success,
    ).toBe(false);
    expect(RecordDeploymentSchema.safeParse({}).success).toBe(false);
  });

  it("avanzar: éxito con smoke verde; fallo con smoke rojo; rollback con la versión a la que volvió", () => {
    expect(
      UpdateDeploymentSchema.safeParse({ status: "succeeded", smoke: passingReleaseSmoke() })
        .success,
    ).toBe(true);
    const red = {
      ...passingReleaseSmoke(),
      passed: false,
      checks: passingReleaseSmoke().checks.map((c, i) => (i === 0 ? { ...c, passed: false } : c)),
    };
    expect(UpdateDeploymentSchema.safeParse({ status: "failed", smoke: red }).success).toBe(true);
    expect(
      UpdateDeploymentSchema.safeParse({ status: "rolled_back", rolledBackTo: COMMIT_B }).success,
    ).toBe(true);
    expect(UpdateDeploymentSchema.safeParse({ status: "deploying" }).success).toBe(true);
  });

  it.each([
    [
      "éxito con el smoke test en rojo",
      { status: "succeeded", smoke: { ...passingReleaseSmoke(), passed: false } },
    ],
    [
      "smoke test en un estado que no terminó",
      { status: "deploying", smoke: passingReleaseSmoke() },
    ],
    ["smoke de onboarding", { status: "succeeded", smoke: passingOnboardingSmoke() }],
    ["versión de vuelta sin rollback", { status: "failed", rolledBackTo: COMMIT_B }],
    ["campo de más", { status: "failed", tenantId: T_ID }],
    ["estado inválido", { status: "ok" }],
  ])("rechaza %s", (_caso, body) => {
    expect(UpdateDeploymentSchema.safeParse(body).success).toBe(false);
  });
});

describe("compuerta de la liberación (L10): pilotos primero, luego el resto", () => {
  const d = (tenantId: string, wave: number, status: DeploymentStatus) => ({
    tenantId,
    wave,
    status,
  });
  const P1 = "550e8400-e29b-41d4-a716-4466554400a1";
  const P2 = "550e8400-e29b-41d4-a716-4466554400a2";
  const R1 = "550e8400-e29b-41d4-a716-4466554400b1";
  const R2 = "550e8400-e29b-41d4-a716-4466554400b2";

  it.each([
    ["sin despliegues", [], "pilots_pending"],
    ["pilotos en curso", [d(P1, 0, "deploying"), d(P2, 0, "pending")], "pilots_pending"],
    [
      "un piloto verde y otro verificando",
      [d(P1, 0, "succeeded"), d(P2, 0, "verifying")],
      "pilots_pending",
    ],
    ["un piloto falló", [d(P1, 0, "succeeded"), d(P2, 0, "failed")], "pilots_failed"],
    ["un piloto revertido", [d(P1, 0, "succeeded"), d(P2, 0, "rolled_back")], "pilots_failed"],
    [
      "pilotos verdes, resto sin registrar",
      [d(P1, 0, "succeeded"), d(P2, 0, "succeeded")],
      "ready_to_promote",
    ],
    [
      "resto en curso",
      [d(P1, 0, "succeeded"), d(R1, 1, "deploying"), d(R2, 1, "succeeded")],
      "promoting",
    ],
    [
      "resto completo",
      [d(P1, 0, "succeeded"), d(R1, 1, "succeeded"), d(R2, 1, "succeeded")],
      "promoted",
    ],
    [
      "falló un sitio del resto",
      [d(P1, 0, "succeeded"), d(R1, 1, "succeeded"), d(R2, 1, "failed")],
      "rest_failed",
    ],
    ["resto revertido", [d(P1, 0, "succeeded"), d(R1, 1, "rolled_back")], "rest_failed"],
    ["resto desplegado sin pilotos", [d(R1, 1, "succeeded")], "pilots_pending"],
  ] as const)("computeReleaseGate: %s -> %s", (_caso, deployments, expected) => {
    expect(computeReleaseGate(deployments)).toBe(expected);
    expect(RELEASE_GATES).toContain(expected);
  });

  it("solo se promueve (git push origin main:release) con todos los pilotos en verde", () => {
    expect(canPromoteRelease([d(P1, 0, "succeeded"), d(P2, 0, "succeeded")])).toBe(true);
    expect(canPromoteRelease([d(P1, 0, "succeeded"), d(P2, 0, "verifying")])).toBe(false);
    expect(canPromoteRelease([d(P1, 0, "failed")])).toBe(false);
    expect(canPromoteRelease([])).toBe(false);
    expect(canPromoteRelease([d(P1, 0, "succeeded"), d(R1, 1, "deploying")])).toBe(false);
  });

  it("rollback: si fallan los pilotos, los pilotos ya desplegados; si falla el resto, solo los que fallaron", () => {
    expect(
      releaseRollbackTargets([d(P1, 0, "succeeded"), d(P2, 0, "failed"), d(R1, 1, "pending")]),
    ).toEqual([P1, P2].sort());
    expect(releaseRollbackTargets([d(P1, 0, "rolled_back"), d(P2, 0, "failed")])).toEqual([P2]);
    expect(
      releaseRollbackTargets([d(P1, 0, "succeeded"), d(R1, 1, "succeeded"), d(R2, 1, "failed")]),
    ).toEqual([R2]);
    expect(releaseRollbackTargets([d(P1, 0, "succeeded"), d(R1, 1, "succeeded")])).toEqual([]);
    expect(releaseRollbackTargets([d(P1, 0, "deploying")])).toEqual([]);
  });

  it("resumen de la liberación: válido y con los conteos de cada grupo", () => {
    const dto = toReleaseDto(COMMIT_A, [
      d(P1, 0, "succeeded"),
      d(R1, 1, "deploying"),
      d(R2, 1, "failed"),
    ]);
    expect(ReleaseDtoSchema.safeParse(dto).success).toBe(true);
    expect(dto).toMatchObject({
      gate: "rest_failed",
      canPromote: false,
      pilots: { total: 1, succeeded: 1 },
      rest: { total: 2, failed: 1, inProgress: 1 },
    });
    expect(ReleaseDtoSchema.safeParse({ ...dto, gate: "waves_pending" }).success).toBe(false);
    expect(ReleaseDtoSchema.safeParse({ ...dto, version: "main" }).success).toBe(false);
  });

  it("la liberación por tandas con GitHub Actions no existe en el contrato (fuera del MVP-A)", () => {
    expect(Object.keys(DeploymentDtoSchema.shape)).not.toContain("waves");
    expect(RELEASE_GATES).not.toContain("wave_2_pending" as never);
  });
});
