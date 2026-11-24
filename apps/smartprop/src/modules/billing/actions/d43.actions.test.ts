import { afterEach, describe, expect, it, vi } from "vitest";
import type { ZodType } from "zod";
import { FOREIGN_URL, MP_URL } from "@/test/billing-d43";

const { callAction } = vi.hoisted(() => ({ callAction: vi.fn() }));
vi.mock("@/lib/api/server/action-call", () => ({ callAction }));

import { cancelPendingChangeAction } from "./pending-change.action";
import { checkoutAction } from "./checkout.action";

afterEach(() => vi.clearAllMocks());

type Call = [string, { method: string; body?: unknown; schema: ZodType }];

describe("checkoutAction · periodo y resultado por tipo (D43)", () => {
  it("manda { planSlug, billingCycle } y nada mas", async () => {
    callAction.mockResolvedValue({ ok: true, data: { kind: "applied" } });
    await checkoutAction({ planSlug: "premium", billingCycle: "quarterly" });
    const [endpoint, options] = callAction.mock.calls[0] as Call;
    expect(endpoint).toBe("/billing/checkout");
    expect(options.body).toEqual({ planSlug: "premium", billingCycle: "quarterly" });
  });

  it("rechaza un periodo inexistente, un precio o un tenantId sin llamar a la API", async () => {
    for (const input of [
      { planSlug: "premium", billingCycle: "weekly" },
      { planSlug: "premium", billingCycle: "annual", amount: 1 },
      { planSlug: "premium", tenantId: "11111111-1111-4111-8111-111111111111" },
    ]) {
      expect(await checkoutAction(input)).toMatchObject({ ok: false, kind: "validation" });
    }
    expect(callAction).not.toHaveBeenCalled();
  });

  it("valida la respuesta con CheckoutResultDtoSchema: los cuatro tipos pasan", async () => {
    callAction.mockResolvedValue({ ok: true, data: { kind: "applied" } });
    await checkoutAction({ planSlug: "premium" });
    const { schema } = (callAction.mock.calls[0] as Call)[1];
    const id = "00000000-0000-4000-8000-000000000001";
    for (const data of [
      { kind: "subscription", provider: "mercadopago", checkoutUrl: MP_URL },
      {
        kind: "proration",
        provider: "mercadopago",
        checkoutUrl: MP_URL,
        amount: 100,
        currency: "ARS",
        chargeId: id,
      },
      {
        kind: "scheduled",
        provider: "mercadopago",
        checkoutUrl: MP_URL,
        effectiveAt: "2026-12-11T03:00:00.000Z",
      },
      { kind: "applied" },
    ]) {
      expect(schema.safeParse(data).success).toBe(true);
    }
  });

  it("la respuesta con un host que no es de Mercado Pago NO valida (no llega a la pantalla)", async () => {
    callAction.mockResolvedValue({ ok: true, data: { kind: "applied" } });
    await checkoutAction({ planSlug: "premium" });
    const { schema } = (callAction.mock.calls[0] as Call)[1];
    for (const checkoutUrl of [
      FOREIGN_URL,
      "http://www.mercadopago.com.ar/x",
      "https://www.mercadopago.com.ar.evil.example/x",
    ]) {
      expect(
        schema.safeParse({ kind: "subscription", provider: "mercadopago", checkoutUrl }).success,
      ).toBe(false);
    }
    expect(schema.safeParse({ provider: "mercadopago", checkoutUrl: MP_URL }).success).toBe(false);
  });
});

describe("cancelPendingChangeAction", () => {
  it("DELETE /billing/pending-change sin cuerpo y valida { canceled }", async () => {
    callAction.mockResolvedValue({ ok: true, data: { canceled: "proration" } });
    const result = await cancelPendingChangeAction();
    expect(result.ok).toBe(true);
    const [endpoint, options] = callAction.mock.calls[0] as Call;
    expect(endpoint).toBe("/billing/pending-change");
    expect(options.method).toBe("DELETE");
    expect(options.body).toBeUndefined();
    expect(options.schema.safeParse({ canceled: "proration" }).success).toBe(true);
    expect(options.schema.safeParse({ canceled: "subscription" }).success).toBe(true);
    expect(options.schema.safeParse({ canceled: "otra" }).success).toBe(false);
    expect(options.schema.safeParse({}).success).toBe(false);
  });
});
