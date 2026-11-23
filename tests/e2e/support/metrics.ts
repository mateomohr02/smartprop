import { addDays, toDayKey } from "@smartprop/shared";
import type { TestDb } from "./db";

/**
 * Ayudas del E2E del panel de metricas (M6-05). El resumen diario (`MetricSummary`, `SearchSummary`, `MetricSummaryDay`,
 * `MetricRejection`) lo escribe el cron nocturno a partir del crudo, y el crudo solo se genera con el reloj del servidor
 * (el dia de HOY): ninguna prueba puede ingestar dias pasados. Para que el panel se pruebe con numeros exactos y dias
 * anteriores (sin chocar con la prueba de punta a punta beacon -> resumen -> panel, E2E-07 de QA M6-06, que trabaja
 * con el dia de hoy), este archivo siembra el RESUMEN directamente con el rol `migrator`, en una ventana de dias
 * pasados. La API real lo lee igual que lo que escribe el cron.
 *
 * Los numeros de cada inmobiliaria son distintos a proposito: la prueba verifica que los de una NO aparecen en la otra.
 */

export interface PageViewRow {
  day: string;
  channel?: string | null;
  platform?: string | null;
  campaign?: string | null;
  device?: string | null;
  country?: string | null;
  count: number;
  uniqueVisitors: number;
  /** Solo las filas de entrada llevan origen (`channel`) y `entries = count`. */
  entries?: number;
  /** D33: entradas al sitio. Ausente = igual a `count` (como los dias resumidos antes de D33). */
  visits?: number;
}

export interface EventRow {
  day: string;
  eventType: string;
  pageType?: string | null;
  entityId?: string | null;
  count: number;
  uniqueVisitors: number;
}

export interface SearchRow {
  day: string;
  operation: string | null;
  bedroomsBucket: string;
  searches: number;
  zeroResults: number;
}

export interface Summary {
  pageViews: PageViewRow[];
  events: EventRow[];
  searches: SearchRow[];
  /** Visitantes unicos del dia (marcador `MetricSummaryDay`). */
  uniquePerDay: Record<string, number>;
  rejections: { day: string; reason: string; count: number }[];
}

export async function tenantToday(db: TestDb, tenantId: string, now = new Date()): Promise<string> {
  const row = await db.one<{ timezone: string }>(
    `SELECT "timezone" FROM "Tenant" WHERE "id" = $1`,
    [tenantId],
  );
  return toDayKey(now, row.timezone);
}

/** Dia del calendario del tenant, `back` dias antes de hoy. */
export async function dayAgo(db: TestDb, tenantId: string, back: number): Promise<string> {
  return addDays(await tenantToday(db, tenantId), -back);
}

const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);

export const totals = {
  pageViews: (summary: Summary): number => sum(summary.pageViews.map((row) => row.count)),
  uniquePerDay: (summary: Summary): number => sum(Object.values(summary.uniquePerDay)),
  event: (summary: Summary, eventType: string): number =>
    sum(summary.events.filter((row) => row.eventType === eventType).map((row) => row.count)),
};

/** Escribe el resumen de un tenant (idempotente por la clave unica de cada tabla: se puede repetir). */
export async function seedSummary(db: TestDb, tenantId: string, summary: Summary): Promise<void> {
  for (const row of summary.pageViews) {
    await db.exec(
      `INSERT INTO "MetricSummary"
         ("tenantId","day","eventType","pageType","channel","platform","campaign","device","country","count","uniqueVisitors","entries","visits")
       VALUES ($1,$2,'page_view','home',$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        tenantId,
        row.day,
        row.channel ?? null,
        row.platform ?? null,
        row.campaign ?? null,
        row.device ?? null,
        row.country ?? null,
        row.count,
        row.uniqueVisitors,
        row.entries ?? 0,
        row.visits ?? row.count,
      ],
    );
  }
  for (const row of summary.events) {
    await db.exec(
      `INSERT INTO "MetricSummary" ("tenantId","day","eventType","pageType","entityId","count","uniqueVisitors","entries")
       VALUES ($1,$2,$3,$4,$5,$6,$7,0)`,
      [
        tenantId,
        row.day,
        row.eventType,
        row.pageType ?? null,
        row.entityId ?? null,
        row.count,
        row.uniqueVisitors,
      ],
    );
  }
  for (const row of summary.searches) {
    await db.exec(
      `INSERT INTO "SearchSummary" ("tenantId","day","operation","bedroomsBucket","searches","zeroResults")
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [tenantId, row.day, row.operation, row.bedroomsBucket, row.searches, row.zeroResults],
    );
  }
  for (const [day, uniqueVisitors] of Object.entries(summary.uniquePerDay)) {
    await db.exec(
      `INSERT INTO "MetricSummaryDay" ("tenantId","day","timezone","windowStart","windowEnd","events","searches","uniqueVisitors")
       SELECT $1, $2::date, t."timezone", $2::date::timestamptz, ($2::date + 1)::timestamptz, 0, 0, $3
       FROM "Tenant" t WHERE t."id" = $1
       ON CONFLICT ("tenantId","day") DO NOTHING`,
      [tenantId, day, uniqueVisitors],
    );
  }
  // Todo dia con filas de resumen tiene su marcador (el cron escribe filas y marcador juntos); un dia sin marcador se calcula
  // en vivo del crudo y no mira el resumen (tiempo real). Los dias sin visitantes unicos declarados quedan en 0.
  const summarizedDays = new Set<string>([
    ...summary.pageViews.map((row) => row.day),
    ...summary.events.map((row) => row.day),
    ...summary.searches.map((row) => row.day),
  ]);
  for (const day of summarizedDays) {
    await db.exec(
      `INSERT INTO "MetricSummaryDay" ("tenantId","day","timezone","windowStart","windowEnd","events","searches","uniqueVisitors")
       SELECT $1, $2::date, t."timezone", $2::date::timestamptz, ($2::date + 1)::timestamptz, 0, 0, 0
       FROM "Tenant" t WHERE t."id" = $1
       ON CONFLICT ("tenantId","day") DO NOTHING`,
      [tenantId, day],
    );
  }
  for (const row of summary.rejections) {
    await db.exec(
      `INSERT INTO "MetricRejection" ("tenantId","day","reason","layer","count") VALUES ($1,$2,$3,$4,$5)`,
      [tenantId, row.day, row.reason, row.reason === "bot_user_agent" ? 3 : null, row.count],
    );
  }
}

/** Huella de TODO el resumen de un tenant: dos huellas iguales = el tenant no cambio. */
export async function summaryFingerprint(db: TestDb, tenantId: string): Promise<string> {
  const parts: unknown[] = [];
  for (const table of [
    "MetricSummary",
    "SearchSummary",
    "MetricSummaryDay",
    "ListingImpressionDay",
    "MetricRejection",
    "MetricEvent",
  ]) {
    parts.push(
      await db.rows(
        `SELECT coalesce(jsonb_agg(to_jsonb(t) - 'id' - 'createdAt' - 'updatedAt' ORDER BY to_jsonb(t)::text), '[]'::jsonb) AS rows
         FROM "${table}" t WHERE t."tenantId" = $1`,
        [tenantId],
      ),
    );
  }
  return JSON.stringify(parts);
}
