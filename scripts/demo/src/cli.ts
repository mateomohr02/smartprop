import {
  DemoError,
  assertPortsFree,
  portsFor,
  resolveBase,
  urlsFor,
  HOST,
  PORT_BASE_ENV,
} from "./config.js";
import { readAccounts, type DemoAccounts } from "./accounts.js";
import { CLOUDINARY_REAL_API_ORIGIN, deleteDemoFolders } from "./cloudinary.js";
import { totp } from "./crypto.js";
import {
  apiEnv,
  inheritedToUnset,
  revalidateMap,
  siteEnv,
  smartpropEnv,
  workerEnv,
} from "./env.js";
import { offerDemoGoogleAccounts, readRealGoogle } from "./google.js";
import {
  bootstrapRoles,
  build,
  buildIsStale,
  cloneSiteBuild,
  composeDownVolumes,
  composeStop,
  composeUp,
  dirOf,
  migrate,
  missingBuilds,
  nextBin,
  seedCatalog,
} from "./infra.js";
import { parsePayArgs, simulatePayment } from "./pay.js";
import { summaryLines } from "./summary.js";
import {
  inviteRealUser,
  seedContent,
  seedPublicDemoContent,
  seedRealContent,
  seedSmartpropContent,
} from "./seed-api.js";
import {
  DEMO_ALTOS_TENANT,
  DEMO_COSTA_TENANT,
  applyRealIdentities,
  listingIdsOf,
  makePlansSellable,
  markSurPastDue,
  seedAltosTenant,
  seedCostaTenant,
  seedErrorLog,
  seedMetrics,
  seedPilotTenant,
  seedRealTenant,
  seedSmartpropTenant,
  seedTenants,
  waiveDemoSetup,
} from "./seed-db.js";
import { requeueFailedRevalidations } from "./requeue.js";
import { mapFingerprint, workerNeedsRestart } from "./worker-restart.js";
import { httpOk, isOurs, startDetached, stopProc, waitFor } from "./sh.js";
import { promptHidden } from "./prompt.js";
import {
  resolveStagingConfig,
  resolveStagingDatabase,
  seedStaging,
  setSuperadminPassword,
  stagingStatus,
  stagingTotpCode,
  stagingTotpSetup,
} from "./staging.js";
import {
  clearState,
  dbUrls,
  loadState,
  newState,
  newTenantState,
  saveState,
  type DemoState,
} from "./state.js";
import { fileURLToPath } from "node:url";
import pg from "pg";

// `--import` exige una URL file:// (en Windows una ruta absoluta no sirve).
const WORKER_PRELOAD = new URL("./worker-preload.mjs", import.meta.url).href;

const MP_SERVER = fileURLToPath(new URL("./mp-server.ts", import.meta.url));
const DEMO_DIR = fileURLToPath(new URL("..", import.meta.url));

const log = (line = ""): void => {
  console.warn(line);
};

const USAGE = `Uso: pnpm demo [up|stop|reset|status|requeue|totp|pay] [--no-build]
  pnpm demo          levanta todo (Docker Compose, API, worker, 2 sitios, smartprop) y muestra URLs y credenciales
  pnpm demo:stop     detiene los procesos y los contenedores (conserva los datos)
  pnpm demo:reset    borra TODO (contenedores, volumen y estado) y vuelve a levantar desde cero (--no-up: solo borra)
  pnpm demo status   que esta arriba y que pantallas responden
  pnpm demo requeue  reencola las revalidaciones fallidas de la demo local (el worker las reintenta)
  pnpm demo totp     codigo 2FA vigente del superadmin de la demo
  pnpm demo totp --staging [--setup]  codigo 2FA del superadmin de STAGING (--setup: clave para la app de autenticacion)
  pnpm demo staging-seed    siembra staging (superadmin y las 3 demos publicas); exige DEMO_TARGET=staging (docs/desarrollo/staging.md)
  pnpm demo staging-set-password  el superadmin de staging define SU contrasena (se escribe en tu terminal, sin eco)
  pnpm demo staging-status  solo conteos agregados de staging (solo lectura; sin datos personales)
  pnpm demo pay sur  simula el pago aprobado del checkout pendiente de esa inmobiliaria (--rejected: rechazado)
  pnpm demo pay <norte|sur|piloto> setup [--pending|--rejected]      paga el link de configuracion (D43)
  pnpm demo pay <norte|sur|piloto> proration [--pending|--rejected]  paga el prorrateo de un upgrade (D43)
  pnpm demo pay <norte|sur|piloto> accredit                          acredita el pago pendiente (offline)
  pnpm demo pay <norte|sur|piloto> link                              links de pago simulados pendientes
Puertos: base ${PORT_BASE_ENV} (por defecto 7100).`;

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

function startAll(state: DemoState, accounts: DemoAccounts): void {
  const p = portsFor(state.portBase);
  const up = (name: string): boolean => {
    const proc = state.procs[name];
    return proc !== undefined && isOurs(proc);
  };
  if (!up("mp")) {
    state.procs["mp"] = startDetached("mp", process.execPath, ["--import", "tsx", MP_SERVER], {
      cwd: DEMO_DIR,
      env: {
        PORT: String(p.mp),
        MP_ACCESS_TOKEN: state.secrets.mpToken,
        MP_WEBHOOK_SECRET: state.secrets.mpWebhook,
        API_URL: urlsFor(state.portBase).api,
      },
      match: "mp-server.ts",
    });
  }
  if (!up("api")) {
    state.procs["api"] = startDetached("api", process.execPath, ["dist/server.js"], {
      cwd: dirOf("api"),
      env: apiEnv(state, readRealGoogle(), accounts),
      unset: inheritedToUnset(accounts, "api"),
      match: "dist/server.js",
    });
  }
  // El worker lee `DEMO_REVALIDATE_MAP` al arrancar: si los tenants cambiaron desde que se lanzo, se reinicia.
  const workerMap = revalidateMap(state);
  const workerFingerprint = mapFingerprint(workerMap);
  if (workerNeedsRestart(state.procs["worker"], up("worker"), workerFingerprint)) {
    log("worker: el mapa de dominios cambio desde que arranco; se reinicia.");
    const stale = state.procs["worker"];
    if (stale) stopProc(stale);
    delete state.procs["worker"];
  }
  if (!up("worker")) {
    state.procs["worker"] = startDetached(
      "worker",
      process.execPath,
      ["--import", WORKER_PRELOAD, "dist/worker/worker.js"],
      {
        cwd: dirOf("api"),
        env: workerEnv(state, accounts),
        unset: inheritedToUnset(accounts, "worker"),
        match: "dist/worker/worker.js",
        fingerprint: workerFingerprint,
      },
    );
  }
  const sites: (readonly ["norte" | "sur" | "real" | "smartprop" | "costa" | "altos", number])[] = [
    ["norte", p.siteNorte],
    ["sur", p.siteSur],
    ...(state.tenants.real ? [["real", p.siteReal] as const] : []),
    ...(state.tenants.smartprop ? [["smartprop", p.siteSmartprop] as const] : []),
    ...(state.tenants.costa ? [["costa", p.siteCosta] as const] : []),
    ...(state.tenants.altos ? [["altos", p.siteAltos] as const] : []),
  ];
  for (const [key, port] of sites) {
    const name = `site-${key}`;
    if (up(name)) continue;
    const distDir = cloneSiteBuild(`demo-${key}`);
    state.procs[name] = startDetached(
      name,
      process.execPath,
      [nextBin("site"), "start", "-H", HOST, "-p", String(port)],
      {
        cwd: dirOf("site"),
        env: { ...siteEnv(state, key, accounts), NEXT_DIST_DIR: distDir },
        match: `-p ${String(port)}`,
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

/** D30: con Cloudinary real las fotos se suben a `api.cloudinary.com`; sin cuenta, al Cloudinary falso. */
function uploadTarget(accounts: DemoAccounts): { cloudinaryUploadBase?: string } {
  return accounts.cloudinary ? { cloudinaryUploadBase: CLOUDINARY_REAL_API_ORIGIN } : {};
}

/**
 * D30: contenido de la inmobiliaria real de prueba y sus dos invitaciones. Cada paso deja su bandera en el estado (solo
 * banderas: las direcciones salen de `apps/api/.env.local` en cada corrida y no se guardan ni se imprimen).
 */
async function seedRealTenantContent(
  state: DemoState,
  accounts: DemoAccounts,
  u: ReturnType<typeof urlsFor>,
): Promise<void> {
  if (!state.steps.realContent) {
    await seedRealContent({
      apiUrl: u.api,
      fakesUrl: u.fakes,
      password: state.password,
      ...uploadTarget(accounts),
    });
    state.steps.realContent = true;
    saveState(state);
  }
  const users = accounts.realUsers;
  if (!users) return;
  const invites = [
    { flag: "realInviteAdmin", role: "admin", email: users.adminEmail, name: "Admin Prueba Real" },
    { flag: "realInviteAgent", role: "agent", email: users.agentEmail, name: "Agente Prueba Real" },
  ] as const;
  for (const invite of invites) {
    if (state.steps[invite.flag]) continue;
    await inviteRealUser(
      { apiUrl: u.api, password: state.password },
      { email: invite.email, name: invite.name, role: invite.role },
    );
    state.steps[invite.flag] = true;
    saveState(state);
  }
}

async function up(flags: Set<string>): Promise<void> {
  const base = resolveBase();
  let state = loadState();
  if (state && state.portBase !== base && process.env[PORT_BASE_ENV] !== undefined) {
    throw new DemoError(
      `La demo ya existe con ${PORT_BASE_ENV}=${String(state.portBase)}. Use pnpm demo:reset para cambiar de base.`,
    );
  }
  const fresh = state === null;
  state ??= newState(base);
  const p = portsFor(state.portBase);

  // D30: cuentas reales de Resend y Cloudinary y direcciones de la inmobiliaria real (de apps/api/.env.local, sin imprimir valores).
  const accounts = readAccounts();
  if (accounts.realUsers && !state.tenants.real) state.tenants.real = newTenantState();
  // D37: «SmartProp» se crea siempre (tambien en demos instaladas antes de que existiera).
  state.tenants.smartprop ??= newTenantState();
  // D43: el piloto (sin configuracion pagada) tambien se crea siempre, incluso en demos instaladas antes.
  state.tenants.pilot ??= newTenantState();
  // D44: las dos demos publicas nuevas (Costa Norte y Altos del Valle) tambien se crean siempre.
  state.tenants.costa ??= newTenantState();
  state.tenants.altos ??= newTenantState();

  const running = Object.values(state.procs).some((proc) => isOurs(proc));
  if (!running) {
    await assertPortsFree(state.portBase, [
      "api",
      "siteNorte",
      "siteSur",
      "smartprop",
      ...(state.tenants.real ? (["siteReal"] as const) : []),
      ...(state.tenants.smartprop ? (["siteSmartprop"] as const) : []),
      ...(state.tenants.costa ? (["siteCosta"] as const) : []),
      ...(state.tenants.altos ? (["siteAltos"] as const) : []),
    ]);
  }

  const missing = missingBuilds();
  const stale = missing.length === 0 && !flags.has("--build") && buildIsStale();
  if (missing.length > 0 || flags.has("--build") || stale) {
    if (flags.has("--no-build")) {
      if (missing.length > 0)
        throw new DemoError(
          `Faltan los builds de: ${missing.join(", ")} (sin --no-build se compilan solos)`,
        );
      log(
        "AVISO: el codigo cambio desde el ultimo build y --no-build lo omite: puede correr un build viejo.",
      );
    } else {
      const why =
        missing.length > 0
          ? missing.join(", ")
          : stale
            ? "el codigo cambio desde el ultimo build"
            : "forzado";
      log(`Compilando con --force (${why})... puede tardar unos minutos.`);
      await build();
    }
  }
  saveState(state);

  log("1/6 Docker Compose (Postgres, Mailpit, fakes)...");
  await composeUp(state);
  await waitFor("Postgres", async () => {
    const c = new pg.Client({ connectionString: dbUrls(state, p.postgres).superuser });
    await c.connect();
    await c.end();
    return true;
  });

  log("2/6 Roles, migraciones y catalogos...");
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

  log("3/6 Inmobiliarias, usuarios, suscripciones y sitios...");
  if (!state.steps.tenants) {
    await withDb(state, async (db) => {
      await makePlansSellable(db);
      await seedTenants(db, state, accounts);
    });
    state.steps.tenants = true;
    saveState(state);
  }
  if (state.tenants.real && !state.steps.realTenant) {
    await withDb(state, (db) => seedRealTenant(db, state));
    state.steps.realTenant = true;
    saveState(state);
  }
  if (state.tenants.smartprop && !state.steps.smartpropTenant) {
    await withDb(state, (db) => seedSmartpropTenant(db, state, accounts));
    state.steps.smartpropTenant = true;
    saveState(state);
  }
  if (state.tenants.costa && !state.steps.costaTenant) {
    await withDb(state, (db) => seedCostaTenant(db, state));
    state.steps.costaTenant = true;
    saveState(state);
  }
  if (state.tenants.altos && !state.steps.altosTenant) {
    await withDb(state, (db) => seedAltosTenant(db, state));
    state.steps.altosTenant = true;
    saveState(state);
  }
  // D44.4: en una demo instalada antes, el superadmin y el dueno de SmartProp pasan a las direcciones reales (si estan
  // configuradas; sin imprimir cuales). No hace nada si ya estan.
  if (accounts.identities.superadminEmail || accounts.identities.smartpropOwnerEmail) {
    const changed = await withDb(state, (db) => applyRealIdentities(db, state, accounts));
    if (changed > 0) {
      log(
        `      Cuentas reales (D44.4): ${String(changed)} cuenta(s) pasaron a la direccion configurada; defini la contrasena con «recuperar contrasena».`,
      );
    }
  }

  // D43: configuracion bonificada para las que ya tienen suscripcion, y el piloto SIN pagar (para mostrar el link).
  if (!state.steps.setupWaived) {
    await withDb(state, async (db) => {
      await waiveDemoSetup(db, state);
    });
    state.steps.setupWaived = true;
    saveState(state);
  }
  if (state.tenants.pilot && !state.steps.pilotTenant) {
    await withDb(state, (db) => seedPilotTenant(db, state));
    state.steps.pilotTenant = true;
    saveState(state);
  }

  log("4/6 API, worker, sitios y smartprop...");
  startAll(state, accounts);
  await new Promise((resolve) => setTimeout(resolve, 4000));
  const dead = Object.entries(state.procs)
    .filter(([, proc]) => !isOurs(proc))
    .map(([name]) => name);
  if (dead.length > 0) {
    throw new DemoError(
      `Se cayeron al arrancar: ${dead.join(", ")}. Mire scripts/demo/.state/logs/<nombre>.log`,
    );
  }
  const u = urlsFor(state.portBase);
  await waitFor("Mercado Pago de la demo", httpOk(`${u.mp}/health`));
  await waitFor("API", httpOk(`${u.api}/health`));
  const direct = (port: number): string => `http://${HOST}:${String(port)}`; // `*.localhost` lo resuelve el navegador, no Node
  await waitFor("sitio Del Norte", httpOk(`${direct(p.siteNorte)}/robots.txt`), 180_000);
  await waitFor("sitio Costa Sur", httpOk(`${direct(p.siteSur)}/robots.txt`), 180_000);
  if (state.tenants.real) {
    await waitFor("sitio Prueba Real", httpOk(`${direct(p.siteReal)}/robots.txt`), 180_000);
  }
  if (state.tenants.smartprop) {
    await waitFor("sitio SmartProp", httpOk(`${direct(p.siteSmartprop)}/robots.txt`), 180_000);
  }
  if (state.tenants.costa) {
    await waitFor("sitio Costa Norte", httpOk(`${direct(p.siteCosta)}/robots.txt`), 180_000);
  }
  if (state.tenants.altos) {
    await waitFor("sitio Altos del Valle", httpOk(`${direct(p.siteAltos)}/robots.txt`), 180_000);
  }
  await waitFor("smartprop", httpOk(u.smartprop), 180_000);

  // D28: sin credenciales reales en apps/api/.env.local, el login con Google usa el proveedor falso; se cargan sus cuentas.
  const googleMode = readRealGoogle() ? "real" : "falso";
  if (googleMode === "falso") await offerDemoGoogleAccounts(u.fakes, state, accounts);
  log(
    googleMode === "real"
      ? "Google: REAL (credenciales de apps/api/.env.local; no se muestran)."
      : "Google: proveedor OIDC FALSO del servidor de fakes (pantalla de elegir cuenta).",
  );

  log("5/6 Contenido de ejemplo (propiedades, fotos, consultas, nota del blog, metricas)...");
  if (!state.steps.content) {
    try {
      const result = await seedContent({
        apiUrl: u.api,
        fakesUrl: u.fakes,
        password: state.password,
        ...uploadTarget(accounts),
      });
      await withDb(state, async (db) => {
        await seedMetrics(
          db,
          state.tenants.norte.id,
          await listingIdsOf(db, state.tenants.norte.id),
          1,
        );
        await seedMetrics(
          db,
          state.tenants.sur.id,
          await listingIdsOf(db, state.tenants.sur.id),
          0.5,
        );
        await seedErrorLog(db, state);
        await markSurPastDue(db, state);
      });
      void result;
    } catch (error) {
      log("La siembra de contenido fallo a medias: corra `pnpm demo:reset` para empezar de cero.");
      throw error;
    }
    state.steps.content = true;
    saveState(state);
  }

  if (state.tenants.real) await seedRealTenantContent(state, accounts, u);

  // D37: «SmartProp» (logo, 10 publicaciones con fotos de Unsplash y su resumen de metricas).
  if (state.tenants.smartprop && !state.steps.smartpropContent) {
    log("      SmartProp: logo y 10 publicaciones con fotos (descarga y subida, tarda un rato)...");
    try {
      await seedSmartpropContent({
        apiUrl: u.api,
        fakesUrl: u.fakes,
        password: state.password,
        accounts,
        tenantId: state.tenants.smartprop.id,
      });
      const smartpropId = state.tenants.smartprop.id;
      await withDb(state, async (db) => {
        await seedMetrics(db, smartpropId, await listingIdsOf(db, smartpropId), 0.7);
      });
    } catch (error) {
      log("La siembra de SmartProp fallo a medias: corra `pnpm demo:reset` para empezar de cero.");
      throw error;
    }
    state.steps.smartpropContent = true;
    saveState(state);
  }

  // D44: demos publicas nuevas (logo SVG, 10 publicaciones con fotos de Unsplash, notas de blog y su resumen de metricas).
  for (const [key, tenant, scale] of [
    ["costa", DEMO_COSTA_TENANT, 0.8],
    ["altos", DEMO_ALTOS_TENANT, 0.6],
  ] as const) {
    const flag = key === "costa" ? "costaContent" : "altosContent";
    const tenantState = state.tenants[key];
    if (!tenantState || state.steps[flag]) continue;
    log(
      `      ${tenant.name}: logo, 10 publicaciones con fotos y blog (descarga y subida, tarda un rato)...`,
    );
    try {
      await seedPublicDemoContent({
        apiUrl: u.api,
        fakesUrl: u.fakes,
        password: state.password,
        accounts,
        tenant: key,
        tenantId: tenantState.id,
      });
      await withDb(state, async (db) => {
        await seedMetrics(db, tenantState.id, await listingIdsOf(db, tenantState.id), scale);
      });
    } catch (error) {
      log(
        `La siembra de ${tenant.name} fallo a medias: corra \`pnpm demo:reset\` para empezar de cero.`,
      );
      throw error;
    }
    state.steps[flag] = true;
    saveState(state);
  }

  // Revalidaciones que fallaron con un worker de mapa viejo (u otra causa pasada): se reintentan con el worker vigente.
  await requeueDemoRevalidations(state);

  log(`6/6 Listo${fresh ? "" : " (ya estaba sembrada)"}.`);
  printSummary(state, accounts);
  await printReadiness(state);
}

/** Reencola las revalidaciones `failed` de la base LOCAL de la demo (nunca staging: `withDb` usa el Postgres de la demo). */
async function requeueDemoRevalidations(state: DemoState): Promise<void> {
  const ids = Object.values(state.tenants).map((t) => t.id);
  const count = await withDb(state, (db) => requeueFailedRevalidations(db, ids));
  if (count > 0) log(`Revalidaciones fallidas reencoladas: ${String(count)}.`);
}

function printSummary(state: DemoState, accounts: DemoAccounts): void {
  for (const line of summaryLines(state, accounts)) log(line);
}

/** Que pantallas responden (NO falla: algunas llegan en ramas aun no integradas). */
async function printReadiness(state: DemoState): Promise<number> {
  const u = urlsFor(state.portBase);
  const p = portsFor(state.portBase);
  const probes: [string, string][] = [
    ["Sitio Del Norte", `http://${HOST}:${String(p.siteNorte)}`],
    ["Sitio Costa Sur", `http://${HOST}:${String(p.siteSur)}`],
    ...(state.tenants.real
      ? [["Sitio Prueba Real", `http://${HOST}:${String(p.siteReal)}`] as [string, string]]
      : []),
    ...(state.tenants.smartprop
      ? [["Sitio SmartProp", `http://${HOST}:${String(p.siteSmartprop)}`] as [string, string]]
      : []),
    ...(state.tenants.costa
      ? [["Sitio Costa Norte", `http://${HOST}:${String(p.siteCosta)}`] as [string, string]]
      : []),
    ...(state.tenants.altos
      ? [["Sitio Altos del Valle", `http://${HOST}:${String(p.siteAltos)}`] as [string, string]]
      : []),
    ["Comercial", u.smartprop],
    ["Login", `${u.smartprop}/ingresar`],
    ["Planes", `${u.smartprop}/planes`],
    ["Panel (inicio)", `${u.smartprop}/panel`],
    ["Propiedades", `${u.smartprop}/panel/propiedades`],
    ["Leads", `${u.smartprop}/panel/leads`],
    ["Metricas", `${u.smartprop}/panel/metricas`],
    ["Blog", `${u.smartprop}/panel/blog`],
    ["Suscripcion (P8)", `${u.smartprop}/panel/suscripcion`],
    ["Backoffice", `${u.smartprop}/admin`],
  ];
  log();
  log(
    "Pantallas (200 = publica; 307 = pide sesion, existe; 404 = pendiente de integrar en esta rama):",
  );
  const failed: string[] = [];
  for (const [name, url] of probes) {
    let status = "sin respuesta";
    let broken = true;
    try {
      const code = (await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(8000) }))
        .status;
      status = String(code);
      broken = code >= 500;
    } catch {
      // sin respuesta: tambien es un error visible
    }
    if (broken) failed.push(name);
    log(`  ${name.padEnd(18)} ${(broken ? `ERROR ${status}` : status).padEnd(14)} ${url}`);
  }
  if (failed.length > 0) {
    log();
    log(`!!! ERROR: pantallas con 5xx o sin respuesta: ${failed.join(", ")}`);
    log(
      "!!! Suele ser un build viejo: corre `pnpm demo --build` (compila con --force) y mira los logs de la demo.",
    );
    process.exitCode = 1;
  }
  return failed.length;
}

async function stop(): Promise<void> {
  const state = loadState();
  if (!state) {
    log("No hay una demo instalada.");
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
  log("Demo detenida. Los datos se conservan: pnpm demo la vuelve a levantar.");
}

/**
 * D30: con Cloudinary real, `reset` borra las fotos de la demo y SOLO ellas: los archivos de `smartprop/<id>/` de las
 * inmobiliarias de ESTA instalacion (ids del estado local). Nada fuera de esas carpetas. Informa cantidades, no valores.
 */
async function cleanCloudinary(state: DemoState): Promise<void> {
  const cloud = readAccounts().cloudinary;
  if (!cloud) return;
  const ids = [state.tenants.norte.id, state.tenants.sur.id];
  if (state.tenants.real) ids.push(state.tenants.real.id);
  if (state.tenants.smartprop) ids.push(state.tenants.smartprop.id);
  if (state.tenants.costa) ids.push(state.tenants.costa.id);
  if (state.tenants.altos) ids.push(state.tenants.altos.id);
  const result = await deleteDemoFolders(cloud, ids);
  log(
    `Cloudinary REAL: ${String(result.deleted)} archivos de las carpetas smartprop/<id> de la demo borrados` +
      (result.failedFolders > 0
        ? ` (no se pudieron limpiar ${String(result.failedFolders)} carpetas: revisalas a mano en tu cuenta)`
        : "."),
  );
}

async function reset(flags: Set<string>): Promise<void> {
  const state = loadState();
  if (state) {
    for (const proc of Object.values(state.procs)) stopProc(proc);
    await cleanCloudinary(state);
    await composeDownVolumes(state).catch((error: unknown) => {
      log(`docker compose down: ${error instanceof Error ? error.message : String(error)}`);
    });
  }
  clearState();
  log("Demo borrada (contenedores, volumen y estado).");
  if (!flags.has("--no-up")) await up(flags);
}

function showTotp(flags: Set<string>): void {
  if (flags.has("--staging")) {
    if (flags.has("--setup")) {
      const setup = stagingTotpSetup();
      log(`Clave (manual) : ${setup.secret}`);
      log(`otpauth        : ${setup.uri}`);
    } else {
      log(stagingTotpCode());
    }
    return;
  }
  const state = loadState();
  if (!state) throw new DemoError("No hay una demo instalada: pnpm demo");
  log(totp(state.superadmin.totpSecret));
}

async function pay(args: string[], flags: Set<string>): Promise<void> {
  const state = loadState();
  if (!state) throw new DemoError("No hay una demo instalada: pnpm demo");
  for (const line of await simulatePayment(state, parsePayArgs(args, flags))) log(line);
}

async function status(): Promise<void> {
  const state = loadState();
  if (!state) {
    log("No hay una demo instalada.");
    return;
  }
  for (const [name, proc] of Object.entries(state.procs))
    log(`${name.padEnd(12)} ${isOurs(proc) ? "corriendo" : "detenido"}`);
  await printReadiness(state);
}

async function main(): Promise<number> {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const flags = new Set(args.filter((a) => a.startsWith("--")));
  const command = args.find((a) => !a.startsWith("--")) ?? "up";
  try {
    if (command === "up") await up(flags);
    else if (command === "stop") await stop();
    else if (command === "reset") await reset(flags);
    else if (command === "status") await status();
    else if (command === "requeue") {
      const state = loadState();
      if (!state) throw new DemoError("No hay una demo instalada: pnpm demo");
      await requeueDemoRevalidations(state);
    } else if (command === "totp") showTotp(flags);
    else if (command === "staging-seed") {
      const result = await seedStaging(resolveStagingConfig(process.env), { log });
      log(
        `Listo: superadmin ${result.superadmin}, SmartProp ${result.tenant}, ${String(result.listings)} publicaciones, ${String(result.leads)} consultas, ${String(result.metricRows)} filas de metricas.`,
      );
      for (const demo of result.demos)
        log(
          `      ${demo.slug}: ${demo.tenant}, dominio ${demo.domain}, ${String(demo.listings)} publicaciones, ${String(demo.metricRows)} filas de metricas.`,
        );
    } else if (command === "staging-set-password") {
      const config = resolveStagingConfig(process.env);
      const first = await promptHidden("Nueva contrasena del superadmin de staging: ");
      const second = await promptHidden("Repetila: ");
      if (first !== second) throw new DemoError("No coinciden.");
      const result = await setSuperadminPassword(config, first);
      if (!result.updated) log("No hay un superadmin con la direccion configurada.");
      else {
        log(
          `Contrasena del superadmin actualizada; sesiones cerradas: ${String(result.sessionsRevoked)}.`,
        );
        if (!result.countersReset)
          log(
            "Sin RATE_LIMIT_HASH_SALT: los bloqueos temporales de login o 2FA, si hay, siguen hasta vencer.",
          );
      }
    } else if (command === "staging-status") {
      for (const line of await stagingStatus(resolveStagingDatabase(process.env))) log(line);
    } else if (command === "pay") await pay(args, flags);
    else {
      log(USAGE);
      return command === "help" ? 0 : 2;
    }
    return 0;
  } catch (error) {
    log(
      error instanceof DemoError
        ? error.message
        : `Error inesperado (${error instanceof Error ? error.name : "Error"}): ${error instanceof Error ? error.message.slice(0, 400) : ""}`,
    );
    return 1;
  }
}

process.exit(await main());
