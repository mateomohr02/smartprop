// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { managed, ownersDto, page, uuid } from "@/test/management";

const {
  loadManagedProperties,
  loadPropertyOwners,
  loadPropertySummary,
  loadPortfolioProperties,
  getSessionView,
  notFound,
} = vi.hoisted(() => ({
  loadManagedProperties: vi.fn(),
  loadPropertyOwners: vi.fn(),
  loadPropertySummary: vi.fn(),
  loadPortfolioProperties: vi.fn(),
  getSessionView: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  redirect: vi.fn(),
  notFound,
}));
vi.mock("@/lib/auth/session", () => ({ getSessionView }));
vi.mock("@/modules/management/people/server/loaders", () => ({
  loadManagedProperties,
  loadPropertyOwners,
  loadPropertySummary,
  loadPortfolioProperties,
}));
vi.mock("@/modules/management/people/actions/people.actions", () => ({
  replaceOwnersAction: vi.fn(),
  searchPeopleAction: vi.fn(),
}));

import AddManagedPropertyPage from "./agregar/page";
import ManagedPropertiesLoading from "./loading";
import ManagedPropertyNotFound from "./not-found";
import ManagedPropertiesPage from "./page";
import PropertyOwnersPage from "./[id]/page";

afterEach(() => vi.clearAllMocks());

const search = (q: Record<string, string> = {}) => ({ searchParams: Promise.resolve(q) });
const role = (r: string) => getSessionView.mockResolvedValue({ profile: { role: r, name: "Ana" } });

describe("G3 · inmuebles administrados", () => {
  it("con inmuebles: tabla, búsqueda y acceso para cargar titulares", async () => {
    loadManagedProperties.mockResolvedValue(page([managed(1), managed(2)]));
    const view = render(await ManagedPropertiesPage(search()));
    expect(screen.getByRole("heading", { level: 1, name: "Inmuebles administrados" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Calle 1 100" })).toBeTruthy();
    expect(screen.getByRole("search")).toBeTruthy();
    expect(screen.getByRole("link", { name: "+ Cargar titulares" }).getAttribute("href")).toBe(
      "/panel/gestion/inmuebles/agregar",
    );
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("vacío: explica cómo un inmueble pasa a ser administrado", async () => {
    loadManagedProperties.mockResolvedValue(page([]));
    render(await ManagedPropertiesPage(search()));
    expect(screen.getByText("Todavía no hay inmuebles administrados")).toBeTruthy();
    expect(screen.queryByRole("search")).toBeNull();
  });

  it("búsqueda sin resultados", async () => {
    loadManagedProperties.mockResolvedValue(page([]));
    render(await ManagedPropertiesPage(search({ q: "zzz" })));
    expect(screen.getByText("No hay inmuebles con ese criterio")).toBeTruthy();
    expect(loadManagedProperties).toHaveBeenCalledWith("?q=zzz", "/panel/gestion/inmuebles?q=zzz");
  });

  it.each([
    [
      { ok: false, statusCode: 403, code: "FEATURE_NOT_AVAILABLE" },
      "La gestión inmobiliaria no está habilitada",
    ],
    [{ ok: false, statusCode: 403, code: "FORBIDDEN" }, "No tenés permiso para ver esta pantalla"],
    [{ ok: false, statusCode: 500 }, "No pudimos cargar los datos"],
  ])("fallo %j", async (failure, text) => {
    loadManagedProperties.mockResolvedValue(failure);
    render(await ManagedPropertiesPage(search()));
    expect(screen.getByText(text)).toBeTruthy();
  });

  it("cargando y no encontrado", () => {
    const loading = render(<ManagedPropertiesLoading />);
    expect(screen.getByText("Cargando inmuebles")).toBeTruthy();
    loading.unmount();
    render(<ManagedPropertyNotFound />);
    expect(screen.getByRole("link", { name: "Volver a inmuebles" })).toBeTruthy();
  });
});

describe("G3 · elegir un inmueble para cargar titulares", () => {
  it("lista la cartera con enlaces a la ficha de titulares", async () => {
    loadPortfolioProperties.mockResolvedValue(
      page([
        {
          id: uuid(70),
          propertyType: { id: uuid(80), name: "Casa" },
          locality: { id: uuid(81), name: "Crespo" },
          address: "San Martín 450",
        },
      ]),
    );
    render(await AddManagedPropertyPage(search({ q: "san" })));
    expect(screen.getByRole("link", { name: /San Martín 450/ }).getAttribute("href")).toBe(
      `/panel/gestion/inmuebles/${uuid(70)}`,
    );
    expect(loadPortfolioProperties).toHaveBeenCalledWith(
      "?q=san",
      "/panel/gestion/inmuebles/agregar?q=san",
    );
  });

  it("sin propiedades cargadas: lleva a cargar una", async () => {
    loadPortfolioProperties.mockResolvedValue(page([]));
    render(await AddManagedPropertyPage(search()));
    expect(screen.getByText("Todavía no cargaste inmuebles")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cargar una propiedad" }).getAttribute("href")).toBe(
      "/panel/propiedades/nueva",
    );
  });
});

describe("G3 · titulares de un inmueble", () => {
  const params = (id: string) => ({ params: Promise.resolve({ id }) });
  const summary = {
    ok: true,
    data: {
      address: "Calle 1 100",
      propertyType: { id: uuid(80), name: "Departamento" },
      locality: { id: uuid(81), name: "Paraná" },
    },
  };

  it("dueño: editor con la suma en vivo", async () => {
    role("owner");
    loadPropertyOwners.mockResolvedValue({
      ok: true,
      data: ownersDto(
        [
          [1, 5000],
          [2, 5000],
        ],
        uuid(60),
      ),
    });
    loadPropertySummary.mockResolvedValue(summary);
    render(await PropertyOwnersPage(params(uuid(60))));
    expect(screen.getByRole("heading", { level: 1, name: "Calle 1 100" })).toBeTruthy();
    expect(screen.getByTestId("owners-total-status").textContent).toBe(
      "Suma 100 %: listo para guardar.",
    );
    expect(screen.getByRole("button", { name: "Guardar titulares" })).toBeTruthy();
  });

  it("agente: solo lectura (la API responde 403 igual)", async () => {
    role("agent");
    loadPropertyOwners.mockResolvedValue({ ok: true, data: ownersDto([[1, 10000]], uuid(60)) });
    loadPropertySummary.mockResolvedValue(summary);
    render(await PropertyOwnersPage(params(uuid(60))));
    expect(screen.queryByRole("button", { name: "Guardar titulares" })).toBeNull();
    expect(screen.getByText(/Solo el dueño y los administradores/)).toBeTruthy();
  });

  it("inmueble sin titulares: aviso y editor vacío", async () => {
    role("admin");
    loadPropertyOwners.mockResolvedValue({ ok: true, data: ownersDto([], uuid(60)) });
    loadPropertySummary.mockResolvedValue(summary);
    render(await PropertyOwnersPage(params(uuid(60))));
    expect(screen.getAllByText("Sin titulares cargados").length).toBeGreaterThan(0);
    expect(screen.getByText("Este inmueble todavía no tiene titulares cargados.")).toBeTruthy();
  });

  it("404: no encontrado; fallos de feature y de carga", async () => {
    role("owner");
    loadPropertySummary.mockResolvedValue(summary);
    loadPropertyOwners.mockResolvedValue({ ok: false, statusCode: 404 });
    await expect(PropertyOwnersPage(params(uuid(60)))).rejects.toThrow("NEXT_NOT_FOUND");
    loadPropertyOwners.mockResolvedValue({
      ok: false,
      statusCode: 403,
      code: "FEATURE_NOT_AVAILABLE",
    });
    const off = render(await PropertyOwnersPage(params(uuid(60))));
    expect(screen.getByText("La gestión inmobiliaria no está habilitada")).toBeTruthy();
    off.unmount();
    loadPropertyOwners.mockResolvedValue({ ok: false, statusCode: 500 });
    render(await PropertyOwnersPage(params(uuid(60))));
    expect(screen.getByText("No pudimos cargar los datos")).toBeTruthy();
  });
});
