import { describe, expect, it } from "vitest";
import { BASE, PREMIUM } from "@/test/billing";
import { BASE_D43, FOREIGN_URL, MP_URL, PREMIUM_D43, charge } from "@/test/billing-d43";
import {
  isAwaitingCredit,
  isLinkExpired,
  setupFromCharges,
  setupSatisfied,
  usableCheckoutUrl,
} from "./charges";
import { checkoutOutcome } from "./checkout-outcome";
import { availableCycles, hasCyclePrices, priceForCycle, savingsPercent } from "./cycles";
import { formatInstantTime } from "./format";

const NOW = new Date("2026-11-19T15:00:00.000Z").getTime();
const PROVIDER = "mercadopago" as const;

describe("periodos y precios (enteros)", () => {
  it("el precio de cada periodo sale de `prices`; el mensual cae a `plan.price`", () => {
    expect(priceForCycle(PREMIUM_D43, "quarterly")).toEqual({
      amount: 12_150_000,
      currency: "ARS",
    });
    expect(priceForCycle(PREMIUM_D43, "semiannual")).toBeNull();
    expect(priceForCycle(PREMIUM, "monthly")).toEqual(PREMIUM.price);
    expect(priceForCycle(PREMIUM, "annual")).toBeNull();
  });

  it("sin `prices` (API anterior) no hay precios por periodo", () => {
    expect(hasCyclePrices([BASE, PREMIUM])).toBe(false);
    expect(hasCyclePrices([BASE_D43, PREMIUM_D43])).toBe(true);
  });

  it("los periodos ofrecidos siguen el orden canonico y omiten los que ningun plan vende", () => {
    expect(availableCycles([BASE_D43, PREMIUM_D43])).toEqual(["monthly", "quarterly", "annual"]);
  });

  it.each([
    ["monthly", 0],
    ["quarterly", 10],
    ["annual", 20],
    ["semiannual", 0],
  ] as const)("ahorro de %s frente al mensual: %i%%", (cycle, percent) => {
    expect(savingsPercent(PREMIUM_D43, cycle)).toBe(percent);
  });

  it("sin ahorro (el periodo cuesta lo mismo o mas) informa 0", () => {
    const flat = {
      ...BASE_D43,
      prices: [
        { billingCycle: "monthly" as const, amount: 1_000, currency: "ARS" as const },
        { billingCycle: "quarterly" as const, amount: 3_500, currency: "ARS" as const },
      ],
    };
    expect(savingsPercent(flat, "quarterly")).toBe(0);
  });
});

describe("link de pago de un cobro", () => {
  it("solo se usa si esta pendiente, vigente y es de Mercado Pago", () => {
    expect(usableCheckoutUrl(charge(), NOW)).toBe(MP_URL);
  });

  it.each(["expired", "canceled", "paid", "waived"] as const)(
    "un cobro %s nunca expone el link",
    (status) => {
      expect(usableCheckoutUrl(charge({ status, checkoutUrl: MP_URL }), NOW)).toBeNull();
    },
  );

  it("vencido segun el reloj: sin link, aunque la API lo haya mandado", () => {
    expect(usableCheckoutUrl(charge({ expiresAt: "2026-11-19T14:59:59.000Z" }), NOW)).toBeNull();
    expect(usableCheckoutUrl(charge({ expiresAt: "2026-11-19T15:00:00.000Z" }), NOW)).toBeNull();
  });

  it("un host que no es de Mercado Pago no se usa", () => {
    expect(usableCheckoutUrl(charge({ checkoutUrl: FOREIGN_URL }), NOW)).toBeNull();
    expect(
      usableCheckoutUrl(
        charge({ checkoutUrl: "https://www.mercadopago.com.ar.evil.example/pay" }),
        NOW,
      ),
    ).toBeNull();
    expect(usableCheckoutUrl(charge({ checkoutUrl: "http://www.mercadopago.com.ar/x" }), NOW)).toBe(
      null,
    );
  });

  it("sin link o sin vencimiento no hay nada que mostrar", () => {
    expect(usableCheckoutUrl(charge({ checkoutUrl: null }), NOW)).toBeNull();
    expect(usableCheckoutUrl(charge({ expiresAt: null }), NOW)).toBeNull();
  });
});

describe("en acreditacion (paymentInProgress)", () => {
  it("pendiente con pago en curso = en acreditacion", () => {
    expect(isAwaitingCredit(charge({ paymentInProgress: true }))).toBe(true);
  });

  it("sin la marca (API anterior) o en false NO lo esta, aunque el link haya vencido", () => {
    const vencido = { expiresAt: "2026-11-19T10:00:00.000Z", checkoutUrl: null };
    expect(isAwaitingCredit(charge(vencido))).toBe(false);
    expect(isAwaitingCredit(charge({ ...vencido, paymentInProgress: false }))).toBe(false);
  });

  it("solo con el cobro pendiente", () => {
    for (const status of ["paid", "expired", "canceled", "waived"] as const) {
      expect(isAwaitingCredit(charge({ status, checkoutUrl: null, paymentInProgress: true }))).toBe(
        false,
      );
    }
  });

  it("pendiente con el link vencido y sin pago en curso = link vencido", () => {
    const vencido = charge({ expiresAt: "2026-11-19T10:00:00.000Z", checkoutUrl: null });
    expect(isLinkExpired(vencido, NOW)).toBe(true);
    expect(isLinkExpired({ ...vencido, paymentInProgress: true }, NOW)).toBe(false);
    expect(isLinkExpired(charge(), NOW)).toBe(false);
    expect(isLinkExpired(charge({ status: "expired", checkoutUrl: null }), NOW)).toBe(false);
  });
});

describe("estado de la configuracion desde la lista de cobros", () => {
  it("sin cobros: requerida", () => {
    expect(setupFromCharges([])).toEqual({ status: "required" });
  });

  it("pagada y bonificada ganan a todo lo demas", () => {
    const paid = charge({ status: "paid", checkoutUrl: null, paidAt: "2026-11-19T14:30:00.000Z" });
    expect(setupFromCharges([charge(), paid])).toEqual({ status: "paid", charge: paid });
    const waived = charge({ status: "waived", checkoutUrl: null, expiresAt: null });
    expect(setupFromCharges([waived]).status).toBe("waived");
  });

  it("pendiente (vigente, en acreditacion o con el link vencido): pendiente; vencido y cancelado: requerida", () => {
    expect(setupFromCharges([charge()]).status).toBe("pending");
    const awaiting = charge({ checkoutUrl: null, paymentInProgress: true });
    expect(setupFromCharges([awaiting]).status).toBe("pending");
    expect(setupFromCharges([charge({ status: "expired", checkoutUrl: null })]).status).toBe(
      "required",
    );
    expect(setupFromCharges([charge({ status: "canceled", checkoutUrl: null })]).status).toBe(
      "required",
    );
  });

  it("un prorrateo no cuenta como configuracion", () => {
    const proration = charge({ kind: "proration", priceVariant: null });
    expect(setupFromCharges([proration])).toEqual({ status: "required" });
  });

  it("solo paid y waived habilitan el alta", () => {
    expect(setupSatisfied({ status: "paid" })).toBe(true);
    expect(setupSatisfied({ status: "waived" })).toBe(true);
    expect(setupSatisfied({ status: "pending" })).toBe(false);
    expect(setupSatisfied({ status: "required" })).toBe(false);
    expect(setupSatisfied(null)).toBe(false);
  });
});

describe("resultado del checkout", () => {
  it("cada tipo conserva lo que la pantalla muestra", () => {
    expect(
      checkoutOutcome({ kind: "subscription", provider: PROVIDER, checkoutUrl: MP_URL }),
    ).toEqual({
      kind: "redirect",
      url: MP_URL,
    });
    expect(
      checkoutOutcome({
        kind: "proration",
        provider: PROVIDER,
        checkoutUrl: MP_URL,
        amount: 1_234_500,
        currency: "ARS",
        chargeId: "00000000-0000-4000-8000-000000000001",
      }),
    ).toEqual({
      kind: "proration",
      url: MP_URL,
      price: { amount: 1_234_500, currency: "ARS" },
    });
    expect(
      checkoutOutcome({
        kind: "scheduled",
        provider: PROVIDER,
        checkoutUrl: MP_URL,
        effectiveAt: "2026-12-11T03:00:00.000Z",
      }),
    ).toEqual({ kind: "scheduled", url: MP_URL, effectiveAt: "2026-12-11T03:00:00.000Z" });
    expect(checkoutOutcome({ kind: "applied" })).toEqual({ kind: "applied" });
  });

  it("un link que no es de Mercado Pago invalida el resultado (no se usa)", () => {
    expect(
      checkoutOutcome({ kind: "subscription", provider: PROVIDER, checkoutUrl: FOREIGN_URL }),
    ).toEqual({ kind: "invalid" });
    expect(
      checkoutOutcome({
        kind: "proration",
        provider: PROVIDER,
        checkoutUrl: FOREIGN_URL,
        amount: 100,
        currency: "ARS",
        chargeId: "00000000-0000-4000-8000-000000000001",
      }),
    ).toEqual({ kind: "invalid" });
    expect(
      checkoutOutcome({
        kind: "scheduled",
        provider: PROVIDER,
        checkoutUrl: FOREIGN_URL,
        effectiveAt: "2026-12-11T03:00:00.000Z",
      }),
    ).toEqual({ kind: "invalid" });
  });
});

describe("formatInstantTime", () => {
  it("fecha y hora en la zona de la inmobiliaria", () => {
    expect(formatInstantTime("2026-11-21T15:00:00.000Z", "America/Argentina/Cordoba")).toBe(
      "21/11/2026 12:00",
    );
  });
});
