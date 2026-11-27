// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { cashAccount, leaseDetail, uuid } from "@/test/management-leases";

const actions = vi.hoisted(() => ({
  activateLeaseAction: vi.fn(),
  terminateLeaseAction: vi.fn(),
  deleteLeaseAction: vi.fn(),
}));
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("../actions/lease.actions", () => actions);

import { LeaseActions } from "./lease-actions";

afterEach(() => vi.clearAllMocks());

const failure = (over: Record<string, unknown>) => ({
  ok: false,
  kind: "conflict",
  statusCode: 409,
  message: "texto de la API",
  fieldErrors: [],
  ...over,
});

function setup(
  lease = leaseDetail(),
  role: "owner" | "admin" | "agent" = "owner",
  accounts = [cashAccount(1)],
) {
  const user = userEvent.setup();
  const view = render(
    <LeaseActions lease={lease} role={role} cashAccounts={accounts} today="2026-11-27" />,
  );
  return { user, view };
}

const withDeposit = leaseDetail({ depositAmount: 45_000_000, depositStatus: "pending" });
const active = leaseDetail({ status: "active", activatedAt: "2026-11-01T12:00:00.000Z" });

describe("G5 · acciones segun el rol y el estado", () => {
  it.each(["owner", "admin"] as const)(
    "%s: un borrador se sigue editando, se activa y se elimina",
    (role) => {
      setup(leaseDetail(), role);
      expect(screen.getByRole("link", { name: "Seguir editando" }).getAttribute("href")).toBe(
        `/panel/gestion/contratos/${uuid(1)}/editar`,
      );
      expect(screen.getByRole("button", { name: "Activar contrato" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Eliminar borrador" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Rescindir contrato" })).toBeNull();
    },
  );

  it("el agente edita el borrador pero no activa, no rescinde ni borra (la API igual decide)", () => {
    setup(leaseDetail(), "agent");
    expect(screen.getByRole("link", { name: "Seguir editando" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Activar contrato" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Eliminar borrador" })).toBeNull();
    expect(
      screen.getByText(/Activar, rescindir, el depósito y borrar los hace el dueño/),
    ).toBeTruthy();
    setup(active, "agent");
    expect(screen.queryByRole("button", { name: "Rescindir contrato" })).toBeNull();
  });

  it("un contrato activo se rescinde; uno terminado no ofrece nada", () => {
    const first = setup(active);
    expect(screen.getByRole("button", { name: "Rescindir contrato" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Seguir editando" })).toBeNull();
    first.view.unmount();
    setup(
      leaseDetail({
        status: "terminated",
        terminatedOn: "2026-11-20",
        terminationReason: "breach",
      }),
    );
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("G5 · activar", () => {
  it("confirma y activa; refresca la ficha", async () => {
    actions.activateLeaseAction.mockResolvedValue({ ok: true, data: active });
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Activar contrato" }));
    const dialog = screen.getByRole("dialog", { name: "Activar el contrato" });
    expect(within(dialog).getByText(/los propietarios al firmar quedan fijos/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Activar" }));
    await waitFor(() => expect(actions.activateLeaseAction).toHaveBeenCalledWith(uuid(1), {}));
    expect(await screen.findByText(/El contrato quedó activo/)).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("CONTRACT_OVERLAP (L14-13): mensaje claro y la ventana sigue abierta", async () => {
    actions.activateLeaseAction.mockResolvedValue(failure({ code: "CONTRACT_OVERLAP" }));
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Activar contrato" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Activar" }));
    expect(
      await screen.findByText(/Hay otro contrato activo en este inmueble que se superpone/),
    ).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("403 de la API (el rol no alcanza): lo dice en español", async () => {
    actions.activateLeaseAction.mockResolvedValue(failure({ kind: "forbidden", statusCode: 403 }));
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Activar contrato" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Activar" }));
    expect(await screen.findByText(/Tu rol no puede hacer esta acción/)).toBeTruthy();
  });

  it("primera cuota elegida y deposito ya recibido: manda ambos con la caja", async () => {
    actions.activateLeaseAction.mockResolvedValue({ ok: true, data: active });
    const { user } = setup(withDeposit);
    await user.click(screen.getByRole("button", { name: "Activar contrato" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Primera cuota (mes)"), "2026-12");
    await user.click(within(dialog).getByLabelText("El depósito ya lo recibí"));
    await user.click(within(dialog).getByRole("button", { name: "Activar" }));
    expect(await within(dialog).findByText("Elegí la caja donde se recibió")).toBeTruthy();
    await user.selectOptions(within(dialog).getByLabelText("Caja donde se recibió"), uuid(81));
    await user.click(within(dialog).getByRole("button", { name: "Activar" }));
    await waitFor(() => expect(actions.activateLeaseAction).toHaveBeenCalledTimes(1));
    expect(actions.activateLeaseAction).toHaveBeenCalledWith(uuid(1), {
      firstInstallmentPeriod: "2026-12-01",
      deposit: { cashAccountId: uuid(81), receivedOn: "2026-11-27" },
    });
  });

  it("sin deposito pendiente no pregunta por la recepcion", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Activar contrato" }));
    expect(screen.queryByLabelText("El depósito ya lo recibí")).toBeNull();
  });
});

describe("G5 · rescindir y eliminar", () => {
  it("rescinde con fecha y motivo tras la advertencia", async () => {
    actions.terminateLeaseAction.mockResolvedValue({
      ok: true,
      data: leaseDetail({
        status: "terminated",
        terminatedOn: "2026-11-27",
        terminationReason: "lessee_request",
      }),
    });
    const { user } = setup(active);
    await user.click(screen.getByRole("button", { name: "Rescindir contrato" }));
    const dialog = screen.getByRole("dialog", { name: "Rescindir el contrato" });
    expect(within(dialog).getByText(/No se puede deshacer/)).toBeTruthy();
    await user.selectOptions(within(dialog).getByLabelText("Motivo"), "lessee_request");
    await user.click(within(dialog).getByRole("button", { name: "Rescindir" }));
    await waitFor(() =>
      expect(actions.terminateLeaseAction).toHaveBeenCalledWith(uuid(1), {
        terminatedOn: "2026-11-27",
        reason: "lessee_request",
      }),
    );
    expect(await screen.findByText("El contrato quedó rescindido.")).toBeTruthy();
  });

  it("una fecha de rescision anterior al inicio la rechaza la API: se muestra su mensaje", async () => {
    actions.terminateLeaseAction.mockResolvedValue(
      failure({
        kind: "validation",
        statusCode: 422,
        message: "La fecha no puede ser anterior al inicio",
      }),
    );
    const { user } = setup(active);
    await user.click(screen.getByRole("button", { name: "Rescindir contrato" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Rescindir" }));
    expect(await screen.findByText("La fecha no puede ser anterior al inicio")).toBeTruthy();
  });

  it("elimina el borrador solo despues de confirmar y vuelve a la lista", async () => {
    actions.deleteLeaseAction.mockResolvedValue({ ok: true, data: null });
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Eliminar borrador" }));
    const dialog = screen.getByRole("dialog", { name: "¿Eliminar el borrador?" });
    expect(actions.deleteLeaseAction).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Eliminar" }));
    await waitFor(() => expect(actions.deleteLeaseAction).toHaveBeenCalledWith(uuid(1)));
    expect(router.push).toHaveBeenCalledWith("/panel/gestion/contratos");
  });

  it("cancelar no borra nada", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Eliminar borrador" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancelar" }));
    expect(actions.deleteLeaseAction).not.toHaveBeenCalled();
  });

  it("sin accesibilidad grave", async () => {
    const { view, user } = setup(withDeposit);
    expect(await seriousViolations(view.container)).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Activar contrato" }));
    expect(await seriousViolations(document.body)).toEqual([]);
  });
});
