import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { get as httpsGet } from "node:https";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import {
  COMPOSE_PROJECT,
  DemoError,
  HOST,
  REPO_ROOT,
  STATE_DIR,
  assertPortsFree,
  isPortFree,
  portsFor,
  resolveBase,
  urlsFor,
} from "./config.js";
import { totp } from "./crypto.js";
import { apiEnv, smartpropEnv, workerEnv } from "./env.js";
import { GestionApi } from "./gestion-api.js";
import { buildCsv, liveSheets } from "./gestion-data.js";
import {
  GESTION_TENANT,
  loadGestionCredentials,
  seedGestionBase,
  seedImport,
  seedMovement,
  todayLocal,
  type MovementContext,
} from "./gestion-seed.js";
import {
  bootstrapRoles,
  composeDownVolumes,
  composeStop,
  composeUp,
  dirOf,
  migrate,
  nextBin,
  seedCatalog,
  sourceStamp,
} from "./infra.js";
import { userEmail } from "./seed-db.js";
import { httpOk, isOurs, run, startDetached, stopProc, waitFor } from "./sh.js";
import {
  clearState,
  dbUrls,
  loadState,
  newState,
  newTenantState,
  saveState,
  type DemoState,
} from "./state.js";

const log = (line = ""): void => {
  console.warn(line);
};

const DEMO_DIR = fileURLToPath(new URL("..", import.meta.url));
const DOCS_PRELOAD = new URL("./gestion-docs-preload.mjs", import.meta.url).href;
const DOCS_SERVER = fileURLToPath(new URL("./gestion-docs-server.mjs", import.meta.url));
const JOBS_RUNNER = fileURLToPath(new URL("./gestion-jobs-run.mjs", import.meta.url));
const BUILD_STAMP = join(DEMO_DIR, ".build-stamp-gestion");
const MAP_TILES = "https://tile.openstreetmap.org";
/** El servidor de documentos va en `base + 20` (el resto de los puertos de la demo son `base + 0..12`). */
const DOCS_PORT_OFFSET = 20;

const USAGE = `Uso: pnpm demo:gestion [up|stop|reset|status|totp|sheets] [--build|--no-build]
  pnpm demo:gestion          levanta la demo del modulo de gestion (Docker, API, worker, panel) y la siembra
  pnpm demo:gestion:stop     detiene los procesos y los contenedores (conserva los datos)
  pnpm demo:gestion:reset    borra SOLO los contenedores, el volumen y el estado de esta demo (--no-up: no vuelve a levantar)
  pnpm demo:gestion status   que esta arriba
  pnpm demo:gestion totp     codigo 2FA vigente del superadmin de la demo
  pnpm demo:gestion sheets   escribe las planillas de la demo en scripts/demo/gestion/planillas/
Puertos: base 7400 (DEMO_GESTION_PORT_BASE). Credenciales: scripts/demo/gestion/credenciales.json`;

const docsPort = (state: DemoState): number => state.portBase + DOCS_PORT_OFFSET;
const docsDir = (): string => join(STATE_DIR, "docs");

async function withDb<T>(state: DemoState, work: (db: pg.Client) => Promise<T>): Promise<T> {
  const db = new pg.Client({
    connectionString: dbUrls(state, portsFor(state.portBase).postgres).migrator,
  });
  await db.connect();
  try {
    return await work(db);
  } finally {
    await db.end();
  }
}

function dockerAvailable(): void {
  const r = spawnSync("docker", ["info", "--format", "{{.ServerVersion}}"], { encoding: "utf8" });
  if (r.status !== 0) {
    throw new DemoError("Docker no responde: abri Docker Desktop y volve a correr el comando.");
  }
}

function newGestionState(base: number): DemoState {
  const creds = loadGestionCredentials();
  const state = newState(base);
  state.password = creds.password;
  state.superadmin = { email: creds.superadmin.email, totpSecret: creds.superadmin.totpSecret };
  state.tenants.gestion = newTenantState();
  return state;
}

/** Los builds que usa la demo de gestion (la API con su worker y el panel; los sitios de las inmobiliarias no se usan). */
function missingBuilds(): string[] {
  const checks: [string, string][] = [
    ["api", join(dirOf("api"), "dist", "server.js")],
    ["worker", join(dirOf("api"), "dist", "worker", "worker.js")],
    ["smartprop", join(dirOf("smartprop"), ".next", "BUILD_ID")],
  ];
  return checks.filter(([, file]) => !existsSync(file)).map(([name]) => name);
}

function buildIsStale(): boolean {
  const saved = existsSync(BUILD_STAMP) ? readFileSync(BUILD_STAMP, "utf8").trim() : null;
  const current = sourceStamp();
  return current === null || saved === null || current !== saved;
}

async function build(): Promise<void> {
  const stamp = sourceStamp();
  await run(
    "pnpm",
    [
      "turbo",
      "run",
      "build",
      "--force",
      "--filter=@smartprop/api",
      "--filter=@smartprop/smartprop",
    ],
    { cwd: REPO_ROOT, label: "build", env: { MAP_TILES_ORIGIN: MAP_TILES } },
  );
  if (stamp !== null) writeFileSync(BUILD_STAMP, stamp);
}

const tlsDir = (): string => join(STATE_DIR, "tls");

/**
 * Los enlaces de descarga tienen que ser https (`SignedLinkDtoSchema`): el servidor de documentos usa un certificado AUTOFIRMADO
 * para 127.0.0.1, generado aca con openssl (el de Git for Windows sirve) y que vive solo en `.state-gestion/tls`.
 */
function ensureTls(): void {
  const key = join(tlsDir(), "key.pem");
  const cert = join(tlsDir(), "cert.pem");
  if (existsSync(key) && existsSync(cert)) return;
  mkdirSync(tlsDir(), { recursive: true });
  const candidates = [
    "openssl",
    "C:/Program Files/Git/usr/bin/openssl.exe",
    "C:/Program Files/Git/mingw64/bin/openssl.exe",
  ];
  const args = [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "90",
    "-keyout",
    key,
    "-out",
    cert,
    "-subj",
    "/CN=127.0.0.1",
    "-addext",
    "subjectAltName=IP:127.0.0.1,DNS:localhost",
  ];
  for (const bin of candidates) {
    const r = spawnSync(bin, args, { encoding: "utf8" });
    if (r.status === 0) return;
  }
  throw new DemoError(
    "No se encontro openssl para generar el certificado autofirmado de los documentos.",
  );
}

function docsEnv(state: DemoState): Record<string, string> {
  return {
    DEMO_DOCS_DIR: docsDir(),
    DEMO_DOCS_SECRET: state.secrets.mpWebhook,
    DEMO_DOCS_BASE_URL: `https://${HOST}:${String(docsPort(state))}`,
    DEMO_DOCS_TLS_KEY: join(tlsDir(), "key.pem"),
    DEMO_DOCS_TLS_CERT: join(tlsDir(), "cert.pem"),
  };
}

/** Responde algo por https aunque el certificado sea autofirmado (solo para esperar que el servidor este arriba). */
const httpsUp = (url: string) => (): Promise<boolean> =>
  new Promise((resolve) => {
    const req = httpsGet(url, { rejectUnauthorized: false, timeout: 4000 }, (res) => {
      res.resume();
      resolve((res.statusCode ?? 500) < 500);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });

function startAll(state: DemoState): void {
  const p = portsFor(state.portBase);
  const u = urlsFor(state.portBase);
  const up = (name: string): boolean => {
    const proc = state.procs[name];
    return proc !== undefined && isOurs(proc);
  };
  mkdirSync(docsDir(), { recursive: true });
  ensureTls();
  if (!up("docs")) {
    state.procs["docs"] = startDetached("docs", process.execPath, [DOCS_SERVER], {
      cwd: DEMO_DIR,
      env: { ...docsEnv(state), PORT: String(docsPort(state)) },
      match: "gestion-docs-server.mjs",
    });
  }
  if (!up("api")) {
    state.procs["api"] = startDetached(
      "api",
      process.execPath,
      ["--import", DOCS_PRELOAD, "dist/server.js"],
      {
        cwd: dirOf("api"),
        // Solo el panel habla con la API (no hay sitios de inmobiliarias en esta demo).
        env: { ...apiEnv(state), ...docsEnv(state), CORS_ORIGINS: u.smartpropOrigin },
        match: "dist/server.js",
      },
    );
  }
  if (!up("worker")) {
    state.procs["worker"] = startDetached(
      "worker",
      process.execPath,
      ["--import", DOCS_PRELOAD, "dist/worker/worker.js"],
      {
        cwd: dirOf("api"),
        env: { ...workerEnv(state), ...docsEnv(state), DEMO_REVALIDATE_MAP: "{}" },
        match: "dist/worker/worker.js",
      },
    );
  }
  if (!up("smartprop")) {
    state.procs["smartprop"] = startDetached(
      "smartprop",
      process.execPath,
      [nextBin("smartprop"), "start", "-H", HOST, "-p", String(p.smartprop)],
      { cwd: dirOf("smartprop"), env: smartpropEnv(state), match: `-p ${String(p.smartprop)}` },
    );
  }
  saveState(state);
}

/** Corre un cron del worker una vez (ver `gestion-jobs-run.mjs`) y devuelve su resumen. */
function runJobOnce(state: DemoState, job: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [JOBS_RUNNER, job],
      {
        cwd: dirOf("api"),
        env: {
          ...process.env,
          DATABASE_URL: dbUrls(state, portsFor(state.portBase).postgres).app,
          NODE_ENV: "test",
        },
        timeout: 180_000,
      },
      (error, stdout, stderr) => {
        if (error)
          reject(new DemoError(`el job ${job} fallo: ${(stderr || error.message).slice(-600)}`));
        else resolve(stdout.trim().slice(0, 300));
      },
    );
  });
}

/** Escribe las planillas de la demo (la principal que se importa sola y la de «subir en vivo» con errores a proposito). */
export function writeSheets(force: boolean): string[] {
  const dir = join(DEMO_DIR, "gestion", "planillas");
  mkdirSync(dir, { recursive: true });
  const live = join(dir, "planilla-para-subir-en-vivo.csv");
  // La que esta en el repo se conserva (no ensucia git); `pnpm demo:gestion sheets` la regenera con fechas de hoy.
  if (force || !existsSync(live)) writeFileSync(live, buildCsv(liveSheets(todayLocal())), "utf8");
  return [live];
}

async function up(flags: Set<string>): Promise<void> {
  dockerAvailable();
  const base = resolveBase();
  let state = loadState();
  const fresh = state === null;
  state ??= newGestionState(base);
  const p = portsFor(state.portBase);
  const running = Object.values(state.procs).some((proc) => isOurs(proc));
  if (!running) {
    await assertPortsFree(state.portBase, [
      "api",
      "smartprop",
      "fakes",
      "postgres",
      "mailpitHttp",
      "mailpitSmtp",
    ]);
    if (!(await isPortFree(docsPort(state)))) {
      throw new DemoError(
        `El puerto ${String(docsPort(state))} (documentos de la demo) esta ocupado.`,
      );
    }
  }

  const missing = missingBuilds();
  const stale = missing.length === 0 && !flags.has("--build") && buildIsStale();
  if (missing.length > 0 || flags.has("--build") || (stale && !flags.has("--no-build"))) {
    if (flags.has("--no-build") && missing.length > 0) {
      throw new DemoError(
        `Faltan los builds de: ${missing.join(", ")} (sin --no-build se compilan solos)`,
      );
    }
    log("Compilando API, worker y panel (turbo --force)... puede tardar unos minutos.");
    await build();
  }
  saveState(state);

  log("1/5 Docker Compose (Postgres, Mailpit, fakes) con nombres propios de la demo...");
  await composeUp(state);
  await waitFor("Postgres", async () => {
    const c = new pg.Client({ connectionString: dbUrls(state, p.postgres).superuser });
    await c.connect();
    await c.end();
    return true;
  });

  log("2/5 Roles, migraciones y catalogos (ubicaciones, tipos de inmueble, planes)...");
  if (!state.steps.roles) {
    await bootstrapRoles(state);
    state.steps.roles = true;
    saveState(state);
  }
  await migrate(state);
  if (!state.steps.catalog) {
    await seedCatalog(state);
    state.steps.catalog = true;
    saveState(state);
  }

  log("3/5 Inmobiliaria con plan Pro (incluye gestion), usuarios y superadmin...");
  if (!state.steps.gestionBase) {
    await withDb(state, (db) => seedGestionBase(db, state));
    state.steps.gestionBase = true;
    saveState(state);
  }

  log("4/5 API, worker, panel y servidor de documentos...");
  startAll(state);
  await new Promise((resolve) => setTimeout(resolve, 4000));
  const dead = Object.entries(state.procs)
    .filter(([, proc]) => !isOurs(proc))
    .map(([name]) => name);
  if (dead.length > 0) {
    throw new DemoError(
      `Se cayeron al arrancar: ${dead.join(", ")}. Mire scripts/demo/.state-gestion/logs/<nombre>.log`,
    );
  }
  const u = urlsFor(state.portBase);
  await waitFor("API", httpOk(`${u.api}/health`));
  await waitFor("documentos", httpsUp(`https://${HOST}:${String(docsPort(state))}/health`));
  await waitFor("panel", httpOk(u.smartprop), 180_000);

  log("5/5 Datos de ejemplo (importacion de la planilla y movimiento por los servicios reales)...");
  const creds = loadGestionCredentials();
  const ctx: MovementContext = {
    state,
    apiUrl: u.api,
    log,
    runJob: (job) => runJobOnce(state, job),
    superadmin: creds.superadmin,
    resetDailyJobs: () =>
      withDb(state, async (db) => {
        const id = state.tenants.gestion?.id;
        await db.query(
          `UPDATE "ManagementSettings" SET "alertsLastRunOn" = NULL, "adjustmentsLastRunOn" = NULL WHERE "tenantId" = $1`,
          [id],
        );
        await db.query(
          `UPDATE "ManagementStats" SET "refreshedAt" = now() - interval '2 days' WHERE "tenantId" = $1`,
          [id],
        );
      }),
  };
  if (!state.steps.gestionImport || !state.steps.gestionMovement) {
    const owner = await new GestionApi(u.api).login(
      userEmail(GESTION_TENANT.slug, "owner"),
      state.password,
    );
    try {
      if (!state.steps.gestionImport) {
        await seedImport(ctx, owner);
        state.steps.gestionImport = true;
        saveState(state);
      }
      if (!state.steps.gestionMovement) {
        await seedMovement(ctx, owner);
        state.steps.gestionMovement = true;
        saveState(state);
      }
    } catch (error) {
      log("La siembra fallo a medias. Para empezar de cero: pnpm demo:gestion:reset");
      throw error;
    }
  }
  const sheets = writeSheets(false);

  log();
  log(`Listo${fresh ? "" : " (ya estaba sembrada)"}.`);
  log(`  Panel:        ${u.smartprop}/ingresar`);
  log(`  Emails:       ${u.mailpit} (Mailpit)`);
  log(
    `  Credenciales: scripts/demo/gestion/credenciales.json (usuarios, contrasena de prueba y clave 2FA del superadmin)`,
  );
  log(`  Planilla para subir en vivo: ${sheets[0]?.replace(REPO_ROOT, "") ?? ""}`);
  log(`  Guia del recorrido: docs/desarrollo/demo-gestion.md`);
  log(`  Apagar: pnpm demo:gestion:stop   Borrar: pnpm demo:gestion:reset`);
}

async function stop(): Promise<void> {
  const state = loadState();
  if (!state) {
    log("No hay una demo de gestion instalada.");
    return;
  }
  for (const [name, proc] of Object.entries(state.procs)) {
    log(`${name}: ${stopProc(proc) ? "detenido" : "no estaba corriendo (o el pid no es nuestro)"}`);
  }
  state.procs = {};
  saveState(state);
  await composeStop(state).catch((error: unknown) => {
    log(`docker compose stop: ${error instanceof Error ? error.message : String(error)}`);
  });
  log("Demo de gestion detenida. Los datos se conservan: pnpm demo:gestion la vuelve a levantar.");
}

async function reset(flags: Set<string>): Promise<void> {
  const state = loadState();
  if (state) {
    for (const proc of Object.values(state.procs)) stopProc(proc);
    // Solo el proyecto `smartprop-demo-gestion` (contenedores, red y volumen); nada mas.
    await composeDownVolumes(state).catch((error: unknown) => {
      log(`docker compose down: ${error instanceof Error ? error.message : String(error)}`);
    });
  }
  clearState();
  log(
    `Demo de gestion borrada (proyecto Compose ${COMPOSE_PROJECT}: contenedores, volumen y estado).`,
  );
  if (!flags.has("--no-up")) await up(flags);
}

async function status(): Promise<void> {
  const state = loadState();
  if (!state) {
    log("No hay una demo de gestion instalada.");
    return;
  }
  for (const [name, proc] of Object.entries(state.procs)) {
    log(`${name.padEnd(12)} ${isOurs(proc) ? "corriendo" : "detenido"}`);
  }
  const u = urlsFor(state.portBase);
  for (const [name, url] of [
    ["API", `${u.api}/health`],
    ["Panel", `${u.smartprop}/ingresar`],
    ["Mailpit", u.mailpit],
  ] as const) {
    const code = await fetch(url, { signal: AbortSignal.timeout(5000) })
      .then((r) => String(r.status))
      .catch(() => "sin respuesta");
    log(`  ${name.padEnd(10)} ${code.padEnd(14)} ${url}`);
  }
}

export async function gestionMain(args: string[]): Promise<number> {
  const flags = new Set(args.filter((a) => a.startsWith("--")));
  const command = args.find((a) => !a.startsWith("--")) ?? "up";
  try {
    if (command === "up") await up(flags);
    else if (command === "stop") await stop();
    else if (command === "reset") await reset(flags);
    else if (command === "status") await status();
    else if (command === "totp") {
      const state = loadState();
      if (!state) throw new DemoError("No hay una demo de gestion instalada: pnpm demo:gestion");
      log(totp(state.superadmin.totpSecret));
    } else if (command === "sheets") {
      for (const file of writeSheets(true)) log(file);
    } else {
      log(USAGE);
      return command === "help" ? 0 : 2;
    }
    return 0;
  } catch (error) {
    log(
      error instanceof DemoError
        ? error.message
        : `Error inesperado (${error instanceof Error ? error.name : "Error"}): ${error instanceof Error ? error.message.slice(0, 600) : ""}`,
    );
    return 1;
  }
}
