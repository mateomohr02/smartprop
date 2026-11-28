import type { AdminIndexValueDto, IndexSeries } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import { buildIndexRows, expectedDeadline, expectedDates } from "./gaps";
import { formatLocalDay, formatLocalMonth, localDayOf } from "./dates";

const value = (series: IndexSeries, valueDate: string): AdminIndexValueDto => ({
  series,
  valueDate,
  valueE6: 1_000_000,
  source: "provider",
  updatedAt: "2026-11-20T12:00:00.000Z",
  loadedBy: null,
});

describe("plazos de O-35", () => {
  it("el IPC del mes M se espera hasta el dia 20 del mes M+1", () => {
    expect(expectedDeadline("ipc", "2026-10-01")).toBe("2026-11-20");
    expect(expectedDeadline("ipc", "2026-12-01")).toBe("2027-01-20");
  });

  it("el ICL del dia D se espera hasta D+3", () => {
    expect(expectedDeadline("icl", "2026-11-24")).toBe("2026-11-27");
    expect(expectedDeadline("icl", "2026-12-30")).toBe("2027-01-02");
  });

  it("las fechas esperadas del IPC son los dias 1 y las del ICL, todos los dias", () => {
    expect(expectedDates("ipc", "2026-09-15", "2026-12-02")).toEqual([
      "2026-10-01",
      "2026-11-01",
      "2026-12-01",
    ]);
    expect(expectedDates("icl", "2026-11-28", "2026-12-01")).toEqual([
      "2026-11-28",
      "2026-11-29",
      "2026-11-30",
      "2026-12-01",
    ]);
  });
});

describe("buildIndexRows · faltantes", () => {
  it("IPC: el mes sin valor es faltante vencido pasado el dia 20 y esperado antes", () => {
    const base = {
      series: "ipc" as const,
      from: "2026-08-01",
      values: [value("ipc", "2026-08-01")],
    };
    const late = buildIndexRows({ ...base, today: "2026-11-21" });
    // Septiembre vencio el 20/10; octubre vencio el 20/11; noviembre se espera hasta el 20/12.
    expect(late.overdue).toBe(2);
    expect(late.awaiting).toBe(1);
    const onTime = buildIndexRows({ ...base, today: "2026-11-20" });
    expect(onTime.overdue).toBe(1);
    expect(onTime.awaiting).toBe(2);
  });

  it("ICL: un dia sin valor vence pasados 3 dias", () => {
    const values = [value("icl", "2026-11-20"), value("icl", "2026-11-23")];
    const result = buildIndexRows({
      series: "icl",
      values,
      from: "2026-11-20",
      today: "2026-11-25",
    });
    // Faltan 21, 22, 24 y 25. El 21 vencio el 24; el 22 vence el 25 (hoy: todavia en plazo).
    const gaps = result.rows.flatMap((row) =>
      row.kind === "gap" ? [[row.from, row.to, row.state]] : [],
    );
    expect(gaps).toEqual([
      ["2026-11-24", "2026-11-25", "awaiting"],
      ["2026-11-22", "2026-11-22", "awaiting"],
      ["2026-11-21", "2026-11-21", "overdue"],
    ]);
  });

  it("agrupa dias consecutivos en un solo tramo y separa los que cambian de estado", () => {
    const result = buildIndexRows({
      series: "icl",
      values: [value("icl", "2026-11-01")],
      from: "2026-11-01",
      today: "2026-11-20",
    });
    const gaps = result.rows.filter((row) => row.kind === "gap");
    expect(gaps).toHaveLength(2);
    expect(gaps[0]).toMatchObject({
      from: "2026-11-17",
      to: "2026-11-20",
      state: "awaiting",
      count: 4,
    });
    expect(gaps[1]).toMatchObject({
      from: "2026-11-02",
      to: "2026-11-16",
      state: "overdue",
      count: 15,
    });
    expect(result.overdue).toBe(15);
    expect(result.awaiting).toBe(4);
  });

  it("ordena del mas reciente al mas viejo mezclando valores y faltantes", () => {
    const result = buildIndexRows({
      series: "ipc",
      values: [value("ipc", "2026-09-01"), value("ipc", "2026-07-01")],
      from: "2026-07-01",
      today: "2026-10-05",
    });
    expect(result.rows.map((row) => (row.kind === "value" ? row.date : `gap:${row.to}`))).toEqual([
      "gap:2026-10-01",
      "2026-09-01",
      "gap:2026-08-01",
      "2026-07-01",
    ]);
  });

  it("no espera nada en el futuro ni sin faltantes", () => {
    const none = buildIndexRows({
      series: "ipc",
      values: [value("ipc", "2026-11-01")],
      from: "2026-11-01",
      today: "2026-11-27",
    });
    expect(none.overdue + none.awaiting).toBe(0);
    const future = buildIndexRows({
      series: "icl",
      values: [],
      from: "2027-01-01",
      today: "2026-11-27",
    });
    expect(future.rows).toEqual([]);
  });

  it("con la lista cortada por el tope de la API no juzga lo anterior al valor mas viejo", () => {
    const result = buildIndexRows({
      series: "ipc",
      values: [value("ipc", "2026-10-01")],
      from: "2020-01-01",
      today: "2026-11-27",
      truncated: true,
    });
    expect(result.rows.filter((row) => row.kind === "gap").map((g) => g.key)).toEqual([
      "gap-2026-11-01",
    ]);
  });

  it("respeta el limite superior del rango", () => {
    const result = buildIndexRows({
      series: "icl",
      values: [],
      from: "2026-11-01",
      to: "2026-11-03",
      today: "2026-11-27",
    });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      from: "2026-11-01",
      to: "2026-11-03",
      state: "overdue",
    });
  });
});

describe("fechas", () => {
  it("formatea dias sin pasar por la zona horaria", () => {
    expect(formatLocalDay("2026-11-24")).toBe("24/11/2026");
    expect(formatLocalMonth("2026-11-01")).toBe("noviembre de 2026");
  });

  it("calcula hoy en Buenos Aires", () => {
    // 02:00 UTC del 27/11 todavia es 26/11 en Argentina (UTC-3).
    expect(localDayOf(Date.parse("2026-11-27T02:00:00Z"))).toBe("2026-11-26");
    expect(localDayOf(Date.parse("2026-11-27T03:00:00Z"))).toBe("2026-11-27");
  });
});
