// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { CATALOG, payments, payment, subscription } from "@/test/billing";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/panel/suscripcion",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../actions/checkout.action", () => ({ checkoutAction: vi.fn() }));

import { SubscriptionScreen, type SubscriptionScreenProps } from "./subscription-screen";

afterEach(() => vi.clearAllMocks());

const ok = <T,>(data: T) => ({ ok: true as const, data });
const fail = (reason: "empty" | "forbidden" | "error") => ({
  ok: false as const,
  reason,
  statusCode: reason === "empty" ? 404 : reason === "forbidden" ? 403 : 503,
});

function screenWith(overrides: Partial<SubscriptionScreenProps> = {}) {
  const props: SubscriptionScreenProps = {
    role: "owner",
    profileStatus: "active",
    subscription: fail("empty"),
    payments: ok(payments([payment()])),
    plans: ok(CATALOG),
    timeZone: "America/Argentina/Cordoba",
    nowIso: "2026-11-19T15:00:00.000Z",
    ...overrides,
  };
  return render(<SubscriptionScreen {...props} />);
}

function expectNoBillingActions() {
  expect(screen.queryByRole("radio")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  expect(
    screen.queryByText(/Contratar (un|el) plan|Cambiar de plan|Cambiar de período/i),
  ).toBeNull();
  expect(screen.queryByText(/Contratar con Mercado Pago|Pagar ahora/i)).toBeNull();
  expect(screen.queryByText("Todavía no tenés una suscripción activa")).toBeNull();
  // Ningun link a la configuracion (checkout) ni a los cobros: solo el de contacto.
  const hrefs = screen.queryAllByRole("link").map((link) => link.getAttribute("href"));
  expect(hrefs.every((href) => href !== null && !/checkout|mercadopago/i.test(href))).toBe(true);
}

describe("P8 · inmobiliaria bonificada (D45)", () => {
  it("con plan: «Plan <nombre> · sin cargo» y el texto de SmartBusiness, sin acciones de cobro", async () => {
    const view = screenWith({
      overview: ok({ complimentary: true, plan: { slug: "premium", name: "Premium" } }),
    });
    expect(screen.getByRole("heading", { name: "Suscripción", level: 1 })).toBeTruthy();
    expect(screen.getByText("Sin cargo")).toBeTruthy();
    expect(screen.getByText("Plan Premium · sin cargo")).toBeTruthy();
    expect(screen.getByText(/la gestiona SmartBusiness/)).toBeTruthy();
    expectNoBillingActions();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("sin plan: «Plan bonificado»", () => {
    screenWith({ overview: ok({ complimentary: true, plan: null }) });
    expect(screen.getByText("Plan bonificado")).toBeTruthy();
    expect(screen.queryByText(/· sin cargo/)).toBeNull();
    expectNoBillingActions();
  });

  it("si la suscripcion ya se confirmo (el webhook llego entre las dos lecturas), cae al flujo normal", () => {
    screenWith({
      subscription: ok(subscription("active", "2026-12-10")),
      overview: ok({ complimentary: true, plan: { slug: "premium", name: "Premium" } }),
    });
    expect(screen.queryByText("Sin cargo")).toBeNull();
    expect(screen.queryByText("Plan Premium · sin cargo")).toBeNull();
    expect(screen.getByRole("region", { name: "Tu plan" })).toBeTruthy();
  });

  it("el agente sigue viendo solo el estado de solo lectura", () => {
    screenWith({
      role: "agent",
      overview: ok({ complimentary: true, plan: null }),
    });
    expect(screen.queryByText("Sin cargo")).toBeNull();
  });
});

describe("P8 · no bonificada: sin cambios", () => {
  it("complimentary false mantiene «Contratar un plan»", () => {
    screenWith({ overview: ok({ complimentary: false, plan: null }) });
    expect(screen.getByText("Todavía no tenés una suscripción activa")).toBeTruthy();
    expect(screen.queryByText("Sin cargo")).toBeNull();
  });

  it("si overview falla se comporta como hoy (no rompe P8)", () => {
    screenWith({ overview: fail("error") });
    expect(screen.getByText("Todavía no tenés una suscripción activa")).toBeTruthy();
    expect(screen.queryByText("Sin cargo")).toBeNull();
  });

  it("sin overview (prop ausente) tampoco cambia", () => {
    screenWith({ subscription: ok(subscription("active", "2026-12-10")) });
    expect(screen.getByRole("region", { name: "Tu plan" })).toBeTruthy();
    expect(screen.queryByText("Sin cargo")).toBeNull();
  });
});
