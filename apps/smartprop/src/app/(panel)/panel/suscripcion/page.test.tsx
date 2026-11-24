// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { charge } from "@/test/billing-d43";
import { CATALOG, payment, payments, subscription } from "@/test/billing";

const {
  loadSubscription,
  loadPayments,
  loadPlans,
  loadCharges,
  loadOverview,
  getSessionView,
  cookieJar,
  redirect,
} = vi.hoisted(() => ({
  loadSubscription: vi.fn(),
  loadCharges: vi.fn(),
  loadOverview: vi.fn(),
  loadPayments: vi.fn(),
  loadPlans: vi.fn(),
  loadPanelSession: vi.fn(),
  getSessionView: vi.fn(),
  cookieJar: { has: vi.fn(() => false) },
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT:${to}`);
  }),
}));

vi.mock("@/modules/billing/server/loaders", () => ({
  loadSubscription,
  loadPayments,
  loadPlans,
  loadCharges,
  loadOverview,
}));
vi.mock("@/modules/billing/actions/checkout.action", () => ({ checkoutAction: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getSessionView }));
vi.mock("next/headers", () => ({ cookies: async () => cookieJar }));
vi.mock("next/navigation", () => ({
  redirect,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/panel/x",
  useSearchParams: () => new URLSearchParams(),
}));

import SubscriptionLoading from "./loading";
import SubscriptionPage, { metadata } from "./page";

beforeEach(() => {
  loadCharges.mockResolvedValue({ ok: true, data: { items: [] } });
  loadOverview.mockResolvedValue({ ok: true, data: { complimentary: false, plan: null } });
});
afterEach(() => vi.clearAllMocks());
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
});

const ok = <T,>(data: T) => ({ ok: true as const, data });

function session(role: "owner" | "admin" | "agent", status: string) {
  return {
    claims: { role },
    profile: { name: "Ana", role, tenant: { slug: "a", status } },
  };
}

async function renderPage(search: Record<string, string> = {}) {
  return render(await SubscriptionPage({ searchParams: Promise.resolve(search) }));
}

describe("P8 · pagina", () => {
  it("noindex y metadata del panel", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("carga suscripcion, pagos paginados, planes y sesion en paralelo y usa la zona del tenant", async () => {
    getSessionView.mockResolvedValue(session("owner", "active"));
    loadSubscription.mockResolvedValue(ok(subscription("active", "2026-12-10")));
    loadPayments.mockResolvedValue(ok(payments([payment({ paidAt: "2026-11-12T01:30:00.000Z" })])));
    loadPlans.mockResolvedValue(ok(CATALOG));
    await renderPage({ pagina: "2" });
    expect(loadPayments).toHaveBeenCalledWith("?page=2&pageSize=10", "/panel/suscripcion?pagina=2");
    expect(screen.getByText("11/11/2026")).toBeTruthy();
  });

  it("D45: bonificada, lee /billing/overview y muestra «Sin cargo» sin ofrecer contratar", async () => {
    getSessionView.mockResolvedValue(session("owner", "active"));
    loadSubscription.mockResolvedValue({ ok: false, reason: "empty", statusCode: 404 });
    loadPayments.mockResolvedValue(ok(payments([])));
    loadPlans.mockResolvedValue(ok(CATALOG));
    loadOverview.mockResolvedValue(
      ok({ complimentary: true, plan: { slug: "premium", name: "Premium" } }),
    );
    await renderPage();
    expect(loadOverview).toHaveBeenCalledWith("/panel/suscripcion");
    expect(screen.getByText("Plan Premium · sin cargo")).toBeTruthy();
    expect(screen.queryByText("Todavía no tenés una suscripción activa")).toBeNull();
  });

  it("usa la zona horaria del DTO de la suscripcion, no una por defecto", async () => {
    getSessionView.mockResolvedValue(session("owner", "active"));
    loadSubscription.mockResolvedValue(
      ok(subscription("active", "2026-12-10", { timezone: "Pacific/Auckland" })),
    );
    loadPayments.mockResolvedValue(ok(payments([payment({ paidAt: "2026-11-12T01:30:00.000Z" })])));
    loadPlans.mockResolvedValue(ok(CATALOG));
    await renderPage();
    // 01:30 UTC del 12/11 es 12/11 en Auckland (y 11/11 en Cordoba).
    expect(screen.getByText("12/11/2026")).toBeTruthy();
  });

  it("agente: no llama a la API de facturacion y ve solo el estado", async () => {
    getSessionView.mockResolvedValue(session("agent", "past_due"));
    await renderPage();
    expect(loadSubscription).not.toHaveBeenCalled();
    expect(loadPayments).not.toHaveBeenCalled();
    expect(screen.getByText(/Solo el dueño y los administradores/)).toBeTruthy();
  });

  it("panel bloqueado: la pantalla carga solo con /billing/* (no depende de /session)", async () => {
    getSessionView.mockResolvedValue(session("owner", "blocked"));
    loadSubscription.mockResolvedValue(ok(subscription("blocked")));
    loadPayments.mockResolvedValue(ok(payments([])));
    loadPlans.mockResolvedValue(ok(CATALOG));
    await renderPage();
    expect(
      screen.getByRole("heading", { name: "Tu suscripción está vencida", level: 1 }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pagar con Mercado Pago" })).toBeTruthy();
  });

  it("sin suscripcion confirmada (404): estado vacio con CTA de contratar", async () => {
    getSessionView.mockResolvedValue(session("owner", "provisioning"));
    loadSubscription.mockResolvedValue({ ok: false, reason: "empty", statusCode: 404 });
    loadPayments.mockResolvedValue({ ok: false, reason: "empty", statusCode: 404 });
    loadPlans.mockResolvedValue(ok(CATALOG));
    await renderPage();
    expect(screen.getByText("Todavía no tenés una suscripción activa")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Contratar con Mercado Pago" })).toBeTruthy();
  });

  it("vuelta de Mercado Pago con ?resultado=fallido y la configuracion pendiente: avisa que el pago fue rechazado", async () => {
    getSessionView.mockResolvedValue(session("owner", "provisioning"));
    loadSubscription.mockResolvedValue({ ok: false, reason: "empty", statusCode: 404 });
    loadPayments.mockResolvedValue({ ok: false, reason: "empty", statusCode: 404 });
    loadPlans.mockResolvedValue(ok(CATALOG));
    const future = new Date(Date.now() + 3_600_000).toISOString();
    loadCharges.mockResolvedValue(ok({ items: [charge({ expiresAt: future })] }));
    await renderPage({ resultado: "fallido" });
    expect(screen.getByText("El pago fue rechazado. Probá con otro medio de pago.")).toBeTruthy();
    expect(screen.getByText("Pendiente de pago")).toBeTruthy();
  });

  it("el estado real cambio (se pago): renueva la sesion una vez para actualizar menu y avisos", async () => {
    getSessionView.mockResolvedValue(session("owner", "blocked"));
    loadSubscription.mockResolvedValue(ok(subscription("active", "2026-12-10")));
    loadPayments.mockResolvedValue(ok(payments([])));
    loadPlans.mockResolvedValue(ok(CATALOG));
    await expect(renderPage()).rejects.toThrow(
      `REDIRECT:/sesion/renovar?next=${encodeURIComponent("/panel/suscripcion")}`,
    );
  });

  it("si ya se renovo hace segundos no se vuelve a redirigir (sin bucle)", async () => {
    cookieJar.has.mockReturnValue(true);
    getSessionView.mockResolvedValue(session("owner", "blocked"));
    loadSubscription.mockResolvedValue(ok(subscription("active", "2026-12-10")));
    loadPayments.mockResolvedValue(ok(payments([])));
    loadPlans.mockResolvedValue(ok(CATALOG));
    await renderPage();
    expect(redirect).not.toHaveBeenCalled();
    cookieJar.has.mockReturnValue(false);
  });

  it("sin sesion lleva al login", async () => {
    getSessionView.mockResolvedValue(null);
    await expect(renderPage()).rejects.toThrow("REDIRECT:/ingresar");
  });

  it("cargando: esqueleto anunciado una sola vez", () => {
    render(<SubscriptionLoading />);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByText("Cargando tu suscripción…")).toBeTruthy();
  });
});
