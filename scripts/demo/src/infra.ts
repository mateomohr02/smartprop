import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { COMPOSE_PROJECT, REPO_ROOT, portsFor } from "./config.js";
import { dbUrls, type DemoState } from "./state.js";
import { run, runNodeTs } from "./sh.js";
import { DEMO_MAP_TILES_ORIGIN } from "./env.js";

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

/** Marca del ultimo build bueno (junto al script, fuera de `.state/` para que `demo:reset` no la borre sin borrar el build). */
const BUILD_STAMP = join(REPO_ROOT, "scripts", "demo", ".build-stamp");

/**
 * Huella del codigo fuente: commit actual + diff contra HEAD + lista de archivos nuevos sin versionar. Si cambia (otra
 * rama, un commit nuevo, una edicion), el build anterior ya no vale. Devuelve `null` si no se puede leer git.
 */
export function sourceStamp(): string | null {
  const git = (args: string[]): string | null => {
    const r = spawnSync("git", args, {
      cwd: REPO_ROOT,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    });
    return r.status === 0 ? r.stdout : null;
  };
  const head = git(["rev-parse", "HEAD"]);
  const diff = git(["diff", "HEAD"]);
  const untracked = git(["ls-files", "--others", "--exclude-standard"]);
  if (head === null || diff === null || untracked === null) return null;
  return createHash("sha1")
    .update(head)
    .update("\0")
    .update(diff)
    .update("\0")
    .update(untracked)
    .digest("hex");
}

/** El build esta viejo si no hay marca guardada, si no se pudo calcular la actual o si son distintas. */
export const isStaleStamp = (current: string | null, saved: string | null): boolean =>
  current === null || saved === null || current !== saved;

export function buildIsStale(): boolean {
  const saved = existsSync(BUILD_STAMP) ? readFileSync(BUILD_STAMP, "utf8").trim() : null;
  return isStaleStamp(sourceStamp(), saved);
}

/**
 * Compila con Turborepo SIEMPRE con `--force`: la cache de Turbo ya sirvio un `dist` viejo de la API (los sitios dieron 500
 * por contrato). Solo se llama cuando faltan builds, cuando la huella del codigo cambio o con `--build`; el resto de las
 * veces no se recompila. Al terminar bien guarda la huella.
 */
export async function build(): Promise<void> {
  const stamp = sourceStamp();
  await run(
    "pnpm",
    [
      "turbo",
      "run",
      "build",
      "--force",
      "--filter=@smartprop/api",
      "--filter=@smartprop/site",
      "--filter=@smartprop/smartprop",
    ],
    // La CSP del panel incluye el origen de las teselas al compilar (turbo.json lo declara en `build.env`).
    { cwd: REPO_ROOT, label: "build", env: { MAP_TILES_ORIGIN: DEMO_MAP_TILES_ORIGIN } },
  );
  if (stamp !== null) writeFileSync(BUILD_STAMP, stamp);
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
