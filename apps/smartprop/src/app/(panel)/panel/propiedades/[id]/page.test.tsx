// @vitest-environment jsdom
import type { ListingDetailDto, MetricsListingDto, PropertyDto } from "@smartprop/shared";
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";

const mocks = vi.hoisted(() => ({
  loadProperty: vi.fn(),
  loadListing: vi.fn(),
  loadListingMetrics: vi.fn(),
  loadPanelSession: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/modules/property/server/loaders", () => ({
  loadProperty: mocks.loadProperty,
  loadListing: mocks.loadListing,
}));
vi.mock("@/modules/metric/server/loaders", () => ({
  loadListingMetrics: mocks.loadListingMetrics,
}));
vi.mock("@/modules/shell/server/loaders", () => ({
  loadPanelSession: mocks.loadPanelSession,
  sessionTimezone: (session: { tenant: { timezone: string } | null } | null) =>
    session?.tenant?.timezone,
}));

import PropertyDetailPage from "./page";

const uuid = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const NOW = "2026-11-13T12:00:00.000Z";
const PROPERTY_ID = uuid(2);
const LISTING_ID = uuid(3);

const property = (over: Partial<PropertyDto> = {}): PropertyDto => ({
  id: PROPERTY_ID,
  propertyType: { id: uuid(1), name: "Casa", slug: "casa" },
  locality: { id: uuid(7), name: "Crespo" },
  neighborhood: { id: uuid(8), name: "Centro" },
  address: "San Martín 120",
  geo: null,
  showExactLocation: false,
  coveredM2: 120,
  totalM2: 300,
  rooms: 5,
  bedrooms: 3,
  bathrooms: 2,
  ageYears: 8,
  condition: "good",
  amenities: [{ id: uuid(5), name: "Pileta", slug: "pileta" }],
  roomDetails: [],
  media: [
    {
      id: uuid(40),
      type: "image",
      cloudinaryId: "x/1",
      url: "https://res.cloudinary.com/demo/image/upload/1.jpg",
      thumbnailUrl: "https://res.cloudinary.com/demo/image/upload/c_fill,w_300/1.jpg",
      position: 0,
      isCover: true,
      altByLocale: { es: "Frente de la casa" },
    },
  ],
  listings: [
    {
      id: LISTING_ID,
      operation: "sale",
      status: "published",
      priceAmount: 14_500_000,
      priceCurrency: "USD",
      priceVisible: true,
      title: "Casa con pileta",
    },
  ],
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});

const listing = (over: Partial<ListingDetailDto> = {}): ListingDetailDto => ({
  id: LISTING_ID,
  propertyId: PROPERTY_ID,
  operation: "sale",
  status: "published",
  closedReason: null,
  priceAmount: 14_500_000,
  priceCurrency: "USD",
  priceVisible: true,
  expensesAmountArs: 8_500_000,
  financingAvailable: true,
  financingDetail: "Anticipo del 30% y saldo en 24 cuotas",
  isFeatured: false,
  agent: { id: uuid(9), name: "Ana Pérez" },
  translations: [
    {
      locale: "es",
      slug: "casa-con-pileta",
      title: "Casa con pileta",
      description: "Linda casa con jardín y pileta.",
      status: "approved",
    },
  ],
  publishedAt: NOW,
  daysOnMarket: 3,
  createdAt: NOW,
  updatedAt: NOW,
  history: [
    {
      id: uuid(60),
      listingId: LISTING_ID,
      from: null,
      to: "draft",
      closedReason: null,
      user: null,
      at: NOW,
    },
  ],
  ...over,
});

const metrics = (over: Partial<MetricsListingDto> = {}): MetricsListingDto => ({
  range: {
    from: "2026-10-24",
    to: "2026-11-22",
    granularity: "day",
    timezone: "America/Argentina/Cordoba",
  },
  listingId: LISTING_ID,
  searchImpressions: 1000,
  detailViews: 250,
  uniqueVisitors: 180,
  leads: 10,
  byChannel: [
    { channel: "organic_search", detailViews: 150, leads: 6 },
    { channel: "paid_social", detailViews: 100, leads: 3 },
    { channel: null, detailViews: 0, leads: 1 },
  ],
  byCampaign: [{ campaign: "loteo-norte", detailViews: 100, leads: 3 }],
  ...over,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-22T15:00:00.000Z"));
  mocks.loadPanelSession.mockResolvedValue({
    userId: uuid(99),
    role: "owner",
    tenantId: uuid(5),
    tenant: { timezone: "America/Argentina/Cordoba" },
  });
  mocks.loadProperty.mockResolvedValue({ ok: true, data: property() });
  mocks.loadListing.mockResolvedValue({ ok: true, data: listing() });
  mocks.loadListingMetrics.mockResolvedValue({ ok: true, data: metrics() });
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

async function renderPage(search: Record<string, string> = {}, id = PROPERTY_ID) {
  return render(
    await PropertyDetailPage({
      params: Promise.resolve({ id }),
      searchParams: Promise.resolve(search),
    }),
  );
}

describe("D34 · ficha de la propiedad", () => {
  it("muestra los datos del inmueble y de la publicacion, la galeria y el boton Editar al editor", async () => {
    const view = await renderPage();
    expect(screen.getByRole("heading", { name: "Casa con pileta", level: 1 })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Editar" }).getAttribute("href")).toBe(
      `/panel/propiedades/${PROPERTY_ID}/editar?publicacion=${LISTING_ID}`,
    );
    expect(screen.getByRole("img", { name: "Frente de la casa" })).toBeTruthy();

    const inmueble = screen.getByRole("region", { name: "Inmueble" });
    expect(within(inmueble).getByText("San Martín 120")).toBeTruthy();
    expect(within(inmueble).getByText("Centro, Crespo")).toBeTruthy();
    expect(within(inmueble).getByText("120 m²")).toBeTruthy();
    expect(within(inmueble).getByText("Pileta")).toBeTruthy();

    const publicacion = screen.getByRole("region", { name: "Publicación" });
    expect(within(publicacion).getByText("USD 145.000")).toBeTruthy();
    expect(within(publicacion).getByText("ARS 85.000")).toBeTruthy();
    expect(within(publicacion).getByText("Acepta financiación")).toBeTruthy();
    expect(within(publicacion).getByText("Anticipo del 30% y saldo en 24 cuotas")).toBeTruthy();
    expect(within(publicacion).getByText("Ana Pérez")).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("pide las metricas de la publicacion con el rango de 30 dias en la zona del tenant", async () => {
    await renderPage();
    expect(mocks.loadListingMetrics).toHaveBeenCalledWith(
      LISTING_ID,
      "2026-10-24",
      "2026-11-22",
      expect.any(String),
    );
    await renderPage({ desde: "2026-11-01", hasta: "2026-11-10" });
    expect(mocks.loadListingMetrics).toHaveBeenLastCalledWith(
      LISTING_ID,
      "2026-11-01",
      "2026-11-10",
      expect.any(String),
    );
  });

  it("metricas: apariciones, vistas, unicos, consultas, tasas y desglose por canal y campana", async () => {
    const view = await renderPage();
    const card = screen.getByRole("region", { name: "Métricas de la publicación" });
    const text = card.textContent ?? "";
    expect(text).toContain("Apariciones en búsquedas");
    expect(text).toContain("1.000");
    expect(text).toContain("250");
    expect(text).toContain("180");
    expect(text).toContain("25%"); // vistas / apariciones
    expect(text).toContain("4%"); // consultas / vistas
    const canal = within(card).getByRole("region", { name: "Tabla: Por canal de origen" });
    expect(within(canal).getByText("Búsqueda orgánica")).toBeTruthy();
    expect(within(canal).getByText("Sin origen (carga manual)")).toBeTruthy();
    const campana = within(card).getByRole("region", { name: "Tabla: Por campaña" });
    expect(within(campana).getByText("loteo-norte")).toBeTruthy();
    expect(screen.getByLabelText("Período")).toBeTruthy();
    expect(view.container.textContent).not.toMatch(/NaN|Infinity|undefined/);
  });

  it("sin apariciones ni vistas las tasas son un guion, nunca NaN", async () => {
    mocks.loadListingMetrics.mockResolvedValue({
      ok: true,
      data: metrics({
        searchImpressions: 0,
        detailViews: 0,
        uniqueVisitors: 0,
        leads: 0,
        byChannel: [],
        byCampaign: [],
      }),
    });
    const view = await renderPage();
    expect(screen.getByText(/Todavía no hay datos de esta publicación/)).toBeTruthy();
    expect(view.container.textContent).not.toMatch(/NaN|Infinity/);
  });

  it("avisa cuando hay dias pendientes de procesar", async () => {
    mocks.loadListingMetrics.mockResolvedValue({
      ok: true,
      data: metrics({ range: { ...metrics().range, hasPendingDays: true } }),
    });
    await renderPage();
    expect(screen.getByTestId("pending-days-notice")).toBeTruthy();
  });

  it("si las metricas fallan, el resto de la ficha sigue y el error es en espanol", async () => {
    mocks.loadListingMetrics.mockResolvedValue({ ok: false, locked: false, statusCode: 500 });
    await renderPage();
    expect(screen.getByRole("region", { name: "Inmueble" })).toBeTruthy();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("No pudimos cargar esta sección");
    expect(alert.textContent).not.toMatch(/500|Error|undefined/);
  });

  it("metricas fuera del plan: 'Disponible en otro plan'", async () => {
    mocks.loadListingMetrics.mockResolvedValue({ ok: false, locked: true, statusCode: 403 });
    await renderPage();
    expect(screen.getByText("Disponible en otro plan")).toBeTruthy();
  });

  it("un inmueble que no existe (o es de otra inmobiliaria) responde no encontrado", async () => {
    mocks.loadProperty.mockResolvedValue({ ok: false, statusCode: 404 });
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(renderPage({}, "no-es-un-id")).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("con varias publicaciones ofrece elegir cual ver y marca la actual", async () => {
    const other = uuid(4);
    mocks.loadProperty.mockResolvedValue({
      ok: true,
      data: property({
        listings: [
          { ...property().listings[0]!, id: LISTING_ID },
          { ...property().listings[0]!, id: other, operation: "rent", status: "draft" },
        ],
      }),
    });
    await renderPage({ publicacion: other });
    const nav = screen.getByRole("navigation", { name: "Publicaciones del inmueble" });
    const current = within(nav)
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "true");
    expect(current).toHaveLength(1);
    expect(mocks.loadListing).toHaveBeenCalledWith(other, expect.any(String));
  });

  it("sin publicaciones: lo dice, ofrece crear una y no pide metricas", async () => {
    mocks.loadProperty.mockResolvedValue({ ok: true, data: property({ listings: [] }) });
    await renderPage();
    expect(screen.getByText(/todavía no tiene publicaciones/)).toBeTruthy();
    expect(mocks.loadListingMetrics).not.toHaveBeenCalled();
  });

  it("sin financiacion lo dice sin inventar detalle", async () => {
    mocks.loadListing.mockResolvedValue({
      ok: true,
      data: listing({ financingAvailable: false, financingDetail: null }),
    });
    await renderPage();
    expect(screen.queryByText("Acepta financiación")).toBeNull();
  });
});
