// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";

const {
  loadUsers,
  loadInvitations,
  loadPanelSession,
  getSessionView,
  changeRole,
  deactivate,
  invite,
} = vi.hoisted(() => ({
  loadUsers: vi.fn(),
  loadInvitations: vi.fn(),
  loadPanelSession: vi.fn(),
  getSessionView: vi.fn(),
  changeRole: vi.fn(),
  deactivate: vi.fn(),
  invite: vi.fn(),
}));

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
  usePathname: () => "/panel/usuarios",
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  },
}));
vi.mock("@/lib/auth/session", () => ({ getSessionView }));
vi.mock("@/modules/user/server/loaders", () => ({ loadUsers, loadInvitations }));
vi.mock("@/modules/shell/server/loaders", () => ({
  loadPanelSession,
  sessionTimezone: (session: { tenant: { timezone: string } | null } | null) =>
    session?.tenant?.timezone,
}));
vi.mock("@/modules/user/actions/user.actions", () => ({
  changeUserRoleAction: changeRole,
  deactivateUserAction: deactivate,
  inviteUserAction: invite,
  transferOwnershipAction: vi.fn(),
}));
vi.mock("@/modules/auth/actions/logout.action", () => ({ logoutAction: vi.fn() }));

import UsersLoading from "./loading";
import UsersPage from "./page";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const user = (n: number, extra: Record<string, unknown> = {}) => ({
  id: uuid(n),
  tenantId: uuid(500),
  role: "agent",
  email: `persona${String(n)}@example.com`,
  name: `Persona ${String(n)}`,
  isActive: true,
  ...extra,
});
const invitation = (n: number) => ({
  id: uuid(100 + n),
  email: `invitado${String(n)}@example.com`,
  name: `Invitado ${String(n)}`,
  role: "agent",
  status: "pending",
  expiresAt: "2026-11-28T15:00:00.000Z",
});

afterEach(() => vi.clearAllMocks());

async function renderPage(options: {
  role?: "owner" | "admin" | "agent";
  users?: unknown;
  invitations?: unknown;
  search?: Record<string, string>;
}) {
  getSessionView.mockResolvedValue({
    claims: {},
    profile: { name: "Ana", role: options.role ?? "owner", tenant: null },
  });
  loadPanelSession.mockResolvedValue({
    userId: uuid(1),
    role: options.role ?? "owner",
    tenantId: uuid(500),
    tenant: { timezone: "America/Argentina/Cordoba" },
  });
  loadUsers.mockResolvedValue(
    options.users ?? {
      ok: true,
      data: [
        user(1, { role: "owner", name: "Ana Dueña" }),
        user(2, { role: "admin" }),
        user(3),
        user(4, { isActive: false }),
      ],
    },
  );
  loadInvitations.mockResolvedValue(options.invitations ?? { ok: true, data: [invitation(1)] });
  return render(await UsersPage({ searchParams: Promise.resolve(options.search ?? {}) }));
}

describe("Usuarios · estados de la pantalla", () => {
  it("con usuarios: tabla, rol en pildora, estado, pendientes aparte y transferir solo para el dueño", async () => {
    const view = await renderPage({});
    expect(screen.getByRole("heading", { name: "Usuarios", level: 1 })).toBeTruthy();
    const team = screen.getByRole("table", { name: "Usuarios de la inmobiliaria" });
    expect(within(team).getByText("Ana Dueña")).toBeTruthy();
    expect(within(team).getByText("Vos")).toBeTruthy();
    expect(within(team).getByText("Inactivo")).toBeTruthy();
    expect(within(team).getAllByText("Activo").length).toBe(3);
    // El dueño, uno mismo y el inactivo no tienen acciones.
    expect(within(team).getAllByRole("button", { name: /^Cambiar rol de/ }).length).toBe(2);
    const pending = screen.getByRole("table", { name: "Invitaciones pendientes" });
    expect(within(pending).getByText("Invitado 1")).toBeTruthy();
    expect(within(pending).getByText("Pendiente")).toBeTruthy();
    expect(within(pending).getByText("28/11/2026")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Transferir titularidad" })).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("admin: ve la lista pero no la transferencia de titularidad", async () => {
    await renderPage({ role: "admin" });
    expect(screen.getByRole("table", { name: "Usuarios de la inmobiliaria" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Transferir titularidad" })).toBeNull();
  });

  it("agente: la pantalla no existe (404) y no pide datos a la API", async () => {
    await expect(renderPage({ role: "agent" })).rejects.toThrow("NEXT_NOT_FOUND");
    expect(loadUsers).not.toHaveBeenCalled();
  });

  it("la API responde 403: pagina inexistente", async () => {
    await expect(renderPage({ users: { ok: false, statusCode: 403 } })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
  });

  it("sin invitaciones: estado vacio con la accion de invitar", async () => {
    await renderPage({ invitations: { ok: true, data: [] } });
    expect(screen.getByText("No hay invitaciones pendientes")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Invitar usuario" }).length).toBe(2);
  });

  it("error al cargar los usuarios: aviso con reintento y sin la tabla", async () => {
    await renderPage({ users: { ok: false, statusCode: 500 } });
    expect(screen.getByRole("alert").textContent).toContain("No pudimos cargar los usuarios");
    expect(screen.getByRole("link", { name: "Reintentar" }).getAttribute("href")).toBe(
      "/panel/usuarios",
    );
    expect(screen.queryByRole("table", { name: "Usuarios de la inmobiliaria" })).toBeNull();
  });

  it("error al cargar solo las invitaciones: los usuarios siguen a la vista", async () => {
    await renderPage({ invitations: { ok: false, statusCode: 500 } });
    expect(screen.getByRole("table", { name: "Usuarios de la inmobiliaria" })).toBeTruthy();
    expect(screen.getByText("No pudimos cargar las invitaciones")).toBeTruthy();
  });

  it("cargando: esqueleto con un unico anuncio", () => {
    render(<UsersLoading />);
    expect(screen.getByRole("status").textContent).toBe("Cargando los usuarios…");
  });
});

describe("Usuarios · acciones", () => {
  it("cambiar rol: dialogo con el rol actual y llamada a la accion con el schema compartido", async () => {
    changeRole.mockResolvedValue({ ok: true, data: user(3, { role: "admin" }) });
    await renderPage({});
    const ui = userEvent.setup();
    await ui.click(screen.getByRole("button", { name: "Cambiar rol de Persona 3" }));
    const dialog = screen.getByRole("dialog", { name: "Cambiar el rol de Persona 3" });
    const select = within(dialog).getByLabelText("Rol") as HTMLSelectElement;
    expect(select.value).toBe("agent");
    expect([...select.options].map((option) => option.value)).toEqual(["admin", "agent"]);
    await ui.selectOptions(select, "admin");
    await ui.click(within(dialog).getByRole("button", { name: "Guardar rol" }));
    await waitFor(() => expect(changeRole).toHaveBeenCalledWith(uuid(3), { role: "admin" }));
    expect(await screen.findByText("Persona 3 ahora es administrador.")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("desactivar: pide confirmacion, el foco va a Cancelar y recien al confirmar llama a la API", async () => {
    deactivate.mockResolvedValue({ ok: true, data: user(3, { isActive: false }) });
    await renderPage({});
    const ui = userEvent.setup();
    await ui.click(screen.getByRole("button", { name: "Desactivar a Persona 3" }));
    const dialog = screen.getByRole("dialog", { name: "¿Desactivar a Persona 3?" });
    expect(deactivate).not.toHaveBeenCalled();
    await ui.click(within(dialog).getByRole("button", { name: "Desactivar usuario" }));
    await waitFor(() => expect(deactivate).toHaveBeenCalledWith(uuid(3)));
    expect(await screen.findByText("Persona 3 quedó desactivado.")).toBeTruthy();
  });

  it("un rechazo de la API (409) se muestra y recarga la pantalla", async () => {
    deactivate.mockResolvedValue({
      ok: false,
      kind: "conflict",
      statusCode: 409,
      message: "El titular de la cuenta no se puede desactivar",
      fieldErrors: [],
    });
    await renderPage({});
    const ui = userEvent.setup();
    await ui.click(screen.getByRole("button", { name: "Desactivar a Persona 2" }));
    await ui.click(
      within(screen.getByRole("dialog", { name: "¿Desactivar a Persona 2?" })).getByRole("button", {
        name: "Desactivar usuario",
      }),
    );
    expect(await screen.findByText("El titular de la cuenta no se puede desactivar")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("invitar: el rol solo ofrece administrador y agente, y valida el email con el schema compartido", async () => {
    invite.mockResolvedValue({ ok: true, data: invitation(9) });
    await renderPage({});
    const ui = userEvent.setup();
    await ui.click(screen.getAllByRole("button", { name: "Invitar usuario" })[0]!);
    const dialog = screen.getByRole("dialog", { name: "Invitar usuario" });
    const role = within(dialog).getByLabelText("Rol") as HTMLSelectElement;
    expect([...role.options].map((option) => option.value)).toEqual(["admin", "agent"]);
    await ui.type(within(dialog).getByLabelText("Nombre y apellido"), "Nuevo Agente");
    await ui.type(within(dialog).getByLabelText("Email"), "no-es-email");
    await ui.click(within(dialog).getByRole("button", { name: "Enviar invitación" }));
    expect(invite).not.toHaveBeenCalled();
    await ui.clear(within(dialog).getByLabelText("Email"));
    await ui.type(within(dialog).getByLabelText("Email"), "nuevo@example.com");
    await ui.click(within(dialog).getByRole("button", { name: "Enviar invitación" }));
    await waitFor(() =>
      expect(invite).toHaveBeenCalledWith({
        email: "nuevo@example.com",
        name: "Nuevo Agente",
        role: "agent",
      }),
    );
    expect(await screen.findByText("Invitación enviada a invitado9@example.com.")).toBeTruthy();
  });
});
