import { describe, expect, it } from "vitest";
import {
  BILLING_CURRENCIES,
  BILLING_EMAIL_FOR_EVENT,
  BILLING_NOTICE_CODES,
  BLOCK_REASONS,
  BillingEmailPayloadSchema,
  BillingSubscriptionDtoSchema,
  CheckoutDtoSchema,
  CheckoutRequestSchema,
  ExportDownloadDtoSchema,
  ExportDtoSchema,
  ExportRequestSchema,
  FEATURE_KEYS,
  FeaturesSnapshotSchema,
  GRACE_PERIOD_DAYS,
  IdempotencyKeySchema,
  LIFECYCLE_TRANSITIONS,
  MAX_BILLING_AMOUNT,
  MercadoPagoWebhookSchema,
  PAYMENT_EVENT_TYPES,
  PAYMENT_STATUSES,
  PLAN_FEATURES,
  PLAN_SELLABLE_AT_LAUNCH,
  PLAN_SLUGS,
  PaymentDtoSchema,
  PaymentListQuerySchema,
  PaymentSchema,
  PlanDtoSchema,
  PlanSchema,
  ProviderPaymentSchema,
  ProviderSubscriptionSchema,
  SUBSCRIPTION_DEADLINE_DAYS,
  SUBSCRIPTION_LIFECYCLE_EVENTS,
  SubscriptionSchema,
  TENANT_ACCESS,
  TENANT_STATUSES,
  TenantFeatureSchema,
  UpdateTenantFeaturesSchema,
  billingEmailIdempotencyKey,
  buildBillingNotices,
  buildBillingOverdue,
  buildFeaturesSnapshot,
  buildMercadoPagoExternalReference,
  buildMercadoPagoSignatureManifest,
  checkReactivation,
  checkSubscriptionTransition,
  classifyMercadoPagoWebhook,
  comparePlans,
  decimalAmountToMinorUnits,
  evaluateLifecycleByTime,
  featuresFromSnapshot,
  hasFeature,
  isExportAllowed,
  isPanelBlocked,
  lifecycleEventForPayment,
  mercadoPagoWebhookKey,
  normalizeMercadoPagoPaymentStatus,
  overdueSchedule,
  parseMercadoPagoExternalReference,
  parseMercadoPagoSignature,
  paymentApplyIdempotencyKey,
  resolveEffectiveFeatures,
  subscriptionStatusFor,
  tenantAccessFor,
  toBillingAccessDto,
  toPlanDto,
  type TenantStatus,
} from "../index.js";
import { ID, collectKeys } from "../collect-keys.fixtures.js";

const TZ = "America/Argentina/Cordoba"; // UTC-3, sin horario de verano
const at = (iso: string) => new Date(iso);

const plan = {
  id: ID.a,
  slug: "premium",
  name: "Premium",
  features: [...PLAN_FEATURES.premium],
  priceAmount: 2_500_000,
  currency: "ARS",
  billingCycle: "monthly",
  isSellable: true,
} as const;

describe("enums de facturación (una sola definición)", () => {
  it("planes, monedas y tipos de evento", () => {
    expect([...PLAN_SLUGS]).toEqual(["base", "premium", "pro", "full"]);
    expect([...BILLING_CURRENCIES]).toEqual(["ARS"]);
    expect([...PAYMENT_EVENT_TYPES]).toEqual([
      "payment",
      "subscription_authorized_payment",
      "subscription_preapproval",
    ]);
    expect([...BLOCK_REASONS]).toContain("payment_overdue");
    expect([...PAYMENT_STATUSES]).toContain("approved");
  });
});

describe("Plan y PLAN_FEATURES (D5)", () => {
  it("válido: Premium con sus features y precio entero en ARS", () => {
    expect(PlanSchema.safeParse(plan).success).toBe(true);
    expect(PlanDtoSchema.safeParse(toPlanDto(PlanSchema.parse(plan))).success).toBe(true);
  });

  it.each([
    ["precio decimal (float)", { priceAmount: 25000.5 }],
    ["precio negativo", { priceAmount: -1 }],
    ["precio por encima del tope", { priceAmount: MAX_BILLING_AMOUNT + 1 }],
    ["moneda USD (cobro en USD fuera del MVP-A)", { currency: "USD" }],
    ["feature desconocida", { features: ["blog", "ia.traduccion"] }],
    ["feature repetida", { features: ["blog", "blog"] }],
    ["plan inexistente", { slug: "gold" }],
    ["ciclo anual", { billingCycle: "yearly" }],
  ])("inválido: %s", (_label, patch) => {
    expect(PlanSchema.safeParse({ ...plan, ...patch }).success).toBe(false);
  });

  it("la tabla de D5: acumulativa, Base con blog y sin Premium, Pro/Full no vendibles", () => {
    expect(PLAN_FEATURES.base).toEqual(["blog"]);
    for (const key of [
      "i18n",
      "metrics.segmented",
      "metrics.funnel",
      "search.unmet.full",
    ] as const) {
      expect(PLAN_FEATURES.base).not.toContain(key);
      expect(PLAN_FEATURES.premium).toContain(key);
    }
    expect(PLAN_FEATURES.premium).not.toContain("management");
    expect(PLAN_FEATURES.pro).toContain("management");
    expect(PLAN_FEATURES.pro).not.toContain("ai");
    expect(PLAN_FEATURES.full).toContain("ai");
    expect(PLAN_SELLABLE_AT_LAUNCH).toEqual({ base: true, premium: true, pro: false, full: false });
    for (const slug of PLAN_SLUGS) {
      const list = PLAN_FEATURES[slug];
      expect(new Set(list).size).toBe(list.length);
      for (const key of list) expect(FEATURE_KEYS).toContain(key);
    }
    expect(comparePlans("base", "premium")).toBeLessThan(0);
    expect(comparePlans("full", "pro")).toBeGreaterThan(0);
  });
});

describe("featuresSnapshot y TenantFeature", () => {
  it("válido: snapshot versionado; inválido: versión, repetidas y claves desconocidas", () => {
    const snap = buildFeaturesSnapshot("premium", [...PLAN_FEATURES.premium, "blog"]);
    expect(FeaturesSnapshotSchema.safeParse(snap).success).toBe(true);
    expect(snap.features).toHaveLength(PLAN_FEATURES.premium.length);
    expect(FeaturesSnapshotSchema.safeParse({ ...snap, version: 2 }).success).toBe(false);
    expect(FeaturesSnapshotSchema.safeParse({ ...snap, features: ["blog", "blog"] }).success).toBe(
      false,
    );
    expect(FeaturesSnapshotSchema.safeParse({ ...snap, features: ["nope"] }).success).toBe(false);
  });

  it("compatibilidad hacia atrás: lee el arreglo pelado e ignora claves que no conoce", () => {
    expect(featuresFromSnapshot(["blog", "i18n"])).toEqual(["blog", "i18n"]);
    expect(featuresFromSnapshot({ version: 1, planSlug: "base", features: ["blog"] })).toEqual([
      "blog",
    ]);
    // Snapshot grabado por una versión más nueva: una clave futura no rompe a una réplica vieja.
    expect(featuresFromSnapshot({ version: 2, features: ["blog", "feature.del.futuro"] })).toEqual([
      "blog",
    ]);
    expect(featuresFromSnapshot(["blog", "blog"])).toEqual(["blog"]);
  });

  it.each([
    null,
    undefined,
    "blog",
    42,
    {},
    { features: "blog" },
    [1, {}, null],
    { features: [{}] },
  ])("falla cerrado ante una forma hostil: %j", (raw) => {
    expect(featuresFromSnapshot(raw)).toEqual([]);
  });

  it("no hereda claves de Object.prototype", () => {
    expect(featuresFromSnapshot(["__proto__", "constructor", "toString", "blog"])).toEqual([
      "blog",
    ]);
  });

  it("features efectivas = snapshot + filas habilitadas; una fila deshabilitada no quita la del plan", () => {
    const snapshot = buildFeaturesSnapshot("base", PLAN_FEATURES.base);
    const effective = resolveEffectiveFeatures(snapshot, [
      { featureKey: "i18n", enabled: true },
      { featureKey: "metrics.funnel", enabled: false },
      { featureKey: "blog", enabled: false },
    ]);
    expect(effective.sort()).toEqual(["blog", "i18n"]);
    expect(hasFeature(effective, "i18n")).toBe(true);
    expect(hasFeature(effective, "metrics.funnel")).toBe(false);
    expect(resolveEffectiveFeatures(null, [])).toEqual([]);
  });

  it("TenantFeature: válida y con config acotada", () => {
    const row = { tenantId: ID.a, featureKey: "i18n", enabled: true, source: "addon" };
    expect(TenantFeatureSchema.parse(row).config).toEqual({});
    expect(TenantFeatureSchema.safeParse({ ...row, config: { max: 3, label: "x" } }).success).toBe(
      true,
    );
    expect(TenantFeatureSchema.safeParse({ ...row, source: "gift" }).success).toBe(false);
    expect(TenantFeatureSchema.safeParse({ ...row, config: { nested: { a: 1 } } }).success).toBe(
      false,
    );
    const many = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, i]));
    expect(TenantFeatureSchema.safeParse({ ...row, config: many }).success).toBe(false);
  });

  it("UpdateTenantFeatures: solo addon/custom, sin repetidos y sin tenantId en el body", () => {
    const ok = { features: [{ featureKey: "i18n", enabled: true, source: "addon" }] };
    expect(UpdateTenantFeaturesSchema.safeParse(ok).success).toBe(true);
    expect(
      UpdateTenantFeaturesSchema.safeParse({
        features: [{ featureKey: "i18n", enabled: true, source: "plan" }],
      }).success,
    ).toBe(false);
    expect(
      UpdateTenantFeaturesSchema.safeParse({ features: [ok.features[0], ok.features[0]] }).success,
    ).toBe(false);
    expect(UpdateTenantFeaturesSchema.safeParse({ ...ok, tenantId: ID.b }).success).toBe(false);
  });
});

describe("Subscription y Payment", () => {
  const subscription = {
    id: ID.a,
    tenantId: ID.b,
    planId: ID.c,
    status: "active",
    featuresSnapshot: buildFeaturesSnapshot("premium", PLAN_FEATURES.premium),
    priceSnapshot: 2_500_000,
    currency: "ARS",
    billingCycle: "monthly",
    currentPeriodEnd: "2026-11-30",
    paymentProvider: "mercadopago",
    providerSubscriptionId: "2c938084726fca480172750000000000",
    createdAt: "2026-10-30T12:00:00.000Z",
    updatedAt: "2026-10-30T12:00:00.000Z",
  };

  it("válida (y piloto sin costo: período y proveedor nulos)", () => {
    expect(SubscriptionSchema.safeParse(subscription).success).toBe(true);
    expect(
      SubscriptionSchema.safeParse({
        ...subscription,
        currentPeriodEnd: null,
        providerSubscriptionId: null,
      }).success,
    ).toBe(true);
  });

  it.each([
    ["estado de tenant en vez de suscripción", { status: "blocked" }],
    ["monto decimal", { priceSnapshot: 100.5 }],
    ["moneda USD", { currency: "USD" }],
    ["fecha con hora", { currentPeriodEnd: "2026-11-30T00:00:00Z" }],
    ["fecha imposible", { currentPeriodEnd: "2026-02-30" }],
    ["fecha con offset", { createdAt: "2026-10-30T12:00:00-03:00" }],
    ["proveedor con inyección", { providerSubscriptionId: "a;b" }],
    ["proveedor no soportado", { paymentProvider: "stripe" }],
  ])("inválida: %s", (_l, patch) => {
    expect(SubscriptionSchema.safeParse({ ...subscription, ...patch }).success).toBe(false);
  });

  it("Payment: válido y sin campos de tarjeta ni pagador", () => {
    const payment = {
      id: ID.a,
      tenantId: ID.b,
      subscriptionId: ID.c,
      provider: "mercadopago",
      providerPaymentId: "1234567890",
      status: "approved",
      amount: 2_500_000,
      currency: "ARS",
      paidAt: "2026-11-30T15:00:00.000Z",
      createdAt: "2026-11-30T14:59:00.000Z",
    };
    expect(PaymentSchema.safeParse(payment).success).toBe(true);
    expect(PaymentSchema.safeParse({ ...payment, status: "paid" }).success).toBe(false);
    const keys = collectKeys(PaymentSchema).join(",").toLowerCase();
    for (const banned of ["card", "tarjeta", "payer", "email", "cvv", "token"]) {
      expect(keys).not.toContain(banned);
    }
  });

  it("subscriptionStatusFor: blocked y site_suspended siguen impagos; purged es canceled", () => {
    const expected: Record<TenantStatus, string> = {
      provisioning: "active",
      active: "active",
      past_due: "past_due",
      blocked: "past_due",
      site_suspended: "past_due",
      canceled: "canceled",
      purged: "canceled",
    };
    for (const status of TENANT_STATUSES)
      expect(subscriptionStatusFor(status)).toBe(expected[status]);
  });
});

describe("transiciones de L11", () => {
  it("cada arista del diagrama es válida", () => {
    const edges: [TenantStatus, (typeof SUBSCRIPTION_LIFECYCLE_EVENTS)[number], TenantStatus][] = [
      ["provisioning", "onboarding_completed", "active"],
      ["active", "payment_overdue", "past_due"],
      ["past_due", "payment_registered", "active"],
      ["past_due", "panel_block_due", "blocked"],
      ["blocked", "payment_registered", "active"],
      ["blocked", "site_suspension_due", "site_suspended"],
      ["site_suspended", "payment_registered", "active"],
      ["site_suspended", "cancellation_due", "canceled"],
      ["canceled", "recontracted", "active"],
      ["canceled", "purge_due", "purged"],
    ];
    for (const [from, event, to] of edges) {
      expect(checkSubscriptionTransition(from, event)).toEqual({
        ok: true,
        next: to,
        changed: true,
      });
    }
  });

  it("renovar en `active` no cambia el estado", () => {
    expect(checkSubscriptionTransition("active", "payment_registered")).toEqual({
      ok: true,
      next: "active",
      changed: false,
    });
  });

  it("aristas inexistentes: INVALID_TRANSITION (purged no sale; canceled no vuelve por un pago; no se salta de estado)", () => {
    for (const event of SUBSCRIPTION_LIFECYCLE_EVENTS) {
      expect(checkSubscriptionTransition("purged", event)).toEqual({
        ok: false,
        code: "INVALID_TRANSITION",
      });
    }
    expect(checkSubscriptionTransition("canceled", "payment_registered").ok).toBe(false);
    expect(checkSubscriptionTransition("active", "site_suspension_due").ok).toBe(false);
    expect(checkSubscriptionTransition("past_due", "cancellation_due").ok).toBe(false);
    expect(checkSubscriptionTransition("provisioning", "payment_overdue").ok).toBe(false);
  });

  it("la tabla cubre todos los estados del tenant", () => {
    expect(Object.keys(LIFECYCLE_TRANSITIONS).sort()).toEqual([...TENANT_STATUSES].sort());
  });
});

describe("plazos por tiempo con reloj inyectado (FUN-10)", () => {
  // Período pagado hasta el 2026-11-30 (inclusive): día 0 = 2026-12-01.
  const base = { currentPeriodEnd: "2026-11-30", timezone: TZ };

  it("fechas de cada hito (D11)", () => {
    expect(overdueSchedule("2026-11-30")).toEqual({
      overdueSince: "2026-12-01",
      panelBlockOn: "2026-12-08",
      siteSuspensionOn: "2026-12-16",
      cancellationOn: "2026-12-31",
      purgeOn: "2027-05-30",
    });
    expect(SUBSCRIPTION_DEADLINE_DAYS).toEqual({
      panelBlock: 7,
      siteSuspension: 15,
      cancellation: 30,
      purge: 180,
    });
    expect(GRACE_PERIOD_DAYS).toBe(7);
  });

  const cases: [string, TenantStatus, string, TenantStatus][] = [
    ["con cobertura (último día pagado)", "active", "2026-11-30T23:00:00-03:00", "active"],
    ["día 0 -> past_due", "active", "2026-12-01T00:00:00-03:00", "past_due"],
    ["día 6 sigue past_due (gracia)", "past_due", "2026-12-07T12:00:00-03:00", "past_due"],
    ["día 7 -> blocked", "past_due", "2026-12-08T00:00:00-03:00", "blocked"],
    ["día 14 sigue blocked", "blocked", "2026-12-15T23:59:00-03:00", "blocked"],
    ["día 15 -> site_suspended", "blocked", "2026-12-16T00:00:00-03:00", "site_suspended"],
    [
      "día 29 sigue site_suspended",
      "site_suspended",
      "2026-12-30T23:59:00-03:00",
      "site_suspended",
    ],
    ["día 30 -> canceled", "site_suspended", "2026-12-31T00:00:00-03:00", "canceled"],
    ["día 179 sigue canceled", "canceled", "2027-05-29T12:00:00-03:00", "canceled"],
    ["día 180 -> purged", "canceled", "2027-05-30T00:00:00-03:00", "purged"],
  ];
  it.each(cases)("%s", (_label, status, now, expected) => {
    expect(evaluateLifecycleByTime({ status, now: at(now), ...base }).final).toBe(expected);
  });

  it("el corte de día es el de la zona del tenant, no el UTC", () => {
    // 02:30Z del 1/12 = 23:30 del 30/11 en Córdoba: todavía hay cobertura.
    expect(
      evaluateLifecycleByTime({ status: "active", now: at("2026-12-01T02:30:00Z"), ...base }).final,
    ).toBe("active");
    // 03:00Z = 00:00 del 1/12 en Córdoba: día 0.
    expect(
      evaluateLifecycleByTime({ status: "active", now: at("2026-12-01T03:00:00Z"), ...base }).final,
    ).toBe("past_due");
  });

  it("si el job estuvo caído, devuelve todos los pasos pendientes, en orden", () => {
    const result = evaluateLifecycleByTime({
      status: "active",
      now: at("2026-12-20T12:00:00-03:00"),
      ...base,
    });
    expect(result.steps.map((s) => s.event)).toEqual([
      "payment_overdue",
      "panel_block_due",
      "site_suspension_due",
    ]);
    expect(result.steps.map((s) => [s.from, s.to])).toEqual([
      ["active", "past_due"],
      ["past_due", "blocked"],
      ["blocked", "site_suspended"],
    ]);
    expect(result.final).toBe("site_suspended");
  });

  it("piloto sin costo (sin período), provisioning y purged nunca vencen", () => {
    const far = at("2030-01-01T00:00:00Z");
    expect(
      evaluateLifecycleByTime({ status: "active", currentPeriodEnd: null, now: far, timezone: TZ })
        .steps,
    ).toEqual([]);
    expect(evaluateLifecycleByTime({ status: "provisioning", now: far, ...base }).steps).toEqual(
      [],
    );
    expect(evaluateLifecycleByTime({ status: "purged", now: far, ...base }).steps).toEqual([]);
  });

  it("cada paso de tiempo tiene su aviso, salvo purge_due", () => {
    expect(BILLING_EMAIL_FOR_EVENT.payment_overdue).toBe("subscription_past_due");
    expect(BILLING_EMAIL_FOR_EVENT.panel_block_due).toBe("subscription_panel_blocked");
    expect(BILLING_EMAIL_FOR_EVENT.site_suspension_due).toBe("subscription_site_suspended");
    expect(BILLING_EMAIL_FOR_EVENT.cancellation_due).toBe("subscription_canceled");
    expect(BILLING_EMAIL_FOR_EVENT.purge_due).toBeUndefined();
  });
});

describe("pagos y reactivación (SEC-03)", () => {
  it("solo un pago aprobado registra el pago; ninguno de los otros estados cambia nada", () => {
    for (const status of ["past_due", "blocked", "site_suspended", "active"] as const) {
      expect(lifecycleEventForPayment("approved", status)).toBe("payment_registered");
    }
    for (const paymentStatus of PAYMENT_STATUSES.filter((s) => s !== "approved")) {
      for (const status of TENANT_STATUSES) {
        expect(lifecycleEventForPayment(paymentStatus, status)).toBeNull();
      }
    }
    // Aprobado en canceled/purged/provisioning: no reactiva por sí solo.
    for (const status of ["canceled", "purged", "provisioning"] as const) {
      expect(lifecycleEventForPayment("approved", status)).toBeNull();
    }
  });

  const base = { currentPeriodEnd: "2026-11-30", timezone: TZ };
  it("past_due, blocked y site_suspended vuelven a active con un pago", () => {
    for (const status of ["past_due", "blocked", "site_suspended"] as const) {
      expect(checkReactivation({ status, now: at("2026-12-20T12:00:00Z"), ...base })).toEqual({
        ok: true,
        event: "payment_registered",
        next: "active",
      });
    }
  });

  it("canceled se recontrata antes del día 180 y no después", () => {
    expect(
      checkReactivation({ status: "canceled", now: at("2027-05-29T12:00:00-03:00"), ...base }),
    ).toEqual({
      ok: true,
      event: "recontracted",
      next: "active",
    });
    expect(
      checkReactivation({ status: "canceled", now: at("2027-05-30T00:00:00-03:00"), ...base }),
    ).toEqual({
      ok: false,
      code: "INVALID_TRANSITION",
      reason: "window_expired",
    });
  });

  it("active, provisioning y purged no se reactivan", () => {
    for (const status of ["active", "provisioning", "purged"] as const) {
      expect(checkReactivation({ status, now: at("2026-12-20T12:00:00Z"), ...base })).toMatchObject(
        {
          ok: false,
          reason: "not_reactivable",
        },
      );
    }
  });
});

describe("bloqueo del tenant (D11, H1 de D21)", () => {
  it("blocked: panel solo con pantalla de pago, sitio online, métricas y avisos de leads siguen", () => {
    expect(tenantAccessFor("blocked")).toEqual({
      panel: "payment_only",
      site: "online",
      collectsMetrics: true,
      notifiesLeads: true,
      blockReason: "payment_overdue",
    });
  });

  it("site_suspended: sitio 503 y sin métricas ni avisos; canceled y purged: sin sitio", () => {
    expect(TENANT_ACCESS.site_suspended).toMatchObject({
      panel: "payment_only",
      site: "suspended",
      collectsMetrics: false,
      notifiesLeads: false,
    });
    expect(TENANT_ACCESS.canceled).toMatchObject({ panel: "payment_only", site: "not_live" });
    expect(TENANT_ACCESS.purged.panel).toBe("none");
  });

  it("active y past_due operan normal; coincide con validateSubscription de la API", () => {
    expect(isPanelBlocked("active")).toBe(false);
    expect(isPanelBlocked("past_due")).toBe(false);
    expect(isPanelBlocked("provisioning")).toBe(false);
    for (const status of ["blocked", "site_suspended", "canceled", "purged"] as const) {
      expect(isPanelBlocked(status)).toBe(true);
    }
    expect(Object.keys(TENANT_ACCESS).sort()).toEqual([...TENANT_STATUSES].sort());
  });

  it("solo el estado limitado lleva motivo de bloqueo", () => {
    for (const status of TENANT_STATUSES) {
      expect(toBillingAccessDto(status).blockReason === null).toBe(!isPanelBlocked(status));
    }
  });
});

describe("avisos de pago vencido (P8)", () => {
  const input = { currentPeriodEnd: "2026-11-30" } as const;
  it("past_due avisa con la fecha de bloqueo; blocked, con la de suspensión del sitio", () => {
    expect(buildBillingNotices({ status: "past_due", ...input })).toEqual([
      {
        code: "payment_past_due",
        severity: "warning",
        since: "2026-12-01",
        deadline: "2026-12-08",
      },
    ]);
    expect(buildBillingNotices({ status: "blocked", ...input })).toEqual([
      { code: "panel_blocked", severity: "error", since: "2026-12-01", deadline: "2026-12-16" },
    ]);
    expect(buildBillingNotices({ status: "canceled", ...input })[0]?.deadline).toBe("2027-05-30");
  });

  it("sin aviso si está al día o exento", () => {
    expect(buildBillingNotices({ status: "active", ...input })).toEqual([]);
    expect(buildBillingNotices({ status: "blocked", currentPeriodEnd: null })).toEqual([]);
    expect(BILLING_NOTICE_CODES).toHaveLength(4);
  });

  it("resumen de plazos de la deuda", () => {
    expect(
      buildBillingOverdue({
        status: "blocked",
        now: at("2026-12-10T12:00:00-03:00"),
        timezone: TZ,
        ...input,
      }),
    ).toEqual({
      since: "2026-12-01",
      daysOverdue: 9,
      panelBlockOn: "2026-12-08",
      siteSuspensionOn: "2026-12-16",
      cancellationOn: "2026-12-31",
      purgeOn: "2027-05-30",
    });
    expect(
      buildBillingOverdue({
        status: "active",
        now: at("2026-12-10T12:00:00Z"),
        timezone: TZ,
        ...input,
      }),
    ).toBeNull();
  });
});

describe("DTOs del panel (P8)", () => {
  const planDto = toPlanDto(PlanSchema.parse(plan));
  const dto = {
    plan: planDto,
    status: "past_due",
    tenantStatus: "blocked",
    access: toBillingAccessDto("blocked"),
    price: { amount: 2_500_000, currency: "ARS" },
    billingCycle: "monthly",
    paymentProvider: "mercadopago",
    currentPeriodEnd: "2026-11-30",
    nextCharge: null,
    overdue: buildBillingOverdue({
      status: "blocked",
      currentPeriodEnd: "2026-11-30",
      now: at("2026-12-10T12:00:00-03:00"),
      timezone: TZ,
    }),
    notices: buildBillingNotices({ status: "blocked", currentPeriodEnd: "2026-11-30" }),
    availablePlans: [
      toPlanDto(
        PlanSchema.parse({ ...plan, id: ID.b, slug: "base", name: "Base", features: ["blog"] }),
      ),
    ],
  };

  it("válido", () => {
    expect(BillingSubscriptionDtoSchema.safeParse(dto).success).toBe(true);
  });

  it("inválido: tenantStatus desconocido, precio float y deuda con fecha mal formada", () => {
    expect(BillingSubscriptionDtoSchema.safeParse({ ...dto, tenantStatus: "frozen" }).success).toBe(
      false,
    );
    expect(
      BillingSubscriptionDtoSchema.safeParse({ ...dto, price: { amount: 1.5, currency: "ARS" } })
        .success,
    ).toBe(false);
    expect(
      BillingSubscriptionDtoSchema.safeParse({
        ...dto,
        overdue: { ...dto.overdue, since: "01/12/2026" },
      }).success,
    ).toBe(false);
  });

  it("descarta campos que no declara (nada de tenantId ni ids de MP)", () => {
    const parsed = BillingSubscriptionDtoSchema.parse({
      ...dto,
      tenantId: ID.a,
      providerSubscriptionId: "x",
    });
    expect(parsed).not.toHaveProperty("tenantId");
    expect(parsed).not.toHaveProperty("providerSubscriptionId");
    const keys = collectKeys(BillingSubscriptionDtoSchema);
    for (const banned of ["tenantId", "providerSubscriptionId", "token", "password"]) {
      expect(keys).not.toContain(banned);
    }
  });

  it("historial: fila válida, estado inválido y paginación acotada", () => {
    const row = {
      id: ID.a,
      status: "approved",
      price: { amount: 2_500_000, currency: "ARS" },
      reference: "1234567890",
      paidAt: "2026-11-30T15:00:00.000Z",
      createdAt: "2026-11-30T14:59:00.000Z",
    };
    expect(PaymentDtoSchema.safeParse(row).success).toBe(true);
    expect(PaymentDtoSchema.safeParse({ ...row, status: "paid" }).success).toBe(false);
    expect(PaymentListQuerySchema.parse({}).page).toBe(1);
    expect(PaymentListQuerySchema.safeParse({ pageSize: "9999" }).success).toBe(false);
  });

  it("checkout: solo el plan; rechaza tenantId, precio y planes inexistentes", () => {
    expect(CheckoutRequestSchema.safeParse({ planSlug: "premium" }).success).toBe(true);
    expect(CheckoutRequestSchema.safeParse({ planSlug: "premium", tenantId: ID.a }).success).toBe(
      false,
    );
    expect(CheckoutRequestSchema.safeParse({ planSlug: "premium", price: 1 }).success).toBe(false);
    expect(CheckoutRequestSchema.safeParse({ planSlug: "gold" }).success).toBe(false);
    expect(
      CheckoutDtoSchema.safeParse({
        provider: "mercadopago",
        checkoutUrl: "https://www.mercadopago.com.ar/subscriptions/checkout?x=1",
      }).success,
    ).toBe(true);
    for (const url of ["http://mp.test/x", "javascript:alert(1)", "//evil.test", "no es url"]) {
      expect(
        CheckoutDtoSchema.safeParse({ provider: "mercadopago", checkoutUrl: url }).success,
      ).toBe(false);
    }
  });
});

describe("exportación a pedido", () => {
  it("solicitud: por defecto todo en CSV; inválida con vacío, repetidos, formato y tenantId", () => {
    expect(ExportRequestSchema.parse({})).toEqual({
      datasets: ["properties", "listings", "leads", "posts"],
      format: "csv",
    });
    expect(ExportRequestSchema.safeParse({ datasets: ["leads"] }).success).toBe(true);
    expect(ExportRequestSchema.safeParse({ datasets: [] }).success).toBe(false);
    expect(ExportRequestSchema.safeParse({ datasets: ["leads", "leads"] }).success).toBe(false);
    expect(ExportRequestSchema.safeParse({ datasets: ["users"] }).success).toBe(false);
    expect(ExportRequestSchema.safeParse({ format: "xlsx" }).success).toBe(false);
    expect(ExportRequestSchema.safeParse({ tenantId: ID.a }).success).toBe(false);
  });

  it("estado: válido sin URL; la descarga exige https", () => {
    const dto = {
      id: ID.a,
      status: "ready",
      datasets: ["leads"],
      format: "csv",
      requestedByRole: "owner",
      requestedAt: "2026-12-01T10:00:00.000Z",
      readyAt: "2026-12-01T10:05:00.000Z",
      expiresAt: "2026-12-08T10:05:00.000Z",
    };
    expect(ExportDtoSchema.safeParse(dto).success).toBe(true);
    expect(ExportDtoSchema.safeParse({ ...dto, status: "done" }).success).toBe(false);
    const keys = collectKeys(ExportDtoSchema);
    for (const banned of ["url", "tenantId", "content", "error"])
      expect(keys).not.toContain(banned);
    const iso = "2026-12-01T10:20:00.000Z";
    expect(
      ExportDownloadDtoSchema.safeParse({
        url: "https://files.example.test/x?sig=1",
        expiresAt: iso,
      }).success,
    ).toBe(true);
    expect(
      ExportDownloadDtoSchema.safeParse({ url: "http://files.example.test/x", expiresAt: iso })
        .success,
    ).toBe(false);
  });

  it("se puede pedir hasta antes del día 180; purged no", () => {
    const base = { currentPeriodEnd: "2026-11-30", timezone: TZ } as const;
    expect(isExportAllowed({ status: "active", now: at("2026-12-01T00:00:00Z"), ...base })).toBe(
      true,
    );
    expect(
      isExportAllowed({ status: "canceled", now: at("2027-05-29T12:00:00-03:00"), ...base }),
    ).toBe(true);
    expect(
      isExportAllowed({ status: "canceled", now: at("2027-05-30T00:00:00-03:00"), ...base }),
    ).toBe(false);
    expect(isExportAllowed({ status: "purged", now: at("2026-12-01T00:00:00Z"), ...base })).toBe(
      false,
    );
  });
});

describe("Mercado Pago: webhook (SEC-03)", () => {
  const body = {
    type: "payment",
    action: "payment.updated",
    live_mode: true,
    data: { id: "123456" },
  };

  it("válido: se clasifica y se queda solo con lo necesario", () => {
    expect(
      classifyMercadoPagoWebhook({
        ...body,
        id: 99,
        user_id: "1",
        api_version: "v1",
        date_created: "x",
        data: { id: 123456, extra: 1 },
      }),
    ).toEqual({
      kind: "supported",
      type: "payment",
      action: "payment.updated",
      dataId: "123456",
      liveMode: true,
    });
    expect(MercadoPagoWebhookSchema.parse({ ...body, user_id: "1" })).not.toHaveProperty("user_id");
  });

  it("tipos que no usamos se ignoran (200 sin cambios); los soportados son los tres definidos", () => {
    expect(classifyMercadoPagoWebhook({ type: "plan", data: { id: "1" } })).toEqual({
      kind: "ignored",
      type: "plan",
    });
    for (const type of PAYMENT_EVENT_TYPES) {
      expect(classifyMercadoPagoWebhook({ type, data: { id: "abc123" } }).kind).toBe("supported");
    }
  });

  it.each([
    ["null", null],
    ["texto", "payment"],
    ["arreglo", [body]],
    ["sin data", { type: "payment" }],
    ["data nula", { type: "payment", data: null }],
    ["data.id vacío", { type: "payment", data: { id: "" } }],
    ["data.id con separadores del manifiesto", { type: "payment", data: { id: "1;request-id:x" } }],
    ["data.id con ruta", { type: "payment", data: { id: "../../admin" } }],
    ["data.id objeto", { type: "payment", data: { id: { $ne: null } } }],
    ["data.id float", { type: "payment", data: { id: 1.5 } }],
    ["data.id negativo", { type: "payment", data: { id: -1 } }],
    ["data.id enorme", { type: "payment", data: { id: "9".repeat(65) } }],
    ["type numérico", { type: 5, data: { id: "1" } }],
    ["type vacío", { type: "", data: { id: "1" } }],
    ["action gigante", { type: "payment", action: "a".repeat(65), data: { id: "1" } }],
    ["live_mode texto", { type: "payment", live_mode: "true", data: { id: "1" } }],
  ])("hostil: %s -> invalid", (_label, hostile) => {
    expect(classifyMercadoPagoWebhook(hostile)).toEqual({ kind: "invalid" });
  });

  it("__proto__ en el cuerpo no contamina ni pasa al resultado", () => {
    const hostile = JSON.parse(
      '{"type":"payment","data":{"id":"1"},"__proto__":{"polluted":true}}',
    ) as unknown;
    const result = classifyMercadoPagoWebhook(hostile);
    expect(result.kind).toBe("supported");
    expect(result).not.toHaveProperty("polluted");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("claves de idempotencia: ASCII, acotadas y distintas por estado", () => {
    const key = mercadoPagoWebhookKey({
      type: "payment",
      action: "payment.updated",
      dataId: "123456",
    });
    expect(key).toBe("mp:webhook:payment:payment.updated:123456");
    expect(mercadoPagoWebhookKey({ type: "payment", action: null, dataId: "1" })).toBe(
      "mp:webhook:payment:none:1",
    );
    expect(IdempotencyKeySchema.safeParse(key).success).toBe(true);
    const apply = paymentApplyIdempotencyKey("123456", "approved");
    expect(apply).toBe("mp:payment:123456:approved");
    expect(apply).not.toBe(paymentApplyIdempotencyKey("123456", "rejected"));
    expect(IdempotencyKeySchema.safeParse(apply).success).toBe(true);
  });
});

describe("Mercado Pago: firma", () => {
  const hex = "a".repeat(64);
  it("interpreta ts y v1 (v1 en minúsculas)", () => {
    expect(parseMercadoPagoSignature(`ts=1704908010,v1=${hex.toUpperCase()}`)).toEqual({
      ts: "1704908010",
      v1: hex,
    });
    expect(parseMercadoPagoSignature(` ts=1704908010 , v1=${hex}`)).toEqual({
      ts: "1704908010",
      v1: hex,
    });
  });

  it.each([
    ["ausente", undefined],
    ["vacía", ""],
    ["sin v1", "ts=1704908010"],
    ["sin ts", `v1=${"a".repeat(64)}`],
    ["v1 corto", "ts=1,v1=abc"],
    ["v1 no hexadecimal", `ts=1,v1=${"z".repeat(64)}`],
    ["ts no numérico", `ts=abc,v1=${"a".repeat(64)}`],
    ["clave repetida", `ts=1,ts=2,v1=${"a".repeat(64)}`],
    ["clave extra", `ts=1,v1=${"a".repeat(64)},v2=x`],
    ["sin igual", "ts1,v1"],
    ["gigante", `ts=1,v1=${"a".repeat(500)}`],
  ])("firma mal formada (%s) -> null", (_label, header) => {
    expect(parseMercadoPagoSignature(header)).toBeNull();
  });

  it("manifiesto: formato de MP, y sin inyección de campos", () => {
    expect(
      buildMercadoPagoSignatureManifest({ dataId: "ABC123", requestId: "req-1", ts: "170" }),
    ).toBe("id:abc123;request-id:req-1;ts:170;");
    expect(buildMercadoPagoSignatureManifest({ dataId: null, requestId: "req-1", ts: "170" })).toBe(
      "request-id:req-1;ts:170;",
    );
    expect(
      buildMercadoPagoSignatureManifest({ dataId: "1;request-id:x", requestId: "r", ts: "1" }),
    ).toBeNull();
    expect(
      buildMercadoPagoSignatureManifest({ dataId: "1", requestId: "r;ts:9", ts: "1" }),
    ).toBeNull();
    expect(
      buildMercadoPagoSignatureManifest({ dataId: "1", requestId: undefined, ts: "1" }),
    ).toBeNull();
    expect(buildMercadoPagoSignatureManifest({ dataId: "1", requestId: "r", ts: "1;" })).toBeNull();
  });
});

describe("Mercado Pago: consulta del pago y de la suscripción", () => {
  const payment = {
    providerPaymentId: 123456,
    status: "approved",
    amount: 2_500_000,
    currency: "ARS",
    externalReference: buildMercadoPagoExternalReference(ID.a),
    providerSubscriptionId: "2c938084726fca480172750000000000",
    createdAt: "2026-11-30T14:59:00.000Z",
    approvedAt: "2026-11-30T15:00:00.000Z",
  };

  it("válido: normaliza el id a texto", () => {
    expect(ProviderPaymentSchema.parse(payment).providerPaymentId).toBe("123456");
  });

  it.each([
    ["monto float", { amount: 25000.5 }],
    ["moneda USD", { currency: "USD" }],
    ["estado crudo de MP", { status: "in_process" }],
    ["fecha con offset", { approvedAt: "2026-11-30T12:00:00-03:00" }],
    ["id de pago con separadores", { providerPaymentId: "1;2" }],
  ])("inválido: %s", (_l, patch) => {
    expect(ProviderPaymentSchema.safeParse({ ...payment, ...patch }).success).toBe(false);
  });

  it("no declara datos de tarjeta ni del pagador", () => {
    const keys = collectKeys(ProviderPaymentSchema).join(",").toLowerCase();
    for (const banned of ["card", "payer", "email", "identification", "phone", "token", "bin"]) {
      expect(keys).not.toContain(banned);
    }
    expect(
      ProviderPaymentSchema.parse({
        ...payment,
        payer: { email: "a@b.c" },
        card: { last_four_digits: "1234" },
      }),
    ).not.toHaveProperty("payer");
  });

  it("estados crudos de MP -> estados de SmartProp; los desconocidos no se aplican", () => {
    expect(normalizeMercadoPagoPaymentStatus("approved")).toBe("approved");
    for (const raw of ["pending", "authorized", "in_process", "in_mediation"]) {
      expect(normalizeMercadoPagoPaymentStatus(raw)).toBe("pending");
    }
    expect(normalizeMercadoPagoPaymentStatus("rejected")).toBe("rejected");
    expect(normalizeMercadoPagoPaymentStatus("charged_back")).toBe("charged_back");
    for (const raw of ["paid", "APPROVED", "__proto__", "constructor", 1, null, undefined]) {
      expect(normalizeMercadoPagoPaymentStatus(raw)).toBeNull();
    }
  });

  it("referencia externa: ida y vuelta; lo que no es `sub:<uuid>` se descarta", () => {
    const ref = buildMercadoPagoExternalReference(ID.a);
    expect(parseMercadoPagoExternalReference(ref)).toBe(ID.a);
    for (const bad of ["", "sub:", `tenant:${ID.a}`, `sub:${ID.a};x`, `sub:${ID.a}\n`, null, 5]) {
      expect(parseMercadoPagoExternalReference(bad)).toBeNull();
    }
  });

  it("suscripción de MP: válida e inválida", () => {
    const sub = {
      providerSubscriptionId: "2c938084726fca480172750000000000",
      status: "authorized",
      amount: 2_500_000,
      currency: "ARS",
      externalReference: buildMercadoPagoExternalReference(ID.a),
      nextPaymentDay: "2026-12-30",
    };
    expect(ProviderSubscriptionSchema.safeParse(sub).success).toBe(true);
    expect(ProviderSubscriptionSchema.safeParse({ ...sub, status: "active" }).success).toBe(false);
    expect(
      ProviderSubscriptionSchema.safeParse({ ...sub, nextPaymentDay: "2026-12-30T00:00:00Z" })
        .success,
    ).toBe(false);
  });

  it("montos decimales de MP -> unidad mínima entera", () => {
    expect(decimalAmountToMinorUnits(25000)).toBe(2_500_000);
    expect(decimalAmountToMinorUnits(15000.5)).toBe(1_500_050);
    expect(decimalAmountToMinorUnits(0.29)).toBe(29);
    expect(decimalAmountToMinorUnits(0)).toBe(0);
    for (const bad of [10.005, -1, Number.NaN, Number.POSITIVE_INFINITY, 1e12]) {
      expect(decimalAmountToMinorUnits(bad)).toBeNull();
    }
  });
});

describe("avisos de facturación por outbox (solo IDs)", () => {
  const sub = { template: "subscription_panel_blocked", subscriptionId: ID.a };

  it("válidos: aviso de suscripción y exportación lista", () => {
    expect(BillingEmailPayloadSchema.safeParse(sub).success).toBe(true);
    expect(
      BillingEmailPayloadSchema.safeParse({ template: "export_ready", exportId: ID.b }).success,
    ).toBe(true);
  });

  it.each([
    ["email del dueño", { ...sub, email: "dueno@inmo.test" }],
    ["monto", { ...sub, amount: 100 }],
    ["tenantId", { ...sub, tenantId: ID.b }],
    ["plantilla desconocida", { ...sub, template: "marketing" }],
    ["subscriptionId que no es uuid", { ...sub, subscriptionId: "x" }],
    [
      "export_ready con subscriptionId en vez de exportId",
      { template: "export_ready", subscriptionId: ID.a },
    ],
    ["aviso de suscripción con exportId", { template: "subscription_past_due", exportId: ID.a }],
  ])("rechaza: %s", (_l, payload) => {
    expect(BillingEmailPayloadSchema.safeParse(payload).success).toBe(false);
  });

  it("claves de idempotencia: una por ciclo y plantilla; válidas y acotadas", () => {
    const payload = BillingEmailPayloadSchema.parse(sub);
    const key = billingEmailIdempotencyKey(payload, "2026-12-01");
    expect(key).toBe(`billing:${ID.a}:subscription_panel_blocked:2026-12-01`);
    expect(key).not.toBe(billingEmailIdempotencyKey(payload, "2027-01-01"));
    expect(IdempotencyKeySchema.safeParse(key).success).toBe(true);
    const exp = billingEmailIdempotencyKey({ template: "export_ready", exportId: ID.b });
    expect(exp).toBe(`billing:export:${ID.b}:ready`);
    expect(IdempotencyKeySchema.safeParse(exp).success).toBe(true);
  });
});
