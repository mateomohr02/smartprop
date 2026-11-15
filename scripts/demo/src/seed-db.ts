import {
  PLAN_FEATURES,
  addDays,
  buildFeaturesSnapshot,
  toDayKey,
  type PlanSlug,
} from "@smartprop/shared";
import bcrypt from "bcryptjs";
import type pg from "pg";
import { encryptSecret } from "./crypto.js";
import { demoSiteConfig, NORTE_SITE, SUR_SITE } from "./sitecfg.js";
import type { DemoState } from "./state.js";

/**
 * Siembra de la demo CON EL ROL DE MIGRACIONES (como `onboard` y los seeds de la API): tenants, usuarios,
 * suscripciones, configuracion publicada del sitio y el RESUMEN diario de metricas (el crudo solo se genera con
 * el reloj real; el resumen lo escribe el cron nocturno y aca se escribe ya hecho, con varios dias).
 * Todo ficticio: emails `@example.com`, telefonos inventados, la contrasena sale del estado local.
 */
export const DEMO_TIMEZONE = "America/Argentina/Cordoba";
const BCRYPT_COST = 10;

export interface TenantPlan {
  key: "norte" | "sur";
  slug: string;
  name: string;
  domain: string;
  legalName: string;
  plan: PlanSlug;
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

export const userEmail = (slug: string, role: "owner" | "admin" | "agent"): string =>
  `${role === "owner" ? "dueno" : role === "admin" ? "admin" : "agente"}@${slug}.example.com`;

const USER_NAMES = {
  owner: "Marcela Ferreyra",
  admin: "Julián Acosta",
  agent: "Lucía Benítez",
} as const;

async function withSuperadminRole<T>(db: pg.Client, work: () => Promise<T>): Promise<T> {
  // El trigger de `Tenant` solo deja cambiar estado y claves al contexto de superadmin.
  await db.query(`SELECT set_config('app.role', 'superadmin', false)`);
  try {
    return await work();
  } finally {
    await db.query(`SELECT set_config('app.role', '', false)`);
  }
}

export async function seedTenants(db: pg.Client, state: DemoState): Promise<void> {
  const passwordHash = await bcrypt.hash(state.password, BCRYPT_COST);
  const cipherKey = state.secrets.encryption;

  for (const spec of DEMO_TENANTS) {
    const t = state.tenants[spec.key];
    await db.query(
      `INSERT INTO "Tenant" ("id","slug","timezone","status","domain","legalName","brokerLicense","siteApiKeyEnc","revalidateSecretEnc")
       VALUES ($1,$2,$3,'active',$4,$5,$6,$7,$8) ON CONFLICT ("id") DO NOTHING`,
      [
        t.id,
        spec.slug,
        DEMO_TIMEZONE,
        spec.domain,
        spec.legalName,
        "CPI DEMO 0001",
        encryptSecret(cipherKey, t.siteApiKey, t.id),
        encryptSecret(cipherKey, t.revalidateSecret, t.id),
      ],
    );
    for (const role of ["owner", "admin", "agent"] as const) {
      const email = userEmail(spec.slug, role);
      await db.query(
        `INSERT INTO "User" ("tenantId","role","email","emailNorm","name","passwordHash")
         VALUES ($1,$2,$3,$3,$4,$5) ON CONFLICT ("emailNorm") DO NOTHING`,
        [t.id, role, email, USER_NAMES[role], passwordHash],
      );
    }
    // Suscripcion vigente (se pasa a mora al final de la siembra, cuando el contenido ya esta cargado).
    const plan = await db.query<{ id: string; priceAmount: number }>(
      `SELECT "id","priceAmount" FROM "Plan" WHERE "slug" = $1`,
      [spec.plan],
    );
    if (!plan.rows[0]) throw new Error(`Falta el plan ${spec.plan}: corra db:seed:plans`);
    const periodEnd = addDays(toDayKey(new Date(), DEMO_TIMEZONE), 20);
    await db.query(
      `INSERT INTO "Subscription" ("tenantId","planId","status","featuresSnapshot","priceSnapshot","currentPeriodEnd")
       VALUES ($1,$2,'active',$3::jsonb,$4,$5) ON CONFLICT ("tenantId") DO NOTHING`,
      [
        t.id,
        plan.rows[0].id,
        JSON.stringify(buildFeaturesSnapshot(spec.plan, PLAN_FEATURES[spec.plan])),
        plan.rows[0].priceAmount,
        periodEnd,
      ],
    );
    const config = JSON.stringify(demoSiteConfig(spec.key === "norte" ? NORTE_SITE : SUR_SITE));
    await db.query(
      `INSERT INTO "TenantSite" ("tenantId","draftConfig","publishedConfig","publishedVersion","publishedAt")
       VALUES ($1,$2::jsonb,$2::jsonb,1,now()) ON CONFLICT ("tenantId") DO NOTHING`,
      [t.id, config],
    );
  }

  // Superadmin con 2FA: secreto TOTP de DEMO, cifrado con AAD = su id (como exige la API).
  const sa = await db.query<{ id: string }>(
    `INSERT INTO "User" ("tenantId","role","email","emailNorm","name","passwordHash","totpSecretEnc")
     VALUES (NULL,'superadmin',$1,$1,'Superadmin Demo',$2,'pendiente')
     ON CONFLICT ("emailNorm") DO NOTHING RETURNING "id"`,
    [state.superadmin.email, passwordHash],
  );
  if (sa.rows[0]) {
    await db.query(`UPDATE "User" SET "totpSecretEnc" = $1 WHERE "id" = $2`, [
      encryptSecret(cipherKey, state.superadmin.totpSecret, sa.rows[0].id.toLowerCase()),
      sa.rows[0].id,
    ]);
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
           ("tenantId","day","eventType","pageType","channel","platform","campaign","device","country","count","uniqueVisitors","entries")
         VALUES ($1,$2,'page_view','home',$3,NULL,NULL,$4,'AR',$5,$6,$5)`,
        [
          tenantId,
          day,
          channel,
          back % 3 === 0 ? "desktop" : "mobile",
          count,
          Math.round(count * 0.62),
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
