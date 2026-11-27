// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { person, personForAgent, uuid } from "@/test/management";

const { loadPerson, loadPanelSession, getSessionView, notFound, redirect } = vi.hoisted(() => ({
  loadPerson: vi.fn(),
  loadPanelSession: vi.fn(),
  getSessionView: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  notFound,
  redirect,
}));
vi.mock("@/lib/auth/session", () => ({ getSessionView }));
vi.mock("@/modules/management/people/server/loaders", () => ({ loadPerson }));
vi.mock("@/modules/shell/server/loaders", () => ({
  loadPanelSession,
  sessionTimezone: (session: { tenant: { timezone: string } | null } | null) =>
    session?.tenant?.timezone,
}));
vi.mock("@/modules/management/people/actions/people.actions", () => ({
  createPersonAction: vi.fn(),
  updatePersonAction: vi.fn(),
  convertContactAction: vi.fn(),
  archivePersonAction: vi.fn(),
  unarchivePersonAction: vi.fn(),
}));

import EditPersonPage from "./[id]/editar/page";
import PersonPage from "./[id]/page";
import NewPersonPage from "./nueva/page";

afterEach(() => vi.clearAllMocks());

function session(role: string) {
  getSessionView.mockResolvedValue({ profile: { role, name: "Ana Pérez" } });
  loadPanelSession.mockResolvedValue({
    userId: uuid(99),
    role,
    tenantId: uuid(5),
    tenant: { timezone: "America/Argentina/Cordoba" },
  });
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe("G2 · ficha de una persona", () => {
  it("dueño: ficha con el CBU enmascarado", async () => {
    session("owner");
    loadPerson.mockResolvedValue({ ok: true, data: person(1) });
    render(await PersonPage(params(uuid(1))));
    expect(screen.getByRole("heading", { level: 1, name: "Persona 1" })).toBeTruthy();
    expect(screen.getByText("••••7370")).toBeTruthy();
    expect(loadPerson).toHaveBeenCalledWith(uuid(1), `/panel/gestion/personas/${uuid(1)}`);
  });

  it("agente: la API no manda el CBU y la ficha lo explica", async () => {
    session("agent");
    loadPerson.mockResolvedValue({ ok: true, data: personForAgent(1) });
    render(await PersonPage(params(uuid(1))));
    expect(screen.getByText(/solo los ven el dueño y los administradores/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Archivar" })).toBeNull();
  });

  it("404 (inexistente o de otra inmobiliaria): no encontrado, nunca 403", async () => {
    session("owner");
    loadPerson.mockResolvedValue({ ok: false, statusCode: 404 });
    await expect(PersonPage(params(uuid(1)))).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("un id que no es UUID ni llega a la API", async () => {
    session("owner");
    await expect(PersonPage(params("no-es-uuid"))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(loadPerson).not.toHaveBeenCalled();
  });

  it.each([
    [
      { ok: false, statusCode: 403, code: "FEATURE_NOT_AVAILABLE" },
      "La gestión inmobiliaria no está habilitada",
    ],
    [{ ok: false, statusCode: 403, code: "FORBIDDEN" }, "No tenés permiso para ver esta pantalla"],
    [{ ok: false, statusCode: 502 }, "No pudimos cargar los datos"],
  ])("fallo %j", async (failure, text) => {
    session("owner");
    loadPerson.mockResolvedValue(failure);
    render(await PersonPage(params(uuid(1))));
    expect(screen.getByText(text)).toBeTruthy();
  });
});

describe("G2 · edición y alta", () => {
  it("edición: el agente no ve el CBU en el formulario", async () => {
    session("agent");
    loadPerson.mockResolvedValue({ ok: true, data: personForAgent(1) });
    render(await EditPersonPage(params(uuid(1))));
    expect(screen.getByRole("heading", { level: 1, name: "Editar persona" })).toBeTruthy();
    expect(screen.queryByLabelText("CBU")).toBeNull();
  });

  it("edición: el administrador sí lo ve, precargado", async () => {
    session("admin");
    loadPerson.mockResolvedValue({ ok: true, data: person(1) });
    render(await EditPersonPage(params(uuid(1))));
    expect((screen.getByLabelText("CBU") as HTMLInputElement).value).toBe("0170099220000067797370");
  });

  it("una persona anonimizada no se edita: vuelve a la ficha", async () => {
    session("owner");
    loadPerson.mockResolvedValue({
      ok: true,
      data: person(1, { anonymizedAt: "2026-10-01T00:00:00.000Z" }),
    });
    await expect(EditPersonPage(params(uuid(1)))).rejects.toThrow(
      `NEXT_REDIRECT:/panel/gestion/personas/${uuid(1)}`,
    );
  });

  it("alta: un agente no ve el CBU", async () => {
    session("agent");
    render(await NewPersonPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("heading", { level: 1, name: "Nueva persona" })).toBeTruthy();
    expect(screen.queryByLabelText("CBU")).toBeNull();
  });

  it("convertir contacto: dueño ve el formulario del contacto; el agente, sin permiso", async () => {
    session("owner");
    const view = render(
      await NewPersonPage({ searchParams: Promise.resolve({ contacto: uuid(44) }) }),
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Convertir contacto en persona" }),
    ).toBeTruthy();
    view.unmount();
    session("agent");
    render(await NewPersonPage({ searchParams: Promise.resolve({ contacto: uuid(44) }) }));
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
  });

  it("un contacto que no es UUID se ignora: queda el alta común", async () => {
    session("owner");
    render(await NewPersonPage({ searchParams: Promise.resolve({ contacto: "x" }) }));
    expect(screen.getByRole("heading", { level: 1, name: "Nueva persona" })).toBeTruthy();
  });
});
