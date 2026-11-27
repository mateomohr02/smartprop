// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { loadManagementAvailability } = vi.hoisted(() => ({ loadManagementAvailability: vi.fn() }));
vi.mock("@/modules/management/shared/server/availability", () => ({ loadManagementAvailability }));

import ManagementLayout from "./layout";
import ManagementError from "./error";

afterEach(() => vi.clearAllMocks());

async function renderLayout() {
  return render(await ManagementLayout({ children: <p>Contenido de gestión</p> }));
}

describe("/panel/gestion/** · guarda por feature", () => {
  it("feature apagada: las rutas muestran el estado «sin feature» y no el contenido", async () => {
    loadManagementAvailability.mockResolvedValue("off");
    await renderLayout();
    expect(
      screen.getByRole("heading", { level: 1, name: "La gestión inmobiliaria no está habilitada" }),
    ).toBeTruthy();
    expect(screen.queryByText("Contenido de gestión")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("feature activa: muestra el contenido", async () => {
    loadManagementAvailability.mockResolvedValue("on");
    await renderLayout();
    expect(screen.getByText("Contenido de gestión")).toBeTruthy();
  });

  it("no se pudo saber (red, 5xx): deja pasar y cada pantalla resuelve su error", async () => {
    loadManagementAvailability.mockResolvedValue("unknown");
    await renderLayout();
    expect(screen.getByText("Contenido de gestión")).toBeTruthy();
  });

  it("fallo inesperado al renderizar: mensaje genérico con reintento", () => {
    const reset = vi.fn();
    render(<ManagementError error={new Error("detalle interno con datos")} reset={reset} />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("No pudimos cargar los datos");
    expect(alert.textContent).not.toContain("detalle interno");
  });
});
