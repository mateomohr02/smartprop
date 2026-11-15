import { PLAN_SELLABLE_AT_LAUNCH } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import { whatsappUrl } from "./contact";
import { PLAN_CARDS } from "./plans";
import { PRICING, PRICING_IS_PLACEHOLDER, formatArs } from "./pricing";
import { assertReadyToPublish, pendingBeforePublishing } from "./readiness";

describe("planes", () => {
  it("Base y Premium se ofrecen; Pro y Full son Proximamente (sale de packages/shared)", () => {
    expect(PLAN_CARDS.map((p) => [p.slug, p.sellable])).toEqual([
      ["base", true],
      ["premium", true],
      ["pro", false],
      ["full", false],
    ]);
    for (const plan of PLAN_CARDS) {
      expect(plan.sellable).toBe(PLAN_SELLABLE_AT_LAUNCH[plan.slug]);
      expect(plan.features.length).toBeGreaterThan(0);
    }
  });
});

describe("precios", () => {
  it("son enteros en la unidad minima (nunca float) y el setup sin llamada no es menor que el de la llamada", () => {
    for (const price of Object.values(PRICING)) {
      for (const amount of Object.values(price)) expect(Number.isInteger(amount)).toBe(true);
      expect(price.setupOutOfCall).toBeGreaterThanOrEqual(price.setupInCall);
    }
  });

  it("los valores de prueba estan marcados como tales y se formatean en pesos", () => {
    expect(PRICING_IS_PLACEHOLDER).toBe(true);
    expect(formatArs(1_111_100)).toMatch(/11\.111,00/);
  });
});

describe("listo para publicar", () => {
  it("fuera de produccion se puede renderizar con valores de prueba", () => {
    expect(() => assertReadyToPublish(undefined)).not.toThrow();
    expect(() => assertReadyToPublish("preview")).not.toThrow();
  });

  it("en produccion falla cerrado mientras haya precios de prueba o textos [A COMPLETAR]", () => {
    expect(pendingBeforePublishing().length).toBeGreaterThan(0);
    expect(() => assertReadyToPublish("production")).toThrow(/no se puede publicar/);
  });
});

describe("contacto", () => {
  it("arma el link de WhatsApp con el mensaje codificado", () => {
    expect(whatsappUrl("Hola mundo")).toBe("https://wa.me/5493751613750?text=Hola%20mundo");
  });
});
