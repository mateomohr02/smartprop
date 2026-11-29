import { ALERT_TYPES, type AlertDto } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import { alertBase, overdueAlert, proposedAlert, uuid } from "@/test/management-gm3";
import { describeAlert } from "./describe";
import { alertListHref, apiAlertQuery, hasAlertFilters, parseAlertSearch } from "./list-query";

describe("alertas · texto y enlaces por tipo", () => {
  it("mora: atraso, saldo y enlaces al contrato y a la cuota", () => {
    const view = describeAlert(overdueAlert());
    expect(view.title).toBe("Cuotas vencidas");
    expect(view.detail).toContain("35 días");
    expect(view.detail).toContain("$ 450.000,00");
    expect(view.links.map((l) => l.href)).toEqual([
      `/panel/gestion/contratos/${uuid(1)}`,
      `/panel/gestion/contratos/${uuid(1)}/cuotas/${uuid(21)}`,
    ]);
  });

  it("ajuste propuesto: enlaza a los ajustes del contrato", () => {
    const view = describeAlert(proposedAlert());
    expect(view.detail).toContain("dic 2026");
    expect(view.detail).toContain("9 días");
    expect(view.detail).toContain("el período empieza en 4 días");
    expect(view.links.at(-1)?.href).toBe(`/panel/gestion/ajustes?contrato=${uuid(1)}`);
  });

  it("cubre todos los tipos sin dejar uno sin texto", () => {
    const data: Record<(typeof ALERT_TYPES)[number], unknown> = {
      overdue: { daysOverdue: 1, amount: 100, currency: "ARS" },
      adjustment_pending_index: { effectivePeriod: "2026-12-01", daysToPeriod: -2 },
      adjustment_proposed: { effectivePeriod: "2026-12-01", daysToPeriod: 0, daysProposed: 1 },
      contract_ending: { endDate: "2027-01-31", daysToEnd: 30 },
      owner_unsettled: { daysUnsettled: 12, amount: 250_000, currency: "ARS" },
      installment_draft: { periodMonth: "2026-11-01", reviewReason: "negative_total" },
      coverage_deficit: { deficitAmount: 5_000, currency: "USD" },
    };
    for (const type of ALERT_TYPES) {
      const alert = {
        ...alertBase,
        id: uuid(110),
        type,
        severity: "info",
        person: type === "owner_unsettled" ? { id: uuid(4), name: "Luis Ferreyra" } : null,
        data: data[type],
      } as AlertDto;
      const view = describeAlert(alert);
      expect(view.title.length).toBeGreaterThan(0);
      expect(view.detail.length).toBeGreaterThan(0);
    }
    const unsettled = describeAlert({
      ...alertBase,
      id: uuid(111),
      type: "owner_unsettled",
      severity: "info",
      person: { id: uuid(4), name: "Luis Ferreyra" },
      data: data.owner_unsettled,
    } as AlertDto);
    expect(unsettled.detail).toContain("Luis Ferreyra");
    expect(unsettled.links.map((l) => l.href)).toContain(`/panel/gestion/personas/${uuid(4)}`);
    expect(unsettled.links.at(-1)?.href).toBe(
      `/panel/gestion/liquidaciones?propietario=${uuid(4)}`,
    );
    const ending = describeAlert({
      ...alertBase,
      id: uuid(112),
      type: "contract_ending",
      severity: "warning",
      data: data.contract_ending,
    } as AlertDto);
    expect(ending.detail).toBe("Termina el 31/01/2027, en 30 días");
    const sinContrato = describeAlert({
      ...alertBase,
      id: uuid(113),
      contract: null,
      type: "coverage_deficit",
      severity: "critical",
      data: data.coverage_deficit,
    } as AlertDto);
    expect(sinContrato.links.map((l) => l.href)).toEqual(["/panel/gestion/caja/cobertura"]);
  });
});

describe("alertas · filtros de la URL", () => {
  it("por defecto muestra las abiertas y descarta valores inválidos", () => {
    const parsed = parseAlertSearch({ estado: "otra", gravedad: "x", tipo: "y", pagina: "abc" });
    expect(parsed).toEqual({ filters: { status: "open", severity: "", type: "" }, page: 1 });
    expect(hasAlertFilters(parsed.filters)).toBe(false);
    expect(apiAlertQuery(parsed.filters, 1)).toBe("?status=open");
    expect(alertListHref(parsed.filters)).toBe("/panel/gestion/alertas");
  });

  it("arma la consulta y la URL con los filtros válidos", () => {
    const parsed = parseAlertSearch({
      estado: "dismissed",
      gravedad: "critical",
      tipo: "overdue",
      pagina: "2",
    });
    expect(hasAlertFilters(parsed.filters)).toBe(true);
    expect(apiAlertQuery(parsed.filters, 2)).toBe(
      "?status=dismissed&severity=critical&type=overdue&page=2",
    );
    expect(alertListHref(parsed.filters, 2)).toBe(
      "/panel/gestion/alertas?estado=dismissed&gravedad=critical&tipo=overdue&pagina=2",
    );
  });
});
