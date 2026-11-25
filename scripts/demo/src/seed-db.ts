import {
  PLAN_FEATURES,
  addDays,
  buildFeaturesSnapshot,
  toDayKey,
  type PlanSlug,
  type TenantSite,
} from "@smartprop/shared";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { NO_ACCOUNTS, type DemoAccounts } from "./accounts.js";
import { portsFor } from "./config.js";
import type pg from "pg";
import { encryptSecret } from "./crypto.js";
import {
  ALTOS_SITE,
  brandLogoPublicId,
  COSTA_SITE,
  demoSiteConfig,
  logoPublicId,
  NORTE_SITE,
  REAL_SITE,
  SMARTPROP_SITE,
  SUR_SITE,
  type DemoSiteSpec,
} from "./sitecfg.js";
import type { DemoState, DemoTenantState } from "./state.js";

/**
 * Siembra de la demo CON EL ROL DE MIGRACIONES (como `onboard` y los seeds de la API): tenants, usuarios,
 * suscripciones, configuracion publicada del sitio y el RESUMEN diario de metricas (el crudo solo se genera con
 * el reloj real; el resumen lo escribe el cron nocturno y aca se escribe ya hecho, con varios dias).
 * Todo ficticio: emails `@example.com`, telefonos inventados, la contrasena sale del estado local.
 */
export const DEMO_TIMEZONE = "America/Argentina/Cordoba";
const BCRYPT_COST = 10;

export interface TenantPlan {
  key: "norte" | "sur" | "real" | "smartprop" | "pilot" | "costa" | "altos";
  slug: string;
  name: string;
  domain: string;
  legalName: string;
  plan: PlanSlug;
  /** D44.2: `true` en las tres «demos publicas» (las que muestra la landing). El resto son tenants de prueba. */
  publicDemo?: true;
}

export const DEMO_TENANTS: readonly TenantPlan[] = [
  {
    key: "norte",
    slug: "demo-norte",
    name: NORTE_SITE.brand,
    domain: "inmobiliariadelnorte.demo.example.com",
    legalName: "Del Norte Inmobiliaria S.R.L.",
    plan: "premium",
  },
  {
    key: "sur",
    slug: "demo-sur",
    name: SUR_SITE.brand,
    domain: "costasurpropiedades.demo.example.com",
    legalName: "Costa Sur Propiedades S.A.",
    plan: "base",
  },
];

/**
 * D30: tercera inmobiliaria, con su sitio, que se crea SOLO si `apps/api/.env.local` trae las direcciones de su admin y
 * su agente. Su owner es de ejemplo (`@example.com`); esos dos usuarios se crean como invitaciones, por la API.
 */
export const DEMO_REAL_TENANT: TenantPlan = {
  key: "real",
  slug: "demo-real",
  name: REAL_SITE.brand,
  domain: "inmobiliariapruebareal.demo.example.com",
  legalName: "Prueba Real S.R.L.",
  plan: "premium",
};

/**
 * D37: cuarta inmobiliaria, «SmartProp» (la propia marca), con su sitio en el puerto base + 7, un owner y un agente
 * (emails `@example.com`, la contrasena de la demo) y 10 publicaciones con fotos reales. Se crea siempre.
 */
export const DEMO_SMARTPROP_TENANT: TenantPlan = {
  key: "smartprop",
  slug: "demo-smartprop",
  name: SMARTPROP_SITE.brand,
  domain: "smartprop.demo.example.com",
  legalName: "SmartProp Inmobiliaria S.A.",
  plan: "premium",
  publicDemo: true,
};

/**
 * D44: demo publica «Costa Norte Propiedades» (plantilla `editorial`), con su sitio en el puerto base + 8, un owner y un
 * agente (emails `@example.com`, la contrasena de la demo), 10 publicaciones con fotos reales y notas de blog. Plan Premium
 * (el mas completo a la venta) con suscripcion activa y configuracion `waived` (D43). Se crea siempre.
 */
export const DEMO_COSTA_TENANT: TenantPlan = {
  key: "costa",
  slug: "costa-norte",
  name: COSTA_SITE.brand,
  domain: "costa-norte.demo.example.com",
  legalName: "Costa Norte Propiedades S.R.L.",
  plan: "premium",
  publicDemo: true,
};

/** D44: demo publica «Altos del Valle» (plantilla `essential`), puerto base + 9. Igual que `DEMO_COSTA_TENANT`. */
export const DEMO_ALTOS_TENANT: TenantPlan = {
  key: "altos",
  slug: "altos-del-valle",
  name: ALTOS_SITE.brand,
  domain: "altos-del-valle.demo.example.com",
  legalName: "Altos del Valle Inmobiliaria S.A.",
  plan: "premium",
  publicDemo: true,
};

/** D44.2: las tres demos publicas de la landing (clasica, editorial, essential), en ese orden. */
export const DEMO_PUBLIC_TENANTS: readonly TenantPlan[] = [
  DEMO_SMARTPROP_TENANT,
  DEMO_COSTA_TENANT,
  DEMO_ALTOS_TENANT,
];

/** Variable de `apps/smartprop` (la landing) que lleva la URL del sitio de cada demo publica. */
export const DEMO_SITE_URL_ENV = {
  smartprop: "NEXT_PUBLIC_DEMO_SITE_URL_CLASSIC",
  costa: "NEXT_PUBLIC_DEMO_SITE_URL_EDITORIAL",
  altos: "NEXT_PUBLIC_DEMO_SITE_URL_ESSENTIAL",
} as const;

/**
 * D43: quinta inmobiliaria, un PILOTO sin suscripcion y SIN configuracion pagada (D24.5): sirve para mostrar el flujo
 * completo (el superadmin genera el link de configuracion, el dueño paga, recien despues contrata el plan). No tiene sitio
 * servido (solo el registro, para que el panel y el editor existan): su dominio es ficticio.
 */
export const DEMO_PILOT_TENANT: TenantPlan = {
  key: "pilot",
  slug: "demo-piloto",
  name: "Inmobiliaria Piloto",
  domain: "piloto.demo.example.com",
  legalName: "Piloto Propiedades S.R.L.",
  plan: "base",
};

/** Puerto del sitio de cada inmobiliaria de la demo (el piloto no tiene sitio servido: reusa el de SmartProp solo para la URL). */
export const sitePortOf = (key: TenantPlan["key"], ports: ReturnType<typeof portsFor>): number =>
  key === "norte"
    ? ports.siteNorte
    : key === "sur"
      ? ports.siteSur
      : key === "real"
        ? ports.siteReal
        : key === "costa"
          ? ports.siteCosta
          : key === "altos"
            ? ports.siteAltos
            : ports.siteSmartprop;

export const userEmail = (slug: string, role: "owner" | "admin" | "agent"): string =>
  `${role === "owner" ? "dueno" : role === "admin" ? "admin" : "agente"}@${slug}.example.com`;

const ALL_ROLES = ["owner", "admin", "agent"] as const;

const USER_NAMES = {
  owner: "Marcela Ferreyra",
  admin: "Julián Acosta",
  agent: "Lucía Benítez",
} as const;

export async function withSuperadminRole<T>(db: pg.Client, work: () => Promise<T>): Promise<T> {
  // El trigger de `Tenant` solo deja cambiar estado y claves al contexto de superadmin. `SET LOCAL` dentro de una
  // transaccion: el rol vale solo hasta el COMMIT/ROLLBACK y no queda en la conexion si algo falla a mitad de camino.
  await db.query("BEGIN");
  try {
    await db.query(`SET LOCAL app.role = 'superadmin'`);
    const result = await work();
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

/**
 * PRECIOS DE PRUEBA de la demo (centavos de ARS, claramente ficticios) y Base y Premium a la venta, para que P8 muestre
 * planes para contratar. Es SOLO del seed de la demo: `db:seed:plans` (el real) los deja `isSellable = false` y D24 dice
 * que el humano carga los precios reales.
 */
export const DEMO_PLAN_PRICES = { base: 111_100, premium: 222_200 } as const;

export async function makePlansSellable(db: pg.Client): Promise<void> {
  for (const [slug, price] of Object.entries(DEMO_PLAN_PRICES)) {
    await db.query(
      `UPDATE "Plan" SET "priceAmount" = $2, "isSellable" = true, "updatedAt" = now() WHERE "slug" = $1`,
      [slug, price],
    );
  }
}

const siteSpecOf = (key: TenantPlan["key"]): DemoSiteSpec =>
  key === "norte"
    ? NORTE_SITE
    : key === "sur"
      ? SUR_SITE
      : key === "real"
        ? REAL_SITE
        : key === "pilot"
          ? { ...SUR_SITE, brand: DEMO_PILOT_TENANT.name }
          : key === "costa"
            ? COSTA_SITE
            : key === "altos"
              ? ALTOS_SITE
              : SMARTPROP_SITE;

/** Host local (`<host>.localhost`) del sitio de cada demo: la clave para los viejos y el slug para las de D44. */
const siteHostOf = (spec: TenantPlan): string =>
  spec.key === "costa" || spec.key === "altos" ? spec.slug : spec.key;

/** Hash bcrypt de una contrasena aleatoria que nadie conoce: la cuenta real solo entra con «recuperar contrasena» (D44.4). */
export const unusablePasswordHash = (): Promise<string> =>
  bcrypt.hash(randomBytes(32).toString("hex"), BCRYPT_COST);

/** Lo que hace falta para insertar una inmobiliaria: sirve a la demo local y al seed de staging (`staging.ts`). */
export interface TenantRowsInput {
  tenantId: string;
  slug: string;
  domain: string;
  legalName: string;
  /** `null` = sin sitio servido (el piloto). */
  siteUrl: string | null;
  siteApiKey: string;
  revalidateSecret: string;
  /** Clave AES (base64) con la que la API descifra `siteApiKeyEnc` y `revalidateSecretEnc`. */
  cipherKey: string;
  users: readonly { role: "owner" | "admin" | "agent"; email: string; passwordHash: string }[];
  planSlug: PlanSlug;
  /** Sin suscripcion (el piloto): no se inserta la fila. */
  withSubscription: boolean;
  /** `null` = suscripcion sin proveedor (nadie la consulta a Mercado Pago). */
  providerSubscriptionId: string | null;
  /** Dias hasta el fin del periodo vigente. */
  periodDays: number;
  siteConfig: TenantSite;
}

/** Inserta tenant, usuarios, suscripcion vigente y sitio publicado con su version 1. Idempotente (`ON CONFLICT DO NOTHING`). */
export async function insertTenantRows(db: pg.Client, input: TenantRowsInput): Promise<void> {
  const t = input.tenantId;
  await db.query(
    `INSERT INTO "Tenant" ("id","slug","timezone","status","domain","legalName","brokerLicense","siteApiKeyEnc","revalidateSecretEnc","siteUrl")
       VALUES ($1,$2,$3,'active',$4,$5,$6,$7,$8,$9) ON CONFLICT ("id") DO NOTHING`,
    [
      t,
      input.slug,
      DEMO_TIMEZONE,
      input.domain,
      input.legalName,
      "CPI DEMO 0001",
      encryptSecret(input.cipherKey, input.siteApiKey, t),
      encryptSecret(input.cipherKey, input.revalidateSecret, t),
      input.siteUrl,
    ],
  );
  for (const user of input.users) {
    await db.query(
      `INSERT INTO "User" ("tenantId","role","email","emailNorm","name","passwordHash")
         VALUES ($1,$2,$3,$3,$4,$5) ON CONFLICT ("emailNorm") DO NOTHING`,
      [t, user.role, user.email, USER_NAMES[user.role], user.passwordHash],
    );
  }
  // Suscripcion vigente (la demo local pasa a mora a `sur` al final de la siembra, cuando el contenido ya esta cargado).
  const plan = await db.query<{ id: string; priceAmount: number }>(
    `SELECT "id","priceAmount" FROM "Plan" WHERE "slug" = $1`,
    [input.planSlug],
  );
  if (!plan.rows[0]) throw new Error(`Falta el plan ${input.planSlug}: corra db:seed:plans`);
  const periodEnd = addDays(toDayKey(new Date(), DEMO_TIMEZONE), input.periodDays);
  if (input.withSubscription)
    await db.query(
      `INSERT INTO "Subscription" ("tenantId","planId","status","featuresSnapshot","priceSnapshot","currentPeriodEnd","providerSubscriptionId")
       VALUES ($1,$2,'active',$3::jsonb,$4,$5,$6) ON CONFLICT ("tenantId") DO NOTHING`,
      [
        t,
        plan.rows[0].id,
        JSON.stringify(buildFeaturesSnapshot(input.planSlug, PLAN_FEATURES[input.planSlug])),
        plan.rows[0].priceAmount,
        periodEnd,
        input.providerSubscriptionId,
      ],
    );
  const config = JSON.stringify(input.siteConfig);
  await db.query(
    `INSERT INTO "TenantSite" ("tenantId","draftConfig","publishedConfig","publishedVersion","publishedAt")
       VALUES ($1,$2::jsonb,$2::jsonb,1,now()) ON CONFLICT ("tenantId") DO NOTHING`,
    [t, config],
  );
  // Historial del editor (B2): la version 1 existe, asi el rollback tiene a donde volver.
  await db.query(
    `INSERT INTO "TenantSiteVersion" ("tenantId","version","status","note","config","publishedAt")
       VALUES ($1,1,'published','Version inicial de la demo',$2::jsonb,now()) ON CONFLICT ("tenantId","version") DO NOTHING`,
    [t, config],
  );
}

/** Una inmobiliaria de la demo local: tenant, usuarios con la contrasena de la demo, suscripcion vigente y sitio publicado. Idempotente. */
async function seedTenantRows(
  db: pg.Client,
  state: DemoState,
  spec: TenantPlan,
  t: DemoTenantState,
  roles: readonly ("owner" | "admin" | "agent")[],
  passwordHash: string,
  withSubscription = true,
  accounts: DemoAccounts = NO_ACCOUNTS,
): Promise<void> {
  const ports = portsFor(state.portBase);
  const users: TenantRowsInput["users"][number][] = [];
  for (const role of roles) {
    // D44.4: el dueno de SmartProp puede ser una direccion real (de las variables locales; no se guarda ni se imprime), sin
    // contrasena conocida.
    const real =
      spec.key === "smartprop" && role === "owner" ? accounts.identities.smartpropOwnerEmail : null;
    users.push({
      role,
      email: real ?? userEmail(spec.slug, role),
      passwordHash: real ? await unusablePasswordHash() : passwordHash,
    });
  }
  // D37/D44: «SmartProp», «Costa Norte» y «Altos del Valle» llevan logo (ids fijos dentro de `smartprop/<tenantId>/brand/`; la
  // siembra de contenido sube los archivos).
  const logo =
    spec.key === "smartprop"
      ? { id: t.id, name: logoPublicId }
      : spec.key === "costa" || spec.key === "altos"
        ? { id: t.id, name: brandLogoPublicId }
        : undefined;
  await insertTenantRows(db, {
    tenantId: t.id,
    slug: spec.slug,
    domain: spec.domain,
    legalName: spec.legalName,
    // La vista previa del editor exige https: en la demo se corrige a mano el esquema en la barra (ver el guion).
    siteUrl:
      spec.key === "pilot"
        ? null
        : `https://${siteHostOf(spec)}.localhost:${String(sitePortOf(spec.key, ports))}`,
    siteApiKey: t.siteApiKey,
    revalidateSecret: t.revalidateSecret,
    cipherKey: state.secrets.encryption,
    users,
    planSlug: spec.plan,
    withSubscription,
    // Sin id del proveedor, P8 responde 404: es la suscripcion "ya contratada" en el Mercado Pago de la demo.
    providerSubscriptionId: `mpdemo-sub-${spec.key}`,
    periodDays: 20,
    siteConfig: demoSiteConfig(siteSpecOf(spec.key), logo?.id, logo?.name),
  });
}

/** Direccion del superadmin: la real de D44.4 si esta configurada (solo en memoria) y, si no, la ficticia del estado. */
export const superadminEmailOf = (state: DemoState, accounts: DemoAccounts): string =>
  accounts.identities.superadminEmail ?? state.superadmin.email;

export async function seedTenants(
  db: pg.Client,
  state: DemoState,
  accounts: DemoAccounts = NO_ACCOUNTS,
): Promise<void> {
  const passwordHash = await bcrypt.hash(state.password, BCRYPT_COST);
  const cipherKey = state.secrets.encryption;

  for (const spec of DEMO_TENANTS) {
    await seedTenantRows(
      db,
      state,
      spec,
      state.tenants[spec.key as "norte" | "sur"],
      ALL_ROLES,
      passwordHash,
    );
  }

  // Superadmin con 2FA: secreto TOTP de DEMO, cifrado con AAD = su id (como exige la API).
  const sa = await db.query<{ id: string }>(
    `INSERT INTO "User" ("tenantId","role","email","emailNorm","name","passwordHash","totpSecretEnc")
     VALUES (NULL,'superadmin',$1,$1,'Superadmin Demo',$2,'pendiente')
     ON CONFLICT ("emailNorm") DO NOTHING RETURNING "id"`,
    [
      superadminEmailOf(state, accounts),
      accounts.identities.superadminEmail ? await unusablePasswordHash() : passwordHash,
    ],
  );
  if (sa.rows[0]) {
    await db.query(`UPDATE "User" SET "totpSecretEnc" = $1 WHERE "id" = $2`, [
      encryptSecret(cipherKey, state.superadmin.totpSecret, sa.rows[0].id.toLowerCase()),
      sa.rows[0].id,
    ]);
  }
}

/**
 * D30: inmobiliaria real de prueba. Solo un owner de ejemplo con la contrasena de la demo: el admin y el agente NO se
 * crean aca (son invitaciones por la API, para que el email llegue y la persona elija su contrasena). Idempotente.
 */
export async function seedRealTenant(db: pg.Client, state: DemoState): Promise<void> {
  const t = state.tenants.real;
  if (!t) throw new Error("Falta el estado de la inmobiliaria real de prueba");
  const passwordHash = await bcrypt.hash(state.password, BCRYPT_COST);
  await seedTenantRows(db, state, DEMO_REAL_TENANT, t, ["owner"], passwordHash);
}

/** D37: inmobiliaria «SmartProp»: owner y agente de ejemplo con la contrasena de la demo. Idempotente. */
export async function seedSmartpropTenant(
  db: pg.Client,
  state: DemoState,
  accounts: DemoAccounts = NO_ACCOUNTS,
): Promise<void> {
  const t = state.tenants.smartprop;
  if (!t) throw new Error("Falta el estado de la inmobiliaria SmartProp");
  const passwordHash = await bcrypt.hash(state.password, BCRYPT_COST);
  await seedTenantRows(
    db,
    state,
    DEMO_SMARTPROP_TENANT,
    t,
    ["owner", "agent"],
    passwordHash,
    true,
    accounts,
  );
  // D45.6: la demo SmartProp lleva la marca de bonificada.
  await markComplimentary(db, { id: t.id, slug: DEMO_SMARTPROP_TENANT.slug });
}

/** D44: demos publicas nuevas: owner y agente de ejemplo con la contrasena de la demo, plan Premium y suscripcion activa. Idempotente. */
export async function seedCostaTenant(db: pg.Client, state: DemoState): Promise<void> {
  const t = state.tenants.costa;
  if (!t) throw new Error("Falta el estado de la inmobiliaria Costa Norte");
  const passwordHash = await bcrypt.hash(state.password, BCRYPT_COST);
  await seedTenantRows(db, state, DEMO_COSTA_TENANT, t, ["owner", "agent"], passwordHash);
}

export async function seedAltosTenant(db: pg.Client, state: DemoState): Promise<void> {
  const t = state.tenants.altos;
  if (!t) throw new Error("Falta el estado de la inmobiliaria Altos del Valle");
  const passwordHash = await bcrypt.hash(state.password, BCRYPT_COST);
  await seedTenantRows(db, state, DEMO_ALTOS_TENANT, t, ["owner", "agent"], passwordHash);
}

/**
 * D44.4: en una demo instalada ANTES de configurar las direcciones reales, pasa el superadmin y el dueno de SmartProp de
 * la direccion ficticia a la real y les deja una contrasena aleatoria que nadie conoce (se define con «recuperar
 * contrasena»). Solo toca la fila cuyo email todavia es otro: si ya es la real, no cambia nada (y no pisa la contrasena
 * que el titular haya elegido). El secreto TOTP no cambia (su AAD es el id del usuario). Devuelve cuantas filas cambio.
 */
export async function applyRealIdentities(
  db: pg.Client,
  state: DemoState,
  accounts: DemoAccounts,
): Promise<number> {
  let changed = 0;
  const { superadminEmail, smartpropOwnerEmail } = accounts.identities;
  if (superadminEmail) {
    const result = await db.query(
      `UPDATE "User" SET "email" = $1, "emailNorm" = $1, "passwordHash" = $2
        WHERE "role" = 'superadmin' AND "emailNorm" <> $1`,
      [superadminEmail, await unusablePasswordHash()],
    );
    changed += result.rowCount ?? 0;
  }
  const smartprop = state.tenants.smartprop;
  if (smartpropOwnerEmail && smartprop) {
    const result = await db.query(
      `UPDATE "User" SET "email" = $2, "emailNorm" = $2, "passwordHash" = $3
        WHERE "tenantId" = $1 AND "role" = 'owner' AND "emailNorm" <> $2`,
      [smartprop.id, smartpropOwnerEmail, await unusablePasswordHash()],
    );
    changed += result.rowCount ?? 0;
  }
  return changed;
}

/** D43: inmobiliaria piloto: owner de ejemplo, sin suscripcion y sin configuracion pagada. Idempotente. */
export async function seedPilotTenant(db: pg.Client, state: DemoState): Promise<void> {
  const t = state.tenants.pilot;
  if (!t) throw new Error("Falta el estado de la inmobiliaria piloto");
  const passwordHash = await bcrypt.hash(state.password, BCRYPT_COST);
  await seedTenantRows(db, state, DEMO_PILOT_TENANT, t, ["owner"], passwordHash, false);
}

/**
 * D43.3: las inmobiliarias de la demo que YA tienen suscripcion quedan con la configuracion `waived` (como lo hace
 * `db:seed:plans` con los clientes anteriores; aca hace falta porque el catalogo se siembra ANTES de crear los tenants).
 * Sin esto el alta de un plan seria 409 `SETUP_REQUIRED`. El piloto NO se bonifica a proposito. Idempotente: no toca a
 * quien ya tiene un cobro de configuracion de cualquier estado. Devuelve cuantos se bonificaron.
 */
export async function waiveDemoSetup(db: pg.Client, state: DemoState): Promise<number> {
  return waiveSetupFor(
    db,
    [
      state.tenants.norte,
      state.tenants.sur,
      state.tenants.real,
      state.tenants.smartprop,
      state.tenants.costa,
      state.tenants.altos,
    ]
      .filter((t): t is DemoTenantState => t !== undefined)
      .map((t) => t.id),
  );
}

/** D45.6: motivo fijo de la marca de bonificada de la demo SmartProp (local y staging). */
export const DEMO_COMPLIMENTARY_REASON = "Demo de SmartBusiness";

/**
 * D45.1: marca de bonificada de la demo SmartProp (`complimentaryReason` + `complimentarySince`). Solo el superadmin la escribe
 * (trigger `tenant_protect_columns`), asi que va con su rol, como el resto de la siembra. GUARDA: marca UNICAMENTE al tenant con
 * slug `demo-smartprop`; con cualquier otro falla (y el SQL tambien filtra por slug, por si alguien salta el chequeo). IDEMPOTENTE y
 * sin pisar nada: solo marca si todavia no tiene marca (una puesta a mano desde el backoffice, con otro motivo, no se toca).
 * Devuelve cuantos marco (0 o 1).
 */
export async function markComplimentary(
  db: pg.Client,
  tenant: { id: string; slug: string },
  reason: string = DEMO_COMPLIMENTARY_REASON,
): Promise<number> {
  if (tenant.slug !== DEMO_SMARTPROP_TENANT.slug) {
    throw new Error(
      `markComplimentary solo marca a ${DEMO_SMARTPROP_TENANT.slug}: se pidio marcar a ${tenant.slug}`,
    );
  }
  return withSuperadminRole(db, async () => {
    const result = await db.query(
      `UPDATE "Tenant" SET "complimentaryReason" = $2, "complimentarySince" = now(), "updatedAt" = now()
        WHERE "id" = $1 AND "slug" = $3 AND "complimentaryReason" IS NULL`,
      [tenant.id, reason, DEMO_SMARTPROP_TENANT.slug],
    );
    return result.rowCount ?? 0;
  });
}

/** La regla de `waiveDemoSetup` para una lista de tenants (la usa tambien el seed de staging). */
export async function waiveSetupFor(db: pg.Client, ids: readonly string[]): Promise<number> {
  // Insertar un cobro bonificado es cosa del backoffice (D26): se usa su rol, como el resto de la siembra.
  return withSuperadminRole(db, async () => {
    const result = await db.query(
      `INSERT INTO "Charge" ("tenantId", "kind", "status", "planId", "billingCycle", "amount", "currency",
                              "priceVariant", "waivedReason")
       SELECT s."tenantId", 'setup', 'waived', s."planId", 'monthly', 0, s."currency", 'list',
              'Cliente de demostracion (D43)'
         FROM "Subscription" s
        WHERE s."tenantId" = ANY($1::uuid[])
          AND NOT EXISTS (SELECT 1 FROM "Charge" c WHERE c."tenantId" = s."tenantId" AND c."kind" = 'setup')`,
      [ids],
    );
    return result.rowCount ?? 0;
  });
}

/**
 * Errores de ejemplo para el listado de B3 (`ErrorLog` nativo, sin Sentry). FICTICIOS y sin datos personales: solo tipo,
 * mensaje generico, ruta y conteo, como los registra la API real (el scrubber nunca deja pasar emails ni tokens).
 */
export async function seedErrorLog(db: pg.Client, state: DemoState): Promise<void> {
  const rows: [string, string, string, string, string, string, number, string | null][] = [
    [
      "site",
      "TimeoutError",
      "La API no respondio a tiempo al pedir el listado",
      "/propiedades",
      "GET",
      state.tenants.norte.id,
      7,
      "open",
    ],
    [
      "api",
      "RateLimitError",
      "Demasiados pedidos al formulario de contacto desde una misma red",
      "/api/v1/public/leads",
      "POST",
      state.tenants.sur.id,
      3,
      "open",
    ],
    [
      "panel",
      "ChunkLoadError",
      "No se pudo cargar un modulo del panel (despliegue en curso)",
      "/panel/metricas",
      "GET",
      state.tenants.norte.id,
      12,
      "resolved",
    ],
  ];
  for (const [source, errorType, message, route, method, tenantId, count, status] of rows) {
    await db.query(
      `INSERT INTO "ErrorLog" ("fingerprint","source","errorType","message","route","method","tenantId","release","count","status","firstSeenAt","lastSeenAt")
       VALUES (md5($1 || $2 || $3), $1,$2,$3,$4,$5,$6,'demo',$7,$8, now() - interval '2 days', now() - interval '3 hours')
       ON CONFLICT DO NOTHING`,
      [source, errorType, message, route, method, tenantId, count, status],
    );
  }
}

/** Pone en mora al tenant `sur` (P8): suscripcion `past_due`, periodo vencido hace 5 dias y el estado del tenant. */
export async function markSurPastDue(db: pg.Client, state: DemoState): Promise<void> {
  const id = state.tenants.sur.id;
  const overdue = addDays(toDayKey(new Date(), DEMO_TIMEZONE), -5);
  await db.query(
    `UPDATE "Subscription" SET "status" = 'past_due', "currentPeriodEnd" = $2, "updatedAt" = now() WHERE "tenantId" = $1`,
    [id, overdue],
  );
  await withSuperadminRole(db, () =>
    db.query(`UPDATE "Tenant" SET "status" = 'past_due', "updatedAt" = now() WHERE "id" = $1`, [
      id,
    ]),
  );
}

interface Day {
  views: number;
  uniques: number;
  whatsapp: number;
  phone: number;
  contact: number;
  leads: number;
}

/** Numeros de un dia: determinista (misma demo, mismos graficos) con una tendencia suave y un pico de fin de semana. */
function dayNumbers(back: number, scale: number): Day {
  const wave = 1 + 0.25 * Math.sin(back * 0.9);
  const views = Math.round((120 + (14 - back) * 9) * wave * scale);
  return {
    views,
    uniques: Math.round(views * 0.62),
    whatsapp: Math.max(1, Math.round(views * 0.045)),
    phone: Math.max(1, Math.round(views * 0.02)),
    contact: Math.max(1, Math.round(views * 0.03)),
    leads: Math.max(1, Math.round(views * 0.018)),
  };
}

/** D33: visitas de un grupo de `page_view` = ~68% de las paginas vistas (entero, nunca mas que ellas). */
export const visitsOf = (pageViews: number): number =>
  Math.min(pageViews, Math.round(pageViews * 0.68));

/** Resumen diario de los ultimos 14 dias (ayer hacia atras). Idempotente por tenant: no vuelve a escribir si ya hay filas. */
export async function seedMetrics(
  db: pg.Client,
  tenantId: string,
  listingIds: readonly string[],
  scale: number,
): Promise<void> {
  const existing = await db.query(`SELECT 1 FROM "MetricSummary" WHERE "tenantId" = $1 LIMIT 1`, [
    tenantId,
  ]);
  if (existing.rowCount) return;
  const today = toDayKey(new Date(), DEMO_TIMEZONE);
  const channels = [
    ["organic_search", 0.4],
    ["direct", 0.25],
    ["organic_social", 0.2],
    ["messaging", 0.1],
    ["referral", 0.05],
  ] as const;
  for (let back = 1; back <= 14; back += 1) {
    const day = addDays(today, -back);
    const n = dayNumbers(back, scale);
    for (const [channel, share] of channels) {
      const count = Math.round(n.views * share);
      await db.query(
        `INSERT INTO "MetricSummary"
           ("tenantId","day","eventType","pageType","channel","platform","campaign","device","country","count","uniqueVisitors","entries","visits")
         VALUES ($1,$2,'page_view','home',$3,NULL,NULL,$4,'AR',$5,$6,$5,$7)`,
        [
          tenantId,
          day,
          channel,
          back % 3 === 0 ? "desktop" : "mobile",
          count,
          Math.round(count * 0.62),
          // D33: visitas (entradas del grupo) = ~68% de las paginas vistas; nunca mas (CHECK `visits <= count`).
          visitsOf(count),
        ],
      );
    }
    const events: [string, number][] = [
      ["whatsapp_click", n.whatsapp],
      ["phone_click", n.phone],
      ["contact_click", n.contact],
      ["lead_submit", n.leads],
    ];
    for (const [eventType, count] of events) {
      await db.query(
        `INSERT INTO "MetricSummary" ("tenantId","day","eventType","pageType","entityId","count","uniqueVisitors","entries")
         VALUES ($1,$2,$3,NULL,NULL,$4,$4,0)`,
        [tenantId, day, eventType, count],
      );
    }
    for (const [i, listingId] of listingIds.entries()) {
      const count = Math.max(2, Math.round((n.views * (0.22 - i * 0.04)) / 1));
      await db.query(
        `INSERT INTO "MetricSummary" ("tenantId","day","eventType","pageType","entityId","count","uniqueVisitors","entries")
         VALUES ($1,$2,'property_view','property_detail',$3,$4,$5,0)`,
        [tenantId, day, listingId, count, Math.round(count * 0.7)],
      );
      // D34: apariciones en listados de la publicacion (siempre mas que sus vistas de detalle).
      await db.query(
        `INSERT INTO "ListingImpressionDay" ("tenantId","listingId","day","count")
         VALUES ($1,$2,$3,$4) ON CONFLICT ("tenantId","listingId","day") DO NOTHING`,
        [tenantId, listingId, day, Math.round(count * (3.2 - i * 0.3)) + 4],
      );
    }
    for (const [operation, bucket, searches, zero] of [
      ["sale", "3", Math.round(n.views * 0.08), Math.round(n.views * 0.01)],
      ["rent", "2", Math.round(n.views * 0.06), Math.round(n.views * 0.03)],
      ["sale", "any", Math.round(n.views * 0.05), Math.round(n.views * 0.005)],
    ] as const) {
      await db.query(
        `INSERT INTO "SearchSummary" ("tenantId","day","operation","bedroomsBucket","searches","zeroResults")
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [tenantId, day, operation, bucket, searches, zero],
      );
    }
    await db.query(
      `INSERT INTO "MetricSummaryDay" ("tenantId","day","timezone","windowStart","windowEnd","events","searches","uniqueVisitors")
       SELECT $1, $2::date, t."timezone", $2::date::timestamptz, ($2::date + 1)::timestamptz, 0, 0, $3
       FROM "Tenant" t WHERE t."id" = $1 ON CONFLICT ("tenantId","day") DO NOTHING`,
      [tenantId, day, n.uniques],
    );
  }
}

export async function listingIdsOf(db: pg.Client, tenantId: string): Promise<string[]> {
  const rows = await db.query<{ id: string }>(
    `SELECT "id" FROM "Listing" WHERE "tenantId" = $1 ORDER BY "createdAt" LIMIT 3`,
    [tenantId],
  );
  return rows.rows.map((r) => r.id);
}
