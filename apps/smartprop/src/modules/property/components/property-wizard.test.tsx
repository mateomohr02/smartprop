// @vitest-environment jsdom
import type { ListingDetailDto, PropertyDto } from "@smartprop/shared";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";

const { push, refresh, saveProperty, saveListing, transition } = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
  saveProperty: vi.fn(),
  saveListing: vi.fn(),
  transition: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
vi.mock("../actions/property.actions", () => ({
  savePropertyAction: saveProperty,
  duplicatePropertyAction: vi.fn(),
}));
vi.mock("../actions/listing.actions", () => ({
  saveListingAction: saveListing,
  transitionListingAction: transition,
  deleteListingAction: vi.fn(),
}));
vi.mock("../actions/catalog.actions", () => ({
  searchLocationsAction: vi.fn(async () => ({ ok: true, data: [] })),
  createNeighborhoodAction: vi.fn(),
}));
vi.mock("../actions/media.actions", () => ({
  signMediaAction: vi.fn(),
  registerMediaAction: vi.fn(),
  reorderMediaAction: vi.fn(),
  updateMediaAltAction: vi.fn(),
  deleteMediaAction: vi.fn(),
}));

import { PropertyWizard, type PropertyWizardProps } from "./property-wizard";

const uuid = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const TYPE_ID = uuid(1);
const PROPERTY_ID = uuid(2);
const LISTING_ID = uuid(3);
const NOW = "2026-11-13T12:00:00.000Z";

const catalogs: PropertyWizardProps["catalogs"] = {
  propertyTypes: [
    { id: TYPE_ID, name: "Casa", slug: "casa" },
    { id: uuid(4), name: "Departamento", slug: "departamento" },
  ],
  amenities: [{ id: uuid(5), name: "Pileta", slug: "pileta" }],
  roomTypes: [{ id: uuid(6), name: "Dormitorio", slug: "dormitorio" }],
};

const property = (over: Partial<PropertyDto> = {}): PropertyDto => ({
  id: PROPERTY_ID,
  propertyType: catalogs.propertyTypes[0]!,
  locality: { id: uuid(7), name: "Crespo" },
  neighborhood: null,
  address: "San Martín 120",
  geo: null,
  showExactLocation: false,
  coveredM2: null,
  totalM2: null,
  rooms: null,
  bedrooms: null,
  bathrooms: null,
  ageYears: null,
  condition: null,
  amenities: [],
  roomDetails: [],
  media: [],
  listings: [],
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});

const listing = (over: Partial<ListingDetailDto> = {}): ListingDetailDto => ({
  id: LISTING_ID,
  propertyId: PROPERTY_ID,
  operation: "sale",
  status: "draft",
  closedReason: null,
  priceAmount: 14_500_000,
  priceCurrency: "USD",
  priceVisible: true,
  expensesAmountArs: null,
  financingAvailable: false,
  financingDetail: null,
  isFeatured: false,
  agent: null,
  translations: [
    {
      locale: "es",
      slug: "casa-con-pileta",
      title: "Casa con pileta",
      description: "Linda casa",
      status: "approved",
    },
  ],
  publishedAt: null,
  daysOnMarket: null,
  createdAt: NOW,
  updatedAt: NOW,
  history: [],
  ...over,
});

const base: PropertyWizardProps = {
  role: "owner",
  catalogs,
  agents: [],
  property: null,
  listing: null,
  initialStep: 1,
};

let replaceState: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => undefined);
});
afterEach(() => vi.clearAllMocks());

function setup(props: Partial<PropertyWizardProps> = {}) {
  const view = render(<PropertyWizard {...base} {...props} />);
  return { view, user: userEvent.setup() };
}

const savedProperty = (over: Partial<PropertyDto> = {}) => ({ ok: true, data: property(over) });

describe("PropertyWizard · alta en pasos (P3)", () => {
  it("empieza en el paso 1 y no deja abrir los pasos siguientes sin guardar", () => {
    setup();
    expect(screen.getByRole("heading", { name: "Nueva propiedad" })).toBeTruthy();
    expect(screen.getByRole("form", { name: "Datos del inmueble" })).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: /2 · Publicación/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect((screen.getByRole("button", { name: /3 · Fotos/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("valida con los schemas compartidos, en español, y no llama a la API", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Guardar y seguir" }));
    expect(await screen.findByText("Elegí el tipo de inmueble")).toBeTruthy();
    expect(screen.getByText("La dirección debe tener al menos 3 caracteres")).toBeTruthy();
    expect(screen.getByLabelText("Tipo de inmueble").getAttribute("aria-invalid")).toBe("true");
    expect(saveProperty).not.toHaveBeenCalled();
  });

  it("guarda el paso 1 (alta), pasa al 2 y deja la URL del inmueble", async () => {
    saveProperty.mockResolvedValue(savedProperty());
    const { user } = setup();
    await user.selectOptions(screen.getByLabelText("Tipo de inmueble"), TYPE_ID);
    await user.type(screen.getByLabelText("Dirección"), "San Martín 120");
    await user.type(screen.getByLabelText("m² cubiertos"), "80");
    await user.click(screen.getByLabelText("Pileta"));
    await user.click(screen.getByRole("button", { name: "Guardar y seguir" }));

    await waitFor(() => expect(saveProperty).toHaveBeenCalledTimes(1));
    const [id, payload] = saveProperty.mock.calls[0] as [string | null, Record<string, unknown>];
    expect(id).toBeNull();
    expect(payload).toMatchObject({
      propertyTypeId: TYPE_ID,
      address: "San Martín 120",
      coveredM2: 80,
      amenityIds: [uuid(5)],
      localityId: null,
      showExactLocation: false,
    });
    // El tenant nunca viaja: lo pone la sesion en la API.
    expect(payload).not.toHaveProperty("tenantId");

    expect(await screen.findByRole("form", { name: "Datos de la publicación" })).toBeTruthy();
    expect(replaceState).toHaveBeenLastCalledWith(
      null,
      "",
      `/smartprop/panel/propiedades/${PROPERTY_ID}/editar?paso=2`,
    );
    expect(screen.getByRole("heading", { name: "Editar propiedad" })).toBeTruthy();
  });

  it("muestra el error por campo del 422 de la API en el campo correcto", async () => {
    saveProperty.mockResolvedValue({
      ok: false,
      kind: "validation",
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: "Datos invalidos",
      fieldErrors: [{ field: "address", message: "Esa dirección ya está cargada" }],
    });
    const { user } = setup();
    await user.selectOptions(screen.getByLabelText("Tipo de inmueble"), TYPE_ID);
    await user.type(screen.getByLabelText("Dirección"), "San Martín 120");
    await user.click(screen.getByRole("button", { name: "Guardar y seguir" }));
    expect(
      await screen.findByText("Esa dirección ya está cargada", { selector: "p" }),
    ).toBeTruthy();
    expect(screen.getByLabelText("Dirección").getAttribute("aria-invalid")).toBe("true");
    // Sigue en el paso 1.
    expect(screen.getByRole("form", { name: "Datos del inmueble" }).hasAttribute("hidden")).toBe(
      false,
    );
  });

  it("paso 2: el precio se envia como entero en la unidad minima y el alta de la publicacion lleva el inmueble", async () => {
    saveListing.mockResolvedValue({ ok: true, data: listing() });
    const { user } = setup({ property: property(), initialStep: 2 });
    await user.type(screen.getByLabelText("Título (Español)"), "Casa con pileta");
    await user.type(screen.getByLabelText("Precio"), "145.000,50");
    await user.click(screen.getByRole("button", { name: "Guardar y seguir" }));

    await waitFor(() => expect(saveListing).toHaveBeenCalledTimes(1));
    const [listingId, propertyId, payload] = saveListing.mock.calls[0] as [
      string | null,
      string,
      Record<string, unknown>,
    ];
    expect(listingId).toBeNull();
    expect(propertyId).toBe(PROPERTY_ID);
    expect(payload).toMatchObject({
      operation: "sale",
      priceAmount: 14_500_050,
      priceCurrency: "USD",
      priceVisible: true,
    });
    expect(Number.isInteger(payload.priceAmount)).toBe(true);
    // Paso 3: fotos.
    expect(await screen.findByLabelText(/Elegí archivos/)).toBeTruthy();
  });

  it("un precio con formato dudoso no se envia", async () => {
    const { user } = setup({ property: property(), initialStep: 2 });
    await user.type(screen.getByLabelText("Título (Español)"), "Casa con pileta");
    await user.type(screen.getByLabelText("Precio"), "145.5");
    await user.click(screen.getByRole("button", { name: "Guardar y seguir" }));
    expect(
      await screen.findByText(/Usá punto para los miles y coma para los decimales/, {
        selector: "p",
      }),
    ).toBeTruthy();
    expect(saveListing).not.toHaveBeenCalled();
  });
});

describe("PropertyWizard · publicar (L02, 422 PUBLISH_VALIDATION_FAILED)", () => {
  const draft = () => ({ property: property(), listing: listing(), initialStep: 2 as const });

  it("lista cada dato que falta, marca el campo del paso y lleva al paso con un clic", async () => {
    transition.mockResolvedValue({
      ok: false,
      kind: "validation",
      statusCode: 422,
      code: "PUBLISH_VALIDATION_FAILED",
      message: "Faltan datos",
      fieldErrors: [
        {
          field: "listing.priceAmount",
          code: "PRICE_REQUIRED",
          message: "El precio es obligatorio aunque no se muestre",
        },
        {
          field: "media",
          code: "IMAGE_REQUIRED",
          message: "Cargá al menos una foto; la primera será la portada",
        },
      ],
    });
    const { user } = setup(draft());
    await user.click(screen.getByRole("button", { name: "Publicar" }));

    const alert = await screen.findByText("Para publicar faltan 2 datos:");
    const box = alert.closest('[role="alert"]') as HTMLElement;
    expect(within(box).getByText(/El precio es obligatorio/)).toBeTruthy();
    expect(transition).toHaveBeenCalledWith(LISTING_ID, { to: "published" });

    // El campo del precio muestra su error junto al input (paso 2).
    expect(screen.getByLabelText("Precio").getAttribute("aria-invalid")).toBe("true");

    // "Ir al paso 3" abre las fotos con el aviso.
    await user.click(within(box).getByRole("button", { name: "Ir al paso 3" }));
    expect(await screen.findByLabelText(/Elegí archivos/)).toBeTruthy();
    expect(screen.getAllByText(/Cargá al menos una foto/).length).toBeGreaterThan(0);
  });

  it("publica y confirma; antes guarda lo que estaba sin guardar", async () => {
    saveListing.mockResolvedValue({ ok: true, data: listing({ priceAmount: 15_000_000 }) });
    transition.mockResolvedValue({ ok: true, data: listing({ status: "published" }) });
    const { user } = setup(draft());
    const price = screen.getByLabelText("Precio");
    await user.clear(price);
    await user.type(price, "150.000");
    await user.click(screen.getByRole("button", { name: "Publicar" }));

    await waitFor(() => expect(transition).toHaveBeenCalledTimes(1));
    expect(saveListing).toHaveBeenCalledWith(
      LISTING_ID,
      PROPERTY_ID,
      expect.objectContaining({ priceAmount: 15_000_000 }),
    );
    expect(saveListing.mock.invocationCallOrder[0]).toBeLessThan(
      transition.mock.invocationCallOrder[0]!,
    );
    expect(await screen.findByText(/La publicación quedó publicada/)).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
    // Ya publicada: ya no se ofrece "Publicar" y aparecen las acciones de L02.
    expect(screen.queryByRole("button", { name: "Publicar" })).toBeNull();
    expect(screen.getByRole("button", { name: /^Pausar/ })).toBeTruthy();
  });

  it("403 al publicar muestra el mensaje de rol", async () => {
    transition.mockResolvedValue({
      ok: false,
      kind: "forbidden",
      statusCode: 403,
      code: "FORBIDDEN",
      message: "",
      fieldErrors: [],
    });
    const { user } = setup(draft());
    await user.click(screen.getByRole("button", { name: "Publicar" }));
    expect(await screen.findByText(/Tu rol no puede hacer esto/)).toBeTruthy();
  });
});

describe("PropertyWizard · roles y estados", () => {
  const published = () => listing({ status: "published", publishedAt: NOW, daysOnMarket: 3 });

  it("el agente ve pausar pero no 'Marcar vendida' (D22); el owner ve ambos", () => {
    const owner = setup({ property: property(), listing: published(), initialStep: 2 });
    expect(screen.getByRole("button", { name: /^Marcar vendida/ })).toBeTruthy();
    owner.view.unmount();
    setup({ role: "agent", property: property(), listing: published(), initialStep: 2 });
    expect(screen.getByRole("button", { name: /^Pausar/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Marcar vendida/ })).toBeNull();
  });

  it("una publicacion cerrada es de solo lectura y explica que no se reabre", () => {
    setup({
      property: property(),
      listing: listing({ status: "closed", closedReason: "sold" }),
      initialStep: 2,
    });
    expect(screen.getByText(/no se puede reabrir/)).toBeTruthy();
    expect(
      (screen.getByLabelText("Precio") as HTMLInputElement).closest("fieldset")?.disabled,
    ).toBe(true);
    expect(screen.queryByRole("button", { name: "Publicar" })).toBeNull();
    expect(screen.getByText("Vendida")).toBeTruthy();
  });

  it("con otras operaciones libres ofrece sumar otra publicacion y navega entre las existentes", () => {
    setup({
      property: property({
        listings: [
          {
            id: LISTING_ID,
            operation: "sale",
            status: "published",
            priceAmount: 1,
            priceCurrency: "USD",
            priceVisible: true,
            title: "Casa",
          },
        ],
      }),
      listing: published(),
      initialStep: 2,
    });
    const nav = screen.getByRole("navigation", { name: "Publicaciones del inmueble" });
    expect(
      within(nav)
        .getByRole("link", { name: /Venta · Publicada/ })
        .getAttribute("aria-current"),
    ).toBe("true");
    expect(
      within(nav)
        .getByRole("link", { name: /Publicar en alquiler/ })
        .getAttribute("href"),
    ).toBe(`/panel/propiedades/${PROPERTY_ID}/editar?publicacion=nueva&operacion=rent&paso=2`);
  });

  it("owner y admin eligen al agente responsable; el agente no ve el selector", () => {
    const agents = [
      {
        id: uuid(9),
        tenantId: uuid(8),
        role: "agent" as const,
        email: "a@example.com",
        name: "Ana Agente",
        isActive: true,
      },
    ];
    const owner = setup({ property: property(), initialStep: 2, agents });
    expect(screen.getByLabelText("Agente responsable")).toBeTruthy();
    owner.view.unmount();
    setup({ role: "agent", property: property(), initialStep: 2, agents: [] });
    expect(screen.queryByLabelText("Agente responsable")).toBeNull();
  });

  it("las pestañas de idioma se mueven con las flechas", async () => {
    const { user } = setup({ property: property(), initialStep: 2 });
    const tabs = screen.getAllByRole("tab");
    tabs[0]!.focus();
    await user.keyboard("{ArrowRight}");
    expect(tabs[1]!.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByLabelText("Título (English)")).toBeTruthy();
  });

  it("no tiene violaciones graves de accesibilidad en ningun paso", async () => {
    const { view, user } = setup({ property: property(), listing: listing(), initialStep: 1 });
    expect(await seriousViolations(view.container)).toEqual([]);
    await user.click(screen.getByRole("button", { name: /2 · Publicación/ }));
    expect(await seriousViolations(view.container)).toEqual([]);
    await user.click(screen.getByRole("button", { name: /3 · Fotos/ }));
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

describe("PropertyWizard · financiacion (D32)", () => {
  it("el detalle solo aparece si acepta financiacion y viaja en el guardado", async () => {
    saveListing.mockResolvedValue({ ok: true, data: listing() });
    const { user } = setup({ property: property(), listing: listing(), initialStep: 2 });
    expect(screen.queryByLabelText("Detalle de la financiación")).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Acepta financiación" }));
    const detail = screen.getByLabelText("Detalle de la financiación");
    await user.type(detail, "Anticipo 30%");
    await user.click(screen.getByRole("button", { name: "Guardar y seguir" }));
    await waitFor(() => expect(saveListing).toHaveBeenCalled());
    expect(saveListing.mock.calls[0]?.[2]).toMatchObject({
      financingAvailable: true,
      financingDetail: "Anticipo 30%",
    });
  });
});
