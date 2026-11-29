import { randomUUID } from "node:crypto";
import {
  LEDGER_CSV_COLUMNS,
  LEDGER_CSV_EXPORTS_PER_HOUR,
  LEDGER_EXPORT_AUDIT_ACTION,
  LedgerCsvRowSchema,
  LedgerExportAuditSchema,
  TrialBalanceDtoSchema,
  ledgerCsvTrialBalance,
  summarizeLedgerCsvRows,
  type LedgerCsvRow,
} from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { diffSnapshots, snapshotTenant } from "../../test-utils/isolation-world.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { enableManagement } from "./installments-fixtures.js";
import {
  contractWithIssuedInstallments,
  setAgentsCanCollect,
  type CollectionsContract,
} from "./management-collections-fixtures.js";
import {
  FORMULA_START,
  csvRecords,
  parseCsv,
  seedBulkLedger,
} from "./management-reports-fixtures.js";

/**
 * Libro diario en CSV para el contador (GM5-06, FUN-31, SEC-32, D48 O-53 y O-60): `GET /reports/ledger.csv?from&to`. Postgres real
 * con RLS y dos tenants. Cubre el flujo real (cuota y cobro por la API), el rango de 366 dias, el *streaming* con miles de
 * movimientos, el debe y el haber por moneda, el balance de comprobacion reconstruido desde el archivo, el `AuditLog` con solo el
 * rango y la cantidad de filas, el tope de 5 por hora y tenant, los roles y el aislamiento.
 */

const LEDGER_CSV = "/api/v1/management/reports/ledger.csv";
const PAYMENTS = "/api/v1/management/payments";
const AUGUST = "?from=2026-08-01&to=2026-08-31";

const HOSTILE_NAMES = [
  '=HYPERLINK("http://evil.example","clic")',
  "+1+1",
  "-1+1",
  "@SUM(1+1)",
  "\t=cmd",
  "\r=cmd",
  'García, Juan "el Gringo"\nsegunda linea',
] as const;

/** Importe decimal del CSV (`1234.56`) en la unidad minima. */
const cents = (text: string): number => Math.round(Number(text) * 100);

/** Las filas del CSV como las lee el esquema compartido: una por movimiento. */
function ledgerRows(text: string): LedgerCsvRow[] {
  return csvRecords(text).map((r) =>
    LedgerCsvRowSchema.parse({
      occurredOn: r.fecha,
      transactionId: r.asiento,
      lineNo: Number(r.linea),
      kind: r.tipo,
      sourceType: r.origen,
      sourceId: r.origen_id,
      accountCode: r.cuenta,
      accountLabel: r.descripcion_cuenta,
      currency: r.moneda,
      direction: r.debe !== "" ? "debit" : "credit",
      amount: cents(r.debe ? r.debe : (r.haber ?? "")),
      reversesTransactionId: r.revierte === "" ? null : r.revierte,
      reasonCode: r.motivo === "" ? null : r.motivo,
    }),
  );
}

describe("gestion · libro diario en CSV (GM5-06)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let app: ReturnType<AuthHarness["build"]>["app"];

  beforeAll(async () => {
    h = await startAuthHarness();
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    w = await prepareInventoryWorld(h);
    ({ app } = h.build());
    await enableManagement(h, "a");
    await enableManagement(h, "b");
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    await setAgentsCanCollect(h, "a", false);
  });

  type As = "ownerA" | "adminA" | "agentA" | "ownerB";
  const get = (as: As, query: string) => request(app).get(`${LEDGER_CSV}${query}`).set(w.as(as));
  const csv = async (as: As, query: string): Promise<string> =>
    (await get(as, query).expect(200)).text;

  const exportAudits = async (tenant: "a" | "b" = "a") =>
    (
      await h.migrator.query<{
        tenantId: string;
        userId: string;
        entity: string;
        entityId: string;
        after: unknown;
      }>(
        `SELECT "tenantId","userId","entity","entityId","after" FROM "AuditLog"
          WHERE "tenantId" = $1 AND "action" = $2 ORDER BY "createdAt"`,
        [h.seed[tenant].id, LEDGER_EXPORT_AUDIT_ACTION],
      )
    ).rows;

  const ledgerCount = async (tenant: "a" | "b"): Promise<number> =>
    Number(
      (
        await h.migrator.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM "LedgerEntry" WHERE "tenantId" = $1`,
          [h.seed[tenant].id],
        )
      ).rows[0]!.n,
    );

  const contract = (
    over: { currency?: "ARS" | "USD"; rent?: number; tenant?: "a" | "b" } = {},
  ): Promise<CollectionsContract> =>
    contractWithIssuedInstallments(h, {
      tenant: over.tenant ?? "a",
      startDate: "2026-08-01",
      endDate: "2028-07-31",
      baseRent: over.rent ?? 50_000_000,
      first: "2026-08-01",
      generatedAt: "2026-08-02T15:00:00Z",
      currency: over.currency ?? "ARS",
      terms: { lateFeeDailyBp: 10, lateFeeDestination: "agency", adminFeeBp: 600 },
    });

  const pay = (c: CollectionsContract, amount: number, receivedOn: string) => {
    h.clock.set(`${receivedOn}T15:00:00Z`);
    return request(app)
      .post(PAYMENTS)
      .set(w.as("ownerA"))
      .set("Idempotency-Key", `key-${randomUUID()}`)
      .send({
        contractId: c.contract.id,
        cashAccountId: c.cashId,
        method: "bank_transfer",
        amount,
        receivedOn,
      });
  };

  // =====================================================================================================================
  describe("contenido y cuadre (FUN-31)", () => {
    it("flujo real en pesos y dolares: debe = haber por moneda, balance de comprobacion reconstruible y una fila por movimiento", async () => {
      const ars = await contract();
      await contract({ currency: "USD", rent: 100_000 });
      await pay(ars, 20_000_000, "2026-08-20").then((res) => expect(res.status).toBe(201));
      // Una reversa del cobro tambien es parte del libro (revierte + motivo).
      const payment = (
        await h.migrator.query<{ id: string }>(
          `SELECT "id" FROM "LeasePayment" WHERE "contractId" = $1`,
          [ars.contract.id],
        )
      ).rows[0]!.id;
      await request(app)
        .post(`${PAYMENTS}/${payment}/reverse`)
        .set(w.as("ownerA"))
        .send({ reasonCode: "wrong_amount" })
        .then((res) => expect([200, 201]).toContain(res.status));
      h.clock.set("2026-09-01T15:00:00Z");

      const res = await get("ownerA", AUGUST).expect(200);
      expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
      expect(res.headers["content-disposition"]).toBe(
        'attachment; filename="libro-diario-2026-08-01_2026-08-31.csv"',
      );
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.text.startsWith("﻿fecha,asiento,linea,tipo,origen,")).toBe(true);
      expect(parseCsv(res.text)[0]).toEqual(LEDGER_CSV_COLUMNS.map((c) => c.header));

      const rows = ledgerRows(res.text);
      // Una fila por movimiento de LedgerEntry del rango (y no hay otras).
      const inRange = Number(
        (
          await h.migrator.query<{ n: string }>(
            `SELECT count(*)::text AS n FROM "LedgerEntry"
              WHERE "tenantId" = $1 AND "occurredOn" BETWEEN '2026-08-01' AND '2026-08-31'`,
            [h.seed.a.id],
          )
        ).rows[0]!.n,
      );
      expect(rows.length).toBe(inRange);
      expect(rows.length).toBeGreaterThan(6);
      expect(new Set(rows.map((r) => r.currency))).toEqual(new Set(["ARS", "USD"]));
      expect(rows.some((r) => r.kind === "reversal" && r.reversesTransactionId !== null)).toBe(
        true,
      );
      expect(rows.some((r) => r.accountLabel.startsWith("Inquilino – a cobrar · Contrato "))).toBe(
        true,
      );
      expect(rows.some((r) => r.accountLabel.includes(" · Banco "))).toBe(true);

      // Debe = haber, por moneda (INV-01).
      const totals = summarizeLedgerCsvRows(rows);
      expect(totals.map((t) => t.currency)).toEqual(["ARS", "USD"]);
      for (const total of totals) {
        expect(total.balanced, total.currency).toBe(true);
        expect(total.debit).toBeGreaterThan(0n);
      }
      // ...y por asiento: cada asiento del archivo cuadra solo.
      const byTx = new Map<string, bigint>();
      for (const r of rows) {
        byTx.set(
          r.transactionId,
          (byTx.get(r.transactionId) ?? 0n) +
            (r.direction === "debit" ? BigInt(r.amount) : -BigInt(r.amount)),
        );
      }
      expect([...byTx.values()].every((net) => net === 0n)).toBe(true);

      // El balance de comprobacion del contador, reconstruido del archivo, es el de la API (al cierre del rango).
      const trial = TrialBalanceDtoSchema.parse(
        (
          await request(app)
            .get("/api/v1/management/ledger/trial-balance?asOf=2026-08-31")
            .set(w.as("ownerA"))
            .expect(200)
        ).body.data,
      );
      const fromApi = new Map<string, bigint>();
      for (const currency of trial.currencies) {
        for (const row of currency.rows) {
          const key = `${row.account.code}|${currency.currency}`;
          fromApi.set(
            key,
            (fromApi.get(key) ?? 0n) + BigInt(row.debitTotal) - BigInt(row.creditTotal),
          );
        }
      }
      const fromCsv = new Map<string, bigint>();
      for (const row of ledgerCsvTrialBalance(rows)) {
        const key = `${row.accountCode}|${row.currency}`;
        fromCsv.set(key, (fromCsv.get(key) ?? 0n) + row.net);
      }
      expect(Object.fromEntries(fromCsv)).toEqual(Object.fromEntries(fromApi));

      // Orden: por dia y, dentro de cada asiento, sus movimientos seguidos y en orden de linea.
      for (let i = 1; i < rows.length; i += 1) {
        expect(rows[i]!.occurredOn >= rows[i - 1]!.occurredOn).toBe(true);
        if (rows[i]!.transactionId === rows[i - 1]!.transactionId) {
          expect(rows[i]!.lineNo).toBeGreaterThan(rows[i - 1]!.lineNo);
        }
      }
      const seen = new Set<string>();
      let previous = "";
      for (const r of rows) {
        if (r.transactionId !== previous) {
          expect(seen.has(r.transactionId), "un asiento no se parte en dos").toBe(false);
          seen.add(r.transactionId);
          previous = r.transactionId;
        }
      }
    });

    it("un rango sin movimientos devuelve solo el encabezado y audita 0 filas", async () => {
      const text = await csv("ownerA", "?from=2030-01-01&to=2030-01-31");
      expect(parseCsv(text)).toEqual([LEDGER_CSV_COLUMNS.map((c) => c.header)]);
      expect((await exportAudits())[0]!.after).toEqual({
        from: "2030-01-01",
        to: "2030-01-31",
        rows: 0,
      });
    });

    it("leer el libro no escribe asientos ni toca a B", async () => {
      await seedBulkLedger(h, "a", { count: 5, firstDay: "2026-03-10" });
      await seedBulkLedger(h, "b", { count: 5, firstDay: "2026-03-10" });
      const beforeA = await ledgerCount("a");
      const beforeB = await snapshotTenant(h.migrator, h.seed.b.id);
      await csv("ownerA", "?from=2026-03-01&to=2026-03-31");
      expect(await ledgerCount("a")).toBe(beforeA);
      expect(diffSnapshots(beforeB, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
    });
  });

  // =====================================================================================================================
  describe("rango (D48 O-60)", () => {
    it("366 dias va; 367, desde posterior a hasta, faltantes y fechas inexistentes responden 422 VALIDATION_ERROR", async () => {
      await get("ownerA", "?from=2026-01-01&to=2027-01-01").expect(200); // 366 dias
      for (const query of [
        "?from=2026-01-01&to=2027-01-02", // 367 dias
        "?from=2024-01-01&to=2026-01-01",
        "?from=2026-09-10&to=2026-09-01",
        "?from=2026-09-01",
        "?to=2026-09-01",
        "",
        "?from=2026-02-30&to=2026-03-01",
        "?from=ayer&to=hoy",
        "?from=2026-1-1&to=2026-1-31",
      ]) {
        const res = await get("ownerA", query);
        expect(res.status, query).toBe(422);
        expect(res.body.code, query).toBe("VALIDATION_ERROR");
        expect(res.headers["content-type"], query).toMatch(/json/);
      }
    });

    it("un año bisiesto: 366 dias exactos es el tope y el dia 367 no", async () => {
      await get("ownerA", "?from=2028-01-01&to=2028-12-31").expect(200); // 2028 tiene 366 dias
      await get("ownerA", "?from=2028-01-01&to=2029-01-01").expect(422);
    });

    it("una consulta invalida no gasta el cupo de exportaciones ni deja AuditLog", async () => {
      for (let i = 0; i < LEDGER_CSV_EXPORTS_PER_HOUR + 2; i += 1) {
        await get("ownerA", "?from=2026-01-01&to=2027-06-30").expect(422);
      }
      for (let i = 0; i < LEDGER_CSV_EXPORTS_PER_HOUR; i += 1)
        await get("ownerA", AUGUST).expect(200);
      expect(await exportAudits()).toHaveLength(LEDGER_CSV_EXPORTS_PER_HOUR);
    });
  });

  // =====================================================================================================================
  describe("streaming", () => {
    it("miles de movimientos salen en varias tandas, sin duplicar ni perder filas, y cuadran", async () => {
      const count = 2_600; // 5.200 movimientos: cinco tandas de 1.000 y una de 200
      await seedBulkLedger(h, "a", { count, firstDay: "2026-03-10" });
      const chunks: number[] = [];
      const res = await get("ownerA", "?from=2026-03-01&to=2026-03-31")
        .buffer(true)
        .parse((response, callback) => {
          let data = "";
          response.setEncoding("utf8");
          response.on("data", (chunk: string) => {
            chunks.push(chunk.length);
            data += chunk;
          });
          response.on("end", () => callback(null, data));
        });
      expect(res.status).toBe(200);
      // Respuesta por trozos: sin `Content-Length` (no se sabe el tamaño de antemano) y en mas de un trozo.
      expect(res.headers["transfer-encoding"]).toBe("chunked");
      expect(res.headers["content-length"]).toBeUndefined();
      expect(chunks.length).toBeGreaterThan(1);

      const text = res.body as string;
      const rows = ledgerRows(text);
      expect(rows).toHaveLength(count * 2);
      // Ni repetidas ni perdidas entre tandas: cada (asiento, linea) aparece una sola vez.
      expect(new Set(rows.map((r) => `${r.transactionId}:${String(r.lineNo)}`)).size).toBe(
        count * 2,
      );
      expect(new Set(rows.map((r) => r.transactionId)).size).toBe(count);
      for (let i = 1; i < rows.length; i += 1) {
        expect(rows[i]!.occurredOn >= rows[i - 1]!.occurredOn).toBe(true);
      }
      const [total] = summarizeLedgerCsvRows(rows);
      expect(total).toMatchObject({ currency: "ARS", balanced: true });
      expect((await exportAudits())[0]!.after).toEqual({
        from: "2026-03-01",
        to: "2026-03-31",
        rows: count * 2,
      });
    }, 180_000);
  });

  // =====================================================================================================================
  describe("SEC-32 · el archivo real", () => {
    it("nombres con =, +, -, @, tab, CR, comas, comillas y saltos: ninguna celda empieza con una formula y las filas no se rompen", async () => {
      for (const name of HOSTILE_NAMES) {
        await seedBulkLedger(h, "a", { count: 2, firstDay: "2026-03-10", personName: name });
      }
      const text = await csv("ownerA", "?from=2026-03-01&to=2026-03-31");
      const table = parseCsv(text);
      // Todas las filas tienen las 13 columnas: ningun nombre rompio la estructura.
      expect(table.every((row) => row.length === LEDGER_CSV_COLUMNS.length)).toBe(true);
      const records = csvRecords(text);
      expect(records).toHaveLength(HOSTILE_NAMES.length * 4);
      for (const record of records) {
        for (const [column, cell] of Object.entries(record)) {
          expect(FORMULA_START.test(cell), `${column}: ${JSON.stringify(cell)}`).toBe(false);
        }
      }
      // El nombre llega entero (la descripcion de la cuenta empieza con el plan de cuentas, nunca con el nombre).
      const labels = new Set(records.map((r) => r.descripcion_cuenta));
      for (const name of HOSTILE_NAMES) {
        expect(labels.has(`Propietario – a pagar · ${name}`), JSON.stringify(name)).toBe(true);
      }
      expect(text).toContain('"Propietario – a pagar · García, Juan ""el Gringo""\nsegunda linea"');
    });
  });

  // =====================================================================================================================
  describe("AuditLog", () => {
    it("cada exportacion deja una fila con el rango y la cantidad de filas, y nada de datos personales", async () => {
      const bulk = await seedBulkLedger(h, "a", {
        count: 4,
        firstDay: "2026-03-10",
        personName: "Propietaria Reservada Gómez",
      });
      await csv("ownerA", "?from=2026-03-01&to=2026-03-31");
      await csv("adminA", "?from=2026-03-10&to=2026-03-10");

      const audits = await exportAudits();
      expect(audits).toHaveLength(2);
      expect(audits[0]).toMatchObject({
        tenantId: h.seed.a.id,
        userId: h.seed.a.ownerId,
        entity: "Tenant",
        entityId: h.seed.a.id,
      });
      expect(LedgerExportAuditSchema.parse(audits[0]!.after)).toEqual({
        from: "2026-03-01",
        to: "2026-03-31",
        rows: 8,
      });
      const admin = await h.migrator.query<{ id: string }>(
        `SELECT "id" FROM "User" WHERE "tenantId" = $1 AND "role" = 'admin'`,
        [h.seed.a.id],
      );
      expect(audits[1]!.userId).toBe(admin.rows[0]!.id);
      expect(LedgerExportAuditSchema.parse(audits[1]!.after).rows).toBeLessThanOrEqual(8);
      // Solo el rango y las filas: ni nombres, ni montos, ni cuentas.
      const serialized = JSON.stringify(audits);
      for (const secret of [bulk.personName, bulk.cashName, "Propietario", "Caja"]) {
        expect(serialized).not.toContain(secret);
      }
      expect(await exportAudits("b")).toEqual([]);
    });

    it("lo que no se exporta no deja fila: 401, 403 del agente, 422, 429 y feature apagada", async () => {
      await setAgentsCanCollect(h, "a", true);
      await request(app).get(`${LEDGER_CSV}${AUGUST}`).expect(401);
      await get("agentA", AUGUST).expect(403);
      await get("ownerA", "?from=2026-01-01&to=2027-06-30").expect(422);
      expect(await exportAudits()).toEqual([]);
      for (let i = 0; i < LEDGER_CSV_EXPORTS_PER_HOUR; i += 1)
        await get("ownerA", AUGUST).expect(200);
      await get("ownerA", AUGUST).expect(429);
      expect(await exportAudits()).toHaveLength(LEDGER_CSV_EXPORTS_PER_HOUR);
    });
  });

  // =====================================================================================================================
  describe("tope de exportaciones por hora (SEC-32)", () => {
    it("la sexta del mismo tenant en una hora responde 429 RATE_LIMITED con Retry-After, aunque sea otro usuario; B no se entera", async () => {
      for (let i = 0; i < LEDGER_CSV_EXPORTS_PER_HOUR; i += 1) {
        await get(i % 2 === 0 ? "ownerA" : "adminA", AUGUST).expect(200);
      }
      const blocked = await get("ownerA", AUGUST);
      expect(blocked.status).toBe(429);
      expect(blocked.body.code).toBe("RATE_LIMITED");
      expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
      expect(blocked.text).not.toContain("fecha,asiento");
      // El tope es del TENANT: otro usuario de A tampoco puede...
      await get("adminA", AUGUST).expect(429);
      // ...y el contador de B es propio.
      await get("ownerB", AUGUST).expect(200);
      expect(await exportAudits()).toHaveLength(LEDGER_CSV_EXPORTS_PER_HOUR);
    });

    it("cumplido el Retry-After vuelve a andar (el limite usa el reloj inyectado, no el del sistema)", async () => {
      for (let i = 0; i < LEDGER_CSV_EXPORTS_PER_HOUR; i += 1)
        await get("ownerA", AUGUST).expect(200);
      const blocked = await get("ownerA", AUGUST).expect(429);
      const retryAfter = Number(blocked.headers["retry-after"]);
      expect(retryAfter).toBeGreaterThan(0);
      // Un segundo antes sigue bloqueado; al cumplirse el plazo, pasa.
      h.clock.advance((retryAfter - 1) * 1000);
      await get("ownerA", AUGUST).expect(429);
      h.clock.advance(retryAfter * 1000);
      await get("ownerA", AUGUST).expect(200);
    });
  });

  // =====================================================================================================================
  describe("roles y aislamiento entre tenants", () => {
    it("owner y admin lo descargan; el agente recibe 403 aunque pueda cobrar (O-53); sin sesion, 401", async () => {
      await setAgentsCanCollect(h, "a", true);
      await get("ownerA", AUGUST).expect(200);
      await get("adminA", AUGUST).expect(200);
      const denied = await get("agentA", AUGUST);
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe("FORBIDDEN");
      expect(denied.text).not.toContain("fecha,asiento");
      await request(app).get(`${LEDGER_CSV}${AUGUST}`).expect(401);
    });

    it("el libro de A no lleva nada de B; B baja solo el suyo; el tenant de la URL o las cabeceras se ignora", async () => {
      const a = await seedBulkLedger(h, "a", {
        count: 3,
        firstDay: "2026-03-10",
        personName: "Propietario de A",
        cashName: "Caja de A",
      });
      const b = await seedBulkLedger(h, "b", {
        count: 3,
        firstDay: "2026-03-10",
        personName: "Propietario Secreto de B",
        cashName: "Caja Secreta de B",
      });
      const beforeB = await snapshotTenant(h.migrator, h.seed.b.id);
      const range = "from=2026-03-01&to=2026-03-31";

      const forA = await csv("ownerA", `?${range}`);
      expect(forA).toContain(a.personName);
      expect(forA).toContain(a.cashName);
      for (const marker of [b.personName, b.cashName, h.seed.b.id]) {
        expect(forA).not.toContain(marker);
      }
      expect(ledgerRows(forA)).toHaveLength(6);

      const spoofed = await get("ownerA", `?${range}&tenantId=${h.seed.b.id}`)
        .set("x-tenant-id", h.seed.b.id)
        .expect(200);
      expect(spoofed.text).not.toContain(b.personName);
      expect(spoofed.text).toContain(a.personName);

      const forB = await csv("ownerB", `?${range}`);
      expect(forB).toContain(b.personName);
      expect(forB).not.toContain(a.personName);
      expect(forB).not.toContain(a.cashName);
      expect(ledgerRows(forB)).toHaveLength(6);

      // Las exportaciones de A solo dejaron AuditLog en A; en B, solo la propia.
      expect(await exportAudits("a")).toHaveLength(2);
      expect(await exportAudits("b")).toHaveLength(1);
      expect(diffSnapshots(beforeB, await snapshotTenant(h.migrator, h.seed.b.id))).not.toEqual([]); // B exporto una vez
    });

    it("sin la feature `management` responde 403 FEATURE_NOT_AVAILABLE", async () => {
      await h.migrator.query(
        `DELETE FROM "TenantFeature" WHERE "tenantId" = $1 AND "featureKey" = 'management'`,
        [h.seed.a.id],
      );
      const res = await get("ownerA", AUGUST);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("FEATURE_NOT_AVAILABLE");
      expect(await exportAudits()).toEqual([]);
    });
  });
});
