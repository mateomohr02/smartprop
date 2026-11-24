import { describe, expect, it } from "vitest";
import {
  BILLING_CYCLES,
  BILLING_CYCLE_MONTHS,
  BillingCycleSchema,
  BillingSubscriptionDtoSchema,
  CHARGE_KINDS,
  CHARGE_STATUSES,
  ChargeDtoSchema,
  ChargeListResponseSchema,
  CheckoutDtoSchema,
  CheckoutRequestSchema,
  CheckoutResultDtoSchema,
  CreateSetupChargeRequestSchema,
  ERROR_CODES,
  ErrorCodeSchema,
  MIN_CHARGE_AMOUNT,
  PENDING_POLL_INTERVAL_MINUTES,
  PLAN_CHANGE_KINDS,
  PLAN_FEATURES,
  PRORATION_LINK_TTL_HOURS,
  PlanDtoSchema,
  ProviderPreferenceSchema,
  SETUP_LINK_TTL_HOURS,
  SETUP_PRICE_VARIANTS,
  SetupInfoDtoSchema,
  WaiveSetupRequestSchema,
  addMonthsToDay,
  billingPeriodStart,
  buildMercadoPagoChargeReference,
  buildMercadoPagoExternalReference,
  changeAppliesAtPeriodEnd,
  changeChargesProration,
  checkoutBillingCycle,
  classifyPlanChange,
  MercadoPagoCheckoutUrlSchema,
  computeProration,
  isMercadoPagoCheckoutUrl,
  isChargeableAmount,
  normalizeMercadoPagoPaymentStatus,
  parseMercadoPagoAnyReference,
  parseMercadoPagoChargeReference,
  parseMercadoPagoExternalReference,
  setupLinkTtlHours,
  type BillingCycle,
} from "../index.js";
import { ID } from "../collect-keys.fixtures.js";

const UUID = "3f2b8c1e-7a4d-4e5f-9b6a-1c2d3e4f5a6b";

const charge = {
  id: ID.a,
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

describe("enums de D43", () => {
  it("ciclos: cuatro, con sus meses; monthly sigue primero", () => {
    expect([...BILLING_CYCLES]).toEqual(["monthly", "quarterly", "semiannual", "annual"]);
    expect(BILLING_CYCLE_MONTHS).toEqual({ monthly: 1, quarterly: 3, semiannual: 6, annual: 12 });
    expect(BillingCycleSchema.safeParse("quarterly").success).toBe(true);
    expect(BillingCycleSchema.safeParse("weekly").success).toBe(false);
  });

  it("tipos, estados, variantes y plazos", () => {
    expect([...CHARGE_KINDS]).toEqual(["setup", "proration"]);
    expect([...CHARGE_STATUSES]).toEqual(["pending", "paid", "expired", "canceled", "waived"]);
    expect([...SETUP_PRICE_VARIANTS]).toEqual(["list", "call"]);
    expect(SETUP_LINK_TTL_HOURS).toEqual({ call: 48, list: 168 });
    expect(setupLinkTtlHours("call")).toBe(48);
    expect(setupLinkTtlHours("list")).toBe(168);
    expect(PRORATION_LINK_TTL_HOURS).toBe(48);
    expect(MIN_CHARGE_AMOUNT).toBe(100);
    expect(PENDING_POLL_INTERVAL_MINUTES).toBe(10);
  });

  it("SETUP_REQUIRED es un código de error válido", () => {
    expect(ERROR_CODES).toContain("SETUP_REQUIRED");
    expect(ErrorCodeSchema.safeParse("SETUP_REQUIRED").success).toBe(true);
  });

  it("isChargeableAmount: válido en el mínimo, inválido debajo o no entero", () => {
    expect(isChargeableAmount(MIN_CHARGE_AMOUNT)).toBe(true);
    expect(isChargeableAmount(MIN_CHARGE_AMOUNT - 1)).toBe(false);
    expect(isChargeableAmount(0)).toBe(false);
    expect(isChargeableAmount(150.5)).toBe(false);
  });

  it("in_process de MP ya se normaliza como pendiente (aprobación demorada, D43.6)", () => {
    expect(normalizeMercadoPagoPaymentStatus("in_process")).toBe("pending");
  });
});

describe("external_reference de cobros (D43.1)", () => {
  it("válido: chg:<uuid> ida y vuelta, sin tenant", () => {
    const ref = buildMercadoPagoChargeReference(UUID);
    expect(ref).toBe(`chg:${UUID}`);
    expect(parseMercadoPagoChargeReference(ref)).toBe(UUID);
    expect(parseMercadoPagoChargeReference(ref.toUpperCase().replace("CHG", "chg"))).toBe(UUID);
  });

  it.each([
    ["sub: no es un cobro", `sub:${UUID}`],
    ["sin uuid", "chg:123"],
    ["con sobrante", `chg:${UUID}:tenant`],
    ["con prefijo", `x chg:${UUID}`],
    ["con salto de línea", `chg:${UUID}\n`],
    ["no es texto", 42],
    ["null", null],
  ])("inválido: %s", (_n, value) => {
    expect(parseMercadoPagoChargeReference(value)).toBeNull();
  });

  it("parseMercadoPagoAnyReference distingue sub: de chg:", () => {
    expect(parseMercadoPagoAnyReference(buildMercadoPagoExternalReference(UUID))).toEqual({
      kind: "subscription",
      id: UUID,
    });
    expect(parseMercadoPagoAnyReference(buildMercadoPagoChargeReference(UUID))).toEqual({
      kind: "charge",
      id: UUID,
    });
    expect(parseMercadoPagoAnyReference("tenant:abc")).toBeNull();
    expect(parseMercadoPagoAnyReference(undefined)).toBeNull();
    // El parser de suscripciones de antes no cambia: un chg: no es una suscripción.
    expect(parseMercadoPagoExternalReference(`chg:${UUID}`)).toBeNull();
  });
});

describe("ProviderPreference (Checkout Pro)", () => {
  it("válido", () => {
    const parsed = ProviderPreferenceSchema.parse({
      providerPreferenceId: "1234567-abcd-ef01",
      checkoutUrl: "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=1234567-abcd-ef01",
    });
    expect(parsed.providerPreferenceId).toBe("1234567-abcd-ef01");
  });

  it("inválido: http, id con separadores", () => {
    expect(
      ProviderPreferenceSchema.safeParse({
        providerPreferenceId: "1",
        checkoutUrl: "http://mercadopago.com/x",
      }).success,
    ).toBe(false);
    expect(
      ProviderPreferenceSchema.safeParse({
        providerPreferenceId: "a;b",
        checkoutUrl: "https://mercadopago.com/x",
      }).success,
    ).toBe(false);
  });
});

describe("computeProration (D43.5)", () => {
  // Período de 30 días: 1 al 30 de noviembre, ambos inclusive.
  const base = {
    currentCycleAmount: 1_000_000,
    newCycleAmount: 2_500_000,
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
  };

  it("primer día: se cobra la diferencia entera", () => {
    expect(computeProration({ ...base, today: "2026-11-01" })).toBe(1_500_000);
  });

  it("antes del inicio: cuenta el período entero", () => {
    expect(computeProration({ ...base, today: "2026-10-20" })).toBe(1_500_000);
  });

  it("último día: queda 1 día de 30", () => {
    expect(computeProration({ ...base, today: "2026-11-30" })).toBe(50_000);
  });

  it("a mitad: 16 de 30 días restantes (del 15 al 30)", () => {
    expect(computeProration({ ...base, today: "2026-11-15" })).toBe(800_000);
  });

  it("no quedan días (hoy después del fin): 0", () => {
    expect(computeProration({ ...base, today: "2026-12-01" })).toBe(0);
  });

  it("mismo precio: 0", () => {
    expect(computeProration({ ...base, newCycleAmount: 1_000_000, today: "2026-11-10" })).toBe(0);
  });

  it("downgrade (precio nuevo menor): 0, nunca negativo", () => {
    expect(computeProration({ ...base, newCycleAmount: 400_000, today: "2026-11-10" })).toBe(0);
  });

  it("monto que no divide exacto: redondea half up", () => {
    // diferencia 100, 30 días: con 1 día restante = 3,33 -> 3; con 2 = 6,67 -> 7.
    const small = { ...base, currentCycleAmount: 0, newCycleAmount: 100 };
    expect(computeProration({ ...small, today: "2026-11-30" })).toBe(3);
    expect(computeProration({ ...small, today: "2026-11-29" })).toBe(7);
  });

  it("exactamente .5 sube (half up)", () => {
    // diferencia 3, período de 2 días (1 y 2 de nov), 1 día restante -> 1,5 -> 2.
    expect(
      computeProration({
        currentCycleAmount: 0,
        newCycleAmount: 3,
        periodStart: "2026-11-01",
        periodEnd: "2026-11-02",
        today: "2026-11-02",
      }),
    ).toBe(2);
  });

  it("período de un solo día: cobra todo el día", () => {
    expect(
      computeProration({
        currentCycleAmount: 0,
        newCycleAmount: 500,
        periodStart: "2026-11-05",
        periodEnd: "2026-11-05",
        today: "2026-11-05",
      }),
    ).toBe(500);
  });

  it("cuenta los días reales del período (febrero de 28 y de 29 días, anual de 365 y 366)", () => {
    const feb = {
      currentCycleAmount: 0,
      newCycleAmount: 2_800,
      periodStart: "2026-02-01",
      periodEnd: "2026-02-28",
      today: "2026-02-15",
    };
    expect(computeProration(feb)).toBe(1_400); // 14 de 28
    expect(
      computeProration({
        ...feb,
        periodStart: "2028-02-01",
        periodEnd: "2028-02-29",
        today: "2028-02-15",
      }),
    ).toBe(Math.round((2_800 * 15) / 29));
    const year = {
      currentCycleAmount: 0,
      newCycleAmount: 36_500,
      periodStart: "2026-01-01",
      periodEnd: "2026-12-31",
      today: "2026-07-02",
    };
    expect(computeProration(year)).toBe(18_300); // 183 de 365
  });

  it("monto máximo × días no pierde precisión", () => {
    expect(
      computeProration({
        currentCycleAmount: 0,
        newCycleAmount: 1_000_000_000,
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        today: "2026-12-31",
      }),
    ).toBe(Math.round(1_000_000_000 / 365));
  });

  it("el resultado es siempre un entero", () => {
    for (let d = 1; d <= 30; d++) {
      const today = `2026-11-${String(d).padStart(2, "0")}`;
      const result = computeProration({ ...base, newCycleAmount: 1_234_567, today });
      expect(Number.isInteger(result)).toBe(true);
    }
  });

  it.each([
    ["monto actual decimal", { currentCycleAmount: 10.5 }],
    ["monto nuevo negativo", { newCycleAmount: -1 }],
    ["monto por encima del tope", { newCycleAmount: 2_000_000_000 }],
    ["fin anterior al inicio", { periodStart: "2026-12-01", periodEnd: "2026-11-30" }],
  ])("entrada inválida lanza RangeError: %s", (_n, override) => {
    expect(() => computeProration({ ...base, today: "2026-11-10", ...override })).toThrow(
      RangeError,
    );
  });
});

describe("meses y comienzo de período", () => {
  it("addMonthsToDay respeta el fin de mes", () => {
    expect(addMonthsToDay("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsToDay("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonthsToDay("2026-11-15", 3)).toBe("2027-02-15");
    expect(addMonthsToDay("2026-03-31", -1)).toBe("2026-02-28");
    expect(addMonthsToDay("2026-01-15", -1)).toBe("2025-12-15");
    expect(addMonthsToDay("2026-06-10", 12)).toBe("2027-06-10");
  });

  it("billingPeriodStart: un ciclo antes del día siguiente al fin", () => {
    expect(billingPeriodStart("2026-12-14", "monthly")).toBe("2026-11-15");
    expect(billingPeriodStart("2026-12-14", "quarterly")).toBe("2026-09-15");
    expect(billingPeriodStart("2026-12-14", "semiannual")).toBe("2026-06-15");
    expect(billingPeriodStart("2026-12-14", "annual")).toBe("2025-12-15");
  });

  it("billingPeriodStart + computeProration: mensual que termina el 14/12, hoy 1/12", () => {
    const periodEnd = "2026-12-14";
    const periodStart = billingPeriodStart(periodEnd, "monthly");
    // 15/11 al 14/12 = 30 días; del 1/12 al 14/12 = 14 días restantes.
    expect(
      computeProration({
        currentCycleAmount: 0,
        newCycleAmount: 3_000,
        periodStart,
        periodEnd,
        today: "2026-12-01",
      }),
    ).toBe(1_400);
  });
});

describe("classifyPlanChange (D43.5)", () => {
  const cur = (planSlug: "base" | "premium" | "pro", billingCycle: BillingCycle = "monthly") => ({
    planSlug,
    billingCycle,
  });

  it.each([
    ["mismo plan y ciclo", cur("base"), cur("base"), "same"],
    ["upgrade en el mismo ciclo", cur("base"), cur("premium"), "upgrade"],
    ["downgrade en el mismo ciclo", cur("premium"), cur("base"), "downgrade"],
    ["mismo plan, otro ciclo", cur("premium"), cur("premium", "annual"), "cycle_change"],
    [
      "upgrade con otro ciclo",
      cur("base"),
      cur("premium", "quarterly"),
      "upgrade_and_cycle_change",
    ],
    ["downgrade con otro ciclo es downgrade", cur("premium"), cur("base", "annual"), "downgrade"],
    ["saltar dos planes", cur("base"), cur("pro"), "upgrade"],
  ] as const)("%s", (_n, current, requested, expected) => {
    expect(classifyPlanChange(current, requested)).toBe(expected);
  });

  it("los cinco resultados existen y las ayudas los agrupan", () => {
    expect([...PLAN_CHANGE_KINDS]).toEqual([
      "same",
      "upgrade",
      "downgrade",
      "cycle_change",
      "upgrade_and_cycle_change",
    ]);
    expect(PLAN_CHANGE_KINDS.filter(changeChargesProration)).toEqual([
      "upgrade",
      "upgrade_and_cycle_change",
    ]);
    expect(PLAN_CHANGE_KINDS.filter(changeAppliesAtPeriodEnd)).toEqual([
      "downgrade",
      "cycle_change",
      "upgrade_and_cycle_change",
    ]);
  });
});

describe("ChargeDto", () => {
  it("válido: configuración pendiente con link", () => {
    expect(ChargeDtoSchema.safeParse(charge).success).toBe(true);
  });

  it("válido: prorrateo sin variante; pagado sin link", () => {
    expect(
      ChargeDtoSchema.safeParse({ ...charge, kind: "proration", priceVariant: null }).success,
    ).toBe(true);
    expect(
      ChargeDtoSchema.safeParse({
        ...charge,
        status: "paid",
        checkoutUrl: null,
        paidAt: "2026-11-24T10:00:00.000Z",
      }).success,
    ).toBe(true);
    expect(
      ChargeDtoSchema.safeParse({
        ...charge,
        status: "waived",
        checkoutUrl: null,
        expiresAt: null,
      }).success,
    ).toBe(true);
  });

  it.each([
    ["link en un cobro vencido", { status: "expired" }],
    ["link en un cobro pagado", { status: "paid" }],
    ["link http", { checkoutUrl: "http://mercadopago.com/x" }],
    ["variante en un prorrateo", { kind: "proration" }],
    ["monto decimal", { amount: 10.5 }],
    ["moneda USD", { currency: "USD" }],
    ["ciclo desconocido", { billingCycle: "weekly" }],
    ["estado desconocido", { status: "refunded" }],
  ])("inválido: %s", (_n, override) => {
    expect(ChargeDtoSchema.safeParse({ ...charge, ...override }).success).toBe(false);
  });

  it("la lista y la respuesta validan", () => {
    expect(
      ChargeListResponseSchema.safeParse({ status: "success", data: { items: [charge] } }).success,
    ).toBe(true);
  });

  it("no expone tenantId ni ids del proveedor", () => {
    const parsed = ChargeDtoSchema.parse({ ...charge, tenantId: ID.b, providerPreferenceId: "x" });
    expect(parsed).not.toHaveProperty("tenantId");
    expect(parsed).not.toHaveProperty("providerPreferenceId");
  });
});

describe("estado de la configuración y suscripción (expand)", () => {
  it("SetupInfo: los cuatro estados; con y sin cobro", () => {
    for (const status of ["required", "pending", "paid", "waived"]) {
      expect(SetupInfoDtoSchema.safeParse({ status }).success).toBe(true);
    }
    expect(SetupInfoDtoSchema.safeParse({ status: "pending", charge }).success).toBe(true);
    expect(SetupInfoDtoSchema.safeParse({ status: "done" }).success).toBe(false);
    expect(
      SetupInfoDtoSchema.safeParse({ status: "pending", charge: { ...charge, amount: 1.5 } })
        .success,
    ).toBe(false);
  });

  const planDto = {
    slug: "premium",
    name: "Premium",
    features: [...PLAN_FEATURES.premium],
    price: { amount: 2_500_000, currency: "ARS" },
    billingCycle: "monthly",
    isSellable: true,
  };
  const subscription = {
    plan: planDto,
    status: "active",
    tenantStatus: "active",
    access: { panel: "full", site: "online", blockReason: null },
    price: { amount: 2_500_000, currency: "ARS" },
    billingCycle: "monthly",
    paymentProvider: "mercadopago",
    currentPeriodEnd: "2026-12-14",
    nextCharge: { day: "2026-12-15", price: { amount: 2_500_000, currency: "ARS" } },
    overdue: null,
    notices: [],
    availablePlans: [],
  };

  it("la respuesta anterior (sin campos nuevos) sigue siendo válida", () => {
    expect(BillingSubscriptionDtoSchema.safeParse(subscription).success).toBe(true);
    expect(PlanDtoSchema.safeParse(planDto).success).toBe(true);
  });

  it("válido: con ciclo pendiente, configuración y cobros pendientes", () => {
    const parsed = BillingSubscriptionDtoSchema.safeParse({
      ...subscription,
      billingCycle: "annual",
      pendingBillingCycle: "monthly",
      setup: { status: "paid", charge: { ...charge, status: "paid", checkoutUrl: null } },
      pendingCharges: [{ ...charge, kind: "proration", priceVariant: null }],
    });
    expect(parsed.success).toBe(true);
  });

  it("inválido: ciclo pendiente desconocido, cobro pendiente mal formado", () => {
    expect(
      BillingSubscriptionDtoSchema.safeParse({ ...subscription, pendingBillingCycle: "daily" })
        .success,
    ).toBe(false);
    expect(
      BillingSubscriptionDtoSchema.safeParse({
        ...subscription,
        pendingCharges: [{ ...charge, amount: -5 }],
      }).success,
    ).toBe(false);
  });

  it("PlanDto: precios por ciclo y arancel de configuración (válido e inválido)", () => {
    const prices = [
      { billingCycle: "monthly", amount: 2_500_000, currency: "ARS" },
      { billingCycle: "annual", amount: 25_000_000, currency: "ARS" },
    ];
    expect(
      PlanDtoSchema.safeParse({
        ...planDto,
        prices,
        setupListAmount: 30_000_000,
        setupCallAmount: 20_000_000,
      }).success,
    ).toBe(true);
    // ciclo repetido
    expect(PlanDtoSchema.safeParse({ ...planDto, prices: [prices[0], prices[0]] }).success).toBe(
      false,
    );
    // monto decimal
    expect(
      PlanDtoSchema.safeParse({ ...planDto, prices: [{ ...prices[0], amount: 1.5 }] }).success,
    ).toBe(false);
    // arancel negativo
    expect(PlanDtoSchema.safeParse({ ...planDto, setupListAmount: -1 }).success).toBe(false);
  });
});

describe("checkout (expand)", () => {
  it("el pedido anterior sigue valiendo y el ciclo por defecto es monthly", () => {
    const old = CheckoutRequestSchema.parse({ planSlug: "base" });
    expect(checkoutBillingCycle(old)).toBe("monthly");
    const withCycle = CheckoutRequestSchema.parse({ planSlug: "base", billingCycle: "annual" });
    expect(checkoutBillingCycle(withCycle)).toBe("annual");
  });

  it("inválido: ciclo desconocido y campos de más (tenantId, monto)", () => {
    expect(
      CheckoutRequestSchema.safeParse({ planSlug: "base", billingCycle: "weekly" }).success,
    ).toBe(false);
    expect(CheckoutRequestSchema.safeParse({ planSlug: "base", tenantId: ID.a }).success).toBe(
      false,
    );
    expect(CheckoutRequestSchema.safeParse({ planSlug: "base", amount: 1 }).success).toBe(false);
  });

  const url = "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=1";
  it.each([
    ["subscription", { kind: "subscription", provider: "mercadopago", checkoutUrl: url }],
    [
      "proration",
      {
        kind: "proration",
        provider: "mercadopago",
        checkoutUrl: url,
        amount: 800_000,
        currency: "ARS",
        chargeId: ID.a,
      },
    ],
    [
      "scheduled",
      {
        kind: "scheduled",
        provider: "mercadopago",
        checkoutUrl: url,
        effectiveAt: "2026-12-15T03:00:00.000Z",
      },
    ],
    ["applied", { kind: "applied" }],
  ])("resultado válido: %s", (_n, value) => {
    expect(CheckoutResultDtoSchema.safeParse(value).success).toBe(true);
  });

  it.each([
    ["sin kind", { provider: "mercadopago", checkoutUrl: url }],
    ["kind desconocido", { kind: "refund" }],
    [
      "proration sin chargeId",
      { kind: "proration", provider: "mercadopago", checkoutUrl: url, amount: 1, currency: "ARS" },
    ],
    [
      "subscription con http",
      { kind: "subscription", provider: "mercadopago", checkoutUrl: "http://x.com/a" },
    ],
    ["scheduled sin fecha", { kind: "scheduled", provider: "mercadopago", checkoutUrl: url }],
  ])("resultado inválido: %s", (_n, value) => {
    expect(CheckoutResultDtoSchema.safeParse(value).success).toBe(false);
  });

  it("compatibilidad: subscription y proration cumplen el CheckoutDto anterior", () => {
    expect(
      CheckoutDtoSchema.safeParse({
        kind: "subscription",
        provider: "mercadopago",
        checkoutUrl: url,
      }).success,
    ).toBe(true);
  });
});

describe("backoffice: configuración", () => {
  it("CreateSetupChargeRequest: válido con plan y variante", () => {
    expect(
      CreateSetupChargeRequestSchema.safeParse({ planId: ID.a, variant: "list" }).success,
    ).toBe(true);
  });

  it.each([
    ["monto de más", { planId: ID.a, variant: "list", amount: 1 }],
    ["tenantId de más", { planId: ID.a, variant: "call", tenantId: ID.b }],
    ["variante desconocida", { planId: ID.a, variant: "gratis" }],
    ["plan que no es uuid", { planId: "premium", variant: "call" }],
    ["sin variante", { planId: ID.a }],
  ])("CreateSetupChargeRequest inválido: %s", (_n, body) => {
    expect(CreateSetupChargeRequestSchema.safeParse(body).success).toBe(false);
  });

  it("WaiveSetupRequest: válido de 3 a 200 caracteres, con trim", () => {
    expect(WaiveSetupRequestSchema.parse({ reason: "  Piloto  " }).reason).toBe("Piloto");
    expect(WaiveSetupRequestSchema.safeParse({ reason: "abc" }).success).toBe(true);
    expect(WaiveSetupRequestSchema.safeParse({ reason: "a".repeat(200) }).success).toBe(true);
  });

  it.each([
    ["muy corto", { reason: "ab" }],
    ["solo espacios", { reason: "    " }],
    ["muy largo", { reason: "a".repeat(201) }],
    ["con caracteres de control", { reason: "motivo\u0000x" }],
    ["campo de más", { reason: "Piloto", tenantId: ID.a }],
    ["sin motivo", {}],
  ])("WaiveSetupRequest inválido: %s", (_n, body) => {
    expect(WaiveSetupRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe("ciclos de facturación existentes", () => {
  it("un Plan con ciclo mensual sigue válido", () => {
    expect(BillingCycleSchema.parse("monthly")).toBe("monthly");
  });
});

describe("MercadoPagoCheckoutUrlSchema (SEC-03)", () => {
  it.each([
    "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=x",
    "https://mercadopago.com.ar/subscriptions/checkout?preapproval_id=x",
    "https://mercadopago.com/x",
    "https://www.mercadopago.com/x",
  ])("válida: %s", (url) => {
    expect(MercadoPagoCheckoutUrlSchema.safeParse(url).success).toBe(true);
    expect(isMercadoPagoCheckoutUrl(url)).toBe(true);
  });

  it.each([
    ["http", "http://www.mercadopago.com.ar/x"],
    ["userinfo", "https://www.mercadopago.com.ar@evil.com/x"],
    ["credenciales", "https://user:pass@www.mercadopago.com.ar/x"],
    ["sufijo ajeno", "https://mercadopago.com.ar.evil.com"],
    ["prefijo pegado", "https://evilmercadopago.com.ar"],
    ["puerto", "https://www.mercadopago.com.ar:8443/x"],
    ["demasiado larga", `https://www.mercadopago.com.ar/${"a".repeat(2048)}`],
    ["javascript", "javascript:alert(1)"],
    ["no es URL", "no-es-una-url"],
    ["vacía", ""],
  ])("inválida: %s", (_name, url) => {
    expect(MercadoPagoCheckoutUrlSchema.safeParse(url).success).toBe(false);
    expect(isMercadoPagoCheckoutUrl(url)).toBe(false);
  });

  it("se aplica a la preferencia, al cobro y al resultado del checkout", () => {
    const evil = "https://mercadopago.com.ar.evil.com/x";
    expect(
      ProviderPreferenceSchema.safeParse({ providerPreferenceId: "1", checkoutUrl: evil }).success,
    ).toBe(false);
    expect(
      CheckoutDtoSchema.safeParse({ provider: "mercadopago", checkoutUrl: evil }).success,
    ).toBe(false);
    expect(
      CheckoutResultDtoSchema.safeParse({
        kind: "subscription",
        provider: "mercadopago",
        checkoutUrl: evil,
      }).success,
    ).toBe(false);
  });
});

describe("computeProration: entradas hostiles", () => {
  const ok = {
    currentCycleAmount: 1_000_000,
    newCycleAmount: 2_000_000,
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    today: "2026-11-15",
  };

  it("válido: devuelve un entero dentro de la diferencia", () => {
    const r = computeProration(ok);
    expect(Number.isInteger(r)).toBe(true);
    expect(r).toBeGreaterThan(0);
    expect(r).toBeLessThanOrEqual(1_000_000);
  });

  it.each(["2026-13-01", "", "x", "2026-02-30"])("fecha inválida %j lanza RangeError", (bad) => {
    expect(() => computeProration({ ...ok, periodStart: bad })).toThrow(RangeError);
    expect(() => computeProration({ ...ok, periodEnd: bad })).toThrow(RangeError);
    expect(() => computeProration({ ...ok, today: bad })).toThrow(RangeError);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    "monto %s lanza RangeError",
    (bad) => {
      expect(() => computeProration({ ...ok, currentCycleAmount: bad })).toThrow(RangeError);
      expect(() => computeProration({ ...ok, newCycleAmount: bad })).toThrow(RangeError);
    },
  );
});
