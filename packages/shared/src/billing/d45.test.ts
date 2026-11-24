import { describe, expect, it } from "vitest";
import { TENANT_STATUSES } from "../enums/tenant-status.enum.js";
import {
  BillingOverviewDtoSchema,
  BillingOverviewResponseSchema,
  isComplimentaryTenant,
} from "./billing.dto.js";

const NONE = {
  providerSubscriptionId: null,
  pendingProviderSubscriptionId: null,
  pendingPlanId: null,
};

/** D45.1: bonificada = `active` sin suscripcion confirmada con Mercado Pago y sin contratacion en curso. */
describe("isComplimentaryTenant (D45.1)", () => {
  it("active sin fila Subscription: bonificada", () => {
    expect(
      isComplimentaryTenant({
        tenantStatus: "active",
        hasPendingCharge: false,
        subscription: null,
      }),
    ).toBe(true);
  });

  it("active con Subscription sin providerSubscriptionId ni nada pendiente: bonificada", () => {
    expect(
      isComplimentaryTenant({
        tenantStatus: "active",
        hasPendingCharge: false,
        subscription: NONE,
      }),
    ).toBe(true);
  });

  it("active con suscripcion confirmada: no", () => {
    expect(
      isComplimentaryTenant({
        tenantStatus: "active",
        hasPendingCharge: false,
        subscription: { ...NONE, providerSubscriptionId: "mp-sub-1" },
      }),
    ).toBe(false);
  });

  it("active con una contratacion en curso (preaprobacion pendiente): no", () => {
    expect(
      isComplimentaryTenant({
        tenantStatus: "active",
        hasPendingCharge: false,
        subscription: { ...NONE, pendingProviderSubscriptionId: "mp-sub-2" },
      }),
    ).toBe(false);
  });

  it("active con un plan elegido sin pagar (pendingPlanId): no", () => {
    expect(
      isComplimentaryTenant({
        tenantStatus: "active",
        hasPendingCharge: false,
        subscription: { ...NONE, pendingPlanId: "00000000-0000-4000-8000-000000000001" },
      }),
    ).toBe(false);
  });

  it("active con un Charge pendiente (link de la configuracion por pagar): no, con o sin Subscription", () => {
    expect(
      isComplimentaryTenant({ tenantStatus: "active", hasPendingCharge: true, subscription: null }),
    ).toBe(false);
    expect(
      isComplimentaryTenant({ tenantStatus: "active", hasPendingCharge: true, subscription: NONE }),
    ).toBe(false);
  });

  it("cualquier estado distinto de active nunca es bonificada, con o sin suscripcion", () => {
    const others = TENANT_STATUSES.filter((status) => status !== "active");
    expect(others.length).toBeGreaterThan(0);
    for (const tenantStatus of others) {
      expect(
        isComplimentaryTenant({ tenantStatus, hasPendingCharge: false, subscription: null }),
      ).toBe(false);
      expect(
        isComplimentaryTenant({ tenantStatus, hasPendingCharge: false, subscription: NONE }),
      ).toBe(false);
    }
  });
});

describe("BillingOverviewDto (D45.3)", () => {
  const withPlan = { complimentary: true, plan: { slug: "premium", name: "Premium" } };

  it("valido: bonificada con plan, bonificada sin plan y no bonificada", () => {
    expect(BillingOverviewDtoSchema.safeParse(withPlan).success).toBe(true);
    expect(BillingOverviewDtoSchema.safeParse({ complimentary: true, plan: null }).success).toBe(
      true,
    );
    expect(BillingOverviewDtoSchema.safeParse({ complimentary: false, plan: null }).success).toBe(
      true,
    );
    expect(
      BillingOverviewResponseSchema.safeParse({ status: "success", data: withPlan }).success,
    ).toBe(true);
  });

  it("invalido: plan sin bonificacion, slug desconocido y faltantes", () => {
    expect(
      BillingOverviewDtoSchema.safeParse({
        complimentary: false,
        plan: { slug: "premium", name: "Premium" },
      }).success,
    ).toBe(false);
    expect(
      BillingOverviewDtoSchema.safeParse({
        complimentary: true,
        plan: { slug: "gold", name: "Gold" },
      }).success,
    ).toBe(false);
    expect(BillingOverviewDtoSchema.safeParse({ complimentary: true }).success).toBe(false);
    expect(BillingOverviewDtoSchema.safeParse({ plan: null }).success).toBe(false);
  });

  it("descarta lo que no declara: nunca montos ni ids del proveedor", () => {
    const parsed = BillingOverviewDtoSchema.parse({
      complimentary: true,
      plan: { slug: "base", name: "Base", priceAmount: 5 },
      price: { amount: 1, currency: "ARS" },
      providerSubscriptionId: "mp-sub-1",
    });
    expect(JSON.stringify(parsed)).not.toMatch(/price|amount|provider/i);
  });
});
