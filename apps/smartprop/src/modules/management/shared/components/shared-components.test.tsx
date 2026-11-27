// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { seriousViolations } from "@/test/axe";
import { FilterBar } from "./filter-bar";
import { ListPagination } from "./list-pagination";
import { FeatureUnavailable, LoadError, NoPermission, ResourceNotFound } from "./screen-states";

describe("FilterBar · filtros en hoja inferior en el móvil", () => {
  function setup(active = false) {
    return render(
      <FilterBar active={active}>
        <form method="get" role="search" aria-label="Personas">
          <label htmlFor="q">Buscar</label>
          <input id="q" name="q" />
          <button type="submit">Aplicar</button>
        </form>
      </FilterBar>,
    );
  }

  it("el botón «Filtros» abre una hoja con el formulario y el foco vuelve al cerrar", async () => {
    const user = userEvent.setup();
    setup();
    const trigger = screen.getByRole("button", { name: "Filtros" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await user.click(trigger);
    const sheet = screen.getByRole("dialog", { name: "Filtros" });
    expect(within(sheet).getByRole("search")).toBeTruthy();
    // El formulario no se monta dos veces: los ids no se repiten.
    expect(document.querySelectorAll("#q")).toHaveLength(1);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Filtros" }));
  });

  it("marca que hay filtros aplicados con texto para lectores de pantalla", () => {
    setup(true);
    expect(screen.getByRole("button", { name: /hay filtros aplicados/ })).toBeTruthy();
  });

  it("el botón mide al menos 44 px de alto", () => {
    setup();
    expect(screen.getByRole("button", { name: "Filtros" }).className).toContain("min-h-11");
  });
});

describe("ListPagination", () => {
  it("enlaces a la página anterior y siguiente conservando los filtros", async () => {
    const { container } = render(
      <ListPagination
        page={2}
        totalPages={3}
        total={41}
        hrefFor={(p) => `/panel/gestion/personas?q=ana&pagina=${p}`}
      />,
    );
    expect(screen.getByText(/41 resultados/)).toBeTruthy();
    expect(screen.getByText("Página 2 de 3")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Anterior" }).getAttribute("href")).toBe(
      "/panel/gestion/personas?q=ana&pagina=1",
    );
    expect(screen.getByRole("link", { name: "Siguiente" }).getAttribute("href")).toBe(
      "/panel/gestion/personas?q=ana&pagina=3",
    );
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("en los extremos el botón queda deshabilitado", () => {
    render(<ListPagination page={1} totalPages={1} total={1} hrefFor={(p) => `?p=${p}`} />);
    expect(screen.getByText(/^1 resultado/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Anterior" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Siguiente" })).toBeNull();
  });
});

describe("estados de pantalla", () => {
  it("sin feature: neutro (no es una alerta), explica y vuelve al panel", async () => {
    const { container } = render(<FeatureUnavailable />);
    expect(
      screen.getByRole("heading", { level: 1, name: "La gestión inmobiliaria no está habilitada" }),
    ).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("link", { name: "Volver al panel" }).getAttribute("href")).toBe(
      "/panel",
    );
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("sin permiso, error de carga y no encontrado", () => {
    const { unmount } = render(<NoPermission />);
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
    unmount();
    const error = render(<LoadError href="/panel/gestion/personas?q=a" />);
    expect(screen.getByRole("alert").textContent).toContain("No pudimos cargar los datos");
    expect(screen.getByRole("link", { name: "Reintentar" }).getAttribute("href")).toBe(
      "/panel/gestion/personas?q=a",
    );
    error.unmount();
    render(<ResourceNotFound backHref="/panel/gestion/personas" backLabel="Volver a personas" />);
    expect(
      screen.getByRole("heading", { level: 1, name: "No encontramos lo que buscás" }),
    ).toBeTruthy();
  });
});
