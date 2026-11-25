import { describe, expect, it } from "vitest";
import { validTenantDetail } from "../admin/admin.fixtures.js";
import { ADMIN_AUDIT_ACTIONS } from "../admin/audit.js";
import {
  AdminComplimentaryDtoSchema,
  AdminTenantDetailDtoSchema,
  SetTenantComplimentaryRequestSchema,
} from "../admin/tenant-admin.dto.js";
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

/** D45.2: bonificada = con la MARCA del superadmin, `active`, sin suscripcion confirmada ni contratacion en curso. */
describe("isComplimentaryTenant · la marca explicita (D45.2)", () => {
  it("sin la marca nunca es bonificada: el cliente nuevo `active` sin suscripcion (L11) ve el flujo normal", () => {
    const unmarked = { marked: false, hasPendingCharge: false } as const;
    expect(isComplimentaryTenant({ tenantStatus: "active", ...unmarked, subscription: null })).toBe(
      false,
    );
    expect(isComplimentaryTenant({ tenantStatus: "active", ...unmarked, subscription: NONE })).toBe(
      false,
    );
    for (const tenantStatus of TENANT_STATUSES) {
      expect(isComplimentaryTenant({ tenantStatus, ...unmarked, subscription: null })).toBe(false);
    }
  });

  it("con la marca y todo lo demas en orden: bonificada (sin Subscription o con una sin id del proveedor)", () => {
    const marked = { marked: true, hasPendingCharge: false } as const;
    expect(isComplimentaryTenant({ tenantStatus: "active", ...marked, subscription: null })).toBe(
      true,
    );
    expect(isComplimentaryTenant({ tenantStatus: "active", ...marked, subscription: NONE })).toBe(
      true,
    );
  });
});

/** D45.1: bonificada = `active` sin suscripcion confirmada con Mercado Pago y sin contratacion en curso. */
describe("isComplimentaryTenant (D45.1)", () => {
  it("active sin fila Subscription: bonificada", () => {
    expect(
      isComplimentaryTenant({
        tenantStatus: "active",
        marked: true,
        hasPendingCharge: false,
        subscription: null,
      }),
    ).toBe(true);
  });

  it("active con Subscription sin providerSubscriptionId ni nada pendiente: bonificada", () => {
    expect(
      isComplimentaryTenant({
        tenantStatus: "active",
        marked: true,
        hasPendingCharge: false,
        subscription: NONE,
      }),
    ).toBe(true);
  });

  it("active con suscripcion confirmada: no", () => {
    expect(
      isComplimentaryTenant({
        tenantStatus: "active",
        marked: true,
        hasPendingCharge: false,
        subscription: { ...NONE, providerSubscriptionId: "mp-sub-1" },
      }),
    ).toBe(false);
  });

  it("active con una contratacion en curso (preaprobacion pendiente): no", () => {
    expect(
      isComplimentaryTenant({
        tenantStatus: "active",
        marked: true,
        hasPendingCharge: false,
        subscription: { ...NONE, pendingProviderSubscriptionId: "mp-sub-2" },
      }),
    ).toBe(false);
  });

  it("active con un plan elegido sin pagar (pendingPlanId): no", () => {
    expect(
      isComplimentaryTenant({
        tenantStatus: "active",
        marked: true,
        hasPendingCharge: false,
        subscription: { ...NONE, pendingPlanId: "00000000-0000-4000-8000-000000000001" },
      }),
    ).toBe(false);
  });

  it("active con un Charge pendiente (link de la configuracion por pagar): no, con o sin Subscription", () => {
    expect(
      isComplimentaryTenant({
        tenantStatus: "active",
        marked: true,
        hasPendingCharge: true,
        subscription: null,
      }),
    ).toBe(false);
    expect(
      isComplimentaryTenant({
        tenantStatus: "active",
        marked: true,
        hasPendingCharge: true,
        subscription: NONE,
      }),
    ).toBe(false);
  });

  it("cualquier estado distinto de active nunca es bonificada, con o sin suscripcion", () => {
    const others = TENANT_STATUSES.filter((status) => status !== "active");
    expect(others.length).toBeGreaterThan(0);
    for (const tenantStatus of others) {
      expect(
        isComplimentaryTenant({
          tenantStatus,
          marked: true,
          hasPendingCharge: false,
          subscription: null,
        }),
      ).toBe(false);
      expect(
        isComplimentaryTenant({
          tenantStatus,
          marked: true,
          hasPendingCharge: false,
          subscription: NONE,
        }),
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

describe("marca de bonificada en el backoffice (D45.1)", () => {
  it("el pedido es estricto: motivo de 3 a 200 caracteres, sin caracteres de control ni campos de mas", () => {
    expect(
      SetTenantComplimentaryRequestSchema.parse({ reason: "  Demo de SmartBusiness " }),
    ).toEqual({ reason: "Demo de SmartBusiness" });
    for (const bad of [
      { reason: "ab" },
      { reason: "x".repeat(201) },
      { reason: "con\u0007control" },
      { reason: "oculto​cero" },
      { reason: "invertido‮adc" },
      { reason: "marca‎direccion" },
      { reason: "bom﻿interno" },
      { reason: "aislado⁦x⁩" },
      {},
      { reason: "Demo", tenantId: "00000000-0000-4000-8000-000000000001" },
    ]) {
      expect(SetTenantComplimentaryRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(
        false,
      );
    }
  });

  it("el DTO del detalle: `complimentary` es opcional (expand) y nullable", () => {
    const ok = { reason: "Demo de SmartBusiness", since: "2026-11-24T12:00:00.000Z" };
    expect(AdminComplimentaryDtoSchema.safeParse(ok).success).toBe(true);
    expect(AdminComplimentaryDtoSchema.safeParse({ ...ok, since: "ayer" }).success).toBe(false);
    for (const complimentary of [undefined, null, ok]) {
      expect(
        AdminTenantDetailDtoSchema.safeParse(validTenantDetail({ complimentary })).success,
      ).toBe(true);
    }
  });

  it("las acciones de auditoria tienen nombre propio", () => {
    expect(ADMIN_AUDIT_ACTIONS.tenantComplimentarySet).toBe("admin.tenant.complimentary_set");
    expect(ADMIN_AUDIT_ACTIONS.tenantComplimentaryCleared).toBe(
      "admin.tenant.complimentary_cleared",
    );
  });
});
