import { randomUUID } from "node:crypto";
import type { AuthHarness } from "../../test-utils/auth-harness.js";
import { seedPerson } from "../../test-utils/management-fixtures.js";
import type { TenantKey } from "./installments-fixtures.js";

/**
 * Apoyos de las pruebas de reportes (GM5-06): lector de CSV (RFC 4180, el que usaria una planilla) y siembra en masa del libro.
 * La siembra va como `migrator` (dueño con BYPASSRLS): es solo siembra; las aserciones usan la API.
 */

/** Lee un CSV como una planilla: quita el BOM, respeta comillas, comillas dobles y saltos dentro de un campo. */
export function parseCsv(text: string): string[][] {
  const source = text.startsWith("﻿") ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]!;
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" && source[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i += 1;
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** Un CSV como objetos por encabezado. */
export function csvRecords(text: string): Record<string, string>[] {
  const [header, ...rows] = parseCsv(text);
  return rows.map((row) => Object.fromEntries(header!.map((name, index) => [name, row[index]!])));
}

/** Caracteres con los que una planilla interpretaria una celda de texto como formula (SEC-32). */
export const FORMULA_START = /^[=+\-@\t\r]/;

export interface BulkLedger {
  /** Nombre de la persona de la cuenta `2.1`. */
  personName: string;
  /** Nombre de la caja de la cuenta `1.1`. */
  cashName: string;
  transactions: number;
}

/**
 * Siembra `count` asientos de pesos (o dolares) balanceados, repartidos en tres dias desde `firstDay`: debe en la caja (`1.1`) y
 * haber en la cuenta del propietario (`2.1`). El monto de cada asiento sale de su id (varia, pero es igual en las dos lineas).
 * Dos pasos dentro de UNA transaccion: el sellado exige que el asiento exista antes que sus movimientos y el balance se verifica
 * al COMMIT.
 */
export async function seedBulkLedger(
  h: AuthHarness,
  tenant: TenantKey,
  options: {
    count: number;
    firstDay: string;
    currency?: "ARS" | "USD";
    personName?: string;
    cashName?: string;
  },
): Promise<BulkLedger> {
  const tenantId = h.seed[tenant].id;
  const currency = options.currency ?? "ARS";
  const tag = randomUUID().slice(0, 8);
  const personName = options.personName ?? `Propietario ${tag}`;
  const cashName = options.cashName ?? `Caja ${tag}`;
  const personId = await seedPerson(h.migrator, tenantId, ["owner"]);
  await h.migrator.query(`UPDATE "Person" SET "name" = $2 WHERE "id" = $1`, [personId, personName]);
  await h.migrator.query("BEGIN");
  try {
    const cash = (
      await h.migrator.query<{ id: string }>(
        `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency")
         VALUES ($1,$2,'cash','third_party',$3) RETURNING "id"`,
        [tenantId, cashName, currency],
      )
    ).rows[0]!.id;
    const cashAccount = (
      await h.migrator.query<{ id: string }>(
        `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","cashAccountId")
         VALUES ($1,'1.1','asset','debit',$2,$3) RETURNING "id"`,
        [tenantId, currency, cash],
      )
    ).rows[0]!.id;
    const ownerAccount = (
      await h.migrator.query<{ id: string }>(
        `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","personId")
         VALUES ($1,'2.1','liability','credit',$2,$3) RETURNING "id"`,
        [tenantId, currency, personId],
      )
    ).rows[0]!.id;
    await h.migrator.query(
      `INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
       SELECT $1, 'lease_payment', ($2::date + (g % 3)), 'lease_payment', gen_random_uuid(), $3 || ':' || g::text
         FROM generate_series(1, $4::int) AS g`,
      [tenantId, options.firstDay, `bulk:${tag}`, options.count],
    );
    await h.migrator.query(
      `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
       SELECT t."tenantId", t."id", l."n", CASE l."n" WHEN 1 THEN $2::uuid ELSE $3::uuid END,
              CASE l."n" WHEN 1 THEN 'debit' ELSE 'credit' END, 100 + (abs(hashtext(t."id"::text)) % 900000), $4
         FROM "LedgerTransaction" t CROSS JOIN (VALUES (1), (2)) AS l("n")
        WHERE t."tenantId" = $1 AND t."idempotencyKey" LIKE $5`,
      [tenantId, cashAccount, ownerAccount, currency, `bulk:${tag}:%`],
    );
    await h.migrator.query("COMMIT");
  } catch (error) {
    await h.migrator.query("ROLLBACK");
    throw error;
  }
  return { personName, cashName, transactions: options.count };
}
