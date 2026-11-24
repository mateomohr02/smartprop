import { afterEach, describe, expect, it, vi } from "vitest";

const { callAction } = vi.hoisted(() => ({ callAction: vi.fn() }));
vi.mock("@/lib/api/server/action-call", () => ({ callAction }));

import { checkoutAction } from "./checkout.action";

const MP_URL = "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=test";

afterEach(() => vi.clearAllMocks());

describe("checkoutAction · el cliente nunca manda precio ni tenantId", () => {
  it("manda solo { planSlug } a POST /billing/checkout", async () => {
    callAction.mockResolvedValue({
      ok: true,
      data: { kind: "subscription", provider: "mercadopago", checkoutUrl: MP_URL },
    });
    const result = await checkoutAction({ planSlug: "premium" });
    expect(result.ok).toBe(true);
    expect(callAction).toHaveBeenCalledTimes(1);
    const [endpoint, options] = callAction.mock.calls[0] as [
      string,
      { method: string; body: unknown },
    ];
    expect(endpoint).toBe("/billing/checkout");
    expect(options.method).toBe("POST");
    expect(options.body).toEqual({ planSlug: "premium" });
  });

  it.each([
    ["un precio", { planSlug: "premium", priceAmount: 1 }],
    ["un tenantId", { planSlug: "premium", tenantId: "11111111-1111-4111-8111-111111111111" }],
    ["un plan inexistente", { planSlug: "gratis" }],
    ["sin plan", {}],
    ["no objeto", "premium"],
  ])("rechaza %s sin llamar a la API", async (_name, input) => {
    const result = await checkoutAction(input);
    expect(result).toMatchObject({ ok: false, kind: "validation" });
    expect(callAction).not.toHaveBeenCalled();
  });
});
