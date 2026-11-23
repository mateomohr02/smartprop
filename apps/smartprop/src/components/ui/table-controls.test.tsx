// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";

const nav = vi.hoisted(() => ({ push: vi.fn(), search: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push }),
  usePathname: () => "/panel/propiedades",
  useSearchParams: () => new URLSearchParams(nav.search),
}));

import { ColumnHeader, TableToolbar, type ColumnSpec } from "./table-controls";

const status: ColumnSpec = {
  name: "status",
  label: "Estado",
  options: [
    { value: "draft", label: "Borrador" },
    { value: "published", label: "Publicada" },
  ],
};
const price: ColumnSpec = {
  name: "price",
  label: "Precio",
  money: true,
  companion: {
    name: "currency",
    label: "Moneda",
    options: [
      { value: "ARS", label: "ARS" },
      { value: "USD", label: "USD" },
    ],
  },
};
const title: ColumnSpec = { name: "title", label: "Propiedad" };
const created: ColumnSpec = { name: "createdAt", label: "Creada el" };

function table(specs: readonly ColumnSpec[]) {
  return render(
    <table>
      <thead>
        <tr>
          {specs.map((spec) => (
            <ColumnHeader key={spec.name} table="listing" spec={spec} />
          ))}
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>fila</td>
        </tr>
      </tbody>
    </table>,
  );
}

const pushed = () => String(nav.push.mock.calls.at(-1)?.[0]);

beforeEach(() => {
  nav.push.mockReset();
  nav.search = "";
});

describe("D40 · menú de columna", () => {
  it("el botón del encabezado abre un diálogo con orden y filtro, y Escape lo cierra devolviendo el foco", async () => {
    const user = userEvent.setup();
    table([status]);
    const trigger = screen.getByRole("button", { name: /^Estado/ });
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Orden y filtro de la columna Estado" });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(within(dialog).getByRole("button", { name: "Ordenar de A a Z" })).toBeTruthy();
    expect(within(dialog).getByRole("checkbox", { name: "Borrador" })).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("ordenar navega con sort en la URL y vuelve a la página 1", async () => {
    nav.search = "q=casa&pagina=4";
    const user = userEvent.setup();
    table([price]);
    await user.click(screen.getByRole("button", { name: /^Precio/ }));
    await user.click(screen.getByRole("button", { name: "Ordenar de menor a mayor" }));
    expect(pushed()).toBe("/panel/propiedades?q=casa&sort=price:asc");
  });

  it("la columna ordenada marca aria-sort y volver a elegir el mismo orden lo quita", async () => {
    nav.search = "sort=title:desc";
    const user = userEvent.setup();
    table([title]);
    expect(screen.getByRole("columnheader").getAttribute("aria-sort")).toBe("descending");
    await user.click(screen.getByRole("button", { name: /^Propiedad/ }));
    const desc = screen.getByRole("button", { name: /^Ordenar de Z a A/ });
    expect(desc.getAttribute("aria-pressed")).toBe("true");
    await user.click(desc);
    expect(pushed()).toBe("/panel/propiedades");
  });

  it("filtra por valores con casillas y aplica f.<columna>=in:...", async () => {
    const user = userEvent.setup();
    table([status]);
    await user.click(screen.getByRole("button", { name: /^Estado/ }));
    await user.click(screen.getByRole("checkbox", { name: "Borrador" }));
    await user.click(screen.getByRole("checkbox", { name: "Publicada" }));
    await user.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(pushed()).toBe("/panel/propiedades?f.status=in:draft,published");
  });

  it("filtra por texto «contiene» y por rango de fechas", async () => {
    const user = userEvent.setup();
    table([title, created]);
    await user.click(screen.getByRole("button", { name: /^Propiedad/ }));
    await user.type(screen.getByLabelText("El texto contiene"), "casa");
    await user.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(pushed()).toBe("/panel/propiedades?f.title=contains:casa");

    await user.click(screen.getByRole("button", { name: /^Creada el/ }));
    await user.type(screen.getByLabelText("Desde"), "2026-01-01");
    await user.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(pushed()).toBe("/panel/propiedades?f.createdAt=between:2026-01-01,");
  });

  it("el precio se escribe en unidades, exige moneda y manda los dos filtros", async () => {
    const user = userEvent.setup();
    table([price]);
    await user.click(screen.getByRole("button", { name: /^Precio/ }));
    await user.type(screen.getByLabelText("Mínimo"), "1.000");
    await user.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(screen.getByRole("alert").textContent).toContain("moneda");
    expect(nav.push).not.toHaveBeenCalled();
    await user.click(screen.getByRole("radio", { name: "USD" }));
    await user.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(pushed()).toBe("/panel/propiedades?f.price=between:100000,&f.currency=in:USD");
  });

  it("un rango al revés se rechaza con el mensaje de la API compartida", async () => {
    const user = userEvent.setup();
    table([created]);
    await user.click(screen.getByRole("button", { name: /^Creada el/ }));
    await user.type(screen.getByLabelText("Desde"), "2026-03-01");
    await user.type(screen.getByLabelText("Hasta"), "2026-01-01");
    await user.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(screen.getByRole("alert").textContent).toContain("el mínimo no puede superar al máximo");
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("sin accesibilidad grave con el menú abierto", async () => {
    const user = userEvent.setup();
    const view = table([status]);
    await user.click(screen.getByRole("button", { name: /^Estado/ }));
    expect(await seriousViolations(document.body)).toEqual([]);
    expect(view.container).toBeTruthy();
  });
});

describe("D40 · chips de filtros activos", () => {
  it("muestran cada filtro, se quitan de a uno y «Limpiar todo» deja la URL por defecto", async () => {
    nav.search = "q=casa&sort=price:asc&f.status=in:draft&f.title=contains:pileta";
    const user = userEvent.setup();
    render(<TableToolbar table="listing" columns={[title, status]} />);
    const chips = screen.getByRole("list", { name: "Filtros activos" });
    expect(within(chips).getByText(/Borrador/)).toBeTruthy();
    expect(within(chips).getByText(/contiene «pileta»/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Quitar el filtro de Estado" }));
    expect(pushed()).toBe("/panel/propiedades?q=casa&sort=price:asc&f.title=contains:pileta");

    await user.click(screen.getByRole("button", { name: "Limpiar todo" }));
    expect(pushed()).toBe("/panel/propiedades?q=casa");
  });

  it("sin filtros ni orden no hay chips ni «Limpiar todo»; en pantallas angostas hay un chip por columna", () => {
    render(<TableToolbar table="listing" columns={[title, status]} />);
    expect(screen.queryByRole("list", { name: "Filtros activos" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Limpiar todo" })).toBeNull();
    expect(screen.getByRole("list", { name: "Ordenar y filtrar por columna" })).toBeTruthy();
  });
});
