import { describe, expect, it } from "vitest";
import { formFieldOf } from "./field-errors";
import { formatAmount, formatBp, formatBytes, formatDay, formatPeriod, todayIn } from "./format";
import { createAttemptKeys } from "./idempotency";
import { apiLeaseQuery, hasLeaseFilters, leaseListHref, parseLeaseSearch } from "./list-query";
import { ownersIssue, ownersSummary, type PropertyInfo } from "./property-info";

describe("Idempotency-Key por intento de envio", () => {
  it("la misma operacion reusa la clave en los reintentos", () => {
    let n = 0;
    const keys = createAttemptKeys(() => `clave-${++n}-0000`);
    const first = keys.keyFor("receive:1:caja:2026-11-27");
    expect(keys.keyFor("receive:1:caja:2026-11-27")).toBe(first);
    expect(keys.keyFor("receive:1:caja:2026-11-27")).toBe(first);
    expect(n).toBe(1);
  });

  it("otros datos son otra operacion y estrenan clave; al cerrar el intento tambien", () => {
    let n = 0;
    const keys = createAttemptKeys(() => `clave-${++n}-0000`);
    const first = keys.keyFor("a");
    expect(keys.keyFor("b")).not.toBe(first);
    const second = keys.keyFor("b");
    keys.clear();
    expect(keys.keyFor("b")).not.toBe(second);
  });

  it("la clave por defecto es un UUID: cumple 8 a 100 caracteres visibles", () => {
    const key = createAttemptKeys().keyFor("x");
    expect(key).toMatch(/^[\x21-\x7E]{8,100}$/);
  });
});

describe("formato de importes y fechas (sin pasar por float)", () => {
  it("importes, porcentajes y dias", () => {
    expect(formatAmount(45_000_000, "ARS")).toBe("ARS 450.000");
    expect(formatAmount(120_050, "USD")).toBe("USD 1.200,50");
    expect(formatAmount(0, "ARS")).toBe("ARS 0");
    expect(formatBp(1000)).toBe("10 %");
    expect(formatBp(10)).toBe("0,10 %");
    expect(formatBp(0)).toBe("0 %");
    expect(formatDay("2026-11-27")).toBe("27/11/2026");
    expect(formatPeriod("2026-12-01")).toBe("dic 2026");
    expect(formatBytes(250_000)).toBe("244 KB");
    expect(formatBytes(2_621_440)).toBe("2,5 MB");
  });

  it("el dia de hoy depende de la zona horaria de la inmobiliaria", () => {
    const now = new Date("2026-11-27T01:30:00.000Z");
    expect(todayIn("America/Argentina/Cordoba", now)).toBe("2026-11-26");
    expect(todayIn("UTC", now)).toBe("2026-11-27");
  });
});

describe("filtros de la lista en la URL", () => {
  it("lee estado, busqueda y pagina; ignora lo invalido", () => {
    expect(parseLeaseSearch({ q: " Paraná ", estado: "active", pagina: "3" })).toEqual({
      filters: { q: "Paraná", status: "active" },
      page: 3,
    });
    expect(parseLeaseSearch({ estado: "otro", pagina: "-1", q: "x".repeat(81) })).toEqual({
      filters: { q: "", status: "" },
      page: 1,
    });
  });

  it("arma la consulta de la API y el enlace del panel", () => {
    const filters = { q: "Paraná", status: "draft" } as const;
    expect(apiLeaseQuery(filters, 2)).toBe("?q=Paran%C3%A1&status=draft&page=2");
    expect(apiLeaseQuery({ q: "", status: "" }, 1)).toBe("");
    expect(leaseListHref(filters, 2)).toBe(
      "/panel/gestion/contratos?q=Paran%C3%A1&estado=draft&pagina=2",
    );
    expect(hasLeaseFilters({ q: "", status: "" })).toBe(false);
  });
});

describe("errores por campo de la API en el formulario", () => {
  it("traduce los campos con otro nombre en el formulario", () => {
    expect(formFieldOf("baseRentAmount")).toBe("baseRent");
    expect(formFieldOf("lateFeeDailyBp")).toBe("lateFeePercent");
    expect(formFieldOf("guarantors.2.personId")).toBe("guarantorIds");
    expect(formFieldOf("lineTemplates.1.fromPeriod")).toBe("lineTemplates.1.fromMonth");
    expect(formFieldOf("lineTemplates.0.amount")).toBe("lineTemplates.0.amount");
    expect(formFieldOf("algo.raro")).toBeNull();
  });
});

describe("propietarios del inmueble elegido (L14-01 y L14-02)", () => {
  const person = (id: string, name: string) => ({ id, name });
  const info = (owners: PropertyInfo["owners"], totalBp: number): PropertyInfo => ({
    id: "i",
    address: "x",
    owners,
    totalBp,
    activeUntil: null,
  });
  it("sin propietarios, con porcentajes que no suman y correcto", () => {
    expect(ownersIssue(info([], 0))).toBe("none");
    expect(ownersIssue(info([{ person: person("a", "Ana"), shareBp: 5000 }], 5000))).toBe("shares");
    expect(ownersIssue(info([{ person: person("a", "Ana"), shareBp: 10000 }], 10000))).toBeNull();
    expect(ownersSummary([{ person: person("a", "Ana"), shareBp: 5000 }])).toBe("Ana 50 %");
    expect(ownersSummary([])).toBe("Sin propietarios cargados");
  });
});
