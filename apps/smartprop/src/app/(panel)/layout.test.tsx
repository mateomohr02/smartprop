// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSessionView: vi.fn(),
  loadPanelFeatures: vi.fn(),
  loadAlertSummary: vi.fn(),
  loadSubscription: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  usePathname: () => "/panel",
}));
vi.mock("@/lib/auth/session", () => ({ getSessionView: mocks.getSessionView }));
vi.mock("@/modules/billing/server/loaders", () => ({ loadSubscription: mocks.loadSubscription }));
vi.mock("@/modules/management/shared/server/availability", () => ({
  loadPanelFeatures: mocks.loadPanelFeatures,
}));
vi.mock("@/modules/management/alerts/server/loaders", () => ({
  loadAlertSummary: mocks.loadAlertSummary,
}));
vi.mock("@/modules/auth/actions/logout.action", () => ({ logoutAction: vi.fn() }));

import PanelLayout from "./layout";

afterEach(() => vi.clearAllMocks());

const session = (role: "owner" | "admin" | "agent", status = "active") => ({
  profile: { name: "Ana Pérez", role, tenant: { slug: "inmobiliaria-mohr", status } },
});

async function renderLayout() {
  return render(await PanelLayout({ children: <h1>Hola</h1> }));
}

describe("panel · menú de gestión con el contador de alertas", () => {
  it("dueño con gestión: el item «Alertas» muestra cuántas hay abiertas", async () => {
    mocks.getSessionView.mockResolvedValue(session("owner"));
    mocks.loadPanelFeatures.mockResolvedValue(["management"]);
    mocks.loadAlertSummary.mockResolvedValue({ ok: true, data: { total: 4 } });
    await renderLayout();
    const link = screen.getAllByRole("link", { name: /Alertas/ })[0]!;
    expect(link.textContent).toBe("Alertas4 abiertas");
    expect(screen.getAllByRole("link", { name: "Ajustes" }).length).toBeGreaterThan(0);
  });

  it("sin alertas o si el resumen falla, no hay contador y el menú sigue", async () => {
    mocks.getSessionView.mockResolvedValue(session("admin"));
    mocks.loadPanelFeatures.mockResolvedValue(["management"]);
    mocks.loadAlertSummary.mockResolvedValue({
      ok: false,
      statusCode: 500,
      code: undefined,
      locked: false,
    });
    await renderLayout();
    expect(screen.getAllByRole("link", { name: "Alertas" }).length).toBeGreaterThan(0);
  });

  it("el agente no ve Ajustes ni Alertas y no se consulta el resumen", async () => {
    mocks.getSessionView.mockResolvedValue(session("agent"));
    mocks.loadPanelFeatures.mockResolvedValue(["management"]);
    await renderLayout();
    expect(screen.queryByRole("link", { name: /Alertas/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Ajustes" })).toBeNull();
    expect(mocks.loadAlertSummary).not.toHaveBeenCalled();
    expect(screen.getAllByRole("link", { name: "Contratos" }).length).toBeGreaterThan(0);
  });

  it("sin la feature no se consulta el resumen", async () => {
    mocks.getSessionView.mockResolvedValue(session("owner"));
    mocks.loadPanelFeatures.mockResolvedValue([]);
    await renderLayout();
    expect(mocks.loadAlertSummary).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: /Alertas/ })).toBeNull();
  });

  it("con el panel bloqueado por falta de pago no se consulta nada de gestión", async () => {
    mocks.getSessionView.mockResolvedValue(session("owner", "blocked"));
    mocks.loadSubscription.mockResolvedValue({ ok: false });
    await renderLayout();
    expect(mocks.loadPanelFeatures).not.toHaveBeenCalled();
    expect(mocks.loadAlertSummary).not.toHaveBeenCalled();
  });
});
