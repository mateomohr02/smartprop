// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { ownersDto, uuid } from "@/test/management";

const { refresh, replaceOwners, searchPeople } = vi.hoisted(() => ({
  refresh: vi.fn(),
  replaceOwners: vi.fn(),
  searchPeople: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("../actions/people.actions", () => ({
  replaceOwnersAction: replaceOwners,
  searchPeopleAction: searchPeople,
}));

import { OwnersEditor } from "./owners-editor";

afterEach(() => vi.clearAllMocks());

const PROPERTY = uuid(60);

function renderEditor(shares: [number, number][], canEdit = true) {
  const dto = ownersDto(shares, PROPERTY);
  return render(<OwnersEditor propertyId={PROPERTY} owners={dto.owners} canEdit={canEdit} />);
}

const status = () => screen.getByTestId("owners-total-status").textContent;

describe("OwnersEditor · titulares con porcentajes (G3)", () => {
  it("muestra la suma en vivo y avisa cuánto falta o sobra", async () => {
    const user = userEvent.setup();
    renderEditor([
      [1, 5000],
      [2, 5000],
    ]);
    expect(screen.getByText(/Suma de porcentajes/).textContent).toContain("100");
    expect(status()).toBe("Suma 100 %: listo para guardar.");

    const fields = screen.getAllByLabelText("Porcentaje");
    await user.clear(fields[1]!);
    await user.type(fields[1]!, "30");
    expect(status()).toMatch(/^Falta 20.%/);

    await user.clear(fields[1]!);
    await user.type(fields[1]!, "70");
    expect(status()).toMatch(/^Te pasás 20.%/);
  });

  it("repartir en partes iguales da exactamente 100 % con tres titulares", async () => {
    const user = userEvent.setup();
    renderEditor([
      [1, 4000],
      [2, 3000],
      [3, 3000],
    ]);
    await user.click(screen.getByRole("button", { name: "Repartir en partes iguales" }));
    expect(
      screen.getAllByLabelText("Porcentaje").map((i) => (i as HTMLInputElement).value),
    ).toEqual(["33,34", "33,33", "33,33"]);
    expect(status()).toBe("Suma 100 %: listo para guardar.");
  });

  it("si la suma no da 100 % no llama a la API y explica el problema", async () => {
    const user = userEvent.setup();
    renderEditor([
      [1, 5000],
      [2, 5000],
    ]);
    await user.clear(screen.getAllByLabelText("Porcentaje")[0]!);
    await user.type(screen.getAllByLabelText("Porcentaje")[0]!, "40");
    await user.click(screen.getByRole("button", { name: "Guardar titulares" }));
    expect(
      await screen.findByText("Los porcentajes de los propietarios deben sumar exactamente 100 %"),
    ).toBeTruthy();
    expect(replaceOwners).not.toHaveBeenCalled();
  });

  it("un porcentaje inválido o una fila sin persona se marcan por campo", async () => {
    const user = userEvent.setup();
    renderEditor([[1, 10000]]);
    await user.click(screen.getByRole("button", { name: "+ Agregar titular" }));
    await user.click(screen.getByRole("button", { name: "Guardar titulares" }));
    expect(await screen.findByText("Elegí una persona.")).toBeTruthy();
    expect(screen.getAllByText("Escribí un porcentaje entre 0,01 y 100.").length).toBe(1);
    expect(replaceOwners).not.toHaveBeenCalled();
  });

  it("guarda con enteros en basis points y refresca", async () => {
    replaceOwners.mockResolvedValue({
      ok: true,
      data: ownersDto([
        [1, 5000],
        [2, 5000],
      ]),
    });
    const user = userEvent.setup();
    renderEditor([
      [1, 5000],
      [2, 5000],
    ]);
    await user.click(screen.getByRole("button", { name: "Guardar titulares" }));
    await waitFor(() => expect(replaceOwners).toHaveBeenCalledTimes(1));
    expect(replaceOwners).toHaveBeenCalledWith(PROPERTY, {
      owners: [
        { personId: uuid(1), shareBp: 5000 },
        { personId: uuid(2), shareBp: 5000 },
      ],
    });
    expect(await screen.findByText("Titulares guardados.")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("agrega un titular buscando por nombre", async () => {
    searchPeople.mockResolvedValue({
      ok: true,
      items: [{ id: uuid(7), label: "Laura Gómez", detail: "DNI ••••5678" }],
    });
    replaceOwners.mockResolvedValue({
      ok: true,
      data: ownersDto([
        [1, 5000],
        [7, 5000],
      ]),
    });
    const user = userEvent.setup();
    renderEditor([[1, 5000]]);
    await user.click(screen.getByRole("button", { name: "+ Agregar titular" }));
    const combos = screen.getAllByRole("combobox");
    await user.type(combos[1]!, "Laura");
    await user.click(await screen.findByRole("option", { name: /Laura Gómez/ }));
    await user.type(screen.getAllByLabelText("Porcentaje")[1]!, "50");
    await user.click(screen.getByRole("button", { name: "Guardar titulares" }));
    await waitFor(() => expect(replaceOwners).toHaveBeenCalled());
    expect(replaceOwners.mock.calls[0]![1]).toEqual({
      owners: [
        { personId: uuid(1), shareBp: 5000 },
        { personId: uuid(7), shareBp: 5000 },
      ],
    });
  });

  it("OWNER_SHARES_INVALID de la API se muestra con su texto", async () => {
    replaceOwners.mockResolvedValue({
      ok: false,
      kind: "validation",
      statusCode: 422,
      code: "OWNER_SHARES_INVALID",
      message: "x",
      fieldErrors: [],
    });
    const user = userEvent.setup();
    renderEditor([[1, 10000]]);
    await user.click(screen.getByRole("button", { name: "Guardar titulares" }));
    expect(
      await screen.findByText("Los porcentajes no suman 100 %. Revisalos y guardá de nuevo."),
    ).toBeTruthy();
  });

  it.each([
    ["forbidden", 403, "No tenés permiso para hacer esto"],
    ["not_found", 404, "Ya no existe o no pertenece a tu inmobiliaria"],
    ["feature", 403, "La gestión inmobiliaria no está habilitada"],
  ] as const)("fallo %s de la API: mensaje en español", async (kind, statusCode, text) => {
    replaceOwners.mockResolvedValue({ ok: false, kind, statusCode, message: "x", fieldErrors: [] });
    const user = userEvent.setup();
    renderEditor([[1, 10000]]);
    await user.click(screen.getByRole("button", { name: "Guardar titulares" }));
    expect((await screen.findByRole("alert")).textContent).toContain(text);
  });

  it("quitar un titular lo saca de la suma", async () => {
    const user = userEvent.setup();
    renderEditor([
      [1, 5000],
      [2, 5000],
    ]);
    await user.click(screen.getByRole("button", { name: "Quitar a Persona 2" }));
    expect(screen.getAllByLabelText("Porcentaje")).toHaveLength(1);
    expect(status()).toMatch(/^Falta 50.%/);
  });

  it("sin titulares: estado vacío con acción para agregar", () => {
    renderEditor([]);
    expect(screen.getByText("Este inmueble todavía no tiene titulares cargados.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "+ Agregar titular" })).toBeTruthy();
  });

  it("el agente ve los titulares sin controles de edición", () => {
    renderEditor(
      [
        [1, 6000],
        [2, 4000],
      ],
      false,
    );
    expect(screen.getByText(/Solo el dueño y los administradores/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Guardar titulares" })).toBeNull();
    expect(screen.queryByRole("button", { name: "+ Agregar titular" })).toBeNull();
    const list = screen.getByRole("list", { name: "Titulares del inmueble" });
    expect(within(list).getByText("Persona 1")).toBeTruthy();
    expect(within(list).getByText("60 %")).toBeTruthy();
  });

  it("sin errores graves de accesibilidad y con objetivos táctiles de 44 px", async () => {
    const { container } = renderEditor([
      [1, 5000],
      [2, 5000],
    ]);
    expect(await seriousViolations(container)).toEqual([]);
    for (const button of screen.getAllByRole("button")) {
      expect(button.className).not.toMatch(/\bh-(?:[1-9]|10)\b/);
    }
  });
});
