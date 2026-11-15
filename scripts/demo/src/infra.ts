import { cpSync, existsSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { COMPOSE_PROJECT, REPO_ROOT, portsFor } from "./config.js";
import { dbUrls, type DemoState } from "./state.js";
import { run, runNodeTs } from "./sh.js";

const API_DIR = join(REPO_ROOT, "apps", "api");
export const dirOf = (app: "api" | "site" | "smartprop"): string => join(REPO_ROOT, "apps", app);

/** Variables del Compose: puertos y credenciales LOCALES de la demo (el proyecto `smartprop-demo` tiene su propio volumen). */
export function composeEnv(state: DemoState): Record<string, string> {
  const p = portsFor(state.portBase);
  return {
    POSTGRES_DB: "smartprop_demo",
    POSTGRES_USER: "smartprop",
    POSTGRES_PASSWORD: state.secrets.pgPassword,
    POSTGRES_PORT: String(p.postgres),
    MAILPIT_HTTP_PORT: String(p.mailpitHttp),
    MAILPIT_SMTP_PORT: String(p.mailpitSmtp),
    FAKES_PORT: String(p.fakes),
  };
}

function compose(state: DemoState, args: string[], label: string): Promise<void> {
  return run("docker", ["compose", "-p", COMPOSE_PROJECT, "-f", "docker-compose.yml", ...args], {
    cwd: REPO_ROOT,
    env: composeEnv(state),
    label,
  });
}

export const composeUp = (state: DemoState): Promise<void> =>
  compose(state, ["up", "-d", "--build", "--wait"], "docker compose up");

export const composeStop = (state: DemoState): Promise<void> =>
  compose(state, ["stop"], "docker compose stop");

/** Baja los contenedores Y borra el volumen de la demo (vuelve al estado inicial). Solo el proyecto `smartprop-demo`. */
export const composeDownVolumes = (state: DemoState): Promise<void> =>
  compose(state, ["down", "-v", "--remove-orphans"], "docker compose down");

const apiScript = (
  state: DemoState,
  file: string[],
  label: string,
  extra: Record<string, string> = {},
): Promise<void> =>
  runNodeTs(
    file,
    API_DIR,
    { MIGRATOR_DATABASE_URL: dbUrls(state, portsFor(state.portBase).postgres).migrator, ...extra },
    label,
  );

export async function bootstrapRoles(state: DemoState): Promise<void> {
  const p = portsFor(state.portBase);
  await runNodeTs(
    ["src/db/bootstrap.ts"],
    API_DIR,
    {
      BOOTSTRAP_DATABASE_URL: dbUrls(state, p.postgres).superuser,
      MIGRATOR_DB_PASSWORD: state.secrets.roleMigrator,
      APP_DB_PASSWORD: state.secrets.roleApp,
      READONLY_DB_PASSWORD: state.secrets.roleReadonly,
    },
    "bootstrap de roles",
  );
}

/** Lo mismo que `pnpm db:deploy`: migraciones y particiones (idempotente). */
export async function migrate(state: DemoState): Promise<void> {
  await apiScript(state, ["src/db/migrate.ts", "up"], "migraciones");
  await apiScript(state, ["src/db/ensure-partitions.ts"], "particiones");
}

/** Catalogo de ubicaciones (snapshot de Argentina) y los 4 planes con precios de PRUEBA claramente falsos (D24). */
export async function seedCatalog(state: DemoState): Promise<void> {
  await apiScript(state, ["src/db/seeds/seed-geo-cli.ts"], "seed de ubicaciones");
  await apiScript(state, ["src/db/seeds/seed-plans-cli.ts"], "seed de planes");
}

/** Los builds que usa la demo (`next start` y `node dist`): si faltan se compilan con Turborepo (cache incluida). */
export function missingBuilds(): string[] {
  const checks: [string, string][] = [
    ["api", join(API_DIR, "dist", "server.js")],
    ["worker", join(API_DIR, "dist", "worker", "worker.js")],
    ["site", join(dirOf("site"), ".next", "BUILD_ID")],
    ["smartprop", join(dirOf("smartprop"), ".next", "BUILD_ID")],
  ];
  return checks.filter(([, file]) => !existsSync(file)).map(([name]) => name);
}

export function build(): Promise<void> {
  return run(
    "pnpm",
    [
      "turbo",
      "run",
      "build",
      "--filter=@smartprop/api",
      "--filter=@smartprop/site",
      "--filter=@smartprop/smartprop",
    ],
    { cwd: REPO_ROOT, label: "build" },
  );
}

export const nextBin = (app: "site" | "smartprop"): string =>
  createRequire(join(dirOf(app), "package.json")).resolve("next/dist/bin/next");

/** Copia del build del sitio para cada inmobiliaria: cada instancia tiene su propia cache de ISR (como un proyecto de Vercel por tenant). */
export function cloneSiteBuild(name: string): string {
  const from = join(dirOf("site"), ".next");
  const to = join(dirOf("site"), `.next-${name}`);
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
  // Lo que otro `next start` escribio en runtime (paginas de ISR y cache de datos) no se hereda.
  rmSync(join(to, "cache"), { recursive: true, force: true });
  rmSync(join(to, "server", "route-cache"), { recursive: true, force: true });
  return `.next-${name}`;
}
