import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PRODUCTION_BRANCH_BY_WAVE,
  SITE_ENV_VARS,
  VERCEL_PROJECT_SETTINGS,
} from "./vercel-template.js";

/**
 * La configuracion de despliegue son ARCHIVOS (sin ejecutar nada contra servicios reales). Estas pruebas
 * verifican sus invariantes: que no se desincronicen con el codigo, que no lleven secretos y que respeten la
 * separacion de credenciales (D23: la unica credencial con DDL no esta en web ni en worker).
 */
const ROOT = new URL("../../../", import.meta.url);
const read = (path: string): string => readFileSync(fileURLToPath(new URL(path, ROOT)), "utf8");
const json = <T = Record<string, unknown>>(path: string): T => JSON.parse(read(path)) as T;

interface Railway {
  build: { builder: string; buildCommand: string; watchPatterns: string[] };
  deploy: {
    startCommand: string;
    numReplicas: number;
    healthcheckPath?: string;
    restartPolicyType: string;
  };
}

describe("Railway: web x2, worker x1 y release (mismo codigo)", () => {
  const web = json<Railway>("infra/railway/api-web.railway.json");
  const worker = json<Railway>("infra/railway/api-worker.railway.json");
  const release = json<Railway>("infra/railway/api-release.railway.json");

  it("la API tiene 2 replicas con healthcheck y el worker 1 sin puerto", () => {
    expect(web.deploy).toMatchObject({
      numReplicas: 2,
      healthcheckPath: "/health",
      startCommand: "pnpm --filter @smartprop/api start",
    });
    expect(worker.deploy.numReplicas).toBe(1);
    expect(worker.deploy.healthcheckPath).toBeUndefined();
    expect(worker.deploy.startCommand).toBe("pnpm --filter @smartprop/api run start:worker");
  });

  it("los comandos de arranque existen como scripts de la API", () => {
    const scripts = json<{ scripts: Record<string, string> }>("apps/api/package.json").scripts;
    expect(scripts["start"]).toBe("node dist/server.js");
    expect(scripts["start:worker"]).toBe("node dist/worker/worker.js");
  });

  it("el comando de release es `pnpm db:deploy`: migraciones + particiones, una sola vez y sin reintentos", () => {
    expect(release.deploy).toMatchObject({
      startCommand: "pnpm db:deploy",
      numReplicas: 1,
      restartPolicyType: "NEVER",
    });
    expect(json<{ scripts: Record<string, string> }>("package.json").scripts["db:deploy"]).toBe(
      "pnpm --filter @smartprop/api run db:deploy",
    );
    const apiDeploy = json<{ scripts: Record<string, string> }>("apps/api/package.json").scripts[
      "db:deploy"
    ]!;
    // Compilado (node dist/...): el servicio `release` de Railway puede no tener devDependencies (no hay `tsx`).
    expect(apiDeploy).toContain("node dist/db/migrate.js up");
    expect(apiDeploy).toContain("node dist/db/ensure-partitions.js");
    expect(apiDeploy).not.toContain("tsx");
  });

  it("los tres compilan el mismo codigo y solo se reconstruyen cuando cambia lo que usan", () => {
    for (const config of [web, worker, release]) {
      expect(config.build.buildCommand).toContain("--filter=@smartprop/api...");
      expect(config.build.watchPatterns).toContain("packages/shared/**");
    }
    expect(web.build.watchPatterns).toContain("apps/api/**");
    // Un cambio solo en apps/site o apps/smartprop no redespliega la API (D4: watch paths).
    for (const pattern of web.build.watchPatterns)
      expect(pattern).not.toMatch(/apps\/(site|smartprop)/);
  });

  it("los archivos no llevan secretos ni URLs de conexion", () => {
    for (const file of ["api-web", "api-worker", "api-release"]) {
      expect(read(`infra/railway/${file}.railway.json`)).not.toMatch(
        /postgres(ql)?:\/\/|password|secret|token|api[_-]?key/i,
      );
    }
  });
});

describe("variables de entorno por servicio", () => {
  interface Matrix {
    services: Record<string, { config: string; required: string[] }>;
    neverInRuntimeServices: string[];
  }
  const matrix = json<unknown>("infra/railway/env-matrix.json") as Matrix;
  const apiEnvSource = read("apps/api/src/config/env.ts");

  it("cada variable requerida existe en el esquema de entorno de la API (sin typos)", () => {
    for (const [service, { required }] of Object.entries(matrix.services)) {
      for (const name of required) {
        expect(apiEnvSource, `${name} (${service})`).toMatch(new RegExp(`\\b${name}\\b`));
      }
    }
  });

  it("la credencial con DDL solo esta en el servicio release; web y worker usan el rol app", () => {
    const { web, worker, release } = matrix.services;
    for (const runtime of [web!, worker!]) {
      for (const forbidden of matrix.neverInRuntimeServices)
        expect(runtime.required).not.toContain(forbidden);
      expect(runtime.required).toContain("DATABASE_URL");
    }
    expect(release!.required).toEqual(["MIGRATOR_DATABASE_URL"]);
  });

  it("cada servicio apunta a un archivo de configuracion que existe", () => {
    for (const { config } of Object.values(matrix.services))
      expect(() => read(config)).not.toThrow();
  });

  it(".env.example documenta cada variable y NINGUN secreto trae valor", () => {
    const lines = read(".env.example").split(/\r?\n/);
    const documented = new Set<string>();
    for (const raw of lines) {
      const match = /^#?\s*([A-Z][A-Z0-9_]*)=(.*)$/.exec(raw);
      if (!match) continue;
      const [, name, rest] = match;
      documented.add(name!);
      const value = rest!.replace(/\s+#.*$/, "").trim();
      if (
        /(SECRET|KEY|PASSWORD|TOKEN|SALT)/.test(name!) &&
        !/^(TEST_)?POSTGRES_PASSWORD$/.test(name!)
      ) {
        expect(value, `${name} no debe tener valor en .env.example`).toBe("");
      }
    }
    for (const { required } of Object.values(matrix.services)) {
      for (const name of required)
        expect(documented.has(name), `${name} falta en .env.example`).toBe(true);
    }
    for (const name of [
      "TENANT_ID",
      "API_URL",
      "REVALIDATE_SECRET",
      "SITE_API_KEY",
      "NEXT_PUBLIC_SITE_URL",
      "VERCEL_TOKEN",
      "PREVIEW_PASSWORD",
    ]) {
      expect(documented.has(name), name).toBe(true);
    }
  });
});

describe("Vercel: proyecto por tenant", () => {
  const template = json<{
    rootDirectory: string;
    framework: string;
    commandForIgnoringBuildStep: string;
    productionBranchByWave: Record<string, string>;
    environmentVariables: { key: string; type: string; target: string[]; source: string }[];
  }>("infra/vercel/project.template.json");

  it("el documento coincide con lo que ejecuta el script", () => {
    expect(template).toMatchObject({
      framework: VERCEL_PROJECT_SETTINGS.framework,
      rootDirectory: VERCEL_PROJECT_SETTINGS.rootDirectory,
      commandForIgnoringBuildStep: VERCEL_PROJECT_SETTINGS.commandForIgnoringBuildStep,
      productionBranchByWave: {
        "0": PRODUCTION_BRANCH_BY_WAVE[0],
        "1": PRODUCTION_BRANCH_BY_WAVE[1],
      },
    });
    expect(template.environmentVariables).toEqual(
      SITE_ENV_VARS.map((v) => ({
        key: v.key,
        type: v.type,
        target: [...v.target],
        source: v.source,
      })),
    );
  });

  it("D4: Root Directory apps/site y Ignored Build Step de turbo", () => {
    expect(VERCEL_PROJECT_SETTINGS.rootDirectory).toBe("apps/site");
    expect(VERCEL_PROJECT_SETTINGS.commandForIgnoringBuildStep).toBe(
      "npx turbo-ignore @smartprop/site",
    );
  });

  it("los secretos son sensitive y nunca NEXT_PUBLIC_ (no llegan al navegador); NEXT_PUBLIC_ nunca es secreto", () => {
    for (const v of SITE_ENV_VARS) {
      const secret = /SECRET|KEY/.test(v.key);
      expect(v.type === "sensitive", v.key).toBe(secret);
      if (secret) expect(v.key.startsWith("NEXT_PUBLIC_"), v.key).toBe(false);
    }
  });

  it("las variables que lee el sitio estan todas en la plantilla", () => {
    const siteEnv = read("apps/site/src/config/env.ts");
    for (const key of [
      "API_URL",
      "TENANT_ID",
      "SITE_API_KEY",
      "REVALIDATE_SECRET",
      "NEXT_PUBLIC_SITE_URL",
    ]) {
      expect(siteEnv).toContain(key);
      expect(SITE_ENV_VARS.map((v) => v.key)).toContain(key);
    }
  });

  it("el archivo no lleva valores de secretos", () => {
    expect(read("infra/vercel/project.template.json")).not.toMatch(/"value"\s*:/);
  });
});

describe("raiz del repo", () => {
  it("expone los comandos del script y del release", () => {
    const scripts = json<{ scripts: Record<string, string> }>("package.json").scripts;
    expect(scripts["onboard"]).toContain("onboard-cli.ts");
    expect(scripts["onboard:smoke"]).toContain("smoke-cli.ts");
    expect(scripts["release"]).toContain("release-cli.ts");
  });
});
