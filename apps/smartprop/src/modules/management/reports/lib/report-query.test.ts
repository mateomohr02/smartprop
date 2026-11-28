import { describe, expect, it } from "vitest";
import {
  apiReportQuery,
  csvTarget,
  downloadHref,
  ledgerRangeProblem,
  parseReportSearch,
  reportHref,
} from "./report-query";

describe("parseReportSearch", () => {
  it("sin parámetros: morosidad con los valores por defecto", () => {
    expect(parseReportSearch({})).toEqual({
      report: "morosidad",
      currency: "",
      asOf: "",
      minDays: 1,
      page: 1,
      from: "",
      to: "",
      notice: null,
    });
  });

  it("descarta lo inválido y toma el primer valor de los repetidos", () => {
    const search = parseReportSearch({
      reporte: "otro",
      moneda: ["USD", "ARS"],
      fecha: "2026-13-40",
      dias: "99999",
      pagina: "1.5",
      desde: "ayer",
      aviso: "x",
    });
    expect(search).toMatchObject({
      report: "morosidad",
      currency: "USD",
      asOf: "",
      minDays: 1,
      page: 1,
      from: "",
      notice: null,
    });
  });

  it("acepta 0 días de atraso y el máximo de 3650", () => {
    expect(parseReportSearch({ dias: "0" }).minDays).toBe(0);
    expect(parseReportSearch({ dias: "3650" }).minDays).toBe(3650);
    expect(parseReportSearch({ dias: "3651" }).minDays).toBe(1);
  });
});

describe("armado de enlaces y consultas", () => {
  it("la consulta a la API omite los valores por defecto", () => {
    expect(apiReportQuery(parseReportSearch({}))).toBe("");
    expect(
      apiReportQuery(
        parseReportSearch({ fecha: "2026-11-01", dias: "0", moneda: "ARS", pagina: "2" }),
      ),
    ).toBe("?asOf=2026-11-01&minDays=0&page=2&currency=ARS");
    expect(
      apiReportQuery(parseReportSearch({ reporte: "contratos", moneda: "USD", dias: "9" })),
    ).toBe("?currency=USD");
  });

  it("el enlace de la pantalla y el de descarga conservan los filtros del reporte activo", () => {
    const search = parseReportSearch({
      reporte: "libro",
      desde: "2026-09-01",
      hasta: "2026-09-30",
    });
    expect(reportHref(search)).toBe(
      "/panel/gestion/reportes?reporte=libro&desde=2026-09-01&hasta=2026-09-30",
    );
    expect(downloadHref(search)).toBe(
      "/smartprop/panel/gestion/reportes/descargar?reporte=libro&desde=2026-09-01&hasta=2026-09-30",
    );
  });

  it("el destino del CSV no pagina y el libro solo existe con rango válido", () => {
    expect(csvTarget(parseReportSearch({ pagina: "4", moneda: "ARS" }))).toEqual({
      endpoint: "/management/reports/delinquency?currency=ARS&format=csv",
      fileName: "morosidad.csv",
    });
    expect(
      csvTarget(parseReportSearch({ reporte: "libro", desde: "2026-01-01", hasta: "2027-01-02" })),
    ).toBeNull();
  });
});

describe("ledgerRangeProblem (D48 O-60)", () => {
  it("válido hasta 366 días inclusive", () => {
    expect(ledgerRangeProblem("2025-12-31", "2026-12-31")).toBeNull();
    expect(ledgerRangeProblem("2026-09-01", "2026-09-01")).toBeNull();
  });

  it("más de 366 días, al revés o incompleto", () => {
    expect(ledgerRangeProblem("2025-12-30", "2026-12-31")).toBe(
      "El rango no puede superar los 366 días",
    );
    expect(ledgerRangeProblem("2026-10-01", "2026-09-01")).toBe(
      "La fecha «desde» no puede ser posterior a «hasta»",
    );
    expect(ledgerRangeProblem("", "2026-09-01")).toBe("missing");
  });
});
