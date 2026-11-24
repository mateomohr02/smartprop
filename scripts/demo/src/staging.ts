import bcrypt from "bcryptjs";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import pg from "pg";
import { resolveAccounts, type DemoAccounts, type DemoCloudinaryReal } from "./accounts.js";
import { DemoError, STATE_DIR } from "./config.js";
import { encodeBase32, encryptSecret, totp } from "./crypto.js";
import { seedSmartpropContent, seedSmartpropLeads } from "./seed-api.js";
import {
  DEMO_SMARTPROP_TENANT,
  insertTenantRows,
  listingIdsOf,
  seedMetrics,
  unusablePasswordHash,
  userEmail,
  waiveSetupFor,
} from "./seed-db.js";
import { SMARTPROP_SITE, demoSiteConfig, logoPublicId } from "./sitecfg.js";
import { NewPasswordSchema } from "@smartprop/shared";
import { newTenantState, type DemoTenantState } from "./state.js";

/**
 * Seed de la demo en STAGING (`pnpm demo staging-seed`): crea en la base de staging al superadmin real y la inmobiliaria
 * SmartProp de demo (plantilla `classic`) con su dueno real, 10 publicaciones, consultas y metricas. Reusa los datos y la
 * siembra por la API de la demo local; lo que cambia es el destino, que se declara de forma EXPLICITA (no se adivina).
 *
 * Reglas:
 *  - Solo corre con `DEMO_TARGET=staging` y la API de staging (`api-staging.smartbusiness.ar`). Sin eso se niega.
 *  - Nada de lo que entra por entorno (direcciones, claves, URL de la base) se imprime ni se guarda en el repo.
 *  - Nadie elige contrasenas: las dos cuentas nacen con un hash aleatorio que nadie conoce y se definen con «Olvide mi
 *    contrasena». Para sembrar el contenido por la API (con las mismas validaciones, guard y RLS), el dueno recibe unos
 *    minutos una contrasena aleatoria que vive solo en memoria; al terminar (o fallar) vuelve a un hash aleatorio nuevo.
 *  - El secreto TOTP del superadmin se genera aca, se guarda cifrado en la base (como lo exige la API) y en
 *    `scripts/demo/.state/staging.json` (ignorado por git, permisos 0600). `pnpm demo totp --staging` da el codigo.
 *  - No toca RLS ni crea funciones SECURITY DEFINER. La suscripcion queda activa y SIN id de Mercado Pago (la
 *    conciliacion no consulta un id que no existe), con configuracion `waived` (D43).
 */
export const STAGING_TARGET_VALUE = "staging";
export const STAGING_API_ORIGIN = "https://api-staging.smartbusiness.ar";
/** D44.3: los sitios de demo viven en `<slug>.demo.smartbusiness.ar`. */
export const STAGING_SITE_DOMAIN = "smartprop.demo.smartbusiness.ar";
/** La suscripcion de la demo en staging no vence en un rato (la bonifica el equipo; no hay cobro real). */
const PERIOD_DAYS = 365;
const BCRYPT_COST = 10;

export const stagingStateFile = (): string => join(STATE_DIR, "staging.json");

export interface StagingConfig {
  databaseUrl: string;
  apiUrl: string;
  encryptionKey: string;
  superadminEmail: string;
  ownerEmail: string;
  cloudinary: DemoCloudinaryReal;
  /** Para armar `seedSmartpropContent` (solo trae Cloudinary e identidades). */
  accounts: DemoAccounts;
}

type Env = Record<string, string | undefined>;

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
  const problems: string[] = [];
  const databaseUrl = env["STAGING_DATABASE_URL"];
  if (!databaseUrl) problems.push("STAGING_DATABASE_URL (URL del rol migrator por el TCP proxy)");
  else if (!/^postgres(ql)?:\/\//.test(databaseUrl))
    problems.push("STAGING_DATABASE_URL (no es una URL de Postgres)");
  const apiUrl = (env["STAGING_API_URL"] ?? STAGING_API_ORIGIN).replace(/\/+$/, "");
  if (apiUrl !== STAGING_API_ORIGIN)
    problems.push(`STAGING_API_URL (solo se admite ${STAGING_API_ORIGIN})`);
  const encryptionKey = env["DATA_ENCRYPTION_KEY"];
  if (!encryptionKey || Buffer.from(encryptionKey, "base64").length !== 32)
    problems.push("DATA_ENCRYPTION_KEY (la clave de 32 bytes en base64 de la API de staging)");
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
    !databaseUrl ||
    !encryptionKey ||
    !superadminEmail ||
    !smartpropOwnerEmail ||
    !accounts.cloudinary
  ) {
    throw new DemoError(`Falta o no es valido (solo nombres): ${problems.join("; ")}`);
  }
  return {
    databaseUrl,
    apiUrl,
    encryptionKey,
    superadminEmail,
    ownerEmail: smartpropOwnerEmail,
    cloudinary: accounts.cloudinary,
    accounts,
  };
}

/** Estado local de staging: secretos del sitio y TOTP del superadmin. Ignorado por git; nunca guarda direcciones ni contrasenas. */
export interface StagingState {
  version: 1;
  target: "staging";
  tenant: DemoTenantState;
  superadmin: { totpSecret: string };
  steps: { superadmin?: boolean; tenant?: boolean; content?: boolean };
}

export function newStagingState(): StagingState {
  return {
    version: 1,
    target: "staging",
    tenant: newTenantState(),
    superadmin: { totpSecret: encodeBase32(randomBytes(20)) },
    steps: {},
  };
}

export function loadStagingState(file: string = stagingStateFile()): StagingState | null {
  if (!existsSync(file)) return null;
  const state = JSON.parse(readFileSync(file, "utf8")) as StagingState;
  if (state.target !== "staging") throw new DemoError("El archivo de estado no es de staging.");
  return state;
}

export function saveStagingState(state: StagingState, file: string = stagingStateFile()): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(state, null, 2), { mode: 0o600 });
}

/** `pnpm demo totp --staging`: el codigo vigente del superadmin de staging. */
export function stagingTotpCode(file: string = stagingStateFile(), nowMs = Date.now()): string {
  const state = loadStagingState(file);
  if (!state)
    throw new DemoError("No hay estado de staging: corra primero `pnpm demo staging-seed`.");
  return totp(state.superadmin.totpSecret, nowMs);
}

/** `pnpm demo totp --staging --setup`: la clave y el otpauth para cargar en la app de autenticacion (nombre generico). */
export function stagingTotpSetup(file: string = stagingStateFile()): {
  secret: string;
  uri: string;
} {
  const state = loadStagingState(file);
  if (!state)
    throw new DemoError("No hay estado de staging: corra primero `pnpm demo staging-seed`.");
  const secret = state.superadmin.totpSecret;
  return {
    secret,
    uri: `otpauth://totp/SmartProp%20Staging:superadmin?secret=${secret}&issuer=SmartProp%20Staging`,
  };
}

export interface StagingSeedResult {
  superadmin: "creado" | "ya existia";
  tenant: "creada" | "ya existia";
  contentSeeded: boolean;
  listings: number;
  leads: number;
  metricRows: number;
}

async function countOf(db: pg.Client, sql: string, params: unknown[] = []): Promise<number> {
  const result = await db.query<{ n: string }>(sql, params);
  return Number(result.rows[0]?.n ?? 0);
}

/** Pone el hash del dueno (aleatorio y distinto cada vez) sin tocar nada mas. */
async function setOwnerHash(
  db: pg.Client,
  tenantId: string,
  ownerEmail: string,
  hash: string,
): Promise<void> {
  const result = await db.query(
    `UPDATE "User" SET "passwordHash" = $3, "updatedAt" = now()
      WHERE "tenantId" = $1 AND "role" = 'owner' AND "emailNorm" = $2`,
    [tenantId, ownerEmail, hash],
  );
  if (result.rowCount !== 1)
    throw new DemoError("No se encontro el dueno de SmartProp en staging.");
}

/** Crea o completa el seed de staging. Idempotente: cada paso deja su bandera en `staging.json`. */
export async function seedStaging(
  config: StagingConfig,
  options: {
    log?: (line: string) => void;
    stateFile?: string;
    photosDir?: string;
  } = {},
): Promise<StagingSeedResult> {
  const log = options.log ?? ((): void => undefined);
  const stateFile = options.stateFile ?? stagingStateFile();
  const loaded = loadStagingState(stateFile);
  const state = loaded ?? newStagingState();
  saveStagingState(state, stateFile);

  const db = new pg.Client({ connectionString: config.databaseUrl });
  await db.connect();
  try {
    const plans = await countOf(db, `SELECT count(*) AS n FROM "Plan" WHERE "slug" = 'premium'`);
    if (plans === 0) throw new DemoError("Falta el plan premium: corra db:seed:plans en staging.");

    // 1) Superadmin: contrasena aleatoria que nadie conoce y TOTP cifrado con AAD = su id (como exige la API).
    log("1/4 Superadmin (sin contrasena conocida; 2FA TOTP)...");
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
    saveStagingState(state, stateFile);

    // 2) Inmobiliaria SmartProp (classic): tenant, dueno real y agente de ejemplo sin contrasena, suscripcion y sitio.
    log("2/4 Inmobiliaria SmartProp (plantilla classic), dueno y agente...");
    const tenantExists = await countOf(db, `SELECT count(*) AS n FROM "Tenant" WHERE "id" = $1`, [
      state.tenant.id,
    ]);
    await insertTenantRows(db, {
      tenantId: state.tenant.id,
      slug: DEMO_SMARTPROP_TENANT.slug,
      domain: STAGING_SITE_DOMAIN,
      legalName: DEMO_SMARTPROP_TENANT.legalName,
      siteUrl: `https://${STAGING_SITE_DOMAIN}`,
      siteApiKey: state.tenant.siteApiKey,
      revalidateSecret: state.tenant.revalidateSecret,
      cipherKey: config.encryptionKey,
      users: [
        { role: "owner", email: config.ownerEmail, passwordHash: await unusablePasswordHash() },
        {
          role: "agent",
          email: userEmail(DEMO_SMARTPROP_TENANT.slug, "agent"),
          passwordHash: await unusablePasswordHash(),
        },
      ],
      planSlug: DEMO_SMARTPROP_TENANT.plan,
      withSubscription: true,
      providerSubscriptionId: null,
      periodDays: PERIOD_DAYS,
      siteConfig: demoSiteConfig(
        { ...SMARTPROP_SITE, template: "classic" },
        state.tenant.id,
        logoPublicId,
      ),
    });
    await waiveSetupFor(db, [state.tenant.id]);
    state.steps.tenant = true;
    saveStagingState(state, stateFile);

    // 3) Contenido por la API (propiedades con fotos, consultas) con el dueno y una contrasena temporal en memoria.
    let contentSeeded = false;
    if (!state.steps.content) {
      const existing = await countOf(
        db,
        `SELECT count(*) AS n FROM "Listing" WHERE "tenantId" = $1`,
        [state.tenant.id],
      );
      if (existing > 0) {
        throw new DemoError(
          "SmartProp ya tiene publicaciones pero el paso de contenido no termino: revisar a mano antes de repetir.",
        );
      }
      log("3/4 Contenido: 10 publicaciones con fotos, consultas y logo (tarda un rato)...");
      const temporary = randomBytes(24).toString("base64url");
      await setOwnerHash(
        db,
        state.tenant.id,
        config.ownerEmail,
        await bcrypt.hash(temporary, BCRYPT_COST),
      );
      try {
        const listingIds = await seedSmartpropContent({
          apiUrl: config.apiUrl,
          fakesUrl: "",
          password: temporary,
          accounts: config.accounts,
          tenantId: state.tenant.id,
          ownerEmail: config.ownerEmail,
          ...(options.photosDir ? { photosDir: options.photosDir } : {}),
        });
        await seedSmartpropLeads({
          apiUrl: config.apiUrl,
          ownerEmail: config.ownerEmail,
          password: temporary,
          listingIds,
        });
      } finally {
        // Pase lo que pase, la contrasena temporal deja de servir: queda un hash aleatorio nuevo que nadie conoce.
        await setOwnerHash(db, state.tenant.id, config.ownerEmail, await unusablePasswordHash());
      }
      state.steps.content = true;
      saveStagingState(state, stateFile);
      contentSeeded = true;
    }

    // 4) Resumen diario de metricas de los ultimos 14 dias (idempotente: no repite si ya hay filas).
    log("4/4 Metricas de ejemplo...");
    await seedMetrics(db, state.tenant.id, await listingIdsOf(db, state.tenant.id), 0.7);

    return {
      superadmin: inserted.rowCount === 1 ? "creado" : "ya existia",
      tenant: tenantExists === 0 ? "creada" : "ya existia",
      contentSeeded,
      listings: await countOf(db, `SELECT count(*) AS n FROM "Listing" WHERE "tenantId" = $1`, [
        state.tenant.id,
      ]),
      leads: await countOf(db, `SELECT count(*) AS n FROM "Lead" WHERE "tenantId" = $1`, [
        state.tenant.id,
      ]),
      metricRows: await countOf(
        db,
        `SELECT count(*) AS n FROM "MetricSummary" WHERE "tenantId" = $1`,
        [state.tenant.id],
      ),
    };
  } finally {
    await db.end();
  }
}

/** Lectura (sin escribir ni imprimir datos personales): cuentas por rol y estado de la inmobiliaria de demo. */
export async function stagingStatus(databaseUrl: string): Promise<string[]> {
  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    const roles = await db.query<{ role: string; n: string; usable: string }>(
      `SELECT "role", count(*) AS n, count(*) FILTER (WHERE "isActive") AS usable
         FROM "User" GROUP BY "role" ORDER BY "role"`,
    );
    const lines = roles.rows.map((row) => `usuarios ${row.role}: ${row.n} (${row.usable} activos)`);
    const tenants = await db.query<{
      slug: string;
      status: string;
      template: string | null;
      version: number;
      subscription: string | null;
      listings: string;
      published: string;
      leads: string;
      metrics: string;
    }>(
      `SELECT t."slug", t."status",
              coalesce(ts."publishedConfig"->>'template', 'classic') AS "template",
              ts."publishedVersion" AS "version",
              s."status" AS "subscription",
              (SELECT count(*) FROM "Listing" l WHERE l."tenantId" = t."id") AS "listings",
              (SELECT count(*) FROM "Listing" l WHERE l."tenantId" = t."id" AND l."status" = 'published') AS "published",
              (SELECT count(*) FROM "Lead" d WHERE d."tenantId" = t."id") AS "leads",
              (SELECT count(*) FROM "MetricSummary" m WHERE m."tenantId" = t."id") AS "metrics"
         FROM "Tenant" t
         LEFT JOIN "TenantSite" ts ON ts."tenantId" = t."id"
         LEFT JOIN "Subscription" s ON s."tenantId" = t."id"
        ORDER BY t."slug"`,
    );
    lines.push(`inmobiliarias: ${String(tenants.rows.length)}`);
    for (const row of tenants.rows) {
      lines.push(
        `  ${row.slug}: estado ${row.status}, plantilla ${row.template} (version ${String(row.version)}), suscripcion ${row.subscription ?? "ninguna"}, publicaciones ${row.listings} (${row.published} publicadas), consultas ${row.leads}, filas de metricas ${row.metrics}`,
      );
    }
    const totp = await countOf(
      db,
      `SELECT count(*) AS n FROM "User" WHERE "role" = 'superadmin' AND "totpSecretEnc" IS NOT NULL`,
    );
    lines.push(`superadmin con 2FA cargado: ${String(totp)}`);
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
 * El superadmin NO se recupera por «Olvide mi contrasena» (la API solo lo hace para usuarios de un tenant), asi que su
 * contrasena la define la propia persona con este comando: la escribe en SU terminal (sin eco) y solo viaja su hash.
 * Valida con la misma regla que la API. Nunca imprime ni guarda la contrasena. Devuelve `false` si no hay superadmin con
 * esa direccion.
 */
export async function setSuperadminPassword(
  config: Pick<StagingConfig, "databaseUrl" | "superadminEmail">,
  password: string,
): Promise<boolean> {
  const checked = NewPasswordSchema.safeParse(password);
  if (!checked.success)
    throw new DemoError(checked.error.issues[0]?.message ?? "Contrasena invalida.");
  if (Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES)
    throw new DemoError(`La contrasena no puede superar ${String(PASSWORD_MAX_BYTES)} bytes.`);
  const hash = await bcrypt.hash(password, API_BCRYPT_COST);
  const db = new pg.Client({ connectionString: config.databaseUrl });
  await db.connect();
  try {
    const result = await db.query(
      `UPDATE "User" SET "passwordHash" = $2, "updatedAt" = now()
        WHERE "role" = 'superadmin' AND "emailNorm" = $1`,
      [config.superadminEmail, hash],
    );
    return result.rowCount === 1;
  } finally {
    await db.end();
  }
}
