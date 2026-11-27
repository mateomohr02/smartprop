// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { person, personForAgent, uuid } from "@/test/management";

const { push, refresh, create, update, convert } = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  convert: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
vi.mock("../actions/people.actions", () => ({
  createPersonAction: create,
  updatePersonAction: update,
  convertContactAction: convert,
}));

import { PersonForm } from "./person-form";

afterEach(() => vi.clearAllMocks());

const VALID_CBU = "0170099220000067797370";

describe("PersonForm · alta y edición (G2)", () => {
  it("dueño o administrador ven el CBU y el alias; el agente no", () => {
    const { unmount } = render(<PersonForm mode="create" canEditBank />);
    expect(screen.getByLabelText("CBU")).toBeTruthy();
    expect(screen.getByLabelText("Alias del CBU")).toBeTruthy();
    unmount();

    render(<PersonForm mode="create" canEditBank={false} />);
    expect(screen.queryByLabelText("CBU")).toBeNull();
    expect(screen.queryByLabelText("Alias del CBU")).toBeNull();
    expect(
      screen.getByText(/lo carga el dueño o un administrador|los carga el dueño/i),
    ).toBeTruthy();
  });

  it("valida con los schemas compartidos antes de llamar a la API", async () => {
    const user = userEvent.setup();
    render(<PersonForm mode="create" canEditBank />);
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText("El nombre es obligatorio")).toBeTruthy();
    expect(screen.getByText("Indicá al menos un rol")).toBeTruthy();
    expect(create).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Nombre o razón social"), "Laura Gómez");
    await user.click(screen.getByLabelText("Propietario"));
    await user.selectOptions(screen.getByLabelText("Tipo de documento"), "dni");
    await user.type(screen.getByLabelText("Número de documento"), "123");
    await user.type(screen.getByLabelText("CBU"), "1234");
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText("El DNI debe tener entre 6 y 8 dígitos")).toBeTruthy();
    expect(screen.getByText(/El CBU no es válido/)).toBeTruthy();
    expect(create).not.toHaveBeenCalled();
  });

  it("alta de dueño: manda el cuerpo con CBU y va a la ficha", async () => {
    create.mockResolvedValue({ ok: true, data: person(5) });
    const user = userEvent.setup();
    render(<PersonForm mode="create" canEditBank />);
    await user.type(screen.getByLabelText("Nombre o razón social"), "Laura Gómez");
    await user.click(screen.getByLabelText("Propietario"));
    await user.click(screen.getByLabelText("Garante"));
    await user.selectOptions(screen.getByLabelText("Tipo de documento"), "dni");
    await user.type(screen.getByLabelText("Número de documento"), "12.345.678");
    await user.type(screen.getByLabelText("CBU"), VALID_CBU);
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![0]).toMatchObject({
      kind: "natural",
      name: "Laura Gómez",
      roles: ["owner", "guarantor"],
      documentType: "dni",
      documentNumber: "12.345.678",
      cbu: VALID_CBU,
    });
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/panel/gestion/personas/${uuid(5)}`));
  });

  it("agente: el cuerpo nunca lleva cbu ni cbuAlias (SEC-38)", async () => {
    create.mockResolvedValue({ ok: true, data: personForAgent(5) });
    const user = userEvent.setup();
    render(<PersonForm mode="create" canEditBank={false} />);
    await user.type(screen.getByLabelText("Nombre o razón social"), "Carlos Díaz");
    await user.click(screen.getByLabelText("Inquilino"));
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    const body = create.mock.calls[0]![0] as Record<string, unknown>;
    expect("cbu" in body).toBe(false);
    expect("cbuAlias" in body).toBe(false);
  });

  it("PERSON_DUPLICATE: ofrece abrir la persona existente en vez de duplicarla", async () => {
    create.mockResolvedValue({
      ok: false,
      kind: "conflict",
      statusCode: 409,
      code: "PERSON_DUPLICATE",
      message: "Ya existe",
      fieldErrors: [],
      existingId: uuid(9),
    });
    const user = userEvent.setup();
    render(<PersonForm mode="create" canEditBank />);
    await user.type(screen.getByLabelText("Nombre o razón social"), "Laura Gómez");
    await user.click(screen.getByLabelText("Propietario"));
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText("Ya existe una persona con ese documento")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Ver la persona existente" }).getAttribute("href"),
    ).toBe(`/panel/gestion/personas/${uuid(9)}`);
    expect(push).not.toHaveBeenCalled();
  });

  it("422 de la API por campo: el mensaje va en el campo", async () => {
    create.mockResolvedValue({
      ok: false,
      kind: "validation",
      statusCode: 422,
      message: "x",
      fieldErrors: [{ field: "email", message: "El email no es válido" }],
    });
    const user = userEvent.setup();
    render(<PersonForm mode="create" canEditBank />);
    await user.type(screen.getByLabelText("Nombre o razón social"), "Laura Gómez");
    await user.click(screen.getByLabelText("Propietario"));
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText("El email no es válido")).toBeTruthy();
  });

  it("403 de la API (rol): mensaje en español, sin detalle técnico", async () => {
    create.mockResolvedValue({
      ok: false,
      kind: "forbidden",
      statusCode: 403,
      message: "Forbidden",
      fieldErrors: [],
    });
    const user = userEvent.setup();
    render(<PersonForm mode="create" canEditBank />);
    await user.type(screen.getByLabelText("Nombre o razón social"), "Laura Gómez");
    await user.click(screen.getByLabelText("Propietario"));
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("No tenés permiso");
    expect(alert.textContent).not.toContain("Forbidden");
  });

  it("edición: precarga los datos y manda solo lo que corresponde; vaciar un campo lo borra", async () => {
    update.mockResolvedValue({ ok: true, data: person(3) });
    const user = userEvent.setup();
    render(<PersonForm mode="edit" person={person(3)} canEditBank />);
    expect((screen.getByLabelText("Nombre o razón social") as HTMLInputElement).value).toBe(
      "Persona 3",
    );
    expect((screen.getByLabelText("Propietario") as HTMLInputElement).checked).toBe(true);
    await user.clear(screen.getByLabelText("Domicilio"));
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]![0]).toBe(uuid(3));
    expect(update.mock.calls[0]![1]).toMatchObject({ name: "Persona 3", address: "" });
  });

  it("edición de un agente: la ficha no trae CBU y el cuerpo tampoco", async () => {
    update.mockResolvedValue({ ok: true, data: personForAgent(3) });
    const user = userEvent.setup();
    render(<PersonForm mode="edit" person={personForAgent(3)} canEditBank={false} />);
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const body = update.mock.calls[0]![1] as Record<string, unknown>;
    expect("cbu" in body).toBe(false);
    expect("cbuAlias" in body).toBe(false);
  });

  it("convertir contacto: no pide nombre, email ni teléfono (los copia la API)", async () => {
    convert.mockResolvedValue({ ok: true, data: person(6) });
    const user = userEvent.setup();
    render(<PersonForm mode="contact" contactId={uuid(44)} canEditBank />);
    expect(screen.queryByLabelText("Nombre o razón social")).toBeNull();
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.getByText(/Copiamos el nombre, el email y el teléfono/)).toBeTruthy();
    await user.click(screen.getByLabelText("Inquilino"));
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(convert).toHaveBeenCalledTimes(1));
    expect(convert.mock.calls[0]![0]).toBe(uuid(44));
    const body = convert.mock.calls[0]![1] as Record<string, unknown>;
    expect("name" in body).toBe(false);
    expect("email" in body).toBe(false);
    expect(body.roles).toEqual(["lessee"]);
  });

  it("sin errores graves de accesibilidad", async () => {
    const { container } = render(<PersonForm mode="create" canEditBank />);
    expect(await seriousViolations(container)).toEqual([]);
  });
});
