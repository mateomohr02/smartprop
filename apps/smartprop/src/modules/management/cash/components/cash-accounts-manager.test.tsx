// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { cashAccountDto, uuid } from "@/test/management-cash";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));

import { CashAccountsManager, totalsByCurrency } from "./cash-accounts-manager";

afterEach(() => vi.clearAllMocks());

const failure = (over: Record<string, unknown>) => ({
  ok: false,
  kind: "conflict",
  statusCode: 409,
  code: "CONFLICT",
  message: "texto de la API",
  fieldErrors: [],
  ...over,
});

const accounts = [
  cashAccountDto(1, { name: "Caja de oficina", balance: 1_500_000 }),
  cashAccountDto(2, {
    name: "Banco Nación",
    kind: "bank",
    custody: "own",
    ledgerAccountCode: "1.3",
    bankName: "Banco Nación",
    accountLast4: "1234",
    balance: 25_000_050,
  }),
  cashAccountDto(3, { name: "Caja en dólares", currency: "USD", balance: 20_000 }),
  cashAccountDto(4, { name: "Caja vieja", isActive: false, balance: 0 }),
];

function setup(
  over: { canManage?: boolean; list?: typeof accounts; create?: unknown; update?: unknown } = {},
) {
  const user = userEvent.setup();
  const createAction = vi.fn().mockResolvedValue(over.create ?? { ok: true, data: accounts[0] });
  const updateAction = vi.fn().mockResolvedValue(over.update ?? { ok: true, data: accounts[0] });
  const view = render(
    <CashAccountsManager
      accounts={over.list ?? accounts}
      canManage={over.canManage ?? true}
      createAction={createAction}
      updateAction={updateAction}
    />,
  );
  return { user, view, createAction, updateAction };
}

describe("G10 · lista de cajas y bancos", () => {
  it("muestra cada caja con su saldo en su moneda, la clase y los fondos", () => {
    setup();
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(4);
    const office = within(rows[0]!);
    expect(office.getByText("Caja de oficina")).toBeTruthy();
    expect(office.getByText("Efectivo")).toBeTruthy();
    expect(office.getByText("De terceros")).toBeTruthy();
    expect(office.getByText("$ 15.000,00")).toBeTruthy();
    const bank = within(rows[1]!);
    expect(bank.getByText("Banco")).toBeTruthy();
    expect(bank.getByText("Propios")).toBeTruthy();
    expect(bank.getByText("Banco Nación · cuenta terminada en 1234")).toBeTruthy();
    expect(bank.getByText("$ 250.000,50")).toBeTruthy();
    expect(within(rows[2]!).getByText("US$ 200,00")).toBeTruthy();
    expect(within(rows[3]!).getByText("Inactiva")).toBeTruthy();
  });

  it("un saldo total por moneda, sin sumar monedas ni cajas inactivas", () => {
    setup({ list: [...accounts, cashAccountDto(5, { isActive: false, balance: 999_900 })] });
    const totals = within(screen.getByRole("region", { name: "Saldo total por moneda" }));
    expect(totals.getByText("$ 265.000,50")).toBeTruthy();
    expect(totals.getByText("US$ 200,00")).toBeTruthy();
    expect(totalsByCurrency(accounts).map((t) => [t.currency, t.total])).toEqual([
      ["ARS", 26_500_050n],
      ["USD", 20_000n],
    ]);
  });

  it("estado vacío con el botón de alta para dueño y administrador", () => {
    setup({ list: [] });
    expect(screen.getByText("Todavía no cargaste cajas")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Nueva caja" })).toBeTruthy();
  });

  it("sin permiso de gestión no hay botones de escritura, pero sí los movimientos", () => {
    setup({ canManage: false });
    expect(screen.queryByRole("button", { name: "Nueva caja" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Editar/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Desactivar/ })).toBeNull();
    expect(
      screen.getByRole("link", { name: "Ver movimientos de Caja de oficina" }).getAttribute("href"),
    ).toBe(`/panel/gestion/caja/${uuid(1)}`);
  });

  it("es accesible", async () => {
    const { view } = setup();
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

describe("G10 · alta de una caja", () => {
  it("valida con el schema compartido antes de llamar a la API", async () => {
    const { user, createAction } = setup();
    await user.click(screen.getByRole("button", { name: "Nueva caja" }));
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText("El nombre es obligatorio")).toBeTruthy();
    expect(createAction).not.toHaveBeenCalled();
  });

  it("crea un efectivo sin banco ni cuenta y refresca la lista", async () => {
    const { user, createAction } = setup();
    await user.click(screen.getByRole("button", { name: "Nueva caja" }));
    expect(screen.queryByLabelText("Banco")).toBeNull();
    await user.type(screen.getByLabelText("Nombre"), "  Caja chica ");
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(createAction).toHaveBeenCalledTimes(1));
    expect(createAction.mock.calls[0]![0]).toMatchObject({
      name: "  Caja chica ".trim(),
      kind: "cash",
      custody: "third_party",
      currency: "ARS",
    });
    expect(createAction.mock.calls[0]![0].bankName).toBeUndefined();
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("un banco pide el nombre del banco y los últimos 4 dígitos (solo cuatro)", async () => {
    const { user, createAction } = setup();
    await user.click(screen.getByRole("button", { name: "Nueva caja" }));
    await user.selectOptions(screen.getByLabelText("Clase"), "bank");
    await user.selectOptions(screen.getByLabelText("De quién es la plata"), "own");
    await user.selectOptions(screen.getByLabelText("Moneda"), "USD");
    await user.type(screen.getByLabelText("Nombre"), "Banco Galicia dólares");
    await user.type(screen.getByLabelText("Banco"), "Galicia");
    await user.type(screen.getByLabelText("Últimos 4 dígitos de la cuenta"), "12");
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText("Ingresá solo los últimos 4 dígitos de la cuenta")).toBeTruthy();
    expect(createAction).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Últimos 4 dígitos de la cuenta"), "34");
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(createAction).toHaveBeenCalledTimes(1));
    expect(createAction.mock.calls[0]![0]).toEqual({
      name: "Banco Galicia dólares",
      kind: "bank",
      custody: "own",
      currency: "USD",
      bankName: "Galicia",
      accountLast4: "1234",
    });
  });

  it("un nombre repetido (409) se muestra en el campo con un mensaje claro", async () => {
    const { user, createAction } = setup({ create: failure({}) });
    await user.click(screen.getByRole("button", { name: "Nueva caja" }));
    await user.type(screen.getByLabelText("Nombre"), "Caja de oficina");
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    expect(
      await screen.findByText("Ya hay una caja activa con ese nombre. Elegí otro."),
    ).toBeTruthy();
    expect(screen.getByLabelText("Nombre").getAttribute("aria-invalid")).toBe("true");
    expect(createAction).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("un 403 de la API se explica sin detalle técnico", async () => {
    const { user } = setup({
      create: failure({ kind: "forbidden", statusCode: 403, code: "FORBIDDEN" }),
    });
    await user.click(screen.getByRole("button", { name: "Nueva caja" }));
    await user.type(screen.getByLabelText("Nombre"), "Caja nueva");
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText(/No tenés permiso para hacer esto/)).toBeTruthy();
  });
});

describe("G10 · editar, desactivar y activar", () => {
  it("edita solo el nombre", async () => {
    const { user, updateAction } = setup();
    await user.click(screen.getByRole("button", { name: "Editar Caja de oficina" }));
    expect(screen.queryByLabelText("Clase")).toBeNull();
    const name = screen.getByLabelText("Nombre") as HTMLInputElement;
    expect(name.value).toBe("Caja de oficina");
    await user.clear(name);
    await user.type(name, "Caja central");
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() =>
      expect(updateAction).toHaveBeenCalledWith(uuid(1), { name: "Caja central" }),
    );
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("desactivar pide confirmación y manda isActive=false", async () => {
    const { user, updateAction } = setup();
    await user.click(screen.getByRole("button", { name: "Desactivar Caja de oficina" }));
    expect(screen.getByText("¿Desactivar «Caja de oficina»?")).toBeTruthy();
    expect(updateAction).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Desactivar caja" }));
    await waitFor(() => expect(updateAction).toHaveBeenCalledWith(uuid(1), { isActive: false }));
  });

  it("desactivar una caja con saldo (409) lo explica dentro del diálogo", async () => {
    const { user } = setup({ update: failure({}) });
    await user.click(screen.getByRole("button", { name: "Desactivar Caja de oficina" }));
    await user.click(screen.getByRole("button", { name: "Desactivar caja" }));
    expect(
      await screen.findByText(
        "No podés desactivar una caja que tiene saldo. Dejala en cero y probá de nuevo.",
      ),
    ).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("una caja inactiva ofrece activarla", async () => {
    const { user, updateAction } = setup();
    await user.click(screen.getByRole("button", { name: "Activar Caja vieja" }));
    await waitFor(() => expect(updateAction).toHaveBeenCalledWith(uuid(4), { isActive: true }));
  });

  it("activar con un nombre ya usado (409) avisa en la pantalla", async () => {
    const { user } = setup({ update: failure({}) });
    await user.click(screen.getByRole("button", { name: "Activar Caja vieja" }));
    expect(
      await screen.findByText("Ya hay una caja activa con ese nombre. Elegí otro."),
    ).toBeTruthy();
  });
});
