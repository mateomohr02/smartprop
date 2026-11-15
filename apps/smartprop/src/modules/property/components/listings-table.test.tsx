// @vitest-environment jsdom
import type { ListingListItemDto } from "@smartprop/shared";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../actions/listing.actions", () => ({
  transitionListingAction: vi.fn(),
  deleteListingAction: vi.fn(),
}));
vi.mock("../actions/property.actions", () => ({ duplicatePropertyAction: vi.fn() }));

import { ListingFilters } from "./listing-filters";
import { ListPagination } from "./list-pagination";
import { ListingsTable } from "./listings-table";

const uuid = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const NOW = "2026-11-13T12:00:00.000Z";

const item = (n: number, over: Partial<ListingListItemDto> = {}): ListingListItemDto => ({
  id: uuid(n),
  propertyId: uuid(n + 50),
  operation: "sale",
  status: "published",
  closedReason: null,
  title: `Propiedad ${n}`,
  priceAmount: 14_500_000,
  priceCurrency: "USD",
  priceVisible: true,
  isFeatured: false,
  agent: null,
  coverThumbnailUrl: null,
  locality: { id: uuid(90), name: "Crespo" },
  daysOnMarket: null,
  updatedAt: NOW,
  ...over,
});

const items = [
  item(1, { isFeatured: true }),
  item(2, { status: "paused", operation: "rent", priceVisible: false }),
  item(3, { status: "draft", priceAmount: null }),
  item(4, { status: "closed", closedReason: "sold", daysOnMarket: 81 }),
];

describe("ListingsTable · P2", () => {
  it("una fila por publicacion con operacion, precio y estado del prototipo", () => {
    render(<ListingsTable items={items} role="owner" />);
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(4);
    expect(within(rows[0]!).getByText("USD 145.000")).toBeTruthy();
    expect(within(rows[0]!).getByText("Publicada")).toBeTruthy();
    expect(within(rows[0]!).getByText("Destacada")).toBeTruthy();
    expect(within(rows[1]!).getByText("Alquiler")).toBeTruthy();
    expect(within(rows[1]!).getByText("Consultar")).toBeTruthy();
    expect(within(rows[1]!).getByText("Pausada")).toBeTruthy();
    expect(within(rows[2]!).getByText("Borrador")).toBeTruthy();
    expect(within(rows[3]!).getByText("Vendida")).toBeTruthy();
    expect(within(rows[3]!).getByText("81 días en el mercado")).toBeTruthy();
  });

  it("columna 'Leads': enlaza al listado de leads filtrado por esa publicacion (M5-05); 'Visitas 30d' (M6-05) existe y sin dato muestra guion", () => {
    render(<ListingsTable items={items} role="owner" />);
    expect(screen.getByRole("columnheader", { name: "Visitas 30d" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Leads" })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Ver leads de Propiedad 1" }).getAttribute("href"),
    ).toBe(`/panel/leads?publicacion=${uuid(1)}`);
    // El borrador no puede tener consultas: sin enlace.
    expect(screen.queryByRole("link", { name: "Ver leads de Propiedad 3" })).toBeNull();
    // Cerrada y pausada si: sus consultas siguen en el CRM.
    expect(screen.getByRole("link", { name: "Ver leads de Propiedad 4" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ver leads de Propiedad 2" })).toBeTruthy();
  });

  it("columna 'Visitas 30d': muestra el texto recibido solo donde hay dato", () => {
    const { container } = render(
      <ListingsTable items={items} role="owner" views={{ [uuid(1)]: "412" }} />,
    );
    const cells = [...container.querySelectorAll('[data-column="views30d"]')].map(
      (cell) => cell.textContent,
    );
    expect(cells[0]).toBe("412");
    expect(cells.slice(1).every((text) => text?.includes("—"))).toBe(true);
  });

  it("cada titulo lleva al editor de esa publicacion y el rol agente no ve cerrar", () => {
    render(<ListingsTable items={items} role="agent" />);
    expect(screen.getByRole("link", { name: "Propiedad 1" }).getAttribute("href")).toBe(
      `/panel/propiedades/${uuid(51)}/editar?publicacion=${uuid(1)}`,
    );
    expect(screen.queryByRole("button", { name: /^Marcar vendida/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Eliminar borrador/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^Pausar/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Publicar/ })).toBeTruthy();
  });

  it("no tiene violaciones graves de accesibilidad", async () => {
    const view = render(<ListingsTable items={items} role="owner" />);
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

describe("ListingFilters y ListPagination", () => {
  const types = [{ id: uuid(70), name: "Casa", slug: "casa" }];
  const empty = { q: "", status: "", operation: "", propertyTypeId: "" } as const;

  it("el formulario es un GET con los filtros y conserva lo elegido", () => {
    const view = render(
      <ListingFilters
        filters={{ ...empty, q: "pileta", status: "paused" }}
        propertyTypes={types}
      />,
    );
    const form = screen.getByRole("search");
    expect(form.getAttribute("method")).toBe("get");
    expect((screen.getByLabelText("Buscar") as HTMLInputElement).value).toBe("pileta");
    expect((screen.getByLabelText("Estado") as HTMLSelectElement).value).toBe("paused");
    expect(screen.getByRole("link", { name: "Quitar filtros" })).toBeTruthy();
    return seriousViolations(view.container).then((v) => expect(v).toEqual([]));
  });

  it("sin filtros no ofrece quitarlos", () => {
    render(<ListingFilters filters={empty} propertyTypes={types} />);
    expect(screen.queryByRole("link", { name: "Quitar filtros" })).toBeNull();
  });

  it("paginacion: enlaces que conservan los filtros y extremos deshabilitados", () => {
    render(
      <ListPagination filters={{ ...empty, status: "draft" }} page={2} totalPages={3} total={45} />,
    );
    expect(screen.getByText(/45 publicaciones/)).toBeTruthy();
    expect(screen.getByText("Página 2 de 3")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Anterior" }).getAttribute("href")).toBe(
      "/panel/propiedades?status=draft",
    );
    expect(screen.getByRole("link", { name: "Siguiente" }).getAttribute("href")).toBe(
      "/panel/propiedades?status=draft&pagina=3",
    );
  });

  it("primera y ultima pagina: el extremo no es un enlace", () => {
    const { rerender } = render(
      <ListPagination filters={empty} page={1} totalPages={1} total={1} />,
    );
    expect(screen.queryByRole("link", { name: "Anterior" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Siguiente" })).toBeNull();
    expect(screen.getByText("1 publicación", { exact: false })).toBeTruthy();
    rerender(<ListPagination filters={empty} page={3} totalPages={3} total={50} />);
    expect(screen.queryByRole("link", { name: "Siguiente" })).toBeNull();
    expect(screen.getByRole("link", { name: "Anterior" })).toBeTruthy();
  });
});
