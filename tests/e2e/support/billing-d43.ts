import { PLAN_FEATURES, PLAN_NAMES, type PlanSlug } from "@smartprop/shared";
import { HttpMercadoPagoClient } from "../../../apps/api/src/integrations/mercadopago/index.js";
import { FakeExportStorage } from "../../../apps/api/src/integrations/export-storage/index.js";
import { initModels } from "../../../apps/api/src/db/models/index.js";
import { createSequelize } from "../../../apps/api/src/db/sequelize.js";
import { runBillingLifecycle } from "../../../apps/api/src/worker/jobs/billing-lifecycle.js";
import { runBillingPendingPoll } from "../../../apps/api/src/worker/jobs/billing-pending-poll.js";
import { test as base, expect } from "../fixtures";
import { URLS } from "../environment";
import { createApi, envelope, type Api, type ApiResult } from "./api";
import { adminLogin, loginAs } from "./catalog";
import type { TestDb } from "./db";
import type { TestClock } from "./worker";
import type { World, WorldTenant, WorldUser } from "./world";

/**
 * Soporte de E2E-13 (cobros D43): catalogo de precios de PRUEBA, cuentas, crons y fixtures. Todo el cobro pasa por la API
 * `apiBilling` (cliente HTTP real de Mercado Pago contra el SIMULADOR del servidor de fakes) y el panel/backoffice
 * `smartpropBilling`; la prueba hace lo que haria la persona en la pagina de Mercado Pago (`support/mercadopago-sim.ts`).
 * Los crons (`billing-pending-poll`, `billing-lifecycle`) corren en el proceso de la prueba con un `TestClock` propio de cada
 * prueba (sin esperas) y el mismo cliente HTTP contra el simulador.
 */

/** Precios de PRUEBA (unidad minima de ARS). */
export const PRICES = {
  base: { monthly: 2_500_000, quarterly: 7_000_000 },
  premium: { monthly: 4_500_000, quarterly: 12_600_000 },
} as const;

/** Aranceles de configuracion de PRUEBA: el «en llamada» es distinto en cada plan para poder buscarlo en las respuestas. */
export const SETUP = {
  base: { list: 1_500_000, call: 1_111_100 },
  premium: { list: 3_000_000, call: 2_222_200 },
} as const;

export const SELLABLE: readonly PlanSlug[] = ["base", "premium"];

export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;

/** Texto fijo del panel cuando falta pagar la configuracion (`SETUP_REQUIRED_TEXT`). */
export const SETUP_REQUIRED_TEXT =
  "Para contratar un plan primero tenés que pagar la configuración inicial de tu sitio. Cuando se acredite, vas a poder elegir tu plan.";

/** Carga los dos planes a la venta con sus precios por periodo y aranceles. Los otros quedan como los deja el seed. */
export async function seedCatalog(db: TestDb): Promise<void> {
  for (const slug of ["base", "premium", "pro", "full"] as const) {
    const sellable = SELLABLE.includes(slug);
    const monthly = slug === "base" ? PRICES.base.monthly : PRICES.premium.monthly;
    const setup = slug === "base" ? SETUP.base : SETUP.premium;
    await db.exec(
      `INSERT INTO "Plan" ("slug","name","features","priceAmount","currency","billingCycle","isSellable",
                           "setupListAmount","setupCallAmount")
       VALUES ($1,$2,$3::jsonb,$4,'ARS','monthly',$5,$6,$7)
       ON CONFLICT ("slug") DO UPDATE SET "isSellable" = EXCLUDED."isSellable", "priceAmount" = EXCLUDED."priceAmount",
         "features" = EXCLUDED."features", "setupListAmount" = EXCLUDED."setupListAmount",
         "setupCallAmount" = EXCLUDED."setupCallAmount"`,
      [
        slug,
        PLAN_NAMES[slug],
        JSON.stringify([...PLAN_FEATURES[slug]]),
        monthly,
        sellable,
        sellable ? setup.list : 0,
        sellable ? setup.call : 0,
      ],
    );
  }
  for (const slug of SELLABLE) {
    const prices = slug === "base" ? PRICES.base : PRICES.premium;
    for (const [cycle, amount] of Object.entries(prices)) {
      await db.exec(
        `INSERT INTO "PlanPrice" ("planId","billingCycle","amount","currency")
         SELECT "id", $2, $3, 'ARS' FROM "Plan" WHERE "slug" = $1
         ON CONFLICT ("planId","billingCycle") DO UPDATE SET "amount" = EXCLUDED."amount"`,
        [slug, cycle, amount],
      );
    }
  }
}

/** Deja el catalogo como lo deja el seed: ningun plan a la venta y sin aranceles. */
export async function restoreCatalog(db: TestDb): Promise<void> {
  await db.exec(
    `UPDATE "Plan" SET "isSellable" = false, "setupListAmount" = 0, "setupCallAmount" = 0`,
  );
}

/** Borra TODO el estado de facturacion de un tenant y lo deja `active`: la prueba siguiente parte de cero. */
export async function resetBilling(db: TestDb, tenantId: string): Promise<void> {
  await db.exec(`DELETE FROM "Payment" WHERE "tenantId" = $1`, [tenantId]);
  await db.exec(`DELETE FROM "Charge" WHERE "tenantId" = $1`, [tenantId]);
  await db.exec(`DELETE FROM "Subscription" WHERE "tenantId" = $1`, [tenantId]);
  await db.execAsSuperadmin(`UPDATE "Tenant" SET "status" = 'active' WHERE "id" = $1`, [tenantId]);
}

/**
 * Como `resetBilling`, pero deja al tenant en `provisioning`: un cliente NUEVO que todavia no contrato. Con D45 un
 * tenant `active` sin suscripcion esta bonificada («Sin cargo»), asi que los recorridos de ALTA parten de aca. El
 * `afterAll` del spec lo vuelve a `active` con `resetBilling`.
 */
export async function resetAsNewClient(db: TestDb, tenantId: string): Promise<void> {
  await resetBilling(db, tenantId);
  await db.execAsSuperadmin(`UPDATE "Tenant" SET "status" = 'provisioning' WHERE "id" = $1`, [
    tenantId,
  ]);
}

/** Huella de la facturacion de un tenant (suscripcion, cobros, pagos, errores y auditoria de cobros): B no puede cambiar. */
export async function billingFingerprint(db: TestDb, tenantId: string): Promise<string> {
  const part = async (sql: string): Promise<unknown> =>
    db.rows(
      `SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t."id"), '[]'::jsonb) AS rows FROM (${sql}) t`,
      [tenantId],
    );
  return JSON.stringify([
    await part(`SELECT * FROM "Subscription" WHERE "tenantId" = $1`),
    await part(`SELECT * FROM "Charge" WHERE "tenantId" = $1`),
    await part(`SELECT * FROM "Payment" WHERE "tenantId" = $1`),
    await part(`SELECT "id","errorType","count" FROM "ErrorLog" WHERE "tenantId" = $1`),
    await part(
      `SELECT "id","action" FROM "AuditLog" WHERE "tenantId" = $1 AND "action" LIKE 'admin.charge.%'`,
    ),
  ]);
}

/** Suma de repeticiones de un tipo de error de un tenant (el `ErrorLog` agrupa por huella: la alerta repetida sube `count`). */
export async function errorCount(db: TestDb, tenantId: string, errorType: string): Promise<number> {
  const row = await db.one<{ n: string }>(
    `SELECT coalesce(sum("count"), 0)::text AS n FROM "ErrorLog" WHERE "tenantId" = $1 AND "errorType" = $2`,
    [tenantId, errorType],
  );
  return Number(row.n);
}

/** Dia (AAAA-MM-DD) de hoy en una zona horaria: es el calendario con el que la API corta los periodos del tenant. */
export function todayIn(timeZone: string, offsetDays = 0, now = Date.now()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(now + offsetDays * DAY_MS));
  return parts;
}

/** Dias entre dos dias del calendario (`b - a`). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/** Suma `months` meses a un dia sin pasarse del fin de mes (misma regla que el diseno: 31/01 + 1 mes = 28/02). */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = index - year * 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(d, last))).toISOString().slice(0, 10);
}

export const addDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/**
 * Prorrateo de un upgrade segun D43.5, calculado A MANO en la prueba (no con `computeProration` del codigo): la diferencia de
 * precio por los dias que quedan (hoy incluido, hasta el ultimo dia del periodo incluido) sobre los del periodo, redondeo
 * half up en enteros.
 */
export function expectedProration(input: {
  currentAmount: number;
  newAmount: number;
  periodStart: string;
  periodEnd: string;
  today: string;
}): number {
  const total = daysBetween(input.periodStart, input.periodEnd) + 1;
  const remaining = daysBetween(input.today, input.periodEnd) + 1;
  const difference = input.newAmount - input.currentAmount;
  return Math.floor((2 * difference * remaining + total) / (2 * total));
}

export interface ChargeRow {
  readonly id: string;
  readonly kind: string;
  readonly status: string;
  readonly amount: number;
  readonly targetAmount: number | null;
  readonly priceVariant: string | null;
  readonly expiresAt: Date | null;
  readonly createdAt: Date;
  readonly paidAt: Date | null;
  readonly waivedReason: string | null;
  readonly providerPreferenceId: string | null;
}

export const chargeRows = (db: TestDb, tenantId: string, kind?: string): Promise<ChargeRow[]> =>
  db.rows<ChargeRow>(
    `SELECT "id","kind","status","amount","targetAmount","priceVariant","expiresAt","createdAt","paidAt","waivedReason",
            "providerPreferenceId"
       FROM "Charge" WHERE "tenantId" = $1 ${kind ? `AND "kind" = '${kind}'` : ""} ORDER BY "createdAt","id"`,
    [tenantId],
  );

export interface SubscriptionRow {
  readonly id: string;
  readonly status: string;
  readonly plan: string;
  readonly billingCycle: string;
  readonly priceSnapshot: number;
  readonly currentPeriodEnd: string | null;
  readonly providerSubscriptionId: string | null;
  readonly pendingProviderSubscriptionId: string | null;
  readonly pendingPlan: string | null;
  readonly pendingBillingCycle: string | null;
  readonly providerAmountTarget: number | null;
  readonly providerCancelledAt: Date | null;
  readonly features: string[];
  readonly tenantStatus: string;
}

export async function subscriptionRow(
  db: TestDb,
  tenantId: string,
): Promise<SubscriptionRow | null> {
  const rows = await db.rows<SubscriptionRow>(
    `SELECT s."id", s."status", p."slug" AS plan, s."billingCycle", s."priceSnapshot",
            s."currentPeriodEnd"::text AS "currentPeriodEnd", s."providerSubscriptionId",
            s."pendingProviderSubscriptionId", pp."slug" AS "pendingPlan", s."pendingBillingCycle",
            s."providerAmountTarget", s."providerCancelledAt",
            coalesce(ARRAY(SELECT jsonb_array_elements_text(s."featuresSnapshot"->'features')), '{}') AS features,
            t."status" AS "tenantStatus"
       FROM "Subscription" s
       JOIN "Plan" p ON p."id" = s."planId"
       LEFT JOIN "Plan" pp ON pp."id" = s."pendingPlanId"
       JOIN "Tenant" t ON t."id" = s."tenantId"
      WHERE s."tenantId" = $1`,
    [tenantId],
  );
  return rows[0] ?? null;
}

/** Cron del worker (mismo codigo que `apps/api/src/worker`) en el proceso de la prueba, contra el simulador y con el reloj que se le pase. */
export class BillingCrons {
  private constructor(
    private readonly sequelize: ReturnType<typeof createSequelize>,
    private readonly provider: HttpMercadoPagoClient,
  ) {}

  static create(world: World): BillingCrons {
    const sequelize = createSequelize(world.db.appUri, { poolMax: 3 });
    initModels(sequelize);
    const provider = new HttpMercadoPagoClient({
      // Valor de prueba del simulador (no es una credencial): se arma en tiempo de ejecucion para el escaner.
      accessToken: ["TEST", "e2e", "simulador", "mercadopago"].join("-"),
      baseUrl: `${URLS.fakes}/mercadopago`,
      timeoutMs: 10_000,
    });
    return new BillingCrons(sequelize, provider);
  }

  /** `billing-pending-poll` (cada 10 min en produccion) para los tenants indicados. */
  pendingPoll(clock: TestClock, tenantIds: readonly string[]) {
    return runBillingPendingPoll({ sequelize: this.sequelize, provider: this.provider }, clock, {
      tenantIds,
    });
  }

  /** `billing-lifecycle` (L11, D11, D24) para los tenants indicados. */
  lifecycle(clock: TestClock, tenantIds: readonly string[]) {
    return runBillingLifecycle(
      { sequelize: this.sequelize, storage: new FakeExportStorage() },
      clock,
      { tenantIds },
    );
  }

  async close(): Promise<void> {
    await this.sequelize.close();
  }
}

interface BillingFixtures {
  /** API de los cobros (Mercado Pago contra el simulador). */
  billingApi: Api;
  /** Base del panel y backoffice cuya API es `apiBilling`. */
  billingUrl: string;
}

interface BillingWorkerFixtures {
  crons: BillingCrons;
}

export const test = base.extend<BillingFixtures, BillingWorkerFixtures>({
  billingApi: async ({ playwright }, use) => {
    await use(createApi(playwright, URLS.apiBilling));
  },
  billingUrl: [URLS.smartpropBillingBase, { option: true }],
  crons: [
    async ({ world }, use) => {
      const crons = BillingCrons.create(world);
      await use(crons);
      await crons.close();
    },
    { scope: "worker" },
  ],
});

export { expect };

/** Sesion del superadmin de la API (cuenta propia de E2E-13) y del dueño de un tenant, ya emitidas por la API comun (mismos secretos). */
export const adminToken = (api: Api, world: World): Promise<string> =>
  adminLogin(api, world, "cobrosapi");
export const ownerToken = (api: Api, world: World, who: WorldTenant | WorldUser): Promise<string> =>
  loginAs(api, world, "owner" in who ? who.owner : who);

/** Datos de un resultado de la API (`envelope(...).data`) con tipo. */
export const dataOf = <T>(result: ApiResult): T => envelope(result).data as T;

export interface ChargeDtoLite {
  id: string;
  kind: string;
  status: string;
  planSlug: string;
  billingCycle: string;
  amount: number;
  priceVariant: string | null;
  checkoutUrl: string | null;
  expiresAt: string | null;
  paidAt: string | null;
  paymentInProgress?: boolean;
}

/** Plan id del catalogo (`GET /admin/plans`), que el backoffice usa para generar el link. */
export async function planIdOf(api: Api, token: string, slug: PlanSlug): Promise<string> {
  const result = await api.get("/api/v1/admin/plans", { token });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  const items = dataOf<{ items: Array<{ id: string; slug: string }> }>(result).items;
  const found = items.find((item) => item.slug === slug);
  if (!found) throw new Error(`El plan ${slug} no esta en GET /admin/plans`);
  return found.id;
}
