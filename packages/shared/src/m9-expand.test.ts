import { describe, expect, it } from "vitest";
import {
  BillingSubscriptionDtoSchema,
  ERROR_CODES,
  EXPORT_LIST_MAX,
  ErrorCodeSchema,
  ExportDtoSchema,
  ExportListDtoSchema,
  ExportListResponseSchema,
  MAX_EXPORT_DOWNLOADS,
  OnboardingRunDtoSchema,
  OnboardingRunNullableResponseSchema,
  OnboardingRunResponseSchema,
  ApiFailSchema,
  toBillingAccessDto,
  buildBillingNotices,
  toPlanDto,
  PlanSchema,
} from "./index.js";
import { NOW_ISO, RUN_ID, T_ID, allStepsSucceeded } from "./admin/admin.fixtures.js";

const ID = "550e8400-e29b-41d4-a716-446655440001";

describe("BillingSubscriptionDto: timezone, pendingPlanSlug y pendingStartsAt (expand)", () => {
  const plan = toPlanDto(
    PlanSchema.parse({
      id: ID,
      slug: "premium",
      name: "Premium",
      features: ["blog"],
      priceAmount: 1,
      currency: "ARS",
      billingCycle: "monthly",
      isSellable: true,
    }),
  );
  const base = {
    plan,
    status: "active",
    tenantStatus: "active",
    access: toBillingAccessDto("active"),
    price: { amount: 2_500_000, currency: "ARS" },
    billingCycle: "monthly",
    paymentProvider: "mercadopago",
    currentPeriodEnd: "2026-11-30",
    nextCharge: null,
    overdue: null,
    notices: buildBillingNotices({ status: "active", currentPeriodEnd: "2026-11-30" }),
    availablePlans: [],
  };

  it("una respuesta anterior (sin los campos nuevos) sigue siendo válida y los nuevos salen ausentes (o null)", () => {
    const r = BillingSubscriptionDtoSchema.parse(base);
    expect(r.timezone).toBeUndefined();
    expect(r.pendingPlanSlug ?? null).toBeNull();
    expect(r.pendingStartsAt ?? null).toBeNull();
  });

  it("null explícito también vale (sin cambio programado)", () => {
    expect(
      BillingSubscriptionDtoSchema.safeParse({
        ...base,
        pendingPlanSlug: null,
        pendingStartsAt: null,
      }).success,
    ).toBe(true);
  });

  it("válido con cambio de plan programado", () => {
    const r = BillingSubscriptionDtoSchema.safeParse({
      ...base,
      timezone: "America/Argentina/Cordoba",
      pendingPlanSlug: "base",
      pendingStartsAt: "2026-12-01",
    });
    expect(r.success).toBe(true);
  });

  it.each([
    ["zona horaria inexistente", { timezone: "Marte/Olimpo" }],
    ["zona horaria sin área", { timezone: "Cordoba" }],
    ["plan pendiente inexistente", { pendingPlanSlug: "gold" }],
    ["día pendiente con hora", { pendingStartsAt: "2026-12-01T00:00:00Z" }],
    ["día pendiente inválido", { pendingStartsAt: "2026-13-45" }],
    ["día pendiente en texto", { pendingStartsAt: "mañana" }],
  ])("rechaza %s", (_caso, patch) => {
    expect(BillingSubscriptionDtoSchema.safeParse({ ...base, ...patch }).success).toBe(false);
  });
});

describe("errores del checkout y de la exportación (expand)", () => {
  it.each([
    "PLAN_NOT_FOUND",
    "PLAN_NOT_SELLABLE",
    "EXPORT_ALREADY_ACTIVE",
    "EXPORT_DOWNLOAD_LIMIT_REACHED",
  ])("%s es un código válido, único y viaja en el sobre", (code) => {
    expect(ErrorCodeSchema.safeParse(code).success).toBe(true);
    expect(ERROR_CODES.filter((c) => c === code)).toHaveLength(1);
    expect(ApiFailSchema.safeParse({ status: "fail", message: "x", code }).success).toBe(true);
  });

  it("los dos 409 de exportación y los dos 422 de checkout son distintos entre sí y de CONFLICT", () => {
    const codes = [
      "PLAN_NOT_FOUND",
      "PLAN_NOT_SELLABLE",
      "EXPORT_ALREADY_ACTIVE",
      "EXPORT_DOWNLOAD_LIMIT_REACHED",
      "CONFLICT",
      "VALIDATION_ERROR",
    ];
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("un código inventado se sigue rechazando", () => {
    expect(ErrorCodeSchema.safeParse("PLAN_UNKNOWN").success).toBe(false);
  });
});

describe("ExportDto: downloadsRemaining y downloadLimit (expand)", () => {
  const dto = {
    id: ID,
    status: "ready",
    datasets: ["leads"],
    format: "csv",
    requestedByRole: "superadmin",
    requestedAt: NOW_ISO,
    readyAt: NOW_ISO,
    expiresAt: NOW_ISO,
  };

  it("MAX_EXPORT_DOWNLOADS es 3", () => {
    expect(MAX_EXPORT_DOWNLOADS).toBe(3);
  });

  it("un DTO anterior (sin los campos) sigue válido", () => {
    const r = ExportDtoSchema.parse(dto);
    expect(r.downloadsRemaining).toBeUndefined();
    expect(r.downloadLimit).toBeUndefined();
  });

  it("válido con el contador, también en el tope y agotado", () => {
    for (const downloadsRemaining of [3, 2, 0]) {
      expect(
        ExportDtoSchema.safeParse({ ...dto, downloadsRemaining, downloadLimit: 3 }).success,
      ).toBe(true);
    }
  });

  it.each([
    ["restantes negativas", { downloadsRemaining: -1 }],
    ["restantes mayores al tope", { downloadsRemaining: 4 }],
    ["restantes decimales", { downloadsRemaining: 1.5 }],
    ["tope 0", { downloadLimit: 0 }],
    ["tope mayor al máximo", { downloadLimit: 4 }],
    ["texto", { downloadsRemaining: "3" }],
  ])("rechaza %s", (_caso, patch) => {
    expect(ExportDtoSchema.safeParse({ ...dto, ...patch }).success).toBe(false);
  });

  it("no expone la URL de descarga", () => {
    const r = ExportDtoSchema.parse({ ...dto, url: "https://x.test/f.csv", downloadsRemaining: 2 });
    expect(r).not.toHaveProperty("url");
  });
});

describe("GET /admin/tenants/:id/exports", () => {
  const item = (patch: Record<string, unknown> = {}) => ({
    id: ID,
    status: "ready",
    datasets: ["leads", "posts"],
    format: "csv",
    requestedByRole: "superadmin",
    requestedAt: "2026-11-15T12:00:00.000Z",
    readyAt: "2026-11-15T12:01:00.000Z",
    expiresAt: "2026-11-22T12:01:00.000Z",
    downloadsRemaining: 3,
    downloadLimit: 3,
    ...patch,
  });
  const days = (n: number) => `2026-11-${String(n).padStart(2, "0")}T12:00:00.000Z`;

  it("lista vacía y lista de hasta 20, más recientes primero", () => {
    expect(ExportListDtoSchema.safeParse([]).success).toBe(true);
    const list = Array.from({ length: EXPORT_LIST_MAX }, (_, i) =>
      item({ requestedAt: days(25 - i) }),
    );
    expect(ExportListDtoSchema.safeParse(list).success).toBe(true);
    expect(
      ExportListResponseSchema.safeParse({ status: "success", data: list.slice(0, 2) }).success,
    ).toBe(true);
  });

  it("rechaza más de 20, orden ascendente y elementos inválidos", () => {
    const many = Array.from({ length: EXPORT_LIST_MAX + 1 }, (_, i) =>
      item({ requestedAt: days(28 - (i % 20)) }),
    );
    expect(ExportListDtoSchema.safeParse(many).success).toBe(false);
    expect(
      ExportListDtoSchema.safeParse([
        item({ requestedAt: days(1) }),
        item({ requestedAt: days(2) }),
      ]).success,
    ).toBe(false);
    expect(ExportListDtoSchema.safeParse([item({ status: "done" })]).success).toBe(false);
    expect(ExportListDtoSchema.safeParse({ items: [] }).success).toBe(false);
  });

  it("fechas iguales no se consideran desorden", () => {
    expect(ExportListDtoSchema.safeParse([item(), item()]).success).toBe(true);
  });

  it("no lleva URLs ni contenido, ni tenantId", () => {
    const [parsed] = ExportListDtoSchema.parse([
      item({ url: "https://x.test/f.csv", tenantId: T_ID, rows: [1] }),
    ]);
    for (const k of ["url", "tenantId", "rows"]) expect(parsed).not.toHaveProperty(k);
  });
});

describe("GET /admin/tenants/:id/onboarding sin corrida: 200 con null", () => {
  const run = {
    id: RUN_ID,
    tenantId: T_ID,
    status: "succeeded",
    steps: allStepsSucceeded(),
    runs: 1,
    startedAt: NOW_ISO,
    finishedAt: NOW_ISO,
    updatedAt: NOW_ISO,
  };

  it("acepta null y acepta la corrida", () => {
    expect(
      OnboardingRunNullableResponseSchema.safeParse({ status: "success", data: null }).success,
    ).toBe(true);
    expect(
      OnboardingRunNullableResponseSchema.safeParse({ status: "success", data: run }).success,
    ).toBe(true);
  });

  it("rechaza lo que no es corrida ni null", () => {
    for (const data of [undefined, {}, "ninguna", { ...run, status: "done" }]) {
      expect(
        OnboardingRunNullableResponseSchema.safeParse({ status: "success", data }).success,
      ).toBe(false);
    }
  });

  it("el schema anterior no cambia: sigue sin aceptar null", () => {
    expect(OnboardingRunDtoSchema.safeParse(run).success).toBe(true);
    expect(OnboardingRunResponseSchema.safeParse({ status: "success", data: null }).success).toBe(
      false,
    );
  });
});
