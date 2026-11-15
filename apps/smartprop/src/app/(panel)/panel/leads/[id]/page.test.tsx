// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { detail, uuid } from "@/test/leads";

const { loadLead, loadAgents, getSessionView, notFound } = vi.hoisted(() => ({
  loadLead: vi.fn(),
  loadAgents: vi.fn(),
  getSessionView: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  notFound,
}));
vi.mock("@/lib/auth/session", () => ({ getSessionView }));
vi.mock("@/modules/lead/server/loaders", () => ({ loadLead }));
vi.mock("@/modules/property/server/loaders", () => ({ loadAgents }));
vi.mock("@/modules/lead/actions/lead.actions", () => ({
  transitionLeadAction: vi.fn(),
  updateLeadAction: vi.fn(),
  addLeadActivityAction: vi.fn(),
  createVisitAction: vi.fn(),
  updateVisitAction: vi.fn(),
}));

import LeadPage from "./page";

afterEach(() => vi.clearAllMocks());

async function renderPage(id: string, role = "owner", userId: string | null = uuid(99)) {
  getSessionView.mockResolvedValue({
    profile: { role, name: "Ana Pérez", timezone: "America/Argentina/Cordoba" },
    userId,
  });
  return render(await LeadPage({ params: Promise.resolve({ id }) }));
}

describe("P5 · estados de la pantalla", () => {
  it("detalle: abre el lead con su contacto y la linea de tiempo", async () => {
    loadLead.mockResolvedValue({ ok: true, data: detail() });
    loadAgents.mockResolvedValue([
      {
        id: uuid(90),
        name: "Mateo",
        role: "agent",
        email: "m@example.com",
        isActive: true,
        tenantId: uuid(5),
      },
    ]);
    await renderPage(uuid(1));
    expect(loadLead).toHaveBeenCalledWith(uuid(1), `/panel/leads/${uuid(1)}`);
    expect(screen.getByRole("heading", { level: 1, name: "Contacto 1" })).toBeTruthy();
    expect(screen.getByText("Hola, ¿acepta permuta?")).toBeTruthy();
  });

  it("404 de la API (inexistente o de OTRA inmobiliaria): pagina 'no encontrado', sin distinguir", async () => {
    loadLead.mockResolvedValue({ ok: false, statusCode: 404 });
    loadAgents.mockResolvedValue([]);
    await expect(renderPage(uuid(2))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });

  it("un id que no es UUID no llega a la API", async () => {
    await expect(renderPage("../../admin")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(loadLead).not.toHaveBeenCalled();
  });

  it("403: mensaje claro del rol y vuelta a la lista, sin reintentar", async () => {
    loadLead.mockResolvedValue({ ok: false, statusCode: 403 });
    loadAgents.mockResolvedValue([]);
    await renderPage(uuid(1));
    expect(screen.getByRole("alert").textContent).toContain("Tu rol no puede hacer esto");
    expect(screen.queryByRole("link", { name: "Reintentar" })).toBeNull();
    expect(screen.getByRole("link", { name: "Volver a leads" })).toBeTruthy();
  });

  it("error de la API: reintentar, sin detalles tecnicos", async () => {
    loadLead.mockResolvedValue({ ok: false, statusCode: 503 });
    loadAgents.mockResolvedValue([]);
    await renderPage(uuid(1));
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("No pudimos cargar el lead");
    expect(alert.textContent).not.toMatch(/503|undefined/);
    expect(screen.getByRole("link", { name: "Reintentar" }).getAttribute("href")).toBe(
      `/panel/leads/${uuid(1)}`,
    );
  });

  it("agente: no puede listar usuarios, asi que solo se ofrece a si mismo para asignar", async () => {
    loadLead.mockResolvedValue({ ok: true, data: detail() });
    loadAgents.mockResolvedValue([]);
    await renderPage(uuid(1), "agent", uuid(99));
    const options = screen
      .getAllByRole("option")
      .map((o) => o.textContent)
      .filter((text) => ["Ana Pérez", "Mateo", "Sin asignar"].includes(text ?? ""));
    expect(options).toEqual(["Sin asignar", "Mateo", "Ana Pérez"]);
  });
});
