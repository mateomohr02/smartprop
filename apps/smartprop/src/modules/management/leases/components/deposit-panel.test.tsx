// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { cashAccount, leaseDetail, uuid } from "@/test/management-leases";

const actions = vi.hoisted(() => ({
  receiveDepositAction: vi.fn(),
  returnDepositAction: vi.fn(),
}));
const refresh = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("../actions/lease.actions", () => actions);

import { DepositPanel } from "./deposit-panel";

afterEach(() => vi.clearAllMocks());

const pending = leaseDetail({
  status: "active",
  depositAmount: 45_000_000,
  depositStatus: "pending",
  activatedAt: "2026-11-01T12:00:00.000Z",
});
const held = leaseDetail({ ...pending, depositStatus: "held" });
const accounts = [
  cashAccount(1),
  cashAccount(2, { name: "Caja propia", custody: "own" }),
  cashAccount(3, { name: "Caja en dólares", currency: "USD" }),
  cashAccount(4, { name: "Caja inactiva", isActive: false }),
];

const failure = (over: Record<string, unknown>) => ({
  ok: false,
  kind: "validation",
  statusCode: 422,
  message: "texto de la API",
  fieldErrors: [],
  ...over,
});

function setup(
  lease = pending,
  role: "owner" | "admin" | "agent" = "owner",
  list: typeof accounts | null = accounts,
) {
  const user = userEvent.setup();
  const view = render(
    <DepositPanel lease={lease} role={role} cashAccounts={list} today="2026-11-27" />,
  );
  return { user, view };
}

describe("G5 · deposito en garantia", () => {
  it("pendiente: muestra el monto y ofrece registrar la recepcion", () => {
    setup();
    expect(screen.getByText("$ 450.000,00")).toBeTruthy();
    expect(screen.getByText("Pendiente de recibir")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Registrar recepción" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Devolver depósito" })).toBeNull();
  });

  it("el agente no ve acciones del deposito", () => {
    setup(held, "agent");
    expect(screen.queryByRole("button", { name: "Registrar recepción" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Devolver depósito" })).toBeNull();
  });

  it("un borrador no ofrece recibirlo todavia (se registra al activar)", () => {
    setup(leaseDetail({ ...pending, status: "draft" }));
    expect(screen.queryByRole("button", { name: "Registrar recepción" })).toBeNull();
  });

  it("solo ofrece cajas de terceros, activas y en la moneda del contrato", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Registrar recepción" }));
    const dialog = screen.getByRole("dialog", { name: "Registrar recepción del depósito" });
    const select = within(dialog).getByLabelText("Caja de fondos de terceros") as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "Elegí una caja",
      "Caja de terceros 1",
    ]);
  });

  it("sin cajas o sin poder leerlas: avisa y no deja enviar", async () => {
    const first = setup(pending, "owner", []);
    await first.user.click(screen.getByRole("button", { name: "Registrar recepción" }));
    expect(screen.getByText("No hay cajas de terceros en esta moneda.")).toBeTruthy();
    expect(
      (
        within(screen.getByRole("dialog")).getByRole("button", {
          name: "Registrar recepción",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    first.view.unmount();

    const second = setup(pending, "owner", null);
    await second.user.click(screen.getByRole("button", { name: "Registrar recepción" }));
    expect(screen.getByText(/No pudimos leer las cajas/)).toBeTruthy();
    const dialog = screen.getByRole("dialog");
    expect(
      (within(dialog).getByRole("button", { name: "Registrar recepción" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("recepcion: exige la caja y manda la Idempotency-Key", async () => {
    actions.receiveDepositAction.mockResolvedValue({ ok: true, data: held });
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Registrar recepción" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Registrar recepción" }));
    expect(await within(dialog).findByText("Elegí la caja donde se recibió")).toBeTruthy();
    expect(actions.receiveDepositAction).not.toHaveBeenCalled();

    await user.selectOptions(within(dialog).getByLabelText("Caja de fondos de terceros"), uuid(81));
    await user.click(within(dialog).getByRole("button", { name: "Registrar recepción" }));
    await waitFor(() => expect(actions.receiveDepositAction).toHaveBeenCalledTimes(1));
    const [id, body, key] = actions.receiveDepositAction.mock.calls[0] as [string, unknown, string];
    expect(id).toBe(uuid(1));
    expect(body).toEqual({ cashAccountId: uuid(81), receivedOn: "2026-11-27" });
    expect(key).toMatch(/^[\x21-\x7E]{8,100}$/);
    expect(await screen.findByText("Registramos la recepción del depósito.")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("un reintento tras un corte de red reusa la misma Idempotency-Key", async () => {
    actions.receiveDepositAction
      .mockResolvedValueOnce(failure({ kind: "unavailable", statusCode: 503 }))
      .mockResolvedValueOnce({ ok: true, data: held });
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Registrar recepción" }));
    const dialog = screen.getByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Caja de fondos de terceros"), uuid(81));
    await user.click(within(dialog).getByRole("button", { name: "Registrar recepción" }));
    expect(await within(dialog).findByText(/la operación no se duplica/)).toBeTruthy();

    await user.click(within(dialog).getByRole("button", { name: "Registrar recepción" }));
    await waitFor(() => expect(actions.receiveDepositAction).toHaveBeenCalledTimes(2));
    const keys = actions.receiveDepositAction.mock.calls.map((call) => call[2]);
    expect(keys[0]).toBe(keys[1]);
  });

  it("un rechazo definitivo cierra el intento: el siguiente envio estrena clave", async () => {
    actions.receiveDepositAction
      .mockResolvedValueOnce(failure({ code: "CASH_ACCOUNT_CUSTODY_INVALID" }))
      .mockResolvedValueOnce({ ok: true, data: held });
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Registrar recepción" }));
    const dialog = screen.getByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Caja de fondos de terceros"), uuid(81));
    await user.click(within(dialog).getByRole("button", { name: "Registrar recepción" }));
    expect(
      await within(dialog).findByText(/solo se mueve con una caja de fondos de terceros/),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Registrar recepción" }));
    await waitFor(() => expect(actions.receiveDepositAction).toHaveBeenCalledTimes(2));
    const keys = actions.receiveDepositAction.mock.calls.map((call) => call[2]);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it("devolucion: el reparto tiene que sumar el deposito completo", async () => {
    const { user } = setup(held);
    await user.click(screen.getByRole("button", { name: "Devolver depósito" }));
    const dialog = screen.getByRole("dialog", { name: "Devolver el depósito" });
    expect(within(dialog).getByText(/Vas a devolver \$ 450\.000,00/)).toBeTruthy();
    await user.selectOptions(within(dialog).getByLabelText("Caja de fondos de terceros"), uuid(81));
    const toLessee = within(dialog).getByLabelText("Se devuelve al inquilino");
    await user.clear(toLessee);
    await user.type(toLessee, "400.000");
    await user.click(within(dialog).getByRole("button", { name: "Devolver" }));
    expect(
      await within(dialog).findByText("Los dos importes tienen que sumar $ 450.000,00."),
    ).toBeTruthy();
    expect(actions.returnDepositAction).not.toHaveBeenCalled();
  });

  it("devolucion con descuento por daños: manda los dos importes y la clave", async () => {
    actions.returnDepositAction.mockResolvedValue({
      ok: true,
      data: leaseDetail({ ...held, depositStatus: "returned" }),
    });
    const { user } = setup(held);
    await user.click(screen.getByRole("button", { name: "Devolver depósito" }));
    const dialog = screen.getByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Caja de fondos de terceros"), uuid(81));
    const toLessee = within(dialog).getByLabelText("Se devuelve al inquilino");
    await user.clear(toLessee);
    await user.type(toLessee, "400.000");
    const toOwners = within(dialog).getByLabelText(/Se retiene para los propietarios/);
    await user.clear(toOwners);
    await user.type(toOwners, "50.000");
    await user.click(within(dialog).getByRole("button", { name: "Devolver" }));
    await waitFor(() => expect(actions.returnDepositAction).toHaveBeenCalledTimes(1));
    const [, body, key] = actions.returnDepositAction.mock.calls[0] as [string, unknown, string];
    expect(body).toEqual({
      cashAccountId: uuid(81),
      returnedOn: "2026-11-27",
      toLesseeAmount: 40_000_000,
      toOwnersAmount: 5_000_000,
    });
    expect(key.length).toBeGreaterThanOrEqual(8);
    expect(await screen.findByText("Registramos la devolución del depósito.")).toBeTruthy();
  });

  it("fondos de terceros insuficientes: mensaje claro y la ventana sigue abierta", async () => {
    actions.returnDepositAction.mockResolvedValue(
      failure({ kind: "conflict", statusCode: 409, code: "INSUFFICIENT_THIRD_PARTY_FUNDS" }),
    );
    const { user } = setup(held);
    await user.click(screen.getByRole("button", { name: "Devolver depósito" }));
    const dialog = screen.getByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Caja de fondos de terceros"), uuid(81));
    await user.click(within(dialog).getByRole("button", { name: "Devolver" }));
    expect(await within(dialog).findByText(/no tiene fondos de terceros suficientes/)).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("sin accesibilidad grave", async () => {
    const { view, user } = setup(held);
    expect(await seriousViolations(view.container)).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Devolver depósito" }));
    expect(await seriousViolations(document.body)).toEqual([]);
  });
});
