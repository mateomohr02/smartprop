import { describe, expect, it } from "vitest";
import { cleanJob, jobWithErrors } from "@/test/management-imports";
import { checkImportFile } from "./file-check";
import { importHref, templateHref } from "./paths";
import { isInProgress, sheetsWithErrors, sheetsWithRows, totals } from "./summary";

describe("resumen de la importacion", () => {
  it("solo cuenta las hojas con filas y las que tienen errores, en el orden de la plantilla", () => {
    const job = jobWithErrors();
    expect(sheetsWithRows(job).map((r) => r.sheet)).toEqual(["people", "properties", "contracts"]);
    expect(sheetsWithErrors(job).map((r) => r.sheet)).toEqual(["people", "contracts"]);
    expect(totals(job)).toMatchObject({ total: 22, valid: 19, error: 3 });
    expect(sheetsWithErrors(cleanJob())).toEqual([]);
  });

  it("confirmed y running siguen en manos del worker; el resto ya termino", () => {
    expect(isInProgress(cleanJob({ status: "confirmed" }))).toBe(true);
    expect(isInProgress(cleanJob({ status: "running" }))).toBe(true);
    for (const status of ["validated", "completed", "failed", "cancelled", "expired"] as const) {
      expect(isInProgress(cleanJob({ status }))).toBe(false);
    }
  });
});

describe("archivo de importacion", () => {
  it("avisa vacio, de mas de 5 MB y binario ajeno; deja pasar xlsx y texto", async () => {
    expect(await checkImportFile(new File([], "a.csv"))).toBe("empty");
    const big = new File(["a"], "big.csv");
    Object.defineProperty(big, "size", { value: 5 * 1024 * 1024 + 1 });
    expect(await checkImportFile(big)).toBe("too_large");
    expect(
      await checkImportFile(new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0])], "a.pdf")),
    ).toBe("format");
    expect(
      await checkImportFile(new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], "a.xlsx")),
    ).toBeNull();
    expect(await checkImportFile(new File(["#hoja,personas\n"], "a.csv"))).toBeNull();
  });
});

describe("rutas de la importacion", () => {
  it("la descarga lleva el basePath y el formato; la pantalla, la importacion o el aviso", () => {
    expect(templateHref("csv")).toBe("/smartprop/panel/gestion/importar/plantilla?formato=csv");
    expect(importHref()).toBe("/panel/gestion/importar");
    expect(importHref("abc")).toBe("/panel/gestion/importar?importacion=abc");
    expect(importHref(undefined, "red")).toBe("/panel/gestion/importar?aviso=red");
  });
});
