import { buildBillingNotices } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import { MESSAGES } from "../messages";
import { formatDay, formatDayShort, formatInstant, formatPrice } from "./format";
import { fallbackNotice, noticeView, resolveNotices } from "./notices";

describe("formatPrice · enteros en la unidad minima, nunca float", () => {
  it.each([
    [2_500_000, "$ 25.000"],
    [4_500_050, "$ 45.000,50"],
    [100, "$ 1"],
    [5, "$ 0,05"],
    [0, "$ 0"],
    [123_456_789, "$ 1.234.567,89"],
  ])("%i -> %s", (amount, text) => {
    expect(formatPrice({ amount, currency: "ARS" })).toBe(text);
  });
});

describe("fechas", () => {
  it("dia del calendario sin pasar por Date", () => {
    expect(formatDay("2026-11-18")).toBe("18/11/2026");
    expect(formatDayShort("2026-11-18")).toBe("18/11");
    expect(formatDay("no-es-un-dia")).toBe("no-es-un-dia");
  });

  it("un instante UTC se muestra en la zona de la inmobiliaria (corte de dia)", () => {
    // 01:30 UTC del 12/11 sigue siendo 11/11 en Cordoba (UTC-3) y ya es 12/11 en UTC.
    expect(formatInstant("2026-11-12T01:30:00.000Z", "America/Argentina/Cordoba")).toBe(
      "11/11/2026",
    );
    expect(formatInstant("2026-11-12T01:30:00.000Z", "UTC")).toBe("12/11/2026");
  });
});

describe("avisos de pago (buildBillingNotices)", () => {
  it("past_due: texto del prototipo con la fecha limite de la API", () => {
    const [notice] = buildBillingNotices({ status: "past_due", currentPeriodEnd: "2026-11-10" });
    const view = noticeView(notice!);
    expect(view.severity).toBe("warning");
    expect(view.text).toBe(
      "No pudimos cobrar tu suscripción. Regularizá antes del 18/11 para evitar el bloqueo del panel.",
    );
  });

  it.each([
    ["blocked", "error", "el panel está bloqueado", "26/11"],
    ["site_suspended", "error", "Tu sitio está suspendido", "11/12"],
    ["canceled", "error", "fue dada de baja", "10/05"],
  ] as const)("%s: severidad, texto y fecha limite", (status, severity, text, deadline) => {
    const [notice] = buildBillingNotices({ status, currentPeriodEnd: "2026-11-10" });
    const view = noticeView(notice!);
    expect(view.severity).toBe(severity);
    expect(view.text).toContain(text);
    expect(view.text).toContain(deadline);
  });

  it("sin avisos de la API usa el aviso por estado, sin inventar una fecha", () => {
    const [view] = resolveNotices(null, "past_due");
    expect(view?.text).not.toMatch(/\d{2}\/\d{2}/);
    expect(resolveNotices([], "blocked")[0]?.severity).toBe("error");
    expect(resolveNotices(null, "active")).toEqual([]);
    expect(fallbackNotice("provisioning")).toBeNull();
  });

  it("no hay texto ambiguo: cada codigo tiene mensaje y ninguno pide datos de tarjeta", () => {
    for (const status of ["past_due", "blocked", "site_suspended", "canceled"] as const) {
      const [notice] = buildBillingNotices({ status, currentPeriodEnd: "2026-11-10" });
      expect(noticeView(notice!).text).not.toMatch(/tarjeta|CVV|número de/i);
    }
    expect(MESSAGES.plans.confirmText("$ 1")).toContain("nunca te pedimos los datos de tu tarjeta");
  });
});
