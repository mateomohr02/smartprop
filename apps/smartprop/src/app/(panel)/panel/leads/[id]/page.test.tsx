// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { detail, uuid } from "@/test/leads";

const { loadLead, loadUserLookup, loadPanelSession, getSessionView, notFound, availability } =
  vi.hoisted(() => ({
    availability: vi.fn().mockResolvedValue("off"),
    loadLead: vi.fn(),
    loadUserLookup: vi.fn(),
    loadPanelSession: vi.fn(),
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
vi.mock("@/modules/management/shared/server/availability", () => ({
  loadManagementAvailability: availability,
}));
vi.mock("@/modules/lead/server/loaders", () => ({ loadLead, loadUserLookup }));
vi.mock("@/modules/shell/server/loaders", () => ({
  loadPanelSession,
  sessionTimezone: (session: { tenant: { timezone: string } | null } | null) =>
    session?.tenant?.timezone,
}));
vi.mock("@/modules/lead/actions/lead.actions", () => ({
  transitionLeadAction: vi.fn(),
  updateLeadAction: vi.fn(),
  addLeadActivityAction: vi.fn(),
  createVisitAction: vi.fn(),
  updateVisitAction: vi.fn(),
}));

import LeadPage from "./page";

afterEach(() => {
  vi.clearAllMocks();
  availability.mockResolvedValue("off");
});

async function renderPage(id: string, role = "owner", userId: string | null = uuid(99)) {
  getSessionView.mockResolvedValue({ profile: { role, name: "Ana Pérez" } });
  // `GET /session`: el id y la zona salen de la API, no del token ni de la cookie de perfil.
  loadPanelSession.mockResolvedValue(
    userId === null
      ? null
      : { userId, role, tenantId: uuid(5), tenant: { timezone: "America/Argentina/Cordoba" } },
  );
  return render(await LeadPage({ params: Promise.resolve({ id }) }));
}

describe("P5 · estados de la pantalla", () => {
  it("detalle: abre el lead con su contacto y la linea de tiempo", async () => {
    loadLead.mockResolvedValue({ ok: true, data: detail() });
    loadUserLookup.mockResolvedValue([{ id: uuid(90), name: "Mateo" }]);
    await renderPage(uuid(1));
    expect(loadLead).toHaveBeenCalledWith(uuid(1), `/panel/leads/${uuid(1)}`);
    expect(screen.getByRole("heading", { level: 1, name: "Contacto 1" })).toBeTruthy();
    expect(screen.getByText("Hola, ¿acepta permuta?")).toBeTruthy();
  });

  it("«Convertir en persona»: solo con la feature de gestion y para dueño o administrador", async () => {
    loadLead.mockResolvedValue({ ok: true, data: detail() });
    loadUserLookup.mockResolvedValue([]);
    availability.mockResolvedValue("on");
    const view = await renderPage(uuid(1), "admin");
    expect(screen.getByRole("link", { name: "Convertir en persona" }).getAttribute("href")).toBe(
      `/panel/gestion/personas/nueva?contacto=${detail().contact.id}`,
    );
    view.unmount();

    await renderPage(uuid(1), "agent");
    expect(screen.queryByRole("link", { name: "Convertir en persona" })).toBeNull();
  });

  it("sin la feature de gestion no se ofrece convertir el contacto", async () => {
    loadLead.mockResolvedValue({ ok: true, data: detail() });
    loadUserLookup.mockResolvedValue([]);
    availability.mockResolvedValue("off");
    await renderPage(uuid(1), "owner");
    expect(screen.queryByRole("link", { name: "Convertir en persona" })).toBeNull();
  });

  it("404 de la API (inexistente o de OTRA inmobiliaria): pagina 'no encontrado', sin distinguir", async () => {
    loadLead.mockResolvedValue({ ok: false, statusCode: 404 });
    loadUserLookup.mockResolvedValue([]);
    await expect(renderPage(uuid(2))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });

  it("un id que no es UUID no llega a la API", async () => {
    await expect(renderPage("../../admin")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(loadLead).not.toHaveBeenCalled();
  });

  it("403: mensaje claro del rol y vuelta a la lista, sin reintentar", async () => {
    loadLead.mockResolvedValue({ ok: false, statusCode: 403 });
    loadUserLookup.mockResolvedValue([]);
    await renderPage(uuid(1));
    expect(screen.getByRole("alert").textContent).toContain("Tu rol no puede hacer esto");
    expect(screen.queryByRole("link", { name: "Reintentar" })).toBeNull();
    expect(screen.getByRole("link", { name: "Volver a leads" })).toBeTruthy();
  });

  it("error de la API: reintentar, sin detalles tecnicos", async () => {
    loadLead.mockResolvedValue({ ok: false, statusCode: 503 });
    loadUserLookup.mockResolvedValue([]);
    await renderPage(uuid(1));
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("No pudimos cargar el lead");
    expect(alert.textContent).not.toMatch(/503|undefined/);
    expect(screen.getByRole("link", { name: "Reintentar" }).getAttribute("href")).toBe(
      `/panel/leads/${uuid(1)}`,
    );
  });

  it("agente: ve a todos los compañeros del tenant (lookup), no solo a si mismo", async () => {
    loadLead.mockResolvedValue({ ok: true, data: detail() });
    loadUserLookup.mockResolvedValue([
      { id: uuid(99), name: "Ana Pérez" },
      { id: uuid(90), name: "Mateo" },
    ]);
    await renderPage(uuid(1), "agent", uuid(99));
    const options = screen
      .getAllByRole("option")
      .map((o) => o.textContent)
      .filter((text) => ["Ana Pérez", "Mateo", "Sin asignar"].includes(text ?? ""));
    expect(options).toEqual(["Sin asignar", "Ana Pérez", "Mateo"]);
  });

  it("si el lookup falla pero la sesion de la API es valida, queda 'Asignármelo' con el id de la API", async () => {
    loadLead.mockResolvedValue({ ok: true, data: detail() });
    loadUserLookup.mockResolvedValue([]);
    await renderPage(uuid(1), "agent", uuid(99));
    const options = screen
      .getAllByRole("option")
      .map((o) => (o as HTMLOptionElement).value)
      .filter((value) => value === uuid(99));
    expect(options).toEqual([uuid(99)]);
  });

  it("sin sesion de la API (falla) ni lookup: no se ofrece asignar a nadie", async () => {
    loadLead.mockResolvedValue({ ok: true, data: detail() });
    loadUserLookup.mockResolvedValue([]);
    await renderPage(uuid(1), "agent", null);
    expect(screen.queryByRole("option", { name: "Ana Pérez" })).toBeNull();
  });
});
