// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { leaseDetail, uuid } from "@/test/management-leases";

const actions = vi.hoisted(() => ({
  createLeaseAction: vi.fn(),
  updateLeaseAction: vi.fn(),
  replaceGuarantorsAction: vi.fn(),
  replaceLineTemplatesAction: vi.fn(),
  searchPeopleAction: vi.fn(),
  searchManagedPropertiesAction: vi.fn(),
}));
const push = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock("../actions/lease.actions", () => actions);
vi.mock("@/modules/management/documents/actions/documents.actions", () => ({
  uploadDocumentAction: vi.fn(),
  getDocumentLinkAction: vi.fn(),
  deleteDocumentAction: vi.fn(),
}));

import { LeaseWizard } from "./lease-wizard";

const NO_OP = {
  role: "owner" as const,
  documents: [],
  timeZone: "America/Argentina/Cordoba",
  createPersonHref: "/panel/gestion/personas",
};

const managed = (owners: { id: string; name: string; bp: number }[], totalBp: number) => ({
  propertyId: uuid(2),
  propertyType: { id: uuid(70), slug: "casa", name: "Casa" },
  address: "San Martín 450, Paraná",
  locality: null,
  owners: owners.map((o) => ({ person: { id: o.id, name: o.name }, shareBp: o.bp })),
  totalBp,
  activeContract: null,
});

const failure = (over: Record<string, unknown>) => ({
  ok: false,
  kind: "validation",
  statusCode: 422,
  message: "texto de la API",
  fieldErrors: [],
  ...over,
});

beforeEach(() => {
  vi.spyOn(window.history, "replaceState").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

async function pick(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
  text: string,
  option: string,
) {
  await user.type(screen.getByRole("combobox", { name: label }), text);
  await user.click(
    await screen.findByRole("option", { name: new RegExp(option) }, { timeout: 3000 }),
  );
}

describe("G4 · alta guiada, paso 1 (inmueble y partes)", () => {
  it("sin elegir nada: errores por campo y no llama a la API", async () => {
    const user = userEvent.setup();
    render(<LeaseWizard {...NO_OP} lease={null} initialStep={1} />);
    await user.click(screen.getByRole("button", { name: "Guardar y seguir" }));
    expect(await screen.findByText("Elegí el inmueble")).toBeTruthy();
    expect(screen.getByText("Elegí el inquilino")).toBeTruthy();
    expect(actions.createLeaseAction).not.toHaveBeenCalled();
  });

  it("inmueble sin propietarios: avisa y no deja seguir (L14-01)", async () => {
    actions.searchManagedPropertiesAction.mockResolvedValue({ ok: true, data: [managed([], 0)] });
    actions.searchPeopleAction.mockResolvedValue({
      ok: true,
      data: [{ id: uuid(3), name: "Carla Gómez", documentNumberMasked: "••••5678" }],
    });
    const user = userEvent.setup();
    render(<LeaseWizard {...NO_OP} lease={null} initialStep={1} />);
    await pick(user, "Inmueble", "San", "San Martín");
    expect(screen.getByText("Este inmueble no tiene propietarios cargados.")).toBeTruthy();
    await pick(user, "Inquilino", "Car", "Carla");
    await user.click(screen.getByRole("button", { name: "Guardar y seguir" }));
    expect((await screen.findAllByText(/no tiene propietarios cargados/)).length).toBeGreaterThan(
      1,
    );
    expect(screen.getByRole("heading", { name: "Inmueble y partes", level: 2 })).toBeTruthy();
  });

  it("porcentajes que no suman 100 %: avisa (L14-02)", async () => {
    actions.searchManagedPropertiesAction.mockResolvedValue({
      ok: true,
      data: [managed([{ id: uuid(4), name: "Luis Ferreyra", bp: 6000 }], 6000)],
    });
    const user = userEvent.setup();
    render(<LeaseWizard {...NO_OP} lease={null} initialStep={1} />);
    await pick(user, "Inmueble", "San", "San Martín");
    expect(screen.getByText(/no suman 100 %/)).toBeTruthy();
  });

  it("flujo completo hasta el borrador: el paso 2 lo crea con el cuerpo del contrato", async () => {
    actions.searchManagedPropertiesAction.mockResolvedValue({
      ok: true,
      data: [
        managed(
          [
            { id: uuid(4), name: "Luis Ferreyra", bp: 6000 },
            { id: uuid(5), name: "Marta Ferreyra", bp: 4000 },
          ],
          10_000,
        ),
      ],
    });
    actions.searchPeopleAction.mockResolvedValue({
      ok: true,
      data: [{ id: uuid(3), name: "Carla Gómez", documentNumberMasked: null }],
    });
    actions.createLeaseAction.mockResolvedValue({ ok: true, data: leaseDetail() });
    const user = userEvent.setup();
    render(<LeaseWizard {...NO_OP} lease={null} initialStep={1} />);

    await pick(user, "Inmueble", "San", "San Martín");
    expect(screen.getByText("Luis Ferreyra")).toBeTruthy();
    await pick(user, "Inquilino", "Car", "Carla");
    await user.click(screen.getByRole("button", { name: "Guardar y seguir" }));

    expect(await screen.findByRole("heading", { name: "Plazo y monto", level: 2 })).toBeTruthy();
    // Primero los errores: plazo y monto vacios.
    await user.click(screen.getByRole("button", { name: "Guardar y seguir" }));
    expect(await screen.findByText("El alquiler es obligatorio")).toBeTruthy();
    expect(actions.createLeaseAction).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Inicio"), { target: { value: "2026-12-01" } });
    fireEvent.change(screen.getByLabelText("Fin"), { target: { value: "2026-12-01" } });
    await user.type(screen.getByLabelText("Alquiler inicial (mensual)"), "450.000");
    await user.click(screen.getByRole("button", { name: "Guardar y seguir" }));
    expect(
      await screen.findByText("La fecha de fin debe ser posterior a la de inicio"),
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Fin"), { target: { value: "2028-11-30" } });
    await user.click(screen.getByRole("button", { name: "Guardar y seguir" }));

    await waitFor(() => expect(actions.createLeaseAction).toHaveBeenCalledTimes(1));
    expect(actions.createLeaseAction).toHaveBeenCalledWith({
      propertyId: uuid(2),
      lesseeId: uuid(3),
      regime: "dnu70_2023",
      startDate: "2026-12-01",
      endDate: "2028-11-30",
      currency: "ARS",
      baseRentAmount: 45_000_000,
      indexType: "none",
      dueDay: 10,
    });
    expect(await screen.findByRole("heading", { name: "Ajuste", level: 2 })).toBeTruthy();
  });

  it("un error de la API en el paso 2 se muestra en español y el paso no avanza", async () => {
    actions.updateLeaseAction.mockResolvedValue(failure({ kind: "unavailable", statusCode: 503 }));
    const user = userEvent.setup();
    render(<LeaseWizard {...NO_OP} lease={leaseDetail()} initialStep={2} />);
    await user.click(screen.getByRole("button", { name: "Guardar y seguir" }));
    expect(await screen.findByText(/No pudimos conectarnos/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Plazo y monto", level: 2 })).toBeTruthy();
    expect(actions.updateLeaseAction).toHaveBeenCalledWith(uuid(1), {
      startDate: "2026-12-01",
      endDate: "2028-11-30",
      currency: "ARS",
      baseRentAmount: 45_000_000,
      dueDay: 10,
    });
  });
});

describe("G4 · paso 3, ajuste con las reglas por regimen", () => {
  const draft = () => leaseDetail();

  it("ley 27.551: solo ICL y la periodicidad queda fijada en 12 meses", async () => {
    const user = userEvent.setup();
    render(<LeaseWizard {...NO_OP} lease={draft()} initialStep={3} />);
    await user.selectOptions(screen.getByLabelText("Régimen del contrato"), "law27551");
    const index = screen.getByLabelText("Índice de ajuste") as HTMLSelectElement;
    expect([...index.options].map((o) => o.value)).toEqual(["icl"]);
    expect(index.value).toBe("icl");
    const adjust = screen.getByLabelText("Ajustar cada") as HTMLSelectElement;
    expect(adjust.value).toBe("12");
    expect(adjust.disabled).toBe(true);
    expect(screen.getByText("El régimen fija el ajuste cada 12 meses.")).toBeTruthy();
    expect(screen.getByLabelText("Desfase del ICL (días)")).toBeTruthy();
  });

  it("DNU 70/2023 con IPC: desfase en meses por defecto 2 y guarda el cuerpo del paso", async () => {
    actions.updateLeaseAction.mockResolvedValue({
      ok: true,
      data: leaseDetail({ indexType: "ipc", adjustEveryMonths: 3, indexLagMonths: 2 }),
    });
    const user = userEvent.setup();
    render(<LeaseWizard {...NO_OP} lease={draft()} initialStep={3} />);
    await user.selectOptions(screen.getByLabelText("Índice de ajuste"), "ipc");
    expect((screen.getByLabelText("Desfase del IPC (meses)") as HTMLInputElement).value).toBe("2");
    await user.selectOptions(screen.getByLabelText("Ajustar cada"), "3");
    await user.click(screen.getByRole("button", { name: "Guardar y seguir" }));
    await waitFor(() => expect(actions.updateLeaseAction).toHaveBeenCalledTimes(1));
    expect(actions.updateLeaseAction).toHaveBeenCalledWith(uuid(1), {
      regime: "dnu70_2023",
      indexType: "ipc",
      adjustEveryMonths: 3,
      indexLagMonths: 2,
      indexLagDays: 0,
      notifyLesseeOfAdjustments: true,
    });
    expect(
      await screen.findByRole("heading", { name: "Punitorios y honorarios", level: 2 }),
    ).toBeTruthy();
  });

  it("LEASE_REGIME_MISMATCH de la API: mensaje claro, error junto al campo y no avanza", async () => {
    actions.updateLeaseAction.mockResolvedValue(
      failure({
        code: "LEASE_REGIME_MISMATCH",
        fieldErrors: [
          {
            field: "adjustEveryMonths",
            message: "El régimen del contrato exige ajustar cada 12 meses",
          },
        ],
      }),
    );
    const user = userEvent.setup();
    render(<LeaseWizard {...NO_OP} lease={draft()} initialStep={3} />);
    await user.selectOptions(screen.getByLabelText("Índice de ajuste"), "ipc");
    await user.selectOptions(screen.getByLabelText("Ajustar cada"), "6");
    await user.click(screen.getByRole("button", { name: "Guardar y seguir" }));
    const alert = await screen.findByText(/no admite ese índice o esa periodicidad/);
    expect(alert).toBeTruthy();
    expect(screen.getByText("El régimen del contrato exige ajustar cada 12 meses")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Ajuste", level: 2 })).toBeTruthy();
  });

  it("sin indice no hay periodicidad ni desfase", async () => {
    render(<LeaseWizard {...NO_OP} lease={draft()} initialStep={3} />);
    expect((screen.getByLabelText("Ajustar cada") as HTMLSelectElement).disabled).toBe(true);
    expect(screen.queryByLabelText("Desfase del IPC (meses)")).toBeNull();
    expect(screen.getByText("Sin índice no hay ajuste.")).toBeTruthy();
  });
});

describe("G4 · pasos 4, 5 y 6", () => {
  it("punitorios: el destino aparece solo si hay tasa y se valida el tope", async () => {
    const user = userEvent.setup();
    render(<LeaseWizard {...NO_OP} lease={leaseDetail()} initialStep={4} />);
    expect(screen.queryByLabelText("Los punitorios van")).toBeNull();
    await user.clear(screen.getByLabelText("Punitorios por día de atraso (%)"));
    await user.type(screen.getByLabelText("Punitorios por día de atraso (%)"), "2");
    expect(screen.getByLabelText("Los punitorios van")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Guardar y seguir" }));
    expect(await screen.findByText("Los punitorios no pueden superar 1 % por día")).toBeTruthy();
    expect(actions.updateLeaseAction).not.toHaveBeenCalled();
  });

  it("deposito y cargos: guarda el deposito y reemplaza los cargos", async () => {
    actions.updateLeaseAction.mockResolvedValue({
      ok: true,
      data: leaseDetail({ depositAmount: 45_000_000, depositStatus: "pending" }),
    });
    actions.replaceLineTemplatesAction.mockResolvedValue({
      ok: true,
      data: leaseDetail({ depositAmount: 45_000_000 }),
    });
    const user = userEvent.setup();
    render(<LeaseWizard {...NO_OP} lease={leaseDetail()} initialStep={5} />);
    await user.type(screen.getByLabelText("Depósito en garantía (ARS)"), "450.000");
    await user.click(screen.getByRole("button", { name: "Agregar un cargo" }));
    expect(screen.getByLabelText("Tipo")).toBeTruthy();
    await user.type(screen.getByLabelText("Descripción"), "Expensas");
    await user.click(screen.getByRole("button", { name: "Guardar y seguir" }));
    await waitFor(() => expect(actions.replaceLineTemplatesAction).toHaveBeenCalledTimes(1));
    expect(actions.updateLeaseAction).toHaveBeenCalledWith(uuid(1), { depositAmount: 45_000_000 });
    expect(actions.replaceLineTemplatesAction).toHaveBeenCalledWith(uuid(1), {
      lineTemplates: [
        {
          kind: "expenses",
          description: "Expensas",
          amount: null,
          fromPeriod: "2026-12-01",
          toPeriod: null,
        },
      ],
    });
  });

  it("cargo sin descripcion ni mes: error por campo y no llama a la API", async () => {
    const user = userEvent.setup();
    render(
      <LeaseWizard {...NO_OP} lease={leaseDetail({ startDate: "2026-12-01" })} initialStep={5} />,
    );
    await user.click(screen.getByRole("button", { name: "Agregar un cargo" }));
    await user.clear(screen.getByLabelText("Desde"));
    await user.click(screen.getByRole("button", { name: "Guardar y seguir" }));
    expect(await screen.findByText("La descripción es obligatoria")).toBeTruthy();
    expect(actions.updateLeaseAction).not.toHaveBeenCalled();
  });

  it("revision: resumen, documentos y el contrato completo", async () => {
    const user = userEvent.setup();
    const view = render(<LeaseWizard {...NO_OP} lease={leaseDetail()} initialStep={6} />);
    expect(screen.getByRole("heading", { name: "Documentos del contrato" })).toBeTruthy();
    expect(screen.getByText("Luis Ferreyra")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Ver el contrato" }));
    expect(push).toHaveBeenCalledWith(`/panel/gestion/contratos/${uuid(1)}`);
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("un contrato que ya no es borrador no se edita", () => {
    render(<LeaseWizard {...NO_OP} lease={leaseDetail({ status: "active" })} initialStep={1} />);
    expect(screen.getByText(/Solo se pueden editar borradores/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ver el contrato" }).getAttribute("href")).toBe(
      `/panel/gestion/contratos/${uuid(1)}`,
    );
  });

  it("el agente arma borradores: ve el alta y los pasos", () => {
    render(<LeaseWizard {...NO_OP} role="agent" lease={leaseDetail()} initialStep={4} />);
    expect(screen.getByRole("heading", { name: "Punitorios y honorarios", level: 2 })).toBeTruthy();
    const steps = within(screen.getByRole("navigation", { name: "Pasos" }));
    expect(steps.getAllByRole("button")).toHaveLength(6);
  });

  it("paso 1 de un borrador: el inmueble queda fijo y se guardan inquilino y garantes", async () => {
    actions.replaceGuarantorsAction.mockResolvedValue({ ok: true, data: leaseDetail() });
    render(<LeaseWizard {...NO_OP} lease={leaseDetail()} initialStep={1} />);
    expect(screen.getByText(/no se cambia/)).toBeTruthy();
    expect(screen.getByDisplayValue("Carla Gómez")).toBeTruthy();
  });
});
