import { setTimeout as delay } from "node:timers/promises";
import { ONBOARD_USAGE, parseOnboardArgs } from "./args.js";
import { resolveSettings } from "./config.js";
import { createAesGcmCipher } from "./crypto.js";
import { EXIT, runOnboarding, type ExitCode } from "./engine.js";
import { UsageError } from "./errors.js";
import { nextStepsLines } from "./report.js";
import { PgOnboardingStore } from "./store.pg.js";
import type { OnboardDeps } from "./steps.js";

/** Punto de entrada testeable de `pnpm onboard`. Devuelve el codigo de salida; no llama a `process.exit`. */
export async function onboardMain(
  argv: readonly string[],
  env: Record<string, string | undefined>,
  cwd: string,
  log: (line: string) => void,
): Promise<ExitCode> {
  let store: PgOnboardingStore | null = null;
  try {
    if (argv.includes("--help") || argv.includes("-h")) {
      log(ONBOARD_USAGE);
      return EXIT.ok;
    }
    const input = parseOnboardArgs(argv, cwd);
    const { settings, integrations } = resolveSettings(input.mode, env);
    log(
      input.mode === "real"
        ? "MODO REAL: se usan Vercel, Cloudinary y Resend de verdad."
        : "Modo fakes: servidor de fakes local (infra/fakes); no se toca ningun servicio real.",
    );
    store = new PgOnboardingStore(settings.databaseUrl);
    const deps: OnboardDeps = {
      store,
      integrations,
      cipher: settings.encryptionKey ? createAesGcmCipher(settings.encryptionKey) : null,
      settings,
      now: () => new Date(),
      sleep: (ms) => delay(ms),
    };
    const report = await runOnboarding(deps, input, log);
    if (report.exitCode === EXIT.ok && !input.dryRun && report.tenantId !== null) {
      const tenant = await store.findTenant(input.slug);
      for (const line of await nextStepsLines(input.slug, tenant?.domain ?? null, integrations))
        log(line);
    }
    return report.exitCode;
  } catch (error) {
    if (error instanceof UsageError) {
      log(`Error de uso: ${error.message}`);
      log("Use --help para ver las opciones.");
      return EXIT.usage;
    }
    // Sin el mensaje original: puede traer una URL de conexion o un valor.
    log(
      `Error inesperado (${error instanceof Error ? error.name : "Error"}); no se guardo informacion sensible en el registro.`,
    );
    return EXIT.stepFailed;
  } finally {
    await store?.close();
  }
}
