import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import requireDocker from "../../apps/api/test-utils/require-docker";
import { FEATURES_FILE_ENV, writeFeatures } from "./support/features";
import { LOGIN_LEDGER_ENV, readLedger, summarize } from "./support/login-budget";
import { REVALIDATION_LEDGER_ENV } from "./support/revalidation-ledger";
import { assertPortsFree, PortConfigError } from "./support/ports";
import { provision, type Provisioned } from "./support/provision";
import { WORLD_FILE_ENV } from "./support/world";

/**
 * Compuerta E2E (`pnpm test:e2e`):
 *   1. exige Docker (si no responde, FALLA con un mensaje claro: sin base real no hay E2E);
 *   2. levanta un Postgres 16 real y efimero, crea los roles, migra y siembra el mundo (A, B, superadmin);
 *   3. ejecuta Playwright, que arranca las 4 piezas (API con el rol `app`, smartprop, sitios A y B);
 *   4. baja el Postgres y borra el archivo del mundo, pase lo que pase.
 * Los argumentos extra se pasan a Playwright: `pnpm test:e2e -- specs/e2e-04-login.spec.ts`.
 */
async function main(): Promise<number> {
  try {
    // Primero lo barato: un puerto ocupado (otra corrida) falla antes de levantar Postgres.
    await assertPortsFree();
  } catch (error) {
    console.error(error instanceof PortConfigError ? error.message : String(error));
    return 1;
  }
  try {
    await requireDocker();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }

  let provisioned: Provisioned | undefined;
  const dir = mkdtempSync(join(tmpdir(), "smartprop-e2e-"));
  const cleanup = async (): Promise<void> => {
    rmSync(dir, { recursive: true, force: true });
    await provisioned?.stop();
  };
  const onSignal = (): void => {
    void cleanup().finally(() => process.exit(130));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  try {
    provisioned = await provision();
    const worldFile = join(dir, "world.json");
    writeFileSync(worldFile, JSON.stringify(provisioned.world), { mode: 0o600 });

    // Features de la segunda API (solo Omega): empieza con el segundo idioma; las pruebas la cambian.
    const featuresFile = join(dir, "features.json");
    writeFeatures(featuresFile, provisioned.world.tenants.F.id, ["i18n"]);

    // Libro de logins de la corrida (todos los procesos de Playwright anotan aca): ver support/login-budget.ts.
    const ledger = join(dir, "login-ledger.jsonl");
    writeFileSync(ledger, "");
    // Libro de revalidaciones de los sitios (espera de la segunda invalidacion): ver support/revalidation-ledger.ts.
    const revalidations = join(dir, "revalidation-ledger.jsonl");
    writeFileSync(revalidations, "");
    const extra = process.argv.slice(2).filter((arg) => arg !== "--");
    return await new Promise<number>((resolve, reject) => {
      const child = spawn("pnpm", ["exec", "playwright", "test", ...extra], {
        stdio: "inherit",
        shell: process.platform === "win32",
        env: {
          ...process.env,
          [WORLD_FILE_ENV]: worldFile,
          [FEATURES_FILE_ENV]: featuresFile,
          [LOGIN_LEDGER_ENV]: ledger,
          [REVALIDATION_LEDGER_ENV]: revalidations,
        },
      });
      child.once("error", reject);
      child.once("exit", (code) => {
        // Cuantos logins con contrasena hizo cada cuenta (ver support/login-budget.ts): deja a la vista un exceso aunque no haya fallado.
        const lines = summarize(readLedger(ledger)).slice(0, 12);
        if (lines.length > 0) {
          process.stdout.write(
            `\nLogins con contrasena por cuenta (mayores):\n  ${lines.join("\n  ")}\n`,
          );
        }
        resolve(code ?? 1);
      });
    });
  } catch (error) {
    console.error(
      `No se pudo preparar el entorno E2E: ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  } finally {
    await cleanup();
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
