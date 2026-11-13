// @vitest-environment jsdom
import type { LocationSearchResultDto } from "@smartprop/shared";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";

const { search, create } = vi.hoisted(() => ({ search: vi.fn(), create: vi.fn() }));
vi.mock("../actions/catalog.actions", () => ({
  searchLocationsAction: search,
  createNeighborhoodAction: create,
}));

import { LocationFields } from "./location-fields";

const LOCALITY_ID = "3f2c1a40-5b1e-4c55-9d2a-0c9a8b7c6d5e";
const BARRIO_ID = "5a1c1a40-5b1e-4c55-9d2a-0c9a8b7c6d5e";
const CRESPO = ["Crespo", "Paraná", "Entre Ríos", "Argentina"];

const found = (
  over: Partial<LocationSearchResultDto> & Pick<LocationSearchResultDto, "id" | "name" | "path">,
): LocationSearchResultDto => ({
  kind: "locality",
  reviewStatus: "approved",
  similarity: 0.9,
  ...over,
});

const crespo = found({ id: LOCALITY_ID, name: "Crespo", path: CRESPO });
const lasAcacias = found({
  id: BARRIO_ID,
  name: "Las Acacias",
  kind: "neighborhood",
  path: ["Las Acacias", ...CRESPO],
});
// Un barrio homonimo de OTRA localidad: no debe ofrecerse.
const otroCentro = found({
  id: "6a1c1a40-5b1e-4c55-9d2a-0c9a8b7c6d5e",
  name: "Las Acacias",
  kind: "neighborhood",
  path: ["Las Acacias", "Oro Verde", "Paraná", "Entre Ríos", "Argentina"],
});

afterEach(() => vi.clearAllMocks());

function setup(initial = { locality: null, neighborhood: null } as never) {
  const onChange = vi.fn();
  const view = render(<LocationFields initial={initial} onChange={onChange} />);
  return { view, onChange, user: userEvent.setup() };
}

function answer() {
  search.mockImplementation(async (input: { kind: string }) => ({
    ok: true,
    data: input.kind === "locality" ? [crespo] : [lasAcacias, otroCentro],
  }));
}

describe("LocationFields · catálogo con búsqueda (D9)", () => {
  it("busca localidades, muestra donde queda cada una y la elige con el mouse", async () => {
    answer();
    const { user, onChange } = setup();
    await user.type(screen.getByRole("combobox", { name: "Localidad" }), "cres");

    const option = await screen.findByRole("option", { name: /Crespo/ });
    expect(option.textContent).toContain("Paraná · Entre Ríos · Argentina");
    expect(search).toHaveBeenLastCalledWith({ q: "cres", kind: "locality", limit: 10 });

    await user.click(option);
    expect(onChange).toHaveBeenLastCalledWith({ localityId: LOCALITY_ID, neighborhoodId: "" });
    expect((screen.getByRole("combobox", { name: "Localidad" }) as HTMLInputElement).value).toBe(
      "Crespo",
    );
  });

  it("se maneja con el teclado: flechas y Enter", async () => {
    answer();
    const { user, onChange } = setup();
    const input = screen.getByRole("combobox", { name: "Localidad" });
    await user.type(input, "cres");
    await screen.findByRole("option", { name: /Crespo/ });

    await user.keyboard("{ArrowDown}");
    expect(input.getAttribute("aria-activedescendant")).toBe("p-locality-opt-0");
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenLastCalledWith({ localityId: LOCALITY_ID, neighborhoodId: "" });
  });

  it("el barrio solo se habilita con la localidad y se limita a esa localidad", async () => {
    answer();
    const { user, onChange } = setup();
    const barrioField = () =>
      screen.getByRole("combobox", { name: "Barrio (opcional)" }) as HTMLInputElement;
    expect(barrioField().disabled).toBe(true);

    await user.type(screen.getByRole("combobox", { name: "Localidad" }), "cres");
    await user.click(await screen.findByRole("option", { name: /Crespo/ }));
    expect(barrioField().disabled).toBe(false);

    await user.type(barrioField(), "las acac");
    const options = await screen.findAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]?.textContent).toContain("Crespo");
    await user.click(options[0] as HTMLElement);
    expect(onChange).toHaveBeenLastCalledWith({
      localityId: LOCALITY_ID,
      neighborhoodId: BARRIO_ID,
    });
  });

  it("barrio que no existe: ofrece el parecido y 'Crear nueva' (estado 'Ubicación nueva' del prototipo)", async () => {
    answer();
    const { user, onChange } = setup();
    await user.type(screen.getByRole("combobox", { name: "Localidad" }), "cres");
    await user.click(await screen.findByRole("option", { name: /Crespo/ }));
    await user.type(
      screen.getByRole("combobox", { name: "Barrio (opcional)" }),
      "Barrio Las Acacias",
    );

    const warning = await screen.findByText(/No existe "Barrio Las Acacias" en Crespo/);
    expect(warning.textContent).toContain("¿Quisiste decir Las Acacias?");
    expect(screen.getByText(/queda en revisión de SmartProp/)).toBeTruthy();

    // "Usar esa" elige el existente.
    await user.click(screen.getByRole("button", { name: "Usar esa" }));
    expect(onChange).toHaveBeenLastCalledWith({
      localityId: LOCALITY_ID,
      neighborhoodId: BARRIO_ID,
    });
  });

  it("'Crear nueva' llama a la API con la localidad elegida y usa el barrio de inmediato", async () => {
    answer();
    const NEW_ID = "8a1c1a40-5b1e-4c55-9d2a-0c9a8b7c6d5e";
    create.mockResolvedValue({
      ok: true,
      data: {
        neighborhood: {
          id: NEW_ID,
          name: "Barrio Las Acacias",
          slug: "barrio-las-acacias",
          locality: { id: LOCALITY_ID, name: "Crespo" },
          reviewStatus: "pending_review",
          isOwn: true,
        },
        similar: [],
      },
    });
    const { user, onChange } = setup();
    await user.type(screen.getByRole("combobox", { name: "Localidad" }), "cres");
    await user.click(await screen.findByRole("option", { name: /Crespo/ }));
    await user.type(
      screen.getByRole("combobox", { name: "Barrio (opcional)" }),
      "Barrio Las Acacias",
    );
    await user.click(await screen.findByRole("button", { name: "Crear nueva" }));

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({ localityId: LOCALITY_ID, name: "Barrio Las Acacias" }),
    );
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        localityId: LOCALITY_ID,
        neighborhoodId: NEW_ID,
      }),
    );
    expect(screen.getByText(/Creamos el barrio "Barrio Las Acacias"/)).toBeTruthy();
  });

  it("si la API falla al crear el barrio lo avisa y no cambia nada", async () => {
    answer();
    create.mockResolvedValue({
      ok: false,
      kind: "rate_limited",
      statusCode: 429,
      message: "",
      fieldErrors: [],
    });
    const { user, onChange } = setup();
    await user.type(screen.getByRole("combobox", { name: "Localidad" }), "cres");
    await user.click(await screen.findByRole("option", { name: /Crespo/ }));
    onChange.mockClear();
    await user.type(screen.getByRole("combobox", { name: "Barrio (opcional)" }), "Nuevo Sur");
    await user.click(await screen.findByRole("button", { name: "Crear nueva" }));
    expect(await screen.findByText(/muchos cambios seguidos/)).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("un error de la busqueda se anuncia y no rompe el campo", async () => {
    search.mockResolvedValue({
      ok: false,
      kind: "unavailable",
      statusCode: 0,
      message: "",
      fieldErrors: [],
    });
    const { user } = setup();
    await user.type(screen.getByRole("combobox", { name: "Localidad" }), "cres");
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("status")
          .some((s) => /No pudimos conectarnos/.test(s.textContent ?? "")),
      ).toBe(true),
    );
  });

  it("cambiar de localidad vacia el barrio", async () => {
    answer();
    const { user, onChange } = setup({
      locality: { id: LOCALITY_ID, name: "Crespo" },
      neighborhood: { id: BARRIO_ID, name: "Las Acacias" },
    } as never);
    expect(
      (screen.getByRole("combobox", { name: "Barrio (opcional)" }) as HTMLInputElement).value,
    ).toBe("Las Acacias");
    await user.type(screen.getByRole("combobox", { name: "Localidad" }), "x");
    expect(onChange).toHaveBeenLastCalledWith({ localityId: "", neighborhoodId: "" });
    expect(
      (screen.getByRole("combobox", { name: "Barrio (opcional)" }) as HTMLInputElement).disabled,
    ).toBe(true);
  });

  it("no tiene violaciones graves de accesibilidad", async () => {
    answer();
    const { view, user } = setup();
    await user.type(screen.getByRole("combobox", { name: "Localidad" }), "cres");
    await screen.findByRole("option", { name: /Crespo/ });
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});
