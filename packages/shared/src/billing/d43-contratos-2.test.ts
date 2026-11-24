import { describe, expect, it } from "vitest";
import {
  AdminPlanDtoSchema,
  AdminPlanListResponseSchema,
  CancelPendingChangeResponseSchema,
  CancelPendingChangeResultDtoSchema,
  ChargeDtoSchema,
  ERROR_CODES,
  ErrorCodeSchema,
  PlanDtoSchema,
} from "../index.js";

const ID = "11111111-1111-4111-8111-111111111111";

const adminPlan = {
  id: ID,
  slug: "premium",
  name: "Premium",
  isSellable: true,
  currency: "ARS",
  setupListAmount: 20_000_000,
  setupCallAmount: 15_000_000,
  prices: [
    { billingCycle: "monthly", amount: 5_000_000, currency: "ARS" },
    { billingCycle: "annual", amount: 50_000_000, currency: "ARS" },
  ],
} as const;

const charge = {
  id: ID,
  kind: "setup",
  status: "pending",
  planSlug: "premium",
  billingCycle: "monthly",
  amount: 15_000_000,
  currency: "ARS",
  priceVariant: "call",
  checkoutUrl: "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=1",
  expiresAt: "2026-11-25T12:00:00.000Z",
  paidAt: null,
  createdAt: "2026-11-23T12:00:00.000Z",
} as const;

describe("AdminPlanDto", () => {
  it("válido: plan con id, aranceles y precios por ciclo", () => {
    expect(AdminPlanDtoSchema.safeParse(adminPlan).success).toBe(true);
    const response = { status: "success", data: { items: [adminPlan] } };
    expect(AdminPlanListResponseSchema.safeParse(response).success).toBe(true);
  });

  it("inválido: sin id, id no uuid, monto no entero o ciclo repetido", () => {
    const { id: _id, ...sinId } = adminPlan;
    expect(AdminPlanDtoSchema.safeParse(sinId).success).toBe(false);
    expect(AdminPlanDtoSchema.safeParse({ ...adminPlan, id: "x" }).success).toBe(false);
    expect(AdminPlanDtoSchema.safeParse({ ...adminPlan, setupCallAmount: 1.5 }).success).toBe(
      false,
    );
    const repetido = { ...adminPlan, prices: [adminPlan.prices[0], adminPlan.prices[0]] };
    expect(AdminPlanDtoSchema.safeParse(repetido).success).toBe(false);
  });

  it("PlanDto sigue aceptando el plan del panel sin id", () => {
    const panel = {
      slug: "base",
      name: "Base",
      features: [],
      price: { amount: 100, currency: "ARS" },
      billingCycle: "monthly",
      isSellable: true,
    };
    expect(PlanDtoSchema.safeParse(panel).success).toBe(true);
  });
});

describe("ChargeDto.paymentInProgress", () => {
  it("válido: ausente (API anterior), true o false", () => {
    expect(ChargeDtoSchema.safeParse(charge).success).toBe(true);
    expect(ChargeDtoSchema.safeParse({ ...charge, paymentInProgress: true }).success).toBe(true);
    expect(ChargeDtoSchema.safeParse({ ...charge, paymentInProgress: false }).success).toBe(true);
  });

  it("inválido: no booleano", () => {
    expect(ChargeDtoSchema.safeParse({ ...charge, paymentInProgress: "si" }).success).toBe(false);
    expect(ChargeDtoSchema.safeParse({ ...charge, paymentInProgress: null }).success).toBe(false);
  });
});

describe("CancelPendingChangeResultDto", () => {
  it("válido: proration y subscription, también en el sobre", () => {
    for (const canceled of ["proration", "subscription"]) {
      expect(CancelPendingChangeResultDtoSchema.safeParse({ canceled }).success).toBe(true);
      const response = { status: "success", data: { canceled } };
      expect(CancelPendingChangeResponseSchema.safeParse(response).success).toBe(true);
    }
  });

  it("inválido: otro valor o falta el campo", () => {
    expect(CancelPendingChangeResultDtoSchema.safeParse({ canceled: "setup" }).success).toBe(false);
    expect(CancelPendingChangeResultDtoSchema.safeParse({}).success).toBe(false);
  });
});

describe("PENDING_CHANGE_EXISTS", () => {
  it("es un código de error válido y CONFLICT sigue existiendo", () => {
    expect(ERROR_CODES).toContain("PENDING_CHANGE_EXISTS");
    expect(ErrorCodeSchema.safeParse("PENDING_CHANGE_EXISTS").success).toBe(true);
    expect(ERROR_CODES).toContain("CONFLICT");
    expect(ErrorCodeSchema.safeParse("PENDING_CHANGE").success).toBe(false);
  });
});
