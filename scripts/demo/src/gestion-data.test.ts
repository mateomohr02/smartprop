import { readFileSync } from "node:fs";
import { IMPORT_SHEETS, IMPORT_TEMPLATE, isValidCuit } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import { DEMO_DOCS, buildCsv, fakeCuit, liveSheets, mainSheets, monthOf } from "./gestion-data.js";

/** Pruebas de los datos de la demo de gestion (`pnpm demo:gestion`): la planilla sigue la plantilla vigente y no inventa nada. */
describe("demo de gestion · datos", () => {
  it("fakeCuit arma CUIT validos", () => {
    expect(isValidCuit(fakeCuit("30", "70451236"))).toBe(true);
    expect(isValidCuit(fakeCuit("33", "12345678"))).toBe(true);
  });

  it("monthOf mueve meses sin salirse de la fecha", () => {
    expect(monthOf("2026-11-29", -2)).toBe("2026-09");
    expect(monthOf("2026-01-31", -1)).toBe("2025-12");
    expect(monthOf("2026-12-05", 1)).toBe("2027-01");
  });

  it("la planilla principal trae las siete hojas con las columnas de la plantilla", () => {
    const { rows, info } = mainSheets("2026-11-29");
    expect(Object.keys(rows).sort()).toEqual([...IMPORT_SHEETS].sort());
    expect(info.prevMonth).toBe("2026-10");
    expect(info.prev2Month).toBe("2026-09");
    for (const sheet of IMPORT_SHEETS) {
      const known = new Set(IMPORT_TEMPLATE[sheet].columns.map((c) => c.key));
      for (const row of rows[sheet] ?? []) {
        for (const key of Object.keys(row)) expect(known.has(key), `${sheet}.${key}`).toBe(true);
      }
    }
    const csv = buildCsv(rows);
    for (const sheet of IMPORT_SHEETS)
      expect(csv).toContain(`#hoja,${IMPORT_TEMPLATE[sheet].title}`);
    // Un decimal con coma debe ir entre comillas para no partir la fila.
    expect(csv).toContain('"0,1"');
  });

  it("los propietarios de cada inmueble suman 100", () => {
    for (const row of mainSheets("2026-11-29").rows.properties ?? []) {
      const sum = [1, 2, 3, 4].reduce(
        (total, n) => total + Number(row[`owner${String(n)}ShareBp`] || 0),
        0,
      );
      expect(sum, row["ref"]).toBe(100);
    }
  });

  it("la planilla en vivo no choca con la principal salvo en la fila repetida a proposito", () => {
    const main = new Set(
      (mainSheets("2026-11-29").rows.people ?? []).map((r) => r["documentNumber"]),
    );
    const repeated = (liveSheets("2026-11-29").people ?? []).filter((r) =>
      main.has(r["documentNumber"] ?? ""),
    );
    expect(repeated.map((r) => r["documentNumber"])).toEqual([DEMO_DOCS.ricardo]);
  });

  it("las credenciales de la demo estan completas y son de prueba", () => {
    const file = new URL("../gestion/credenciales.json", import.meta.url);
    const creds = JSON.parse(readFileSync(file, "utf8")) as {
      password: string;
      usuarios: Record<string, string>;
      superadmin: { email: string; totpSecret: string };
    };
    expect(creds.password.length).toBeGreaterThanOrEqual(12);
    expect(Object.keys(creds.usuarios).sort()).toEqual(["admin", "dueno", "vendedor"]);
    for (const email of [...Object.values(creds.usuarios), creds.superadmin.email]) {
      expect(email).toMatch(/@[a-z.-]*example\.com$/);
    }
    expect(creds.superadmin.totpSecret).toMatch(/^[A-Z2-7]{32}$/);
  });
});
