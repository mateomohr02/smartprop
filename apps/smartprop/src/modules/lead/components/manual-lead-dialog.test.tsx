// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { detail, uuid } from "@/test/leads";
import { seriousViolations } from "@/test/axe";

const { refresh, create } = vi.hoisted(() => ({ refresh: vi.fn(), create: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("../actions/lead.actions", () => ({ createManualLeadAction: create }));

import { ManualLeadDialog } from "./manual-lead-dialog";

const listings = [{ id: uuid(70), title: "Casa 3 dorm. con pileta" }];
const agents = [
  {
    id: uuid(90),
    tenantId: uuid(5),
    role: "agent" as const,
    email: "mateo@example.com",
    name: "Mateo",
    isActive: true,
  },
];

afterEach(() => vi.clearAllMocks());

async function open(withAgents = true) {
  const user = userEvent.setup();
  const view = render(<ManualLeadDialog listings={listings} agents={withAgents ? agents : []} />);
  await user.click(screen.getByRole("button", { name: "+ Cargar consulta" }));
  const dialog = screen.getByRole("dialog", { name: "Cargar consulta rápida" });
  return { view, user, dialog };
}

describe("ManualLeadDialog · carga manual (P4, CreateManualLeadSchema)", () => {
  it("muestra los campos del prototipo: nombre, telefono, origen y propiedad opcional", async () => {
    const { dialog } = await open();
    for (const label of ["Nombre", "Teléfono", "Origen", "Propiedad (opcional)"]) {
      expect(within(dialog).getByLabelText(label)).toBeTruthy();
    }
    expect(within(dialog).getByLabelText("Origen").querySelectorAll("option").length).toBe(3);
    expect(within(dialog).getByText(/Solo lo mínimo/)).toBeTruthy();
  });

  it("sin nombre ni contacto: errores por campo y no llama a la API", async () => {
    const { user, dialog } = await open();
    await user.click(within(dialog).getByRole("button", { name: "Guardar" }));
    expect(await within(dialog).findByText("El nombre es obligatorio")).toBeTruthy();
    expect(within(dialog).getByText("Ingresá un email válido o un teléfono.")).toBeTruthy();
    expect(create).not.toHaveBeenCalled();
  });

  it("con nombre y telefono: manda el payload limpio (selects vacios no viajan)", async () => {
    create.mockResolvedValue({ ok: true, data: detail() });
    const { user, dialog } = await open();
    await user.type(within(dialog).getByLabelText("Nombre"), "Carla M.");
    await user.type(within(dialog).getByLabelText("Teléfono"), "+54 9 343 412-3456");
    await user.selectOptions(within(dialog).getByLabelText("Origen"), "manual_phone");
    await user.click(within(dialog).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]?.[0]).toEqual({
      name: "Carla M.",
      phone: "+5493434123456",
      source: "manual_phone",
    });
    expect(await screen.findByText(/Cargamos la consulta/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Abrir el lead" }).getAttribute("href")).toBe(
      `/panel/leads/${uuid(1)}`,
    );
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("con propiedad y asignado elegidos los manda; el rol agente no ve el selector de asignado", async () => {
    create.mockResolvedValue({ ok: true, data: detail() });
    const { user, dialog } = await open();
    await user.type(within(dialog).getByLabelText("Nombre"), "Jorge P.");
    await user.type(within(dialog).getByLabelText("Email"), "jorge@example.com");
    await user.selectOptions(within(dialog).getByLabelText("Propiedad (opcional)"), uuid(70));
    await user.selectOptions(within(dialog).getByLabelText("Asignar a"), uuid(90));
    await user.click(within(dialog).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      email: "jorge@example.com",
      listingId: uuid(70),
      assignedUserId: uuid(90),
    });
  });

  it("sin lista de usuarios (rol agente) no hay selector de asignado", async () => {
    const { dialog } = await open(false);
    expect(within(dialog).queryByLabelText("Asignar a")).toBeNull();
  });

  it("422 de la API: el error se muestra en el campo y el dialogo sigue abierto", async () => {
    create.mockResolvedValue({
      ok: false,
      kind: "validation",
      statusCode: 422,
      message: "Datos inválidos",
      fieldErrors: [{ field: "phone", message: "Ingresá un teléfono válido" }],
    });
    const { user, dialog } = await open();
    await user.type(within(dialog).getByLabelText("Nombre"), "Carla");
    await user.type(within(dialog).getByLabelText("Teléfono"), "12345678");
    await user.click(within(dialog).getByRole("button", { name: "Guardar" }));
    expect(await within(dialog).findByText("Ingresá un teléfono válido")).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("403: mensaje claro del rol dentro del dialogo", async () => {
    create.mockResolvedValue({
      ok: false,
      kind: "forbidden",
      statusCode: 403,
      message: "",
      fieldErrors: [],
    });
    const { user, dialog } = await open();
    await user.type(within(dialog).getByLabelText("Nombre"), "Carla");
    await user.type(within(dialog).getByLabelText("Teléfono"), "+5493434123456");
    await user.click(within(dialog).getByRole("button", { name: "Guardar" }));
    expect(await within(dialog).findByText(/Tu rol no puede hacer esto/)).toBeTruthy();
  });

  it("cancelar cierra y descarta lo escrito", async () => {
    const { user, dialog } = await open();
    await user.type(within(dialog).getByLabelText("Nombre"), "Carla");
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "+ Cargar consulta" }));
    expect((screen.getByLabelText("Nombre") as HTMLInputElement).value).toBe("");
  });

  it("sin violaciones graves de accesibilidad", async () => {
    await open();
    expect(await seriousViolations(document.body)).toEqual([]);
  });
});
