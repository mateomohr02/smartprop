import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import requireDocker from "../../apps/api/test-utils/require-docker";
import { PORT_OFFSETS } from "./ports";
import { FEATURES_FILE_ENV, writeFeatures } from "./support/features";
import { provision, type Provisioned } from "./support/provision";
import { WORLD_FILE_ENV } from "./support/world";

/**
 * `true` si nadie usa el puerto. Doble comprobacion, porque en Windows abrir `127.0.0.1:<p>` tiene exito aunque otro
 * proceso escuche en todas las interfaces (los servidores de la corrida lo hacen): (1) conectar al loopback (si responde,
 * esta ocupado) y (2) abrirlo SIN host, como lo abren los servidores.
 */
async function isFree(port: number): Promise<boolean> {
  const answers = await new Promise<boolean>((resolve) => {
    const probe = connect({ port, host: "127.0.0.1" });
    probe.once("connect", () => {
      probe.destroy();
      resolve(true);
    });
    probe.once("error", () => resolve(false));
  });
  if (answers) return false;
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, () => probe.close(() => resolve(true)));
  });
}

/**
 * Base de puertos de ESTA corrida: la que dejo el usuario en `E2E_PORT_BASE` o la primera cuyos siete puertos esten libres
 * (4100, la de siempre, y si otra corrida esta en curso, 5100, 6100...). Dos corridas a la vez ya no comparten servidores.
 */
async function pickPortBase(): Promise<{ base: number; release: () => void }> {
  const forced = process.env.E2E_PORT_BASE;
  if (forced) return { base: Number(forced), release: () => undefined };
  for (let base = 4100; base <= 9100; base += 1000) {
    // Reserva entre corridas que arrancan a la vez (los servidores se abren minutos despues, tras el build): un
    // archivo por base con el pid de quien la tomo; si ese proceso ya no existe, la reserva esta vencida.
    const lock = join(tmpdir(), `smartprop-e2e-ports-${String(base)}.lock`);
    if (existsSync(lock)) {
      const pid = Number(readFileSync(lock, "utf8"));
      if (Number.isInteger(pid) && pid !== process.pid && isAlive(pid)) continue;
    }
    const ports = Object.values(PORT_OFFSETS).map((offset) => base + offset);
    if (!(await Promise.all(ports.map(isFree))).every(Boolean)) continue;
    writeFileSync(lock, String(process.pid));
    return { base, release: () => rmSync(lock, { force: true }) };
  }
  throw new Error("No hay un juego de siete puertos libres para el E2E (bases 4100 a 9100)");
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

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
    await requireDocker();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }

  let provisioned: Provisioned | undefined;
  let releasePorts: () => void = () => undefined;
  const dir = mkdtempSync(join(tmpdir(), "smartprop-e2e-"));
  const cleanup = async (): Promise<void> => {
    releasePorts();
    rmSync(dir, { recursive: true, force: true });
    await provisioned?.stop();
  };
  const onSignal = (): void => {
    void cleanup().finally(() => process.exit(130));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  try {
    const ports = await pickPortBase();
    releasePorts = ports.release;
    const portBase = ports.base;
    provisioned = await provision();
    const worldFile = join(dir, "world.json");
    writeFileSync(worldFile, JSON.stringify(provisioned.world), { mode: 0o600 });

    // Features de la segunda API (solo Omega): empieza con el segundo idioma; las pruebas la cambian.
    const featuresFile = join(dir, "features.json");
    writeFeatures(featuresFile, provisioned.world.tenants.F.id, ["i18n"]);

    const extra = process.argv.slice(2).filter((arg) => arg !== "--");
    return await new Promise<number>((resolve, reject) => {
      const child = spawn("pnpm", ["exec", "playwright", "test", ...extra], {
        stdio: "inherit",
        shell: process.platform === "win32",
        env: {
          ...process.env,
          E2E_PORT_BASE: String(portBase),
          [WORLD_FILE_ENV]: worldFile,
          [FEATURES_FILE_ENV]: featuresFile,
        },
      });
      child.once("error", reject);
      child.once("exit", (code) => resolve(code ?? 1));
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
