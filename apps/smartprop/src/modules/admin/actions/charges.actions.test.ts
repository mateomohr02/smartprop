import { afterEach, describe, expect, it, vi } from "vitest";
import { uuid } from "@/test/admin";

const { callAction } = vi.hoisted(() => ({ callAction: vi.fn() }));
vi.mock("@/lib/api/server/action-call", () => ({ callAction }));

import { createSetupChargeAction, waiveSetupChargeAction } from "./charges.actions";

afterEach(() => vi.clearAllMocks());

const TENANT = uuid(1);
const PLAN = uuid(70);

describe("createSetupChargeAction", () => {
  it("manda solo { planId, variant } a la ruta del tenant", async () => {
    callAction.mockResolvedValue({ ok: true, data: {} });
    await createSetupChargeAction(TENANT, { planId: PLAN, variant: "call" });
    const [endpoint, options] = callAction.mock.calls[0] as [
      string,
      { method: string; body: unknown },
    ];
    expect(endpoint).toBe(`/admin/tenants/${TENANT}/setup-charge`);
    expect(options.method).toBe("POST");
    expect(options.body).toEqual({ planId: PLAN, variant: "call" });
  });

  it.each([
    ["un monto", { planId: PLAN, variant: "list", amount: 1 }],
    ["un tenantId en el cuerpo", { planId: PLAN, variant: "list", tenantId: TENANT }],
    ["una variante inexistente", { planId: PLAN, variant: "gratis" }],
    ["un plan que no es uuid", { planId: "premium", variant: "list" }],
  ])("rechaza %s sin llamar a la API", async (_name, input) => {
    expect(await createSetupChargeAction(TENANT, input)).toMatchObject({
      ok: false,
      kind: "validation",
    });
    expect(callAction).not.toHaveBeenCalled();
  });

  it("un id de inmobiliaria que no es uuid no llega a la API", async () => {
    expect(await createSetupChargeAction("../x", { planId: PLAN, variant: "list" })).toMatchObject({
      ok: false,
    });
    expect(callAction).not.toHaveBeenCalled();
  });
});

describe("waiveSetupChargeAction", () => {
  it("manda el motivo recortado a la ruta de bonificar", async () => {
    callAction.mockResolvedValue({ ok: true, data: {} });
    await waiveSetupChargeAction(TENANT, { reason: "  Acuerdo comercial  " });
    const [endpoint, options] = callAction.mock.calls[0] as [string, { body: unknown }];
    expect(endpoint).toBe(`/admin/tenants/${TENANT}/setup-charge/waive`);
    expect(options.body).toEqual({ reason: "Acuerdo comercial" });
  });

  it.each([
    ["muy corto", { reason: "ab" }],
    ["muy largo", { reason: "x".repeat(201) }],
    ["con caracteres de control", { reason: "motivo\u0000raro" }],
    ["sin motivo", {}],
    ["con campos de mas", { reason: "Acuerdo comercial", amount: 0 }],
  ])("rechaza un motivo %s sin llamar a la API", async (_name, input) => {
    expect(await waiveSetupChargeAction(TENANT, input)).toMatchObject({
      ok: false,
      kind: "validation",
    });
    expect(callAction).not.toHaveBeenCalled();
  });
});
