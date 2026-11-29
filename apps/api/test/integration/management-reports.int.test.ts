import { randomUUID } from "node:crypto";
import {
  ACTIVE_CONTRACTS_CSV_COLUMNS,
  ActiveContractsReportDtoSchema,
  ContractDebtDtoSchema,
  DELINQUENCY_CSV_COLUMNS,
  DelinquencyReportDtoSchema,
  type ActiveContractsReportDto,
  type DelinquencyReportDto,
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
import { FORMULA_START, csvRecords, parseCsv } from "./management-reports-fixtures.js";

/**
 * Morosidad y contratos vigentes (GM5-06, FUN-31, SEC-32, D48 O-53 y O-55): `GET /reports/delinquency` y
 * `GET /reports/active-contracts`, en JSON y en CSV. Postgres real con RLS y dos tenants (A y B). Las cuotas las emite el job real;
 * los cobros, la API. Se verifica al centavo (caso CO-03: 50.000.000 × 10 bp × 10 dias / 10.000 = 500.000), contra el libro y
 * contra `GET /contracts/:id/debt`, los totales por moneda, los filtros, los roles y que nada de B aparezca en lo de A.
 */

const REPORTS = "/api/v1/management/reports";
const PAYMENTS = "/api/v1/management/payments";
const AS_OF = "2026-08-20";

const HOSTILE = {
  formula: '=HYPERLINK("http://evil.example","clic")',
  plus: "+1+1",
  minus: "-1+1",
  at: "@SUM(1+1)",
  tab: "\t=cmd",
  cr: "\r=cmd",
  messy: 'García, Juan "el Gringo"\nsegunda linea',
} as const;

describe("gestion · reportes de morosidad y contratos vigentes (GM5-06)", () => {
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
    // La siembra comun deja un contrato activo por tenant: se cierra para partir solo con lo propio.
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    // ...y su cuota emitida (vencida desde enero, O-55) se corre al futuro: sigue en el libro, pero no es parte de estos escenarios.
    await h.migrator.query(
      `UPDATE "Installment" SET "periodMonth" = '2099-01-01', "dueDate" = '2099-01-10', "interestFromDate" = '2099-01-10' WHERE "status" = 'issued'`,
    );
    await setAgentsCanCollect(h, "a", false);
  });

  type As = "ownerA" | "adminA" | "agentA" | "ownerB";
  const get = (as: As, url: string) => request(app).get(url).set(w.as(as));
  const delinquency = async (as: As, query = ""): Promise<DelinquencyReportDto> =>
    DelinquencyReportDtoSchema.parse(
      (await get(as, `${REPORTS}/delinquency${query}`).expect(200)).body.data,
    );
  const active = async (as: As, query = ""): Promise<ActiveContractsReportDto> =>
    ActiveContractsReportDtoSchema.parse(
      (await get(as, `${REPORTS}/active-contracts${query}`).expect(200)).body.data,
    );

  /** Contrato con su cuota de agosto emitida (vence el `dueDay`) y las condiciones de mora indicadas. */
  const contract = (
    over: {
      tenant?: "a" | "b";
      rent?: number;
      bp?: number;
      dueDay?: number;
      currency?: "ARS" | "USD";
      lessee?: string;
      shares?: readonly number[];
    } = {},
  ): Promise<CollectionsContract> =>
    contractWithIssuedInstallments(h, {
      tenant: over.tenant ?? "a",
      startDate: "2026-08-01",
      endDate: "2028-07-31",
      baseRent: over.rent ?? 50_000_000,
      first: "2026-08-01",
      generatedAt: "2026-08-02T15:00:00Z",
      dueDay: over.dueDay ?? 10,
      currency: over.currency ?? "ARS",
      ...(over.lessee === undefined ? {} : { lesseeName: over.lessee }),
      ...(over.shares === undefined ? {} : { shares: over.shares }),
      terms: { lateFeeDailyBp: over.bp ?? 10, lateFeeDestination: "agency", adminFeeBp: 600 },
    });

  const setAddress = (c: CollectionsContract, address: string) =>
    h.migrator.query(`UPDATE "Property" SET "address" = $2 WHERE "id" = $1`, [
      c.contract.propertyId,
      address,
    ]);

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

  /** Una cartera con todos los casos de la morosidad. Deja el reloj en `AS_OF` (12:00 en Cordoba). */
  async function portfolio() {
    // Debe 50.000.000 con 10 dias de atraso (vencio el 10/08): la mora clasica de CO-03.
    const c1 = await contract({ lessee: HOSTILE.formula });
    await setAddress(c1, HOSTILE.plus);
    // En dolares, sin punitorios.
    const c2 = await contract({ currency: "USD", rent: 100_000, bp: 0, lessee: HOSTILE.minus });
    await setAddress(c2, HOSTILE.at);
    // Terminado: la deuda sigue en mora (O-55).
    const c3 = await contract({ rent: 30_000_000, lessee: HOSTILE.tab });
    await setAddress(c3, HOSTILE.cr);
    await h.migrator.query(
      `UPDATE "LeaseContract" SET "status" = 'terminated', "terminatedOn" = '2026-08-15', "terminationReason" = 'other'
        WHERE "id" = $1`,
      [c3.contract.id],
    );
    // Cobrado por completo (cuota + punitorios de 2 dias) antes del corte: no esta en mora.
    const c4 = await contract({ lessee: "Inquilino Al Dia" });
    await pay(c4, 50_100_000, "2026-08-12").then((res) => expect(res.status).toBe(201));
    // Vence el 25/08: todavia no esta vencido.
    const c5 = await contract({ dueDay: 25, lessee: "Inquilino Futuro", shares: [6000, 4000] });
    // Vencio el 15/08 (5 dias), mora diaria de 20 bp, con nombre desordenado.
    const c7 = await contract({ rent: 20_000_000, bp: 20, dueDay: 15, lessee: HOSTILE.messy });
    // El otro tenant: tambien en mora, con marcadores propios.
    const b = await contract({ tenant: "b", lessee: "Inquilino Secreto de B" });
    await h.migrator.query(
      `UPDATE "Property" SET "address" = 'Calle Secreta de B 999' WHERE "id" = $1`,
      [b.contract.propertyId],
    );
    h.clock.set(`${AS_OF}T15:00:00Z`);
    return { c1, c2, c3, c4, c5, c7, b };
  }

  // =====================================================================================================================
  describe("morosidad · JSON", () => {
    it("CO-03: capital, punitorios y total al centavo; terminado en mora, cobrado y no vencido fuera", async () => {
      const p = await portfolio();
      const report = await delinquency("ownerA");

      expect(report).toMatchObject({ asOf: AS_OF, minDays: 1, currency: null, page: 1, total: 4 });
      const byContract = new Map(report.items.map((row) => [row.contractId, row]));
      expect([...byContract.keys()].sort()).toEqual(
        [p.c1, p.c2, p.c3, p.c7].map((c) => c.contract.id).sort(),
      );
      expect(byContract.get(p.c1.contract.id)).toMatchObject({
        contractNumber: p.c1.contract.number,
        lessee: { id: p.c1.contract.lesseeId, name: HOSTILE.formula },
        currency: "ARS",
        oldestDueDate: "2026-08-10",
        daysOverdue: 10,
        overdueInstallments: 1,
        capitalOverdue: 50_000_000,
        lateFeeAccrued: 500_000, // 50.000.000 × 10 bp × 10 dias / 10.000
        totalDue: 50_500_000,
        lastPaymentOn: null,
      });
      expect(byContract.get(p.c2.contract.id)).toMatchObject({
        currency: "USD",
        capitalOverdue: 100_000,
        lateFeeAccrued: 0,
        totalDue: 100_000,
      });
      // O-55: el contrato terminado sigue en mora; 30.000.000 × 10 bp × 10 / 10.000 = 300.000.
      expect(byContract.get(p.c3.contract.id)).toMatchObject({
        capitalOverdue: 30_000_000,
        lateFeeAccrued: 300_000,
        totalDue: 30_300_000,
      });
      // 20.000.000 × 20 bp × 5 dias / 10.000 = 200.000.
      expect(byContract.get(p.c7.contract.id)).toMatchObject({
        daysOverdue: 5,
        capitalOverdue: 20_000_000,
        lateFeeAccrued: 200_000,
        totalDue: 20_200_000,
      });
      // Orden por defecto: el mas atrasado primero (los tres del 10/08 por numero de contrato y despues el del 15/08).
      expect(report.items.map((r) => r.contractNumber)).toEqual(
        [p.c1, p.c2, p.c3, p.c7].map((c) => c.contract.number),
      );
      // Totales por moneda, sin mezclarlas.
      expect(report.totals).toEqual([
        {
          currency: "ARS",
          contracts: 3,
          capitalOverdue: 100_000_000,
          lateFeeAccrued: 1_000_000,
          totalDue: 101_000_000,
        },
        {
          currency: "USD",
          contracts: 1,
          capitalOverdue: 100_000,
          lateFeeAccrued: 0,
          totalDue: 100_000,
        },
      ]);
    });

    it("coincide con el libro (1.4 por contrato) y con la deuda del contrato (FUN-31)", async () => {
      const p = await portfolio();
      const report = await delinquency("ownerA");
      for (const row of report.items) {
        // Lo facturado y vencido de la cuota, segun el libro: Debe de «Inquilino – a cobrar» menos su Haber.
        const { rows } = await h.migrator.query<{ balance: string }>(
          `SELECT COALESCE(sum(CASE e."direction" WHEN 'debit' THEN e."amount" ELSE -e."amount" END), 0)::text AS "balance"
             FROM "LedgerEntry" e
             JOIN "LedgerAccount" a ON a."id" = e."accountId" AND a."code" = '1.4' AND a."contractId" = $1
             JOIN "LedgerTransaction" t ON t."id" = e."transactionId" AND t."sourceType" = 'installment'
             JOIN "Installment" i ON i."id" = t."sourceId" AND i."dueDate" < $2::date`,
          [row.contractId, AS_OF],
        );
        expect(BigInt(rows[0]!.balance), `contrato ${String(row.contractNumber)}`).toBe(
          BigInt(row.capitalOverdue),
        );
      }
      // El contrato cobrado por completo no esta en la lista.
      expect(report.items.some((r) => r.contractId === p.c4.contract.id)).toBe(false);

      // Mismas cuentas que `GET /contracts/:id/debt` (la funcion del cobro): lo vencido de la deuda es el reporte.
      for (const c of [p.c1, p.c3, p.c7]) {
        const debt = ContractDebtDtoSchema.parse(
          (
            await get(
              "ownerA",
              `/api/v1/management/contracts/${c.contract.id}/debt?asOf=${AS_OF}`,
            ).expect(200)
          ).body.data,
        );
        const overdue = debt.installments.filter((i) => i.dueDate < AS_OF);
        const row = report.items.find((r) => r.contractId === c.contract.id)!;
        expect(row.capitalOverdue).toBe(overdue.reduce((sum, i) => sum + i.capitalPending, 0));
        expect(row.lateFeeAccrued).toBe(overdue.reduce((sum, i) => sum + i.lateFeeDue, 0));
        expect(row.totalDue).toBe(overdue.reduce((sum, i) => sum + i.totalDue, 0));
      }
    });

    it("un cobro parcial baja el capital, deja el ultimo cobro y los punitorios siguen corriendo", async () => {
      const c = await contract();
      await pay(c, 20_000_000, "2026-08-15").then((res) => expect(res.status).toBe(201));
      h.clock.set(`${AS_OF}T15:00:00Z`);
      const report = await delinquency("ownerA");
      expect(report.items).toHaveLength(1);
      const row = report.items[0]!;
      expect(row).toMatchObject({ lastPaymentOn: "2026-08-15", daysOverdue: 10 });
      expect(row.capitalOverdue).toBeLessThan(50_000_000);
      expect(row.totalDue).toBe(row.capitalOverdue + row.lateFeeAccrued);
      expect(report.totals[0]).toMatchObject({ contracts: 1, totalDue: row.totalDue });
    });

    it("filtros: moneda, dias minimos, fecha pasada, orden y paginas (los totales son de todo el conjunto)", async () => {
      await portfolio();
      expect((await delinquency("ownerA", "?currency=USD")).items).toHaveLength(1);
      expect((await delinquency("ownerA", "?currency=USD")).totals.map((t) => t.currency)).toEqual([
        "USD",
      ]);
      // minDays mira la cuota mas vieja: 5 dias el contrato del 15/08, 10 los otros tres.
      expect((await delinquency("ownerA", "?minDays=6")).items).toHaveLength(3);
      expect((await delinquency("ownerA", "?minDays=10")).items).toHaveLength(3);
      expect((await delinquency("ownerA", "?minDays=11")).items).toEqual([]);
      expect((await delinquency("ownerA", "?minDays=11")).totals).toEqual([]);
      // minDays=0 equivale a 1: un reporte de lo vencido.
      expect((await delinquency("ownerA", "?minDays=0")).items).toHaveLength(4);
      // A una fecha pasada: el 14/08 solo habia vencido lo del 10/08, con 4 dias de punitorio.
      const past = await delinquency("ownerA", "?asOf=2026-08-14&currency=ARS");
      expect(past.asOf).toBe("2026-08-14");
      expect(past.items.map((r) => [r.daysOverdue, r.lateFeeAccrued])).toEqual([
        [4, 200_000], // 50.000.000 × 10 bp × 4 / 10.000
        [4, 120_000], // 30.000.000 × 10 bp × 4 / 10.000
      ]);
      // Antes del primer vencimiento no hay mora.
      expect((await delinquency("ownerA", "?asOf=2026-08-10")).items).toEqual([]);

      const asc = await delinquency("ownerA", "?order=asc");
      const desc = await delinquency("ownerA", "?order=desc");
      expect(asc.items.map((r) => r.contractId)).toEqual(
        [...desc.items].reverse().map((r) => r.contractId),
      );
      const first = await delinquency("ownerA", "?pageSize=3&page=1");
      const second = await delinquency("ownerA", "?pageSize=3&page=2");
      expect(first).toMatchObject({ total: 4, totalPages: 2, pageSize: 3 });
      expect([...first.items, ...second.items].map((r) => r.contractId)).toEqual(
        desc.items.map((r) => r.contractId),
      );
      expect(second.items).toHaveLength(1);
      // Los totales cubren las dos paginas, no solo la mostrada.
      expect(second.totals).toEqual(desc.totals);
      expect((await delinquency("ownerA", "?page=9")).items).toEqual([]);
    });

    it("sin contratos en mora: pagina vacia y sin totales", async () => {
      const report = await delinquency("ownerA");
      expect(report).toMatchObject({ items: [], total: 0, totalPages: 0, totals: [] });
    });

    it("entradas invalidas responden 422 VALIDATION_ERROR (y una fecha futura tambien)", async () => {
      await portfolio();
      for (const query of [
        "?minDays=-1",
        "?minDays=abc",
        "?minDays=3651",
        "?currency=EUR",
        "?format=xml",
        "?asOf=2026-13-40",
        "?page=0",
        "?pageSize=0",
        "?order=up",
        "?asOf=2026-08-21", // posterior a hoy (20/08)
      ]) {
        const res = await get("ownerA", `${REPORTS}/delinquency${query}`);
        expect(res.status, query).toBe(422);
        expect(res.body.code, query).toBe("VALIDATION_ERROR");
      }
    });
  });

  // =====================================================================================================================
  describe("morosidad · CSV (SEC-32)", () => {
    it("descarga adjunta, con BOM y encabezado fijo, todas las filas sin paginar y los mismos totales que el JSON", async () => {
      await portfolio();
      const res = await get("ownerA", `${REPORTS}/delinquency?format=csv&pageSize=1`).expect(200);
      expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
      expect(res.headers["content-disposition"]).toBe('attachment; filename="morosidad.csv"');
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.text.startsWith("﻿contrato,inmueble,inquilino,moneda,")).toBe(true);
      expect(parseCsv(res.text)[0]).toEqual(DELINQUENCY_CSV_COLUMNS.map((c) => c.header));

      const records = csvRecords(res.text);
      expect(records).toHaveLength(4); // pageSize=1 no aplica al CSV
      const json = await delinquency("ownerA");
      for (const total of json.totals) {
        const rows = records.filter((r) => r.moneda === total.currency);
        const sum = (column: string) =>
          rows.reduce((acc, r) => acc + Math.round(Number(r[column]) * 100), 0);
        expect(rows.length).toBe(total.contracts);
        expect(sum("capital")).toBe(total.capitalOverdue);
        expect(sum("punitorios")).toBe(total.lateFeeAccrued);
        expect(sum("total")).toBe(total.totalDue);
      }
      // Importes decimales con dos decimales y punto, nunca en centavos enteros.
      expect(records[0]).toMatchObject({
        capital: "500000.00",
        punitorios: "5000.00",
        total: "505000.00",
      });
    });

    it("celdas con =, +, -, @, tab y CR quedan neutralizadas en el archivo real; comas, comillas y saltos, entrecomillados", async () => {
      const p = await portfolio();
      const res = await get("ownerA", `${REPORTS}/delinquency?format=csv`).expect(200);
      const records = csvRecords(res.text);
      const rowOf = (c: CollectionsContract) =>
        records.find((r) => r.contrato === String(c.contract.number))!;

      // Con una comilla simple delante: la planilla lo lee como texto.
      expect(rowOf(p.c1).inquilino).toBe(`'${HOSTILE.formula}`);
      expect(rowOf(p.c1).inmueble).toBe(`'${HOSTILE.plus}`);
      expect(rowOf(p.c2).inquilino).toBe(`'${HOSTILE.minus}`);
      expect(rowOf(p.c2).inmueble).toBe(`'${HOSTILE.at}`);
      expect(rowOf(p.c3).inquilino).toBe(`'${HOSTILE.tab}`);
      expect(rowOf(p.c3).inmueble).toBe(`'${HOSTILE.cr}`);
      // Coma, comillas y salto de linea: un solo campo, sin romper las filas.
      expect(rowOf(p.c7).inquilino).toBe(HOSTILE.messy);
      expect(res.text).toContain('"García, Juan ""el Gringo""\nsegunda linea"');
      // Ninguna celda de texto empieza con un caracter de formula (los importes decimales son numeros y no empiezan con ninguno).
      for (const record of records) {
        for (const [column, cell] of Object.entries(record)) {
          expect(FORMULA_START.test(cell), `${column}: ${JSON.stringify(cell)}`).toBe(false);
        }
      }
      // Todas las filas tienen las mismas columnas: ningun nombre rompio la estructura.
      expect(parseCsv(res.text).every((row) => row.length === DELINQUENCY_CSV_COLUMNS.length)).toBe(
        true,
      );
    });

    it("el filtro de moneda tambien vale para el CSV; sin filas, solo el encabezado", async () => {
      await portfolio();
      const usd = csvRecords(
        (await get("ownerA", `${REPORTS}/delinquency?format=csv&currency=USD`).expect(200)).text,
      );
      expect(usd.map((r) => r.moneda)).toEqual(["USD"]);
      const none = await get("ownerA", `${REPORTS}/delinquency?format=csv&minDays=500`).expect(200);
      expect(parseCsv(none.text)).toHaveLength(1);
    });
  });

  // =====================================================================================================================
  describe("contratos vigentes", () => {
    it("solo los activos (no el terminado), con titulares y porcentaje, y totales por moneda que salen de las filas", async () => {
      const p = await portfolio();
      const report = await active("ownerA");
      expect(report.asOf).toBe(AS_OF);
      expect(report.rows.map((r) => r.contractNumber)).toEqual(
        [p.c1, p.c2, p.c4, p.c5, p.c7].map((c) => c.contract.number),
      );
      const c5 = report.rows.find((r) => r.contractId === p.c5.contract.id)!;
      expect(c5.owners.map((o) => o.shareBp)).toEqual([6000, 4000]);
      expect(c5.owners.map((o) => o.person.id).sort()).toEqual([...p.c5.contract.ownerIds].sort());
      expect(c5).toMatchObject({
        startDate: "2026-08-01",
        endDate: "2028-07-31",
        currentRentAmount: 50_000_000,
        indexType: "none",
        adminFeeBp: 600,
      });
      expect(report.totals).toEqual([
        { currency: "ARS", contracts: 4, currentRentTotal: 50_000_000 * 3 + 20_000_000 },
        { currency: "USD", contracts: 1, currentRentTotal: 100_000 },
      ]);
      const ars = await active("ownerA", "?currency=ARS");
      expect(ars).toMatchObject({ currency: "ARS" });
      expect(ars.rows.every((r) => r.currency === "ARS")).toBe(true);
      expect(ars.totals).toHaveLength(1);
    });

    it("CSV: encabezado fijo, propietarios con su porcentaje, importes decimales y celdas neutralizadas", async () => {
      const p = await portfolio();
      const res = await get("ownerA", `${REPORTS}/active-contracts?format=csv`).expect(200);
      expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
      expect(res.headers["content-disposition"]).toBe(
        'attachment; filename="contratos-vigentes.csv"',
      );
      expect(parseCsv(res.text)[0]).toEqual(ACTIVE_CONTRACTS_CSV_COLUMNS.map((c) => c.header));
      const records = csvRecords(res.text);
      expect(records).toHaveLength(5);
      const c5 = records.find((r) => r.contrato === String(p.c5.contract.number))!;
      expect((c5.propietarios ?? "").split(" / ")).toHaveLength(2);
      expect(c5.propietarios ?? "").toMatch(/\(60 %\) \/ .* \(40 %\)$/);
      expect(c5).toMatchObject({
        alquiler_vigente: "500000.00",
        honorarios_pct: "6",
        indice: "none",
      });
      expect(records.find((r) => r.contrato === String(p.c1.contract.number))!.inquilino).toBe(
        `'${HOSTILE.formula}`,
      );
      for (const record of records) {
        for (const [column, cell] of Object.entries(record)) {
          expect(FORMULA_START.test(cell), `${column}: ${JSON.stringify(cell)}`).toBe(false);
        }
      }
      const usd = csvRecords(
        (await get("ownerA", `${REPORTS}/active-contracts?format=csv&currency=USD`).expect(200))
          .text,
      );
      expect(usd.map((r) => r.moneda)).toEqual(["USD"]);
    });

    it("sin contratos vigentes: filas y totales vacios", async () => {
      expect(await active("ownerA")).toMatchObject({ rows: [], totals: [] });
    });

    it("entradas invalidas responden 422", async () => {
      for (const query of ["?currency=EUR", "?format=pdf"]) {
        const res = await get("ownerA", `${REPORTS}/active-contracts${query}`);
        expect(res.status, query).toBe(422);
        expect(res.body.code).toBe("VALIDATION_ERROR");
      }
    });
  });

  // =====================================================================================================================
  describe("roles y aislamiento entre tenants", () => {
    it("owner y admin ven los reportes; el agente recibe 403 aunque pueda cobrar (O-53); sin sesion, 401", async () => {
      await portfolio();
      await setAgentsCanCollect(h, "a", true);
      const urls = [
        `${REPORTS}/delinquency`,
        `${REPORTS}/delinquency?format=csv`,
        `${REPORTS}/active-contracts`,
        `${REPORTS}/active-contracts?format=csv`,
      ];
      for (const url of urls) {
        await get("ownerA", url).expect(200);
        await get("adminA", url).expect(200);
        const denied = await get("agentA", url);
        expect(denied.status, url).toBe(403);
        expect(denied.body.code).toBe("FORBIDDEN");
        expect(denied.text).not.toContain("Inquilino");
        await request(app).get(url).expect(401);
      }
    });

    it("el reporte de A no lleva nada de B (ni en JSON ni en CSV) y B ve solo lo suyo; B no cambia", async () => {
      const p = await portfolio();
      const beforeB = await snapshotTenant(h.migrator, h.seed.b.id);
      const urls = [
        `${REPORTS}/delinquency`,
        `${REPORTS}/delinquency?format=csv`,
        `${REPORTS}/active-contracts`,
        `${REPORTS}/active-contracts?format=csv`,
      ];
      for (const url of urls) {
        const res = await get("ownerA", url).expect(200);
        for (const marker of [
          "Inquilino Secreto de B",
          "Calle Secreta de B 999",
          p.b.contract.id,
          h.seed.b.id,
        ]) {
          expect(res.text, `${url}: ${marker}`).not.toContain(marker);
        }
      }
      // El tenant en la URL o en cabeceras se ignora: manda la sesion.
      const spoof = await get("ownerA", `${REPORTS}/delinquency?tenantId=${h.seed.b.id}`)
        .set("x-tenant-id", h.seed.b.id)
        .expect(200);
      expect(spoof.text).not.toContain("Inquilino Secreto de B");

      // Lo que A pidio no cambio nada de B (antes de que B pida el suyo, que si deja su propio AuditLog).
      expect(diffSnapshots(beforeB, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
      const own = await delinquency("ownerB");
      expect(own.items.map((r) => r.lessee.name)).toEqual(["Inquilino Secreto de B"]);
      expect(own.items[0]!.property.address).toBe("Calle Secreta de B 999");
      const ownText = (await get("ownerB", `${REPORTS}/delinquency?format=csv`).expect(200)).text;
      expect(ownText).not.toContain("Inquilino Al Dia");
      expect(ownText).not.toContain("clic");
      expect((await active("ownerB")).rows).toHaveLength(1);
    });

    it("sin la feature `management` responde 403 FEATURE_NOT_AVAILABLE", async () => {
      await h.migrator.query(
        `DELETE FROM "TenantFeature" WHERE "tenantId" = $1 AND "featureKey" = 'management'`,
        [h.seed.a.id],
      );
      const res = await get("ownerA", `${REPORTS}/delinquency`);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("FEATURE_NOT_AVAILABLE");
    });
  });

  // =====================================================================================================================
  describe("tope de 5 por hora y AuditLog de los CSV (SEC-32)", () => {
    const csvUrls = [
      `${REPORTS}/delinquency?format=csv`,
      `${REPORTS}/active-contracts?format=csv`,
    ] as const;
    const audits = async (tenant: "a" | "b" = "a") =>
      (
        await h.migrator.query<{
          action: string;
          userId: string;
          entityId: string;
          after: unknown;
        }>(
          `SELECT "action","userId","entityId","after" FROM "AuditLog"
            WHERE "tenantId" = $1 AND "action" IN ('management.delinquency.exported','management.active_contracts.exported')
            ORDER BY "createdAt"`,
          [h.seed[tenant].id],
        )
      ).rows;

    it("cada CSV deja un AuditLog con solo los filtros y la cantidad de filas, sin nombres ni montos", async () => {
      await portfolio();
      await get("ownerA", `${REPORTS}/delinquency?format=csv&currency=ARS&minDays=3`).expect(200);
      await get("adminA", `${REPORTS}/active-contracts?format=csv`).expect(200);
      const rows = await audits();
      expect(rows.map((r) => r.action)).toEqual([
        "management.delinquency.exported",
        "management.active_contracts.exported",
      ]);
      expect(rows[0]).toMatchObject({
        entityId: h.seed.a.id,
        after: { asOf: AS_OF, minDays: 3, currency: "ARS", rows: 3 },
      });
      expect(rows[1]!.after).toEqual({ currency: null, rows: 5 });
      const text = JSON.stringify(rows);
      for (const secret of [...Object.values(HOSTILE), "Inquilino", "Calle", "50000000"]) {
        expect(text).not.toContain(secret);
      }
      expect(await audits("b")).toEqual([]);
    });

    it("el JSON no tiene tope ni AuditLog", async () => {
      await portfolio();
      for (let i = 0; i < 7; i += 1) {
        await get("ownerA", `${REPORTS}/delinquency`).expect(200);
        await get("ownerA", `${REPORTS}/active-contracts`).expect(200);
      }
      expect(await audits()).toEqual([]);
    });

    it("el sexto CSV del tenant en una hora responde 429 RATE_LIMITED; el cupo es uno solo para morosidad, vigentes y libro; B tiene el suyo", async () => {
      await portfolio();
      await get("ownerA", csvUrls[0]).expect(200);
      await get("adminA", csvUrls[0]).expect(200);
      await get("ownerA", csvUrls[1]).expect(200);
      await get("ownerA", `${REPORTS}/ledger.csv?from=2026-08-01&to=2026-08-31`).expect(200);
      await get("ownerA", csvUrls[1]).expect(200);
      for (const url of [...csvUrls, `${REPORTS}/ledger.csv?from=2026-08-01&to=2026-08-31`]) {
        const blocked = await get("ownerA", url);
        expect(blocked.status, url).toBe(429);
        expect(blocked.body.code).toBe("RATE_LIMITED");
        expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
        expect(blocked.text).not.toContain("contrato,");
      }
      // El JSON sigue andando y los bloqueados no dejaron AuditLog.
      await get("ownerA", `${REPORTS}/delinquency`).expect(200);
      expect(await audits()).toHaveLength(4);
      await get("ownerB", csvUrls[0]).expect(200);
      expect(await audits("b")).toHaveLength(1);
    });

    it("una consulta invalida o un rol sin permiso no gastan cupo ni dejan AuditLog", async () => {
      for (let i = 0; i < 7; i += 1) {
        await get("ownerA", `${REPORTS}/delinquency?format=csv&minDays=-1`).expect(422);
        await get("agentA", csvUrls[1]).expect(403);
      }
      for (let i = 0; i < 5; i += 1) await get("ownerA", csvUrls[1]).expect(200);
      expect(await audits()).toHaveLength(5);
    });
  });
});
