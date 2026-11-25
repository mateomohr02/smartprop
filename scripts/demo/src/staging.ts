import bcrypt from "bcryptjs";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import pg from "pg";
import { resolveAccounts, type DemoAccounts, type DemoCloudinaryReal } from "./accounts.js";
import { DemoError, STATE_DIR } from "./config.js";
import { decryptSecret, encodeBase32, encryptSecret, totp } from "./crypto.js";
import { seedPublicDemoContent, seedSmartpropContent, seedSmartpropLeads } from "./seed-api.js";
import {
  DEMO_ALTOS_TENANT,
  DEMO_COSTA_TENANT,
  DEMO_SMARTPROP_TENANT,
  insertTenantRows,
  listingIdsOf,
  seedMetrics,
  unusablePasswordHash,
  userEmail,
  markComplimentary,
  waiveSetupFor,
  withSuperadminRole,
  type TenantPlan,
} from "./seed-db.js";
import {
  ALTOS_SITE,
  COSTA_SITE,
  SMARTPROP_SITE,
  brandLogoPublicId,
  demoSiteConfig,
  logoPublicId,
} from "./sitecfg.js";
import { NewPasswordSchema } from "@smartprop/shared";
import {
  STAGING_PROXY_SUFFIX,
  STAGING_RAILWAY_PROJECT_ID,
  parseMarker,
  parseStagingDatabaseUrl,
} from "../staging-guard.mjs";

/**
 * Seed de la demo en STAGING (`pnpm demo staging-seed`): crea en la base de staging al superadmin real y las tres demos
 * publicas (D44): SmartProp (plantilla `classic`, con su dueno real, consultas y la marca de bonificada), Costa Norte
 * (`editorial`) y Altos del Valle (`essential`), cada una con 10 publicaciones, logo y metricas (Costa Norte y Altos
 * ademas con blog). Reusa los datos y la siembra por la API de la demo local; lo que cambia es el destino, que se declara
 * de forma EXPLICITA (no se adivina).
 *
 * Reglas:
 *  - Solo corre con `DEMO_TARGET=staging` y la API de staging (`api-staging.smartbusiness.ar`). Sin eso se niega.
 *  - El destino de la base se VALIDA, no se acepta: el host tiene que ser un TCP proxy de Railway (`*.proxy.rlwy.net`) y,
 *    ya conectado, la base tiene que coincidir con `STAGING_DB_MARKER` (`<proyecto>:<base>`, lo arma `staging-run.mjs`
 *    desde Railway), ser accedida como `migrator` y tener el esquema de SmartProp. Si algo no coincide, se niega.
 *  - Nada de lo que entra por entorno (direcciones, claves, URL de la base) se imprime ni se guarda en el repo.
 *  - Nadie elige contrasenas: las cuentas nacen con un hash aleatorio que nadie conoce y se definen con «Olvide mi
 *    contrasena». Para sembrar el contenido por la API (con las mismas validaciones, guard y RLS), el dueno de CADA
 *    inmobiliaria recibe unos minutos una contrasena aleatoria que vive solo en memoria; al terminar (o fallar) vuelve a
 *    un hash aleatorio nuevo. Los duenos de Costa Norte y Altos usan direcciones derivadas (`@<slug>.example.com`, sin
 *    buzon real); solo el de SmartProp es una direccion real (`DEMO_SMARTPROP_OWNER_EMAIL`).
 *  - Los sitios viven en direcciones `*.vercel.app` mientras no haya DNS propio (`STAGING_SITE_DOMAINS`, un solo lugar).
 *    Cuando haya DNS (D44.3) se cambian esas constantes y se vuelve a correr: el paso CONVERGE (actualiza `domain` y
 *    `siteUrl` de los tenants que ya existen, con el rol de superadmin que exige `tenant_protect_columns`).
 *  - El secreto TOTP del superadmin se genera aca, se guarda cifrado en la base (como lo exige la API) y en
 *    `scripts/demo/.state/staging.json` (ignorado por git, permisos 0600; cifrado con `DEMO_STATE_KEY` si esta definida).
 *    `pnpm demo totp --staging` da el codigo. Las claves del sitio (`siteApiKey`, `revalidateSecret`) NO se guardan alli.
 *  - No toca RLS ni crea funciones SECURITY DEFINER. La suscripcion queda activa y SIN id de Mercado Pago (la
 *    conciliacion no consulta un id que no existe), con configuracion `waived` (D43).
 */
export const STAGING_TARGET_VALUE = "staging";
export const STAGING_API_ORIGIN = "https://api-staging.smartbusiness.ar";
/**
 * Host del sitio de cada demo en staging, en UN solo lugar. Mientras no haya DNS propio (D44.3) van en `*.vercel.app`; cuando
 * lo haya (`<slug>.demo.smartbusiness.ar`) se cambian estas constantes y se vuelve a correr `staging-seed`, que converge.
 * `Tenant.domain` es el host y `Tenant.siteUrl` es `https://<host>`.
 */
export const STAGING_SITE_DOMAINS = {
  "demo-smartprop": "smartprop-demo-inmobiliaria.vercel.app",
  "costa-norte": "costa-norte-demo.vercel.app",
  "altos-del-valle": "altos-del-valle-demo.vercel.app",
} as const;
export type StagingDemoSlug = keyof typeof STAGING_SITE_DOMAINS;
export const stagingSiteUrl = (slug: StagingDemoSlug): string =>
  `https://${STAGING_SITE_DOMAINS[slug]}`;
/** La suscripcion de la demo en staging no vence en un rato (la bonifica el equipo; no hay cobro real). */
const PERIOD_DAYS = 365;
const BCRYPT_COST = 10;

export const stagingStateFile = (): string => join(STATE_DIR, "staging.json");

/** Marcador de destino ya validado: proyecto Railway de staging y nombre de la base. */
export interface StagingMarker {
  projectId: string;
  database: string;
}

/** Lo minimo para hablar con la base de staging; lo comparten el seed, el estado y el cambio de contrasena. */
export interface StagingDatabaseTarget {
  databaseUrl: string;
  marker: StagingMarker;
}

export interface StagingConfig extends StagingDatabaseTarget {
  apiUrl: string;
  encryptionKey: string;
  superadminEmail: string;
  ownerEmail: string;
  cloudinary: DemoCloudinaryReal;
  /** Para armar `seedSmartpropContent` (solo trae Cloudinary e identidades). */
  accounts: DemoAccounts;
  /** Sal de los contadores de `LoginRateLimit` (la de `web`); sin ella no se pueden reiniciar los bloqueos. */
  rateLimitSalt?: string;
}

type Env = Record<string, string | undefined>;

/**
 * Valida el destino de la base SIN conectarse: la URL tiene que ser de un TCP proxy de Railway (`*.proxy.rlwy.net`) con
 * puerto y nombre de base, y `STAGING_DB_MARKER` (lo arma `staging-run.mjs`) tiene que ser del proyecto de staging y de
 * la misma base. Devuelve los problemas por NOMBRE de variable, nunca por valor.
 */
function databaseTargetOf(env: Env): { problems: string[]; target: StagingDatabaseTarget | null } {
  const problems: string[] = [];
  const databaseUrl = env["STAGING_DATABASE_URL"];
  const parsed = databaseUrl ? parseStagingDatabaseUrl(databaseUrl) : null;
  if (!databaseUrl) problems.push("STAGING_DATABASE_URL (URL del rol migrator por el TCP proxy)");
  else if (!parsed)
    problems.push(
      `STAGING_DATABASE_URL (el host tiene que ser un TCP proxy de Railway, *${STAGING_PROXY_SUFFIX}, con puerto y base validos)`,
    );
  const rawMarker = env["STAGING_DB_MARKER"];
  const marker = rawMarker ? parseMarker(rawMarker) : null;
  if (!rawMarker)
    problems.push("STAGING_DB_MARKER (lo arma staging-run.mjs desde Railway; no se define a mano)");
  else if (
    !marker ||
    marker.projectId !== STAGING_RAILWAY_PROJECT_ID ||
    (parsed && marker.database !== parsed.database)
  )
    problems.push("STAGING_DB_MARKER (no es el marcador del proyecto de staging o de esa base)");
  if (!databaseUrl || !parsed || !marker || problems.length > 0) return { problems, target: null };
  return { problems, target: { databaseUrl, marker } };
}

/** `DEMO_TARGET=staging` + destino de la base validado (para los comandos que solo leen o cambian la contrasena). */
export function resolveStagingDatabase(env: Env): StagingDatabaseTarget {
  if (env["DEMO_TARGET"] !== STAGING_TARGET_VALUE) {
    throw new DemoError(
      `Staging se declara explicito: defini DEMO_TARGET=${STAGING_TARGET_VALUE}. Sin eso el comando se niega.`,
    );
  }
  const { problems, target } = databaseTargetOf(env);
  if (!target) throw new DemoError(`Falta o no es valido (solo nombres): ${problems.join("; ")}`);
  return target;
}

/**
 * Ya conectado: la base tiene que ser la del marcador. Se accede como `migrator`, la base se llama como dice el
 * marcador y tiene el esquema de SmartProp. Si algo no coincide se niega ANTES de leer o escribir nada.
 */
export async function assertStagingDatabase(db: pg.Client, marker: StagingMarker): Promise<void> {
  const result = await db.query<{ user: string; database: string; hasTenant: boolean }>(
    `SELECT current_user AS "user", current_database() AS "database",
            to_regclass('public."Tenant"') IS NOT NULL AS "hasTenant"`,
  );
  const row = result.rows[0];
  if (
    row?.user !== "migrator" ||
    row.database !== marker.database ||
    !row.hasTenant ||
    marker.projectId !== STAGING_RAILWAY_PROJECT_ID
  ) {
    throw new DemoError(
      "La base a la que se conecto no coincide con el marcador de staging (STAGING_DB_MARKER). No se hizo ningun cambio.",
    );
  }
}

/**
 * Lee la configuracion de staging del entorno. Falla nombrando las VARIABLES que faltan o no son validas, nunca sus
 * valores. Es la unica puerta de entrada: sin `DEMO_TARGET=staging` el comando no hace nada.
 */
export function resolveStagingConfig(env: Env): StagingConfig {
  if (env["DEMO_TARGET"] !== STAGING_TARGET_VALUE) {
    throw new DemoError(
      `Staging se declara explicito: defini DEMO_TARGET=${STAGING_TARGET_VALUE}. Sin eso el comando se niega.`,
    );
  }
  const { problems, target } = databaseTargetOf(env);
  const apiUrl = (env["STAGING_API_URL"] ?? STAGING_API_ORIGIN).replace(/\/+$/, "");
  if (apiUrl !== STAGING_API_ORIGIN)
    problems.push(`STAGING_API_URL (solo se admite ${STAGING_API_ORIGIN})`);
  const encryptionKey = env["DATA_ENCRYPTION_KEY"];
  if (!encryptionKey || Buffer.from(encryptionKey, "base64").length !== 32)
    problems.push("DATA_ENCRYPTION_KEY (la clave de 32 bytes en base64 de la API de staging)");
  const rateLimitSalt = env["RATE_LIMIT_HASH_SALT"];
  if (rateLimitSalt !== undefined && rateLimitSalt !== "" && rateLimitSalt.length < 16)
    problems.push("RATE_LIMIT_HASH_SALT (al menos 16 caracteres, la de web)");
  const accounts = resolveAccounts({
    ...(env["DEMO_SUPERADMIN_EMAIL"]
      ? { DEMO_SUPERADMIN_EMAIL: env["DEMO_SUPERADMIN_EMAIL"] }
      : {}),
    ...(env["DEMO_SMARTPROP_OWNER_EMAIL"]
      ? { DEMO_SMARTPROP_OWNER_EMAIL: env["DEMO_SMARTPROP_OWNER_EMAIL"] }
      : {}),
    ...(env["CLOUDINARY_CLOUD_NAME"]
      ? { CLOUDINARY_CLOUD_NAME: env["CLOUDINARY_CLOUD_NAME"] }
      : {}),
    ...(env["CLOUDINARY_API_KEY"] ? { CLOUDINARY_API_KEY: env["CLOUDINARY_API_KEY"] } : {}),
    ...(env["CLOUDINARY_API_SECRET"]
      ? { CLOUDINARY_API_SECRET: env["CLOUDINARY_API_SECRET"] }
      : {}),
    ...(env["CLOUDINARY_UPLOAD_PRESET"]
      ? { CLOUDINARY_UPLOAD_PRESET: env["CLOUDINARY_UPLOAD_PRESET"] }
      : {}),
  });
  const { superadminEmail, smartpropOwnerEmail } = accounts.identities;
  if (!superadminEmail) problems.push("DEMO_SUPERADMIN_EMAIL (email valido)");
  if (!smartpropOwnerEmail) problems.push("DEMO_SMARTPROP_OWNER_EMAIL (email valido y distinto)");
  problems.push(...accounts.identitiesInvalid);
  if (!accounts.cloudinary)
    problems.push("CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY y CLOUDINARY_API_SECRET (las tres)");
  if (
    problems.length > 0 ||
    !target ||
    !encryptionKey ||
    !superadminEmail ||
    !smartpropOwnerEmail ||
    !accounts.cloudinary
  ) {
    throw new DemoError(`Falta o no es valido (solo nombres): ${problems.join("; ")}`);
  }
  return {
    ...target,
    apiUrl,
    encryptionKey,
    superadminEmail,
    ownerEmail: smartpropOwnerEmail,
    cloudinary: accounts.cloudinary,
    accounts,
    ...(rateLimitSalt ? { rateLimitSalt } : {}),
  };
}

/**
 * Estado local de staging: el TOTP del superadmin y banderas de avance. EQUIVALE A UN SECRETO (con el TOTP y la
 * contrasena se entra al backoffice): ignorado por git, permisos 0600 y, si `DEMO_STATE_KEY` esta definida, cifrado.
 * Nunca guarda direcciones, contrasenas ni las claves del sitio (`siteApiKey`, `revalidateSecret`): esas viven solo
 * cifradas en la base de staging.
 */
/** Avance de UNA inmobiliaria: pasos terminados y la bandera de la contrasena temporal de su dueno. */
export interface TenantProgress {
  steps: { tenant?: boolean; content?: boolean };
  /**
   * `true` desde ANTES de poner la contrasena temporal al dueno hasta que se restablece a un hash aleatorio. Si el
   * proceso muere en el medio, la proxima corrida lo ve y restablece el hash antes de hacer cualquier otra cosa.
   */
  ownerTempPending?: boolean;
}

/** Costa Norte y Altos del Valle: id propio (se crea en la primera corrida que los ve) y su avance. */
export interface StagingExtraTenant extends TenantProgress {
  id: string;
}

/** Las demos que se suman a SmartProp; un estado viejo (solo SmartProp) no las trae. */
export const STAGING_EXTRA_SLUGS = ["costa-norte", "altos-del-valle"] as const;
export type StagingExtraSlug = (typeof STAGING_EXTRA_SLUGS)[number];

export interface StagingState extends TenantProgress {
  version: 1;
  target: "staging";
  /** SmartProp (la primera demo; su avance es `steps` y `ownerTempPending` de este mismo objeto). */
  tenant: { id: string };
  superadmin: { totpSecret: string };
  steps: TenantProgress["steps"] & { superadmin?: boolean };
  /** Costa Norte y Altos del Valle, por slug. Ausente en los estados de antes de que existieran. */
  demos?: Partial<Record<StagingExtraSlug, StagingExtraTenant>>;
}

export function newStagingState(): StagingState {
  return {
    version: 1,
    target: "staging",
    tenant: { id: randomUUID() },
    superadmin: { totpSecret: encodeBase32(randomBytes(20)) },
    steps: {},
  };
}

const STATE_AAD = "smartprop-staging-state";

/** `DEMO_STATE_KEY` (32 bytes en base64) o `undefined` si no esta definida: sin ella el estado queda en claro (0600). */
export function stagingStateKey(env: Env = process.env): string | undefined {
  const raw = env["DEMO_STATE_KEY"];
  if (!raw) return undefined;
  if (Buffer.from(raw, "base64").length !== 32)
    throw new DemoError("DEMO_STATE_KEY no es valida (32 bytes en base64).");
  return raw;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Arma el estado desde lo leido y descarta todo lo que no sea del modelo actual (p. ej. las claves del sitio viejas). */
function normalizeState(raw: unknown): StagingState {
  if (!isRecord(raw) || raw["target"] !== "staging")
    throw new DemoError("El archivo de estado no es de staging.");
  const tenant = raw["tenant"];
  const superadmin = raw["superadmin"];
  const steps = isRecord(raw["steps"]) ? raw["steps"] : {};
  if (
    !isRecord(tenant) ||
    typeof tenant["id"] !== "string" ||
    !isRecord(superadmin) ||
    typeof superadmin["totpSecret"] !== "string"
  )
    throw new DemoError("El archivo de estado de staging esta incompleto o danado.");
  const demos: NonNullable<StagingState["demos"]> = {};
  const rawDemos = isRecord(raw["demos"]) ? raw["demos"] : {};
  for (const slug of STAGING_EXTRA_SLUGS) {
    const demo = rawDemos[slug];
    if (isRecord(demo) && typeof demo["id"] === "string")
      demos[slug] = { id: demo["id"], ...progressOf(demo) };
  }
  return {
    version: 1,
    target: "staging",
    tenant: { id: tenant["id"] },
    superadmin: { totpSecret: superadmin["totpSecret"] },
    steps: {
      ...(steps["superadmin"] === true ? { superadmin: true } : {}),
      ...progressOf(raw).steps,
    },
    ...(raw["ownerTempPending"] === true ? { ownerTempPending: true } : {}),
    ...(Object.keys(demos).length > 0 ? { demos } : {}),
  };
}

/** Lee solo los pasos y la bandera de avance de un objeto (todo lo demas se descarta). */
function progressOf(raw: Record<string, unknown>): TenantProgress {
  const steps = isRecord(raw["steps"]) ? raw["steps"] : {};
  return {
    steps: {
      ...(steps["tenant"] === true ? { tenant: true } : {}),
      ...(steps["content"] === true ? { content: true } : {}),
    },
    ...(raw["ownerTempPending"] === true ? { ownerTempPending: true } : {}),
  };
}

export function loadStagingState(
  file: string = stagingStateFile(),
  key: string | undefined = stagingStateKey(),
): StagingState | null {
  if (!existsSync(file)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new DemoError("El archivo de estado de staging esta danado.");
  }
  if (isRecord(raw) && typeof raw["encrypted"] === "string") {
    if (!key) throw new DemoError("El estado de staging esta cifrado: defini DEMO_STATE_KEY.");
    try {
      raw = JSON.parse(decryptSecret(key, raw["encrypted"], STATE_AAD));
    } catch {
      throw new DemoError(
        "No se pudo descifrar el estado de staging (DEMO_STATE_KEY distinta o archivo danado).",
      );
    }
  }
  return normalizeState(raw);
}

export function saveStagingState(
  state: StagingState,
  file: string = stagingStateFile(),
  key: string | undefined = stagingStateKey(),
): void {
  mkdirSync(dirname(file), { recursive: true });
  const plain = JSON.stringify(state, null, 2);
  const body = key
    ? JSON.stringify(
        { version: 1, target: "staging", encrypted: encryptSecret(key, plain, STATE_AAD) },
        null,
        2,
      )
    : plain;
  // Escritura en un archivo aparte y renombre: un corte a mitad no deja un estado a medias (perderia el TOTP).
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, body, { mode: 0o600 });
  renameSync(temporary, file);
}

/** `pnpm demo totp --staging`: el codigo vigente del superadmin de staging. */
export function stagingTotpCode(
  file: string = stagingStateFile(),
  nowMs = Date.now(),
  key: string | undefined = stagingStateKey(),
): string {
  const state = loadStagingState(file, key);
  if (!state)
    throw new DemoError("No hay estado de staging: corra primero `pnpm demo staging-seed`.");
  return totp(state.superadmin.totpSecret, nowMs);
}

/** `pnpm demo totp --staging --setup`: la clave y el otpauth para cargar en la app de autenticacion (nombre generico). */
export function stagingTotpSetup(
  file: string = stagingStateFile(),
  key: string | undefined = stagingStateKey(),
): {
  secret: string;
  uri: string;
} {
  const state = loadStagingState(file, key);
  if (!state)
    throw new DemoError("No hay estado de staging: corra primero `pnpm demo staging-seed`.");
  const secret = state.superadmin.totpSecret;
  return {
    secret,
    uri: `otpauth://totp/SmartProp%20Staging:superadmin?secret=${secret}&issuer=SmartProp%20Staging`,
  };
}

/** Lo que paso con Costa Norte o Altos del Valle en una corrida. */
export interface StagingDemoResult {
  slug: StagingExtraSlug;
  tenant: "creada" | "ya existia";
  /** `actualizado` si el tenant ya existia con otro `domain`/`siteUrl` y se lo convergio al de la constante. */
  domain: "actualizado" | "sin cambios";
  contentSeeded: boolean;
  listings: number;
  metricRows: number;
}

export interface StagingSeedResult {
  superadmin: "creado" | "ya existia";
  /** SmartProp. */
  tenant: "creada" | "ya existia";
  contentSeeded: boolean;
  listings: number;
  leads: number;
  metricRows: number;
  /** Costa Norte y Altos del Valle, en ese orden. */
  demos: StagingDemoResult[];
}

async function countOf(db: pg.Client, sql: string, params: unknown[] = []): Promise<number> {
  const result = await db.query<{ n: string }>(sql, params);
  return Number(result.rows[0]?.n ?? 0);
}

/**
 * Pone el hash del dueno (aleatorio y distinto cada vez) sin tocar nada mas. Con `allowMissing` no falla si todavia no
 * existe (restablecer despues de una corrida cortada antes de crear el tenant).
 */
async function setOwnerHash(
  db: pg.Client,
  tenantId: string,
  ownerEmail: string,
  hash: string,
  options: { allowMissing?: boolean } = {},
): Promise<void> {
  const result = await db.query(
    `UPDATE "User" SET "passwordHash" = $3, "updatedAt" = now()
      WHERE "tenantId" = $1 AND "role" = 'owner' AND "emailNorm" = $2`,
    [tenantId, ownerEmail, hash],
  );
  if (result.rowCount !== 1 && !options.allowMissing)
    throw new DemoError("No se encontro el dueno de una inmobiliaria de la demo en staging.");
}

/**
 * Una inmobiliaria de la demo de staging: lo que la distingue (plantilla, dueno, escala de metricas, como se siembra su
 * contenido) y donde se anota su avance. SmartProp anota en el propio estado; las otras, en `demos[slug]`.
 */
interface DemoTarget {
  plan: TenantPlan;
  slug: StagingDemoSlug;
  tenantId: string;
  ownerEmail: string;
  progress: TenantProgress;
  siteConfig: ReturnType<typeof demoSiteConfig>;
  /** Escala del resumen de metricas de ejemplo (la misma que la demo local). */
  metricsScale: number;
  /** D45.6: solo la demo SmartProp lleva la marca de bonificada. */
  complimentary: boolean;
  /** Siembra el contenido por la API con la contrasena temporal del dueno; devuelve nada que se guarde. */
  seedContent: (temporaryPassword: string) => Promise<void>;
}

/** Restablece el hash del dueno de un tenant si una corrida anterior murio con la contrasena temporal puesta. */
async function restoreOwnerHashIfPending(db: pg.Client, target: DemoTarget): Promise<boolean> {
  if (!target.progress.ownerTempPending) return false;
  await setOwnerHash(db, target.tenantId, target.ownerEmail, await unusablePasswordHash(), {
    allowMissing: true,
  });
  delete target.progress.ownerTempPending;
  return true;
}

/**
 * Le pone al dueno una contrasena aleatoria que vive solo en memoria mientras corre `work`, y SIEMPRE la descarta despues
 * con un hash aleatorio nuevo. La bandera se guarda ANTES de que la contrasena exista en la base: si el proceso muere, la
 * proxima corrida la ve y restablece el hash. Solo se baja despues de restablecerlo; si eso falla, queda arriba.
 */
async function withTemporaryOwnerPassword(
  db: pg.Client,
  target: DemoTarget,
  persist: () => void,
  work: (temporaryPassword: string) => Promise<void>,
): Promise<void> {
  const temporary = randomBytes(24).toString("base64url");
  target.progress.ownerTempPending = true;
  persist();
  try {
    await setOwnerHash(
      db,
      target.tenantId,
      target.ownerEmail,
      await bcrypt.hash(temporary, BCRYPT_COST),
    );
    await work(temporary);
  } finally {
    await setOwnerHash(db, target.tenantId, target.ownerEmail, await unusablePasswordHash());
    delete target.progress.ownerTempPending;
    persist();
  }
}

/**
 * Hace que `domain` y `siteUrl` de un tenant que YA existe sean los de las constantes (cambiar de `*.vercel.app` al DNS
 * propio). `insertTenantRows` no pisa nada (`ON CONFLICT DO NOTHING`) y el trigger `tenant_protect_columns` solo deja
 * escribir esas columnas con `app.role = 'superadmin'`, asi que va en una transaccion con `SET LOCAL`. Devuelve `true`
 * si cambio algo.
 */
async function convergeSite(db: pg.Client, target: DemoTarget): Promise<boolean> {
  const domain = STAGING_SITE_DOMAINS[target.slug];
  const changed = await withSuperadminRole(db, async () => {
    const result = await db.query(
      `UPDATE "Tenant" SET "domain" = $2, "siteUrl" = $3, "updatedAt" = now()
        WHERE "id" = $1 AND ("domain" IS DISTINCT FROM $2 OR "siteUrl" IS DISTINCT FROM $3)`,
      [target.tenantId, domain, stagingSiteUrl(target.slug)],
    );
    return result.rowCount ?? 0;
  });
  return changed > 0;
}

/** Costa Norte y Altos del Valle: usuarios derivados (sin buzon real) y hash aleatorio que nadie conoce. */
async function derivedUsers(
  slug: string,
): Promise<{ role: "owner" | "agent"; email: string; passwordHash: string }[]> {
  return [
    { role: "owner", email: userEmail(slug, "owner"), passwordHash: await unusablePasswordHash() },
    { role: "agent", email: userEmail(slug, "agent"), passwordHash: await unusablePasswordHash() },
  ];
}

/** Crea o completa el seed de staging. Idempotente: cada paso deja su bandera en `staging.json`. */
export async function seedStaging(
  config: StagingConfig,
  options: {
    log?: (line: string) => void;
    stateFile?: string;
    photosDir?: string;
    /** Clave de cifrado del estado; por defecto `DEMO_STATE_KEY`. */
    stateKey?: string | undefined;
  } = {},
): Promise<StagingSeedResult> {
  const log = options.log ?? ((): void => undefined);
  const stateFile = options.stateFile ?? stagingStateFile();
  const stateKey = "stateKey" in options ? options.stateKey : stagingStateKey();
  const loaded = loadStagingState(stateFile, stateKey);
  const state = loaded ?? newStagingState();
  const persist = (): void => saveStagingState(state, stateFile, stateKey);
  const photos = options.photosDir ? { photosDir: options.photosDir } : {};

  const db = new pg.Client({ connectionString: config.databaseUrl });
  await db.connect();
  try {
    // 0) Destino: antes de leer o escribir nada, la base tiene que ser la de staging.
    await assertStagingDatabase(db, config.marker);

    // Un estado de antes de que existieran Costa Norte y Altos no los trae: se les da su id y su avance ahora.
    const demos = (state.demos ??= {});
    for (const slug of STAGING_EXTRA_SLUGS) demos[slug] ??= { id: randomUUID(), steps: {} };
    persist();

    // Las tres demos, en orden (clasica, editorial, essential). Las claves del sitio se generan al crear cada tenant, van
    // cifradas a la base y NO se guardan en ningun archivo: el onboarding las lee de la base cuando arma Vercel.
    const costa = demos["costa-norte"] as StagingExtraTenant;
    const altos = demos["altos-del-valle"] as StagingExtraTenant;
    const targets: DemoTarget[] = [
      {
        plan: DEMO_SMARTPROP_TENANT,
        slug: "demo-smartprop",
        tenantId: state.tenant.id,
        ownerEmail: config.ownerEmail,
        progress: state,
        siteConfig: demoSiteConfig(
          { ...SMARTPROP_SITE, template: "classic" },
          state.tenant.id,
          logoPublicId,
        ),
        metricsScale: 0.7,
        complimentary: true,
        seedContent: async (password) => {
          const listingIds = await seedSmartpropContent({
            apiUrl: config.apiUrl,
            fakesUrl: "",
            password,
            accounts: config.accounts,
            tenantId: state.tenant.id,
            ownerEmail: config.ownerEmail,
            ...photos,
          });
          await seedSmartpropLeads({
            apiUrl: config.apiUrl,
            ownerEmail: config.ownerEmail,
            password,
            listingIds,
          });
        },
      },
      {
        plan: DEMO_COSTA_TENANT,
        slug: "costa-norte",
        tenantId: costa.id,
        ownerEmail: userEmail(DEMO_COSTA_TENANT.slug, "owner"),
        progress: costa,
        siteConfig: demoSiteConfig(COSTA_SITE, costa.id, brandLogoPublicId),
        metricsScale: 0.8,
        complimentary: false,
        seedContent: async (password) => {
          await seedPublicDemoContent({
            apiUrl: config.apiUrl,
            fakesUrl: "",
            password,
            accounts: config.accounts,
            tenant: "costa",
            tenantId: costa.id,
            ...photos,
          });
        },
      },
      {
        plan: DEMO_ALTOS_TENANT,
        slug: "altos-del-valle",
        tenantId: altos.id,
        ownerEmail: userEmail(DEMO_ALTOS_TENANT.slug, "owner"),
        progress: altos,
        siteConfig: demoSiteConfig(ALTOS_SITE, altos.id, brandLogoPublicId),
        metricsScale: 0.6,
        complimentary: false,
        seedContent: async (password) => {
          await seedPublicDemoContent({
            apiUrl: config.apiUrl,
            fakesUrl: "",
            password,
            accounts: config.accounts,
            tenant: "altos",
            tenantId: altos.id,
            ...photos,
          });
        },
      },
    ];

    // 0b) Una corrida anterior pudo morir con la contrasena temporal de algun dueno puesta: se restablece ANTES de todo.
    for (const target of targets) {
      if (!target.progress.ownerTempPending) continue;
      log(
        `Restableciendo la contrasena temporal que dejo una corrida anterior (${target.slug})...`,
      );
      await restoreOwnerHashIfPending(db, target);
      persist();
    }

    const plans = await countOf(db, `SELECT count(*) AS n FROM "Plan" WHERE "slug" = 'premium'`);
    if (plans === 0) throw new DemoError("Falta el plan premium: corra db:seed:plans en staging.");

    // 1) Superadmin: contrasena aleatoria que nadie conoce y TOTP cifrado con AAD = su id (como exige la API).
    log("Superadmin (sin contrasena conocida; 2FA TOTP)...");
    const superadminId = randomUUID();
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO "User" ("id","tenantId","role","email","emailNorm","name","passwordHash","totpSecretEnc")
       VALUES ($1,NULL,'superadmin',$2,$2,'Superadmin SmartProp',$3,$4)
       ON CONFLICT ("emailNorm") DO NOTHING RETURNING "id"`,
      [
        superadminId,
        config.superadminEmail,
        await unusablePasswordHash(),
        encryptSecret(config.encryptionKey, state.superadmin.totpSecret, superadminId),
      ],
    );
    if (inserted.rowCount === 0 && loaded === null) {
      // El superadmin ya estaba y no hay estado local: el TOTP guardado en la base no es el de este archivo.
      rmSync(stateFile, { force: true });
      throw new DemoError(
        "El superadmin ya existe en staging pero no hay estado local con su TOTP. Hay que reconfigurar el 2FA a mano.",
      );
    }
    state.steps.superadmin = true;
    persist();

    // 2) Cada inmobiliaria: tenant (dueno y agente sin contrasena conocida, suscripcion y sitio), convergencia del dominio,
    //    contenido por la API (con la contrasena temporal en memoria) y metricas.
    const outcomes: {
      target: DemoTarget;
      created: boolean;
      domainUpdated: boolean;
      contentSeeded: boolean;
    }[] = [];
    for (const [index, target] of targets.entries()) {
      const label = `${String(index + 1)}/${String(targets.length)} ${target.plan.name}`;
      log(`${label}: tenant, dueno y agente...`);
      const exists = await countOf(db, `SELECT count(*) AS n FROM "Tenant" WHERE "id" = $1`, [
        target.tenantId,
      ]);
      await insertTenantRows(db, {
        tenantId: target.tenantId,
        slug: target.plan.slug,
        domain: STAGING_SITE_DOMAINS[target.slug],
        legalName: target.plan.legalName,
        siteUrl: stagingSiteUrl(target.slug),
        siteApiKey: randomBytes(24).toString("hex"),
        revalidateSecret: randomBytes(24).toString("hex"),
        cipherKey: config.encryptionKey,
        users:
          target.slug === "demo-smartprop"
            ? [
                {
                  role: "owner",
                  email: config.ownerEmail,
                  passwordHash: await unusablePasswordHash(),
                },
                {
                  role: "agent",
                  email: userEmail(target.plan.slug, "agent"),
                  passwordHash: await unusablePasswordHash(),
                },
              ]
            : await derivedUsers(target.plan.slug),
        planSlug: target.plan.plan,
        withSubscription: true,
        providerSubscriptionId: null,
        periodDays: PERIOD_DAYS,
        siteConfig: target.siteConfig,
      });
      const domainUpdated = exists > 0 && (await convergeSite(db, target));
      if (domainUpdated) log(`${label}: dominio actualizado al de las constantes.`);
      await waiveSetupFor(db, [target.tenantId]);
      // D45.6: marca de bonificada con motivo fijo, SOLO la demo SmartProp. Idempotente y sin pisar una marca puesta a mano.
      if (target.complimentary)
        await markComplimentary(db, { id: target.tenantId, slug: target.plan.slug });
      target.progress.steps.tenant = true;
      persist();

      let contentSeeded = false;
      if (!target.progress.steps.content) {
        const existing = await countOf(
          db,
          `SELECT count(*) AS n FROM "Listing" WHERE "tenantId" = $1`,
          [target.tenantId],
        );
        if (existing > 0) {
          throw new DemoError(
            `${target.plan.name} ya tiene publicaciones pero el paso de contenido no termino: revisar a mano antes de repetir.`,
          );
        }
        log(`${label}: contenido (10 publicaciones con fotos, logo; tarda un rato)...`);
        await withTemporaryOwnerPassword(db, target, persist, target.seedContent);
        target.progress.steps.content = true;
        persist();
        contentSeeded = true;
      }

      // Resumen diario de metricas de los ultimos 14 dias (idempotente: no repite si ya hay filas).
      await seedMetrics(
        db,
        target.tenantId,
        await listingIdsOf(db, target.tenantId),
        target.metricsScale,
      );
      outcomes.push({ target, created: exists === 0, domainUpdated, contentSeeded });
    }

    const countFor = (table: string, tenantId: string): Promise<number> =>
      countOf(db, `SELECT count(*) AS n FROM "${table}" WHERE "tenantId" = $1`, [tenantId]);
    const [first, ...rest] = outcomes;
    if (!first) throw new DemoError("No hay inmobiliarias para sembrar.");
    const demoResults: StagingDemoResult[] = [];
    for (const outcome of rest) {
      demoResults.push({
        slug: outcome.target.slug as StagingExtraSlug,
        tenant: outcome.created ? "creada" : "ya existia",
        domain: outcome.domainUpdated ? "actualizado" : "sin cambios",
        contentSeeded: outcome.contentSeeded,
        listings: await countFor("Listing", outcome.target.tenantId),
        metricRows: await countFor("MetricSummary", outcome.target.tenantId),
      });
    }
    return {
      superadmin: inserted.rowCount === 1 ? "creado" : "ya existia",
      tenant: first.created ? "creada" : "ya existia",
      contentSeeded: first.contentSeeded,
      listings: await countFor("Listing", first.target.tenantId),
      leads: await countFor("Lead", first.target.tenantId),
      metricRows: await countFor("MetricSummary", first.target.tenantId),
      demos: demoResults,
    };
  } finally {
    await db.end();
  }
}

/**
 * Lectura de SOLO CONTEOS agregados (sin slugs, emails ni ningun dato de una persona o de una inmobiliaria concreta).
 * Excepcion consciente: el rol `migrator` tiene BYPASSRLS, asi que estas consultas cruzan tenants; se admite solo para
 * verificar el aprovisionamiento de staging (docs/desarrollo/staging.md), nunca para leer contenido.
 */
export async function stagingStatus(target: StagingDatabaseTarget): Promise<string[]> {
  const db = new pg.Client({ connectionString: target.databaseUrl });
  await db.connect();
  try {
    await assertStagingDatabase(db, target.marker);
    const lines: string[] = [];
    const roles = await db.query<{ key: string; n: string; usable: string }>(
      `SELECT "role" AS "key", count(*) AS n, count(*) FILTER (WHERE "isActive") AS usable
         FROM "User" GROUP BY "role" ORDER BY "role"`,
    );
    for (const row of roles.rows)
      lines.push(`usuarios ${row.key}: ${row.n} (${row.usable} activos)`);
    const grouped = async (label: string, sql: string): Promise<void> => {
      const result = await db.query<{ key: string | null; n: string }>(sql);
      const parts = result.rows.map((row) => `${row.key ?? "sin dato"} ${row.n}`);
      lines.push(`${label}: ${parts.length > 0 ? parts.join(", ") : "ninguna"}`);
    };
    await grouped(
      "inmobiliarias por estado",
      `SELECT "status" AS "key", count(*) AS n FROM "Tenant" GROUP BY "status" ORDER BY "status"`,
    );
    await grouped(
      "sitios por plantilla publicada",
      `SELECT coalesce("publishedConfig"->>'template', 'classic') AS "key", count(*) AS n
         FROM "TenantSite" GROUP BY 1 ORDER BY 1`,
    );
    await grouped(
      "suscripciones por estado",
      `SELECT "status" AS "key", count(*) AS n FROM "Subscription" GROUP BY "status" ORDER BY "status"`,
    );
    const totals = await db.query<{
      listings: string;
      published: string;
      leads: string;
      metrics: string;
    }>(
      `SELECT (SELECT count(*) FROM "Listing") AS "listings",
              (SELECT count(*) FROM "Listing" WHERE "status" = 'published') AS "published",
              (SELECT count(*) FROM "Lead") AS "leads",
              (SELECT count(*) FROM "MetricSummary") AS "metrics"`,
    );
    const t = totals.rows[0];
    lines.push(
      `publicaciones: ${t?.listings ?? "0"} (${t?.published ?? "0"} publicadas), consultas: ${t?.leads ?? "0"}, filas de metricas: ${t?.metrics ?? "0"}`,
    );
    const withTotp = await countOf(
      db,
      `SELECT count(*) AS n FROM "User" WHERE "role" = 'superadmin' AND "totpSecretEnc" IS NOT NULL`,
    );
    lines.push(`superadmin con 2FA cargado: ${String(withTotp)}`);
    return lines;
  } finally {
    await db.end();
  }
}

/** bcrypt solo mira los primeros 72 bytes: la API rechaza lo que excede y aca tambien. */
const PASSWORD_MAX_BYTES = 72;
/** Mismo costo que la API (`BCRYPT_COST`). */
const API_BCRYPT_COST = 12;

/**
 * Espejo de los contadores de `LoginRateLimit` que la API usa para el superadmin (`apps/api/src/modules/auth`): los
 * nombres de scope, el HMAC y la normalizacion del email. Una prueba compara estas definiciones con el codigo de la API
 * para que no se desfasen. `auth:login:email` es el limite de intentos de contrasena; los otros tres son los del 2FA.
 */
export const RATE_LIMIT_SCOPES = {
  loginEmail: "auth:login:email",
  twoFactorUser: "auth:2fa:user",
  twoFactorFailures: "auth:2fa:failures",
  twoFactorLock: "auth:2fa:lock",
} as const;

export const normalizeEmailKey = (email: string): string =>
  email.trim().normalize("NFKC").toLowerCase();

export const hashRateLimitKey = (salt: string, scope: string, value: string): string =>
  createHmac("sha256", salt).update(`${scope}\u0000${value}`).digest("hex");

/** Los `keyHash` de los contadores de bloqueo y de intentos fallidos de un superadmin. */
export function superadminCounterKeys(salt: string, userId: string, email: string): string[] {
  return [
    hashRateLimitKey(salt, RATE_LIMIT_SCOPES.loginEmail, normalizeEmailKey(email)),
    hashRateLimitKey(salt, RATE_LIMIT_SCOPES.twoFactorUser, userId),
    hashRateLimitKey(salt, RATE_LIMIT_SCOPES.twoFactorFailures, userId),
    hashRateLimitKey(salt, RATE_LIMIT_SCOPES.twoFactorLock, userId),
  ];
}

export interface SetPasswordResult {
  /** `false` si no hay un superadmin con esa direccion (no se cambio nada). */
  updated: boolean;
  sessionsRevoked: number;
  /** `false` si no habia `RATE_LIMIT_HASH_SALT` (los bloqueos temporales, si los hay, siguen hasta que venzan). */
  countersReset: boolean;
}

/**
 * El superadmin NO se recupera por «Olvide mi contrasena» (la API solo lo hace para usuarios de un tenant), asi que su
 * contrasena la define la propia persona con este comando: la escribe en SU terminal (sin eco) y solo viaja su hash.
 * Valida con la misma regla que la API. Nunca imprime ni guarda la contrasena.
 *
 * En UNA transaccion, como el cambio de contrasena de la API: guarda el hash, revoca todas las sesiones del usuario
 * (`RefreshToken.revokedAt`, igual que `revokeAllSessions`, que invalida tambien los access tokens vivos por su `sid`)
 * y reinicia los contadores de intentos y de bloqueo del 2FA (`LoginRateLimit`, claves HMAC con la sal de `web`).
 * En la misma transaccion deja `AuditLog` con la accion `auth.superadmin_password_set` (sin datos personales).
 */
export const SUPERADMIN_PASSWORD_SET_ACTION = "auth.superadmin_password_set";

export async function setSuperadminPassword(
  config: Pick<StagingConfig, "databaseUrl" | "superadminEmail" | "marker"> & {
    rateLimitSalt?: string | undefined;
  },
  password: string,
): Promise<SetPasswordResult> {
  const checked = NewPasswordSchema.safeParse(password);
  if (!checked.success)
    throw new DemoError(checked.error.issues[0]?.message ?? "Contrasena invalida.");
  if (Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES)
    throw new DemoError(`La contrasena no puede superar ${String(PASSWORD_MAX_BYTES)} bytes.`);
  const hash = await bcrypt.hash(password, API_BCRYPT_COST);
  const db = new pg.Client({ connectionString: config.databaseUrl });
  await db.connect();
  try {
    await assertStagingDatabase(db, config.marker);
    await db.query("BEGIN");
    try {
      const updated = await db.query<{ id: string }>(
        `UPDATE "User" SET "passwordHash" = $2, "updatedAt" = now()
          WHERE "role" = 'superadmin' AND "emailNorm" = $1 RETURNING "id"`,
        [config.superadminEmail, hash],
      );
      const userId = updated.rows[0]?.id;
      if (updated.rowCount !== 1 || !userId) {
        await db.query("ROLLBACK");
        return { updated: false, sessionsRevoked: 0, countersReset: false };
      }
      const revoked = await db.query(
        `UPDATE "RefreshToken" SET "revokedAt" = now(), "updatedAt" = now()
          WHERE "userId" = $1 AND "revokedAt" IS NULL`,
        [userId],
      );
      let countersReset = false;
      if (config.rateLimitSalt) {
        await db.query(`DELETE FROM "LoginRateLimit" WHERE "keyHash" = ANY($1::text[])`, [
          superadminCounterKeys(config.rateLimitSalt, userId, config.superadminEmail),
        ]);
        countersReset = true;
      }
      // Rastro sin datos personales (D44, decidido por el humano el 2026-11-24): solo ids y valores tecnicos.
      // `tenantId` nulo (el superadmin no tiene tenant), como los eventos de auth del superadmin en la API.
      await db.query(
        `INSERT INTO "AuditLog" ("tenantId", "userId", "entity", "entityId", "action", "after")
          VALUES (NULL, $1, 'User', $1, $2, $3::jsonb)`,
        [
          userId,
          SUPERADMIN_PASSWORD_SET_ACTION,
          JSON.stringify({
            via: "staging-cli",
            sessionsRevoked: revoked.rowCount ?? 0,
            countersReset,
          }),
        ],
      );
      await db.query("COMMIT");
      return { updated: true, sessionsRevoked: revoked.rowCount ?? 0, countersReset };
    } catch (error) {
      await db.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  } finally {
    await db.end();
  }
}
