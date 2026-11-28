import { LedgerExportAuditSchema, type LedgerCsvQuery } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import type {
  LedgerCursor,
  LedgerExportPage,
  LedgerExportRow,
  ReportsRepository,
} from "../../db/repositories/management/reports.repository.js";
import { FakeClock } from "../../shared/clock/index.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import { MANAGEMENT_AUDIT_ACTIONS } from "../management/management.audit.js";
import {
  createManagementReportsService,
  type LedgerCsvSink,
} from "./management-reports.service.js";

/**
 * Libro diario en CSV, a nivel del servicio (GM5-06, FUN-31, SEC-32): lee por tandas y escribe cada una antes de pedir la
 * siguiente (no carga el rango entero), deja el `AuditLog` antes de cerrar la respuesta con el rango y la cantidad de filas, y
 * corta si el cliente se fue. El repositorio y la salida son falsos; la integracion con Postgres esta en `test/integration`.
 */

const TENANT = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const QUERY: LedgerCsvQuery = { from: "2026-09-01", to: "2026-09-30" };
const ctx = { kind: "tenant", tenantId: TENANT } as unknown as TenancyContext;

function row(n: number, over: Partial<LedgerExportRow> = {}): LedgerExportRow {
  return {
    occurredOn: "2026-09-15",
    transactionId: `00000000-0000-4000-8000-${String(Math.ceil(n / 2)).padStart(12, "0")}`,
    lineNo: n % 2 === 1 ? 1 : 2,
    kind: "lease_payment",
    sourceType: "lease_payment",
    sourceId: "33333333-3333-4333-8333-333333333333",
    accountCode: n % 2 === 1 ? "1.1" : "4.1",
    subAccount: n % 2 === 1 ? "Caja principal" : null,
    currency: "ARS",
    direction: n % 2 === 1 ? "debit" : "credit",
    amount: "12345",
    reversesTransactionId: null,
    reasonCode: null,
    ...over,
  };
}

/** Repositorio falso del libro: reparte `total` filas en tandas segun el limite y deja un registro de cada pedido. */
function fakeRepository(total: number, log: string[], rows?: LedgerExportRow[]) {
  const all = rows ?? Array.from({ length: total }, (_, i) => row(i + 1));
  const repository = {
    findTimezone: () => Promise.resolve("America/Argentina/Cordoba"),
    listLedgerRows: (
      _ctx: TenancyContext,
      _range: { from: string; to: string },
      after: LedgerCursor | null,
      limit: number,
    ): Promise<LedgerExportPage> => {
      const start = after === null ? 0 : after.lineNo;
      const page = all.slice(start, start + limit);
      log.push(`fetch:${String(start)}`);
      const last = page[page.length - 1];
      return Promise.resolve({
        rows: page,
        next: last
          ? {
              occurredOn: last.occurredOn,
              createdAt: "2026-09-15 10:00:00+00",
              transactionId: last.transactionId,
              lineNo: start + page.length,
            }
          : null,
      });
    },
  };
  return repository as unknown as ReportsRepository;
}

function fakeSink(log: string[], options: { closeAfterWrites?: number } = {}) {
  const chunks: string[] = [];
  let writes = 0;
  const sink: LedgerCsvSink = {
    begin: (fileName) => {
      log.push(`begin:${fileName}`);
    },
    write: (chunk) => {
      writes += 1;
      chunks.push(chunk);
      log.push(`write:${String(chunk.split("\r\n").length - 1)}`);
      return Promise.resolve();
    },
    isClosed: () => options.closeAfterWrites !== undefined && writes >= options.closeAfterWrites,
    end: () => {
      log.push("end");
    },
  };
  return { sink, text: () => chunks.join(""), chunks };
}

function setup(total: number, batch: number, options: { rows?: LedgerExportRow[] } = {}) {
  const log: string[] = [];
  const audits: Parameters<
    NonNullable<Parameters<typeof createManagementReportsService>[0]["audit"]>
  >[0][] = [];
  const service = createManagementReportsService({
    repository: fakeRepository(total, log, options.rows),
    clock: new FakeClock("2026-10-01T12:00:00Z"),
    ledgerBatchSize: batch,
    audit: (input) => {
      log.push("audit");
      audits.push(input);
      return Promise.resolve();
    },
  });
  return { service, log, audits };
}

describe("management-reports · libro diario en streaming (GM5-06)", () => {
  it("lee y escribe tanda por tanda: nunca pide la siguiente sin haber escrito la anterior", async () => {
    const { service, log } = setup(10, 4);
    const out = fakeSink(log);
    const result = await service.exportLedger(ctx, { userId: USER }, QUERY, out.sink);

    expect(result.rows).toBe(10);
    // 3 tandas (4 + 4 + 2): cada lectura va seguida de su escritura, el audit esta antes de la ULTIMA escritura y `end` es lo ultimo.
    expect(log).toEqual([
      "fetch:0",
      "begin:libro-diario-2026-09-01_2026-09-30.csv",
      "write:1", // BOM + encabezado
      "write:4",
      "fetch:4",
      "write:4",
      "fetch:8",
      "audit",
      "write:2",
      "end",
    ]);
  });

  it("un CSV con encabezado y una fila por movimiento, con importes decimales y BOM", async () => {
    const { service, log } = setup(2, 100);
    const out = fakeSink(log);
    await service.exportLedger(ctx, { userId: USER }, QUERY, out.sink);

    const text = out.text();
    expect(text.startsWith("﻿fecha,asiento,linea,tipo,origen,origen_id,cuenta,")).toBe(true);
    const lines = text.slice(1).split("\r\n");
    expect(lines).toHaveLength(4); // encabezado + 2 filas + cierre vacio
    expect(lines[1]).toContain("1.1,Caja – efectivo · Caja principal,ARS,123.45,,,");
    expect(lines[2]).toContain("4.1,Honorarios de administración,ARS,,123.45,,");
  });

  it("el AuditLog lleva SOLO el rango y la cantidad de filas, y queda antes de cerrar la respuesta", async () => {
    const { service, log, audits } = setup(9, 4);
    const out = fakeSink(log);
    await service.exportLedger(ctx, { userId: USER }, QUERY, out.sink);

    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: MANAGEMENT_AUDIT_ACTIONS.ledgerExported,
      userId: USER,
      entity: "Tenant",
      entityId: TENANT,
    });
    expect(LedgerExportAuditSchema.parse(audits[0]!.after)).toEqual({
      from: "2026-09-01",
      to: "2026-09-30",
      rows: 9,
    });
    expect(log.indexOf("audit")).toBeLessThan(log.indexOf("end"));
  });

  it("un rango sin movimientos devuelve solo el encabezado y audita 0 filas", async () => {
    const { service, log, audits } = setup(0, 4);
    const out = fakeSink(log);
    const result = await service.exportLedger(ctx, { userId: USER }, QUERY, out.sink);
    expect(result.rows).toBe(0);
    expect(out.text().slice(1).split("\r\n")).toHaveLength(2);
    expect(audits[0]!.after).toEqual({ from: "2026-09-01", to: "2026-09-30", rows: 0 });
  });

  it("una cantidad de filas multiplo exacto de la tanda termina con una tanda vacia y audita el total", async () => {
    const { service, log, audits } = setup(8, 4);
    const out = fakeSink(log);
    const result = await service.exportLedger(ctx, { userId: USER }, QUERY, out.sink);
    expect(result.rows).toBe(8);
    expect(audits[0]!.after).toEqual({ from: "2026-09-01", to: "2026-09-30", rows: 8 });
    expect(log.filter((entry) => entry.startsWith("fetch"))).toEqual([
      "fetch:0",
      "fetch:4",
      "fetch:8",
    ]);
  });

  it("si el AuditLog falla en una exportacion de una sola tanda, no se envia ni un byte", async () => {
    const log: string[] = [];
    const service = createManagementReportsService({
      repository: fakeRepository(3, log),
      clock: new FakeClock("2026-10-01T12:00:00Z"),
      ledgerBatchSize: 10,
      audit: () => Promise.reject(new Error("audit caido")),
    });
    const out = fakeSink(log);
    await expect(service.exportLedger(ctx, { userId: USER }, QUERY, out.sink)).rejects.toThrow(
      "audit caido",
    );
    expect(log).not.toContain("begin:libro-diario-2026-09-01_2026-09-30.csv");
    expect(out.chunks).toEqual([]);
  });

  it("si el cliente corta la conexion deja de leer, no audita y no cierra", async () => {
    const { service, log, audits } = setup(40, 4);
    const out = fakeSink(log, { closeAfterWrites: 2 });
    const result = await service.exportLedger(ctx, { userId: USER }, QUERY, out.sink);
    // Encabezado + una tanda: despues de la segunda escritura el cliente ya no esta.
    expect(log.filter((entry) => entry.startsWith("fetch")).length).toBeLessThanOrEqual(2);
    expect(audits).toEqual([]);
    expect(log).not.toContain("end");
    expect(result.rows).toBeLessThan(40);
  });

  it("la memoria no crece con el rango: ninguna escritura supera una tanda", async () => {
    const { service, log } = setup(5000, 500);
    const out = fakeSink(log);
    await service.exportLedger(ctx, { userId: USER }, QUERY, out.sink);
    const biggest = Math.max(...out.chunks.map((chunk) => chunk.split("\r\n").length - 1));
    expect(biggest).toBeLessThanOrEqual(500);
    // 5000 filas = 10 tandas llenas + la vacia; el servicio nunca tuvo mas de una tanda a la vez.
    expect(log.filter((entry) => entry.startsWith("fetch"))).toHaveLength(11);
  });

  it("el texto de la cuenta lleva el nombre del plan y la sub-cuenta; los nombres hostiles quedan entrecomillados", async () => {
    const hostile = row(1, {
      accountCode: "2.1",
      subAccount: 'Pérez, "Juan"\n=cmd|calc',
    });
    const { service, log } = setup(0, 10, { rows: [hostile] });
    const out = fakeSink(log);
    await service.exportLedger(ctx, { userId: USER }, QUERY, out.sink);
    expect(out.text()).toContain(',2.1,"Propietario – a pagar · Pérez, ""Juan""\n=cmd|calc",');
  });
});
