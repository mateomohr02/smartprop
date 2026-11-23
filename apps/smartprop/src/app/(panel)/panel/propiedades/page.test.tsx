// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";

const { loadListings, loadCatalogs, getSessionView } = vi.hoisted(() => ({
  loadListings: vi.fn(),
  loadCatalogs: vi.fn(),
  getSessionView: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/panel/propiedades",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/modules/lead/server/loaders", () => ({ loadUserLookup: async () => [] }));
vi.mock("@/lib/auth/session", () => ({ getSessionView }));
vi.mock("@/modules/property/server/loaders", () => ({ loadListings, loadCatalogs }));
vi.mock("@/modules/property/actions/listing.actions", () => ({
  transitionListingAction: vi.fn(),
  deleteListingAction: vi.fn(),
}));
vi.mock("@/modules/property/actions/property.actions", () => ({
  duplicatePropertyAction: vi.fn(),
}));

import PropertiesLoading from "./loading";
import PropertiesPage from "./page";

const NOW = "2026-11-13T12:00:00.000Z";
const uuid = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;

const item = {
  id: uuid(1),
  propertyId: uuid(2),
  operation: "sale",
  status: "published",
  closedReason: null,
  title: "Casa 3 dorm. con pileta",
  priceAmount: 14_500_000,
  priceCurrency: "USD",
  priceVisible: true,
  isFeatured: false,
  agent: null,
  coverThumbnailUrl: null,
  locality: null,
  daysOnMarket: null,
  updatedAt: NOW,
};

const page = (items: unknown[], total = items.length) => ({
  ok: true,
  data: { items, page: 1, pageSize: 20, total, totalPages: total === 0 ? 0 : 1 },
});

afterEach(() => vi.clearAllMocks());

async function renderPage(search: Record<string, string> = {}) {
  getSessionView.mockResolvedValue({ profile: { role: "owner" } });
  loadCatalogs.mockResolvedValue({
    ok: true,
    data: { propertyTypes: [], amenities: [], roomTypes: [] },
  });
  const view = render(await PropertiesPage({ searchParams: Promise.resolve(search) }));
  return view;
}

describe("P2 · estados de la pantalla", () => {
  it("con propiedades: tabla, filtros y paginacion", async () => {
    loadListings.mockResolvedValue(page([item]));
    const view = await renderPage();
    expect(screen.getByRole("heading", { name: "Propiedades", level: 1 })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Casa 3 dorm. con pileta" })).toBeTruthy();
    expect(screen.getByRole("search")).toBeTruthy();
    expect(screen.getByText("1 publicación", { exact: false })).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("vacio: invita a cargar la primera y no muestra los filtros", async () => {
    loadListings.mockResolvedValue(page([]));
    await renderPage();
    expect(screen.getByText("Todavía no cargaste propiedades")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cargar la primera" }).getAttribute("href")).toBe(
      "/panel/propiedades/nueva",
    );
    expect(screen.queryByRole("search")).toBeNull();
  });

  it("sin resultados con filtros: lo dice y deja quitar los filtros", async () => {
    loadListings.mockResolvedValue(page([]));
    await renderPage({ status: "draft", q: "casa" });
    expect(screen.getByText("No hay propiedades con esos filtros")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Quitar filtros" })).toBeTruthy();
    expect(loadListings).toHaveBeenCalledWith(
      "?q=casa&status=draft",
      "/panel/propiedades?q=casa&status=draft",
    );
  });

  it("error de la API: mensaje en español y reintentar, sin detalles tecnicos", async () => {
    loadListings.mockResolvedValue({ ok: false, statusCode: 503 });
    await renderPage();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("No pudimos cargar tus propiedades");
    expect(screen.getByRole("link", { name: "Reintentar" }).getAttribute("href")).toBe(
      "/panel/propiedades",
    );
    expect(alert.textContent).not.toMatch(/503|Error|undefined/);
  });

  it("la URL es entrada no confiable: parametros invalidos se ignoran", async () => {
    loadListings.mockResolvedValue(page([item]));
    await renderPage({ status: "<script>", pagina: "-3", tipo: "x" });
    expect(loadListings).toHaveBeenCalledWith("", "/panel/propiedades");
  });

  it("Visitas 30d y Leads: el numero exacto de cada item de la API (sin pedir metricas aparte); null es guion, nunca 0", async () => {
    const paused = { ...item, id: uuid(3), title: "Depto pausado", status: "paused" };
    const noData = {
      ...item,
      id: uuid(4),
      title: "Casa sin dato",
      visits30d: null,
      leadCount: null,
    };
    const zero = { ...item, id: uuid(5), title: "Casa sin visitas", visits30d: 0, leadCount: 0 };
    loadListings.mockResolvedValue(
      page([{ ...item, visits30d: 1412, leadCount: 6 }, paused, noData, zero]),
    );
    const view = await renderPage();
    expect(
      within(screen.getByRole("table")).getByRole("button", { name: /^Visitas 30d/ }),
    ).toBeTruthy();
    const column = (name: string) =>
      [...view.container.querySelectorAll(`[data-column="${name}"]`)].map((c) => c.textContent);
    expect(column("views30d")[0]).toBe("1.412");
    expect(column("views30d")[1]).toContain("—");
    expect(column("views30d")[2]).toContain("—");
    expect(column("views30d")[3]).toBe("0");
    expect(column("leads")[0]).toBe("6");
    expect(column("leads")[2]).toContain("—");
    expect(column("leads")[3]).toBe("0");
    expect(
      screen.getByRole("link", { name: "Ver 6 leads de Casa 3 dorm. con pileta" }),
    ).toBeTruthy();
  });

  it("cargando: esqueleto anunciado una sola vez", () => {
    render(<PropertiesLoading />);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status").textContent).toBe("Cargando propiedades…");
  });
});
