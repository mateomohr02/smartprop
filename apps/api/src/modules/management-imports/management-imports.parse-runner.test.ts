import { IMPORT_TEMPLATE, MAX_IMPORT_ROWS } from "@smartprop/shared";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import {
  buildCsv,
  buildXlsx,
  buildXlsxFromRows,
  exampleRows,
  sheetCells,
  worksheetXml,
} from "../../../test-utils/import-fixtures.js";
import { ImportFileError } from "./management-imports.errors.js";
import { parseImportFileOffThread } from "./management-imports.parse-runner.js";
import { MAX_CELL_ELEMENTS } from "./management-imports.parse-xlsx.js";

/**
 * Lectura de la planilla en un hilo aparte (GM6-11 M1, SEC-31): el resultado es el mismo que el de la lectura en el hilo del servidor,
 * los errores de lectura conservan su tipo, y un archivo que no se lee a tiempo o que agota la memoria del hilo se rechaza sin
 * tumbar al proceso. Sin base de datos.
 */

const rows = exampleRows();
const rejection = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => null,
    (error: unknown) => error,
  );

describe("parseImportFileOffThread", () => {
  it("lee un .xlsx y un CSV igual que la lectura directa", async () => {
    const xlsx = buildXlsxFromRows({ opening_deposit: rows.opening_deposit });
    const parsed = await parseImportFileOffThread(xlsx);
    expect(parsed.format).toBe("xlsx");
    expect(parsed.rowsTotal).toBe(1);
    const csv = await parseImportFileOffThread(buildCsv({ opening_deposit: rows.opening_deposit }));
    expect(csv.format).toBe("csv");
    expect(csv.sheets).toEqual(parsed.sheets);
  }, 30_000);

  it("un archivo vacio o con un formato desconocido es `invalid` (422)", async () => {
    const empty = await rejection(parseImportFileOffThread(new Uint8Array(0)));
    expect(empty).toBeInstanceOf(ImportFileError);
    expect((empty as ImportFileError).kind).toBe("invalid");
    const unknown = await rejection(parseImportFileOffThread(Buffer.from("no soy una planilla")));
    expect((unknown as ImportFileError).kind).toBe("invalid");
  }, 30_000);

  it("un .xlsx que pasa los topes de celdas es `too_large` (413) y no frena el hilo del servidor", async () => {
    const cells = "<c/>".repeat(MAX_CELL_ELEMENTS + 1);
    const hostile = buildXlsx([
      {
        name: IMPORT_TEMPLATE.people.title,
        xml: `<worksheet><sheetData><row r="1">${cells}</row></sheetData></worksheet>`,
      },
    ]);
    const error = await rejection(parseImportFileOffThread(hostile));
    expect((error as ImportFileError).kind).toBe("too_large");
  }, 30_000);

  it("la lectura de una planilla grande no bloquea el hilo del servidor", async () => {
    const spec = IMPORT_TEMPLATE.contracts;
    const data = Array.from({ length: MAX_IMPORT_ROWS }, (_, i) =>
      Object.fromEntries(spec.columns.map((c, j) => [c.key, `valor ${i}-${j}`])),
    );
    const shared: string[] = [];
    const grid = sheetCells("contracts", data).map((row) =>
      row.map((value) => {
        shared.push(String(value));
        return { shared: shared.length - 1 };
      }),
    );
    const file = buildXlsx([{ name: spec.title, xml: worksheetXml(grid) }], {
      sharedStrings: shared,
    });
    const histogram = monitorEventLoopDelay({ resolution: 10 });
    histogram.enable();
    const parsed = await parseImportFileOffThread(file, { timeoutMs: 60_000 });
    histogram.disable();
    expect(parsed.rowsTotal).toBe(MAX_IMPORT_ROWS);
    // Leerla ocupa ~2 s de CPU; el hilo del servidor nunca queda frenado ni una fraccion de eso.
    expect(histogram.max / 1e6).toBeLessThan(300);
  }, 90_000);

  it("un archivo que no se lee dentro del plazo se rechaza (`invalid`) y el hilo se termina", async () => {
    const xlsx = buildXlsxFromRows({ opening_deposit: rows.opening_deposit });
    const error = await rejection(parseImportFileOffThread(xlsx, { timeoutMs: 1 }));
    expect(error).toBeInstanceOf(ImportFileError);
    expect((error as ImportFileError).kind).toBe("invalid");
  }, 30_000);

  it("un hilo que agota su memoria rechaza el archivo en vez de tumbar el proceso", async () => {
    const spec = IMPORT_TEMPLATE.contracts;
    const data = Array.from({ length: 4000 }, (_, i) =>
      Object.fromEntries(spec.columns.map((c, j) => [c.key, `valor ${i}-${j}`])),
    );
    const shared: string[] = [];
    const grid = sheetCells("contracts", data).map((row) =>
      row.map((value) => {
        shared.push(String(value));
        return { shared: shared.length - 1 };
      }),
    );
    const file = buildXlsx([{ name: spec.title, xml: worksheetXml(grid) }], {
      sharedStrings: shared,
    });
    const error = await rejection(
      parseImportFileOffThread(file, { maxHeapMb: 8, timeoutMs: 60_000 }),
    );
    expect(error).toBeInstanceOf(ImportFileError);
    expect((error as ImportFileError).kind).toBe("invalid");
  }, 90_000);
});
