import { parseArgs } from "node:util";
import {
  GitCommitSchema,
  SMOKE_CHECKS,
  SmokeProfileSchema,
  TenantSlugSchema,
  releaseBranchForWave,
  type SmokeCheck,
} from "@smartprop/shared";
import pg from "pg";
import { z } from "zod";
import { UsageError } from "./errors.js";
import { formatSmoke, runSmoke } from "./smoke.js";

export const SMOKE_USAGE = `Uso: pnpm onboard:smoke <slug> [opciones]

  --profile <onboarding|release>   por defecto onboarding
  --base-url <https://...>         por defecto https://<dominio del tenant>
  --legacy-host <host>             host *.vercel.app que debe redirigir con 301 (por defecto smartprop-<slug>.vercel.app)
  --listing <ruta>                 una propiedad publicada (perfil release)
  --version <commit>               commit liberado (perfil release)
  --attest <a,b>                   confirma a mano: lead_test_received, email_test_sent

Solo hace GET (y un POST vacio al beacon). Exit 0 si el smoke test esta verde, 1 si no, 2 por uso invalido.`;

/** `pnpm onboard:smoke <slug>`: smoke test de un tenant (NF-06). Lee el dominio del tenant con el rol de migraciones; no escribe nada. */
export async function smokeMain(
  argv: readonly string[],
  env: Record<string, string | undefined>,
  log: (line: string) => void,
  fetchImpl: typeof fetch = fetch,
): Promise<0 | 1 | 2> {
  try {
    if (argv.includes("--help")) {
      log(SMOKE_USAGE);
      return 0;
    }
    let parsed;
    try {
      parsed = parseArgs({
        args: [...argv],
        allowPositionals: true,
        options: {
          profile: { type: "string" },
          "base-url": { type: "string" },
          "legacy-host": { type: "string" },
          listing: { type: "string" },
          version: { type: "string" },
          attest: { type: "string" },
        },
      });
    } catch (error) {
      throw new UsageError(error instanceof Error ? error.message : "argumentos invalidos");
    }
    const slug = TenantSlugSchema.safeParse(parsed.positionals[0]);
    if (!slug.success || parsed.positionals.length !== 1)
      throw new UsageError("Falta el slug del tenant");
    const profile = SmokeProfileSchema.safeParse(parsed.values.profile ?? "onboarding");
    if (!profile.success) throw new UsageError("--profile debe ser onboarding o release");

    const attested = new Set<SmokeCheck>();
    for (const name of (parsed.values.attest ?? "").split(",").filter((s) => s !== "")) {
      if (name !== "lead_test_received" && name !== "email_test_sent") {
        throw new UsageError(
          `--attest solo admite lead_test_received y email_test_sent (recibio ${SMOKE_CHECKS.includes(name as SmokeCheck) ? name : "un valor desconocido"})`,
        );
      }
      attested.add(name);
    }
    let version: string | null = null;
    if (parsed.values.version !== undefined) {
      const r = GitCommitSchema.safeParse(parsed.values.version);
      if (!r.success)
        throw new UsageError("--version debe ser un commit (7 a 40 hex en minusculas)");
      version = r.data;
    }
    let siteUrl: string | null = null;
    if (parsed.values["base-url"] !== undefined) {
      const r = z.url({ protocol: /^https?$/ }).safeParse(parsed.values["base-url"]);
      if (!r.success) throw new UsageError("--base-url no es una URL valida");
      siteUrl = r.data.replace(/\/+$/, "");
    }
    const databaseUrl = env["MIGRATOR_DATABASE_URL"];
    if (siteUrl === null && !databaseUrl)
      throw new UsageError("Falta MIGRATOR_DATABASE_URL (o pase --base-url)");

    if (siteUrl === null) {
      const pool = new pg.Pool({ connectionString: databaseUrl!, max: 1 });
      try {
        const res = await pool.query<{ domain: string | null; wave: string | number | null }>(
          `SELECT "domain", "wave" FROM "Tenant" WHERE "slug" = $1`,
          [slug.data],
        );
        const row = res.rows[0];
        if (!row) throw new UsageError("No existe un tenant con ese slug");
        if (!row.domain) throw new UsageError("El tenant no tiene dominio propio cargado");
        siteUrl = `https://${row.domain}`;
        // La rama que sigue el tenant (informativo para quien libera).
        log(
          `Tenant ${slug.data}: ${row.domain} (rama ${releaseBranchForWave(Number(row.wave ?? 1))})`,
        );
      } finally {
        await pool.end();
      }
    }

    const result = await runSmoke(
      profile.data,
      {
        siteUrl,
        legacyHost: parsed.values["legacy-host"] ?? `smartprop-${slug.data}.vercel.app`,
        listingPath: parsed.values.listing ?? null,
        version,
        attested,
      },
      fetchImpl,
    );
    for (const line of formatSmoke(result)) log(line);
    return result.passed ? 0 : 1;
  } catch (error) {
    if (error instanceof UsageError) {
      log(`Error de uso: ${error.message}`);
      return 2;
    }
    log(`Error inesperado (${error instanceof Error ? error.name : "Error"}).`);
    return 1;
  }
}
