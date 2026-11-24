// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CATALOG_D43, charge } from "@/test/billing-d43";
import { CATALOG, subscription } from "@/test/billing";
import { isRejectedReturn } from "../lib/return-status";
import { SubscriptionScreen, type SubscriptionScreenProps } from "./subscription-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/panel/suscripcion",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../actions/checkout.action", () => ({ checkoutAction: vi.fn() }));
vi.mock("../actions/pending-change.action", () => ({ cancelPendingChangeAction: vi.fn() }));

afterEach(() => vi.clearAllMocks());

const TEXT = "El pago fue rechazado. Probá con otro medio de pago.";
const ok = <T,>(data: T) => ({ ok: true as const, data });
const fail = (statusCode: number) => ({ ok: false as const, reason: "empty" as const, statusCode });

function screenWith(overrides: Partial<SubscriptionScreenProps> = {}) {
  return render(
    <SubscriptionScreen
      role="owner"
      profileStatus="provisioning"
      subscription={fail(404)}
      payments={fail(404)}
      plans={ok(CATALOG_D43)}
      charges={ok({ items: [charge()] })}
      timeZone="America/Argentina/Cordoba"
      nowIso="2026-11-19T15:00:00.000Z"
      {...overrides}
    />,
  );
}

describe("retorno de Mercado Pago con pago rechazado", () => {
  it.each([
    [{ resultado: "fallido" }, true],
    [{ status: "rejected" }, true],
    [{ collection_status: "rejected" }, true],
    [{ status: ["REJECTED", "approved"] }, true],
    [{ resultado: "exito" }, false],
    [{ resultado: "pendiente" }, false],
    [{ status: "approved" }, false],
    [{ status: "in_process" }, false],
    [{}, false],
  ])("isRejectedReturn(%j) = %s", (search, expected) => {
    expect(isRejectedReturn(search)).toBe(expected);
  });

  it("configuracion pendiente + retorno rechazado: avisa con role alert y el estado sigue 'Pendiente de pago'", () => {
    screenWith({ paymentRejected: true });
    expect(screen.getByRole("alert").textContent).toBe(TEXT);
    expect(screen.getByText("Pendiente de pago")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Pagar configuración" })).toBeTruthy();
  });

  it("sin retorno rechazado no avisa", () => {
    screenWith();
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it("si el cobro ya no esta pendiente (pagado), el aviso no se muestra aunque el query siga", () => {
    screenWith({
      paymentRejected: true,
      charges: ok({
        items: [charge({ status: "paid", checkoutUrl: null, paidAt: "2026-11-19T14:00:00.000Z" })],
      }),
    });
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it("prorrateo pendiente con suscripcion: avisa", () => {
    const proration = charge({ kind: "proration", priceVariant: null });
    screenWith({
      paymentRejected: true,
      plans: ok(CATALOG),
      subscription: ok(subscription("active", "2026-12-10", { pendingCharges: [proration] })),
    });
    expect(screen.getByText(TEXT)).toBeTruthy();
  });

  it("con suscripcion al dia y nada pendiente no avisa", () => {
    screenWith({
      paymentRejected: true,
      plans: ok(CATALOG),
      subscription: ok(subscription("active", "2026-12-10")),
    });
    expect(screen.queryByText(TEXT)).toBeNull();
  });
});

describe("cambio programado: textos distintos", () => {
  const withPending = (overrides: Record<string, unknown>) =>
    screenWith({
      plans: ok(CATALOG),
      subscription: ok(subscription("active", "2026-12-10", overrides)),
    });

  it("downgrade (el periodo no cambia): 'Tu plan pasa a Base el ...'", () => {
    withPending({
      pendingPlanSlug: "base",
      pendingBillingCycle: "monthly",
      pendingStartsAt: "2026-12-11",
    });
    expect(screen.getByText("Tu plan pasa a Base el 11/12/2026.")).toBeTruthy();
    expect(screen.queryByText(/Mensual/)).toBeNull();
  });

  it("cambio de periodo del mismo plan: 'Tu período pasa a Trimestral el ...'", () => {
    withPending({
      pendingPlanSlug: "premium",
      pendingBillingCycle: "quarterly",
      pendingStartsAt: "2026-12-11",
    });
    expect(screen.getByText("Tu período pasa a Trimestral el 11/12/2026.")).toBeTruthy();
  });

  it("plan y periodo: 'Tu plan pasa a Base Trimestral el ...'", () => {
    withPending({
      pendingPlanSlug: "base",
      pendingBillingCycle: "quarterly",
      pendingStartsAt: "2026-12-11",
    });
    expect(screen.getByText("Tu plan pasa a Base Trimestral el 11/12/2026.")).toBeTruthy();
  });
});
