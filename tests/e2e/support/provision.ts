import { randomBytes, randomUUID } from "node:crypto";
import { TENANT_A, TENANT_B, SUPERADMIN, type TestTenant } from "@smartprop/test-seed";
import type { Client } from "pg";
import {
  createAesGcmCipher,
  encodeBase32,
  hashPassword,
  totpAad,
  type Cipher,
} from "../../../apps/api/src/shared/crypto/index.js";
import { createSequelize } from "../../../apps/api/src/db/sequelize.js";
import { seedTenantSite } from "../../../apps/api/src/db/seeds/seed-site.js";
import { startMailpit, type TestMailpit } from "../../../apps/api/test-utils/mailpit.js";
import { startPostgres, type TestPostgres } from "../../../apps/api/test-utils/postgres.js";
import { seedGeo } from "../../../apps/api/test-utils/seed-geo.js";
import { omegaSiteConfig, OMEGA } from "./omega-config";
import { siteConfigFor } from "./site-config";
import type { SeedRole, World, WorldSuperadmin, WorldTenant, WorldUser } from "./world";

/** Costo bajo SOLO para sembrar (cada login de la corrida verifica el hash); produccion usa 12. */
const SEED_BCRYPT_COST = 4;

const rand = (bytes: number, encoding: "hex" | "base64" = "hex"): string =>
  randomBytes(bytes).toString(encoding);

interface TenantSpec {
  readonly id: string;
  readonly slug: string;
  readonly status: string;
  readonly timezone: string;
  readonly domain: string | null;
  readonly siteApiKey: string | null;
  readonly users: ReadonlyArray<{ key: string; email: string; role: SeedRole; active?: boolean }>;
}

async function insertTenant(
  db: Client,
  cipher: Cipher,
  spec: TenantSpec,
  passwordHash: string,
): Promise<WorldTenant> {
  // Los tenants con sitio (A y B) tienen el REVALIDATE_SECRET del sitio (L08); aleatorio en cada corrida.
  const revalidateSecret = spec.siteApiKey ? randomBytes(24).toString("hex") : null;
  await db.query(
    `INSERT INTO "Tenant" ("id","slug","timezone","status","domain","siteApiKeyEnc","revalidateSecretEnc")
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      spec.id,
      spec.slug,
      spec.timezone,
      spec.status,
      spec.domain,
      // Misma regla que `validateSiteSignature`: el AAD es el id del tenant.
      spec.siteApiKey ? cipher.encrypt(spec.siteApiKey, spec.id) : null,
      revalidateSecret ? cipher.encrypt(revalidateSecret, spec.id) : null,
    ],
  );
  const created: Record<string, WorldUser> = {};
  for (const user of spec.users) {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO "User" ("tenantId","role","email","emailNorm","name","passwordHash","isActive")
       VALUES ($1,$2,$3,$3,$4,$5,$6) RETURNING "id"`,
      [
        spec.id,
        user.role,
        user.email,
        `${user.key} ${spec.slug}`,
        passwordHash,
        user.active ?? true,
      ],
    );
    created[user.key] = { id: rows[0]!.id, email: user.email, role: user.role, tenantId: spec.id };
  }
  const { owner, admin, agent, ...extras } = created;
  return {
    id: spec.id,
    slug: spec.slug,
    status: spec.status,
    owner: owner!,
    admin: admin ?? null,
    agent: agent ?? null,
    extras,
    domain: spec.domain,
    revalidateSecret,
  };
}

/** Usuarios estandar de un tenant (los emails salen de `@smartprop/test-seed`). */
function standardUsers(tenant: TestTenant): TenantSpec["users"] {
  return [
    { key: "owner", email: tenant.users.owner.email, role: "owner" },
    { key: "admin", email: tenant.users.admin.email, role: "admin" },
    { key: "agent", email: tenant.users.agent.email, role: "agent" },
  ];
}

function otherTenant(slug: string, status: string): TenantSpec {
  return {
    id: randomUUID(),
    slug,
    status,
    timezone: "America/Argentina/Cordoba",
    domain: null,
    siteApiKey: null,
    users: [{ key: "owner", email: `owner.${slug}@example.com`, role: "owner" }],
  };
}

/** Pruebas de E2E-08 (catalogo) que operan como superadmin: cada una con su propia cuenta (ver `World.catalogAdmins`). */
export const CATALOG_ADMIN_KEYS = [
  "alta",
  "aprobar",
  "centro",
  "corregir",
  "fusion",
  "roles",
  // M3-07 (inventario): cuentas propias del superadmin para L02 (403 en el panel) y L08 (alerta en el backoffice).
  "inventario",
  "revalidacion",
  "barrio",
  // M9-05 (vista previa protegida del sitio, L07): edita el borrador de A y pide tokens de vista previa.
  "vistaprevia",
  // D45 (bonificacion de la suscripcion desde B1): el superadmin pone y quita la marca de A.
  "bonificacion",
  // M9-04 (backoffice): una cuenta por spec (E2E-05 editor del sitio, E2E-12 alta y detalle, B3 revision y errores).
  "editor",
  "revision",
  // Cuenta que solo usa la API (aprueba el barrio destino): el 2FA es monotono y la interfaz usa la de arriba.
  "revisionapi",
  // D43 (E2E-13, cobros): una cuenta para el backoffice por la interfaz y otra para la API (el 2FA es monotono).
  "cobros",
  "cobrosapi",
  // GM1-06 (E2E-14, gestion): el superadmin que habilita `management` para A por la API del backoffice.
  "gestion",
  // GM3-12 (E2E-14c, cuotas y ajustes): el superadmin que carga indices por la interfaz de B5 (el 2FA es monotono: la API usa `gestion`).
  "indices",
  // GM6-10 (E2E-14h, recorrido de la gestion): el superadmin que mira la tarjeta «Gestion» (B4) por la interfaz (el 2FA es monotono: la API usa `gestion`).
  "recorrido",
] as const;

/** Superadmin: la fila exige un secreto TOTP al insertarse; se reemplaza por el cifrado con AAD = su id. */
async function insertSuperadmin(
  db: Client,
  cipher: Cipher,
  input: { email: string; name: string },
  passwordHash: string,
): Promise<WorldSuperadmin> {
  const totpSecret = randomBytes(20);
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO "User" ("tenantId","role","email","emailNorm","name","passwordHash","totpSecretEnc")
     VALUES (NULL,'superadmin',$1,$1,$2,$3,'pendiente') RETURNING "id"`,
    [input.email, input.name, passwordHash],
  );
  const id = rows[0]!.id;
  const totpSecretBase32 = encodeBase32(totpSecret);
  await db.query(`UPDATE "User" SET "totpSecretEnc" = $1 WHERE "id" = $2`, [
    cipher.encrypt(totpSecretBase32, totpAad(id)),
    id,
  ]);
  return { id, email: input.email, totpSecretBase32 };
}

/** Tenant activo con los tres roles estandar (para tenants sin fixture compartida en `test-seed`). */
function standardTenant(slug: string): TenantSpec {
  return {
    id: randomUUID(),
    slug,
    status: "active",
    timezone: "America/Argentina/Cordoba",
    domain: null,
    siteApiKey: null,
    users: [
      { key: "owner", email: `owner.${slug}@example.com`, role: "owner" },
      { key: "admin", email: `admin.${slug}@example.com`, role: "admin" },
      { key: "agent", email: `agent.${slug}@example.com`, role: "agent" },
    ],
  };
}

export interface Provisioned {
  readonly world: World;
  readonly postgres: TestPostgres;
  stop(): Promise<void>;
}

/**
 * Levanta el Postgres real (Testcontainers: roles + migraciones) y siembra el mundo del E2E: tenants A y B
 * con sus usuarios, un usuario desactivado, cuentas dedicadas, cuatro tenants en otros estados de
 * suscripcion y un superadmin con TOTP (secreto cifrado con AAD = userId, como exige la API).
 * Todos los valores secretos son aleatorios en cada corrida.
 */
export async function provision(): Promise<Provisioned> {
  const postgres = await startPostgres();
  let mailpit: TestMailpit | undefined;
  try {
    // Mailpit real: el servidor de fakes le reenvia cada email que el worker "envia" por Resend (E2E-01, M5-06).
    mailpit = await startMailpit();
    const db = await postgres.connect("migrator");
    try {
      const secrets = {
        jwt: rand(48, "base64"),
        encryption: rand(32, "base64"),
        rateLimitSalt: rand(24),
        smartpropServer: rand(32),
      };
      const password = `${rand(9, "base64")}aA1!`;
      const passwordHash = await hashPassword(password, SEED_BCRYPT_COST);
      const cipher = createAesGcmCipher([secrets.encryption]);

      const A = await insertTenant(
        db,
        cipher,
        {
          id: TENANT_A.id,
          slug: TENANT_A.slug,
          status: "active",
          timezone: TENANT_A.timezone,
          domain: TENANT_A.domain,
          siteApiKey: TENANT_A.siteApiKey,
          users: [
            ...standardUsers(TENANT_A),
            { key: "inactive", email: "inactivo.alfa@example.com", role: "agent", active: false },
            { key: "lockout", email: "bloqueo.alfa@example.com", role: "agent" },
            { key: "recovery", email: "recupera.alfa@example.com", role: "agent" },
            { key: "disposable", email: "descartable.alfa@example.com", role: "agent" },
            { key: "expired", email: "vencido.alfa@example.com", role: "agent" },
            { key: "noSession", email: "sinsesion.alfa@example.com", role: "agent" },
            // D28 (inicio de sesion con Google): una cuenta por escenario, para que las pruebas no se pisen.
            { key: "google", email: "google.alfa@example.com", role: "agent" },
            { key: "googleTicket", email: "google.ticket.alfa@example.com", role: "agent" },
            { key: "googleBinding", email: "google.binding.alfa@example.com", role: "agent" },
            { key: "googleMismatch", email: "google.cruce.alfa@example.com", role: "agent" },
            { key: "googleFault", email: "google.falla.alfa@example.com", role: "agent" },
          ],
        },
        passwordHash,
      );
      const B = await insertTenant(
        db,
        cipher,
        {
          id: TENANT_B.id,
          slug: TENANT_B.slug,
          status: "active",
          timezone: TENANT_B.timezone,
          domain: TENANT_B.domain,
          siteApiKey: TENANT_B.siteApiKey,
          users: standardUsers(TENANT_B),
        },
        passwordHash,
      );
      const blocked = await insertTenant(db, cipher, otherTenant("gama", "blocked"), passwordHash);
      const pastDue = await insertTenant(
        db,
        cipher,
        otherTenant("delta", "past_due"),
        passwordHash,
      );
      const siteSuspended = await insertTenant(
        db,
        cipher,
        otherTenant("epsilon", "site_suspended"),
        passwordHash,
      );
      const canceled = await insertTenant(
        db,
        cipher,
        otherTenant("zeta", "canceled"),
        passwordHash,
      );

      const C = await insertTenant(db, cipher, standardTenant("sigma"), passwordHash);
      // Tenant dedicado al panel de metricas (sin sitio; plan completo por la fuente de features inyectada).
      const M = await insertTenant(db, cipher, standardTenant("metricas"), passwordHash);
      const N = await insertTenant(
        db,
        cipher,
        { ...standardTenant("metricasbase"), domain: "metricasbase.example.com" },
        passwordHash,
      );
      // Omega (F): sitio propio en modo produccion, con su clave de sitio aleatoria en cada corrida.
      const omegaKey = rand(24);
      const omegaSpec = standardTenant(OMEGA.slug);
      const F = {
        ...(await insertTenant(
          db,
          cipher,
          {
            ...omegaSpec,
            domain: OMEGA.domain,
            siteApiKey: omegaKey,
            users: omegaSpec.users,
          },
          passwordHash,
        )),
        siteApiKey: omegaKey,
      };
      const cobros1 = await insertTenant(db, cipher, standardTenant("cobrosuno"), passwordHash);
      const cobros2 = await insertTenant(db, cipher, standardTenant("cobrosdos"), passwordHash);
      const cobros3 = await insertTenant(db, cipher, standardTenant("cobrostres"), passwordHash);
      // GM6-10 (E2E-14h): una inmobiliaria SIN datos de gestion, para que el resumen G1 muestre numeros escritos a mano (A y C acumulan los
      // de otras pruebas).
      const gestion1 = await insertTenant(db, cipher, standardTenant("gestionuno"), passwordHash);
      const superadmin = await insertSuperadmin(
        db,
        cipher,
        { email: SUPERADMIN.email, name: SUPERADMIN.fullName },
        passwordHash,
      );
      const catalogAdmins: Record<string, WorldSuperadmin> = {};
      for (const key of CATALOG_ADMIN_KEYS) {
        catalogAdmins[key] = await insertSuperadmin(
          db,
          cipher,
          { email: `catalogo.${key}@example.com`, name: `Catalogo ${key}` },
          passwordHash,
        );
      }

      // Catalogo de ubicaciones (snapshot versionado de Argentina) y catalogos planos, como `migrator`.
      await seedGeo(postgres);

      // Configuracion publicada del sitio de A y B (el mismo codigo que `db:seed:site`): sitios DISTINTOS.
      const sitesDb = createSequelize(postgres.migratorUri, { poolMax: 1 });
      try {
        await seedTenantSite(sitesDb, { tenantSlug: TENANT_A.slug, config: siteConfigFor("A") });
        await seedTenantSite(sitesDb, { tenantSlug: TENANT_B.slug, config: siteConfigFor("B") });
        await seedTenantSite(sitesDb, { tenantSlug: OMEGA.slug, config: omegaSiteConfig() });
      } finally {
        await sitesDb.close();
      }

      const world: World = {
        db: { appUri: postgres.appUri, migratorUri: postgres.migratorUri },
        mailpitUrl: mailpit.httpUrl,
        secrets,
        password,
        superadmin,
        catalogAdmins,
        tenants: {
          A,
          B,
          C,
          F,
          M,
          N,
          cobros1,
          cobros2,
          cobros3,
          gestion1,
          blocked,
          pastDue,
          siteSuspended,
          canceled,
        },
      };
      const started = mailpit;
      return {
        world,
        postgres,
        stop: async () => {
          await Promise.all([postgres.stop(), started.stop()]);
        },
      };
    } finally {
      await db.end();
    }
  } catch (error) {
    await Promise.allSettled([postgres.stop(), mailpit?.stop()]);
    throw error;
  }
}
