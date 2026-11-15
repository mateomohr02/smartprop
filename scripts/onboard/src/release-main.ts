import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { parseArgs } from "node:util";
import { WaveSchema, TenantSlugSchema } from "@smartprop/shared";
import { UsageError } from "./errors.js";
import { recordRelease, releaseGate, updateRelease, type ReleaseStore } from "./release.js";
import { PgReleaseStore } from "./release.pg.js";

export const RELEASE_USAGE = `Uso: pnpm release <comando> [opciones]

  record --version <commit> [--wave 0|1]
      registra un Deployment pending por tenant activo (todos, o solo la tanda indicada)
  update --version <commit> --tenant <slug> --status <deploying|verifying|succeeded|failed|rolled_back>
         [--smoke-file <json>] [--rolled-back-to <commit>]
      avanza un despliegue (valida la transicion y el smoke test de liberacion)
  gate --version <commit>
      estado de la liberacion (L10): pilotos pendientes/fallaron, lista para promover, promoviendo...

Usa MIGRATOR_DATABASE_URL (rol de migraciones). Este comando NO hace el push a release ni el rollback en Vercel:
dice cuando se puede (\`git push origin main:release\`) y a quien hacerle instant rollback.
Exit 0 ok · 1 error · 2 uso invalido · 3 (gate) la liberacion no puede seguir (pilotos o resto fallaron)`;

export async function releaseMain(
  argv: readonly string[],
  env: Record<string, string | undefined>,
  cwd: string,
  log: (line: string) => void,
  storeFactory: (url: string) => ReleaseStore = (url) => new PgReleaseStore(url),
  now: () => Date = () => new Date(),
): Promise<0 | 1 | 2 | 3> {
  let store: ReleaseStore | null = null;
  try {
    const [command, ...rest] = argv;
    if (command === undefined || command === "--help" || command === "-h") {
      log(RELEASE_USAGE);
      return command === undefined ? 2 : 0;
    }
    let parsed;
    try {
      parsed = parseArgs({
        args: rest,
        allowPositionals: false,
        options: {
          version: { type: "string" },
          wave: { type: "string" },
          tenant: { type: "string" },
          status: { type: "string" },
          "smoke-file": { type: "string" },
          "rolled-back-to": { type: "string" },
        },
      });
    } catch (error) {
      throw new UsageError(error instanceof Error ? error.message : "argumentos invalidos");
    }
    const v = parsed.values;
    if (v.version === undefined) throw new UsageError("Falta --version <commit>");
    const url = env["MIGRATOR_DATABASE_URL"];
    if (!url) throw new UsageError("Falta MIGRATOR_DATABASE_URL (rol de migraciones)");

    if (command === "record") {
      let wave: number | null = null;
      if (v.wave !== undefined) {
        wave = Number(v.wave);
        if (!WaveSchema.safeParse(wave).success)
          throw new UsageError("--wave debe ser 0 (piloto) o 1 (resto)");
      }
      store = storeFactory(url);
      const r = await recordRelease(store, v.version, wave, now());
      log(
        `Version ${v.version}: ${String(r.created.length)} despliegue(s) registrado(s), ${String(r.existing.length)} ya existian.`,
      );
      for (const slug of r.created) log(`  + ${slug}`);
      return 0;
    }

    if (command === "update") {
      const slug = TenantSlugSchema.safeParse(v.tenant);
      if (!slug.success) throw new UsageError("Falta --tenant <slug>");
      if (v.status === undefined) throw new UsageError("Falta --status");
      let smoke: unknown = null;
      if (v["smoke-file"] !== undefined) {
        const path = isAbsolute(v["smoke-file"]) ? v["smoke-file"] : resolve(cwd, v["smoke-file"]);
        try {
          smoke = JSON.parse(readFileSync(path, "utf8"));
        } catch {
          throw new UsageError("--smoke-file no se pudo leer o no es JSON");
        }
      }
      store = storeFactory(url);
      const r = await updateRelease(
        store,
        {
          version: v.version,
          slug: slug.data,
          status: v.status,
          smoke,
          rolledBackTo: v["rolled-back-to"] ?? null,
        },
        now(),
      );
      log(`${slug.data} ${v.version}: ${r.from} -> ${r.to}`);
      return 0;
    }

    if (command === "gate") {
      store = storeFactory(url);
      const g = await releaseGate(store, v.version);
      log(`Liberacion ${v.version}: ${g.gate}`);
      if (g.promoteCommand) log(`  Se puede promover al resto: ${g.promoteCommand}`);
      if (g.rollback.length > 0) log(`  Instant rollback en Vercel de: ${g.rollback.join(", ")}`);
      return g.gate === "pilots_failed" || g.gate === "rest_failed" ? 3 : 0;
    }

    throw new UsageError(`Comando desconocido: ${command}`);
  } catch (error) {
    if (error instanceof UsageError) {
      log(`Error de uso: ${error.message}`);
      return 2;
    }
    log(`Error inesperado (${error instanceof Error ? error.name : "Error"}).`);
    return 1;
  } finally {
    await store?.close();
  }
}
