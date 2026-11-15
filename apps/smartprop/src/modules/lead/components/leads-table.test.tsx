// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { listItem, uuid } from "@/test/leads";
import { seriousViolations } from "@/test/axe";
import { LeadFiltersForm } from "./lead-filters";
import { LeadPagination } from "./lead-pagination";
import { LeadsTable } from "./leads-table";

const TZ = "America/Argentina/Cordoba";

const items = [
  listItem(1),
  listItem(2, {
    seenAt: "2026-11-13T14:00:00.000Z",
    source: "manual_whatsapp",
    channel: null,
    platform: null,
    assignedUser: null,
    listing: null,
    status: "visit_scheduled",
  }),
  listItem(3, {
    seenAt: "2026-11-13T14:00:00.000Z",
    status: "lost",
    lostReason: "price",
    channel: "ai_assistant",
    platform: "chatgpt",
  }),
];

describe("LeadsTable · P4", () => {
  it("columnas del prototipo y una fila por lead", () => {
    render(<LeadsTable items={items} timeZone={TZ} />);
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent?.trim());
    expect(headers).toEqual([
      "Sin leer",
      "Contacto",
      "Propiedad",
      "Origen",
      "Asignado",
      "Estado",
      "Recibido",
    ]);
    expect(screen.getAllByRole("row").slice(1)).toHaveLength(3);
  });

  it("marca como no leido solo el que no tiene seenAt, con texto para lectores de pantalla", () => {
    render(<LeadsTable items={items} timeZone={TZ} />);
    const rows = screen.getAllByRole("row").slice(1);
    expect(within(rows[0]!).getByText("No leído")).toBeTruthy();
    expect(within(rows[1]!).queryByText("No leído")).toBeNull();
  });

  it("origen: plataforma y canal del sitio, o el origen manual", () => {
    render(<LeadsTable items={items} timeZone={TZ} />);
    expect(screen.getByText("Google · Búsqueda orgánica")).toBeTruthy();
    expect(screen.getByText("WhatsApp (manual)")).toBeTruthy();
    expect(screen.getByText("ChatGPT · Asistente de IA")).toBeTruthy();
  });

  it("estado con motivo de perdida, sin asignar y sin propiedad", () => {
    render(<LeadsTable items={items} timeZone={TZ} />);
    expect(screen.getByText("Perdido · Precio")).toBeTruthy();
    expect(screen.getByText("Visita agendada")).toBeTruthy();
    expect(screen.getByText("Sin asignar")).toBeTruthy();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });

  it("la lista NO muestra email ni telefono (LeadListItemDto solo trae el nombre)", () => {
    const { container } = render(<LeadsTable items={items} timeZone={TZ} />);
    expect(container.textContent).not.toMatch(/@|\+54|tel:|mailto:/);
  });

  it("el contacto lleva al detalle y la fecha esta en la zona de la inmobiliaria", () => {
    render(<LeadsTable items={[listItem(1)]} timeZone={TZ} />);
    expect(screen.getByRole("link", { name: "Contacto 1" }).getAttribute("href")).toBe(
      `/panel/leads/${uuid(1)}`,
    );
    expect(screen.getByText("13/11/2026 10:42")).toBeTruthy();
  });

  it("sin violaciones graves de accesibilidad", async () => {
    const { container } = render(<LeadsTable items={items} timeZone={TZ} />);
    expect(await seriousViolations(container)).toEqual([]);
  });
});

describe("LeadFiltersForm · P4", () => {
  const empty = {
    q: "",
    status: "",
    source: "",
    assignee: "",
    from: "",
    to: "",
    listingId: "",
    unseen: false,
  } as const;

  it("es un formulario GET con estado, origen, asignado, fechas y busqueda", async () => {
    const { container } = render(<LeadFiltersForm filters={empty} agents={[]} />);
    const form = screen.getByRole("search");
    expect(form.getAttribute("method")).toBe("get");
    for (const label of ["Buscar", "Estado", "Origen", "Asignado", "Desde", "Hasta"]) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
    expect(screen.getByRole("option", { name: "Mis leads" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Sin asignar" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Solo los no leídos" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Quitar filtros" })).toBeNull();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("conserva los filtros activos y el filtro por publicacion como campo oculto", () => {
    const { container } = render(
      <LeadFiltersForm
        filters={{ ...empty, status: "lost", listingId: uuid(70), unseen: true }}
        agents={[]}
      />,
    );
    expect((screen.getByLabelText("Estado") as HTMLSelectElement).value).toBe("lost");
    expect(container.querySelector('input[type="hidden"][name="publicacion"]')).toBeTruthy();
    expect(screen.getByRole("link", { name: "Quitar filtros" }).getAttribute("href")).toBe(
      "/panel/leads",
    );
  });
});

describe("LeadPagination · P4", () => {
  const filters = {
    q: "",
    status: "contacted",
    source: "",
    assignee: "",
    from: "",
    to: "",
    listingId: "",
    unseen: false,
  } as const;

  it("conserva los filtros en los enlaces y deshabilita los extremos", () => {
    render(<LeadPagination filters={filters} page={2} totalPages={3} total={41} />);
    expect(screen.getByText("41 leads", { exact: false })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Anterior" }).getAttribute("href")).toBe(
      "/panel/leads?estado=contacted",
    );
    expect(screen.getByRole("link", { name: "Siguiente" }).getAttribute("href")).toBe(
      "/panel/leads?estado=contacted&pagina=3",
    );
  });

  it("primera pagina: 'Anterior' no es un enlace", () => {
    render(<LeadPagination filters={filters} page={1} totalPages={1} total={1} />);
    expect(screen.queryByRole("link", { name: "Anterior" })).toBeNull();
    expect(screen.getByText("Anterior").getAttribute("aria-disabled")).toBe("true");
  });
});
