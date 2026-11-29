// @vitest-environment jsdom
import type { UserRole } from "@smartprop/shared";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { seriousViolations } from "@/test/axe";
import { cashAccountDto } from "@/test/management-cash";
import {
  TODAY,
  cashBoxes,
  coverage,
  coverageCurrency,
  deficitCurrency,
  transferDto,
  withdrawalDto,
} from "../transfer-fixtures";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));

import { TransfersManager, type TransfersManagerProps } from "./transfers-manager";

afterEach(() => vi.clearAllMocks());

/** Para `getByText`: el normalizador de Testing Library vuelve espacios comunes los espacios duros del importe. */
const ars = (amount: number) => formatMoney(amount, "ARS").replace(/\s/g, " ");
const arsRaw = (amount: number) => formatMoney(amount, "ARS");
const failure = (over: Record<string, unknown>) => ({
  ok: false,
  kind: "conflict",
  statusCode: 409,
  message: "texto de la API",
  fieldErrors: [],
  ...over,
});

function setup(
  over: Partial<TransfersManagerProps> = {},
  actions: { create?: ReturnType<typeof vi.fn>; reverse?: ReturnType<typeof vi.fn> } = {},
) {
  const user = userEvent.setup();
  const createAction =
    actions.create ?? vi.fn().mockResolvedValue({ ok: true, data: transferDto(9) });
  const reverseAction =
    actions.reverse ??
    vi.fn().mockResolvedValue({ ok: true, data: transferDto(1, { status: "reversed" }) });
  const view = render(
    <TransfersManager
      transfers={[
        transferDto(1),
        withdrawalDto(2),
        transferDto(3, { status: "reversed", reversedAt: "2026-11-11T10:00:00.000Z" }),
      ]}
      accounts={cashBoxes()}
      coverage={coverage(coverageCurrency())}
      role={"owner" as UserRole}
      today={TODAY}
      filtered={false}
      createAction={createAction as never}
      reverseAction={reverseAction as never}
      {...over}
    />,
  );
  return { user, view, createAction, reverseAction };
}

async function pick(user: ReturnType<typeof userEvent.setup>, label: string, id: string) {
  await user.selectOptions(screen.getByLabelText(label), id);
}

describe("G10 · lista de traspasos", () => {
  it("muestra tipo, origen y destino, monto, honorarios del retiro y estado", () => {
    setup();
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    const between = within(rows[0]!);
    expect(between.getByText("Entre cajas")).toBeTruthy();
    expect(between.getByText("Banco terceros → Efectivo terceros")).toBeTruthy();
    expect(between.getByText(ars(100_000))).toBeTruthy();
    const withdrawal = within(rows[1]!);
    expect(withdrawal.getByText("Retiro de fondos propios")).toBeTruthy();
    expect(withdrawal.getByText(`Honorarios: ${ars(300_000)}`)).toBeTruthy();
    expect(within(rows[2]!).getByText("Revertido")).toBeTruthy();
  });

  it("solo ofrece revertir los vigentes y solo al dueño", () => {
    setup();
    expect(screen.getAllByRole("button", { name: /^Revertir el traspaso del/ })).toHaveLength(2);
  });

  it("estado vacío y sin resultados con filtro", () => {
    const { view } = setup({ transfers: [] });
    expect(screen.getByText("Todavía no hiciste traspasos")).toBeTruthy();
    view.unmount();
    setup({ transfers: [], filtered: true });
    expect(screen.getByText("No hay traspasos en esas fechas")).toBeTruthy();
  });

  it("el administrador puede traspasar pero no retirar fondos propios ni revertir", () => {
    setup({ role: "admin" });
    expect(screen.getByRole("button", { name: "Nuevo traspaso" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retirar fondos propios" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Revertir/ })).toBeNull();
    expect(screen.getByText(/solo del dueño/)).toBeTruthy();
  });

  it("en el celular cada fila es una tarjeta apilada y no hay anchos fijos", () => {
    const { view } = setup();
    expect(view.container.querySelector(".stack-wrap .stack-table")).toBeTruthy();
    expect(view.container.querySelector("[class*='min-w-[']")).toBeNull();
  });

  it("es accesible", async () => {
    const { view } = setup();
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

describe("G10 · nuevo traspaso entre cajas", () => {
  it("valida antes de enviar y no llama a la API", async () => {
    const { user, createAction } = setup();
    await user.click(screen.getByRole("button", { name: "Nuevo traspaso" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Registrar traspaso" }));
    expect((await within(dialog).findAllByText("Elegí la caja.")).length).toBe(2);
    expect(
      within(dialog).getByText("Escribí un monto válido, por ejemplo 150.000,50."),
    ).toBeTruthy();
    expect(createAction).not.toHaveBeenCalled();
  });

  it("registra el traspaso con una Idempotency-Key y actualiza la pantalla", async () => {
    const { user, createAction } = setup();
    await user.click(screen.getByRole("button", { name: "Nuevo traspaso" }));
    const dialog = await screen.findByRole("dialog");
    await pick(user, "Caja de origen", cashBoxes()[0]!.id);
    await pick(user, "Caja de destino", cashBoxes()[2]!.id);
    await user.type(within(dialog).getByLabelText("Monto"), "1.000,00");
    await user.type(within(dialog).getByLabelText("Referencia"), "Comprobante 12");
    await user.click(within(dialog).getByRole("button", { name: "Registrar traspaso" }));
    await waitFor(() => expect(createAction).toHaveBeenCalledTimes(1));
    const [body, key] = createAction.mock.calls[0]!;
    expect(body).toMatchObject({
      kind: "between_accounts",
      fromCashAccountId: cashBoxes()[0]!.id,
      toCashAccountId: cashBoxes()[2]!.id,
      amount: 100_000,
      feesRecognizedAmount: 0,
      occurredOn: TODAY,
      reference: "Comprobante 12",
    });
    expect(typeof key).toBe("string");
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(await screen.findByText("Traspaso registrado.")).toBeTruthy();
  });

  it("un depósito solo ofrece efectivo de origen y banco de destino", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Nuevo traspaso" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Tipo de traspaso"), "deposit");
    const from = within(dialog).getByLabelText("Caja de origen");
    const to = within(dialog).getByLabelText("Caja de destino");
    expect(within(from).queryByRole("option", { name: /Banco/ })).toBeNull();
    expect(within(from).getAllByRole("option", { name: /Efectivo/ })).toHaveLength(2);
    expect(within(to).queryByRole("option", { name: /Efectivo/ })).toBeNull();
    expect(within(to).getAllByRole("option", { name: /Banco/ })).toHaveLength(2);
  });

  it("solo ofrece cajas de la misma moneda y el mismo tipo de fondos", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Nuevo traspaso" }));
    const dialog = await screen.findByRole("dialog");
    await pick(user, "Caja de origen", cashBoxes()[0]!.id);
    const to = within(dialog).getByLabelText("Caja de destino");
    const names = within(to)
      .getAllByRole("option")
      .map((option) => option.textContent ?? "");
    expect(names.some((name) => name.includes("Efectivo terceros"))).toBe(true);
    expect(names.some((name) => name.includes("Banco propio"))).toBe(false);
    expect(names.some((name) => name.includes("Caja en dólares"))).toBe(false);
  });

  it("un corte de red conserva la clave: reintentar no duplica el traspaso", async () => {
    const create = vi
      .fn()
      .mockResolvedValueOnce(failure({ kind: "unavailable", statusCode: 503 }))
      .mockResolvedValueOnce({ ok: true, data: transferDto(9) });
    const { user } = setup({}, { create });
    await user.click(screen.getByRole("button", { name: "Nuevo traspaso" }));
    const dialog = await screen.findByRole("dialog");
    await pick(user, "Caja de origen", cashBoxes()[0]!.id);
    await pick(user, "Caja de destino", cashBoxes()[2]!.id);
    await user.type(within(dialog).getByLabelText("Monto"), "500");
    await user.click(within(dialog).getByRole("button", { name: "Registrar traspaso" }));
    expect(await within(dialog).findByText(/Podés reintentar/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Registrar traspaso" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(create.mock.calls[1]![1]).toBe(create.mock.calls[0]![1]);
  });

  it("sin dos cajas activas avisa y no deja enviar", async () => {
    const { user } = setup({ accounts: [cashAccountDto(1)] });
    await user.click(screen.getByRole("button", { name: "Nuevo traspaso" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/No hay cajas activas que sirvan/)).toBeTruthy();
    expect(
      (within(dialog).getByRole("button", { name: "Registrar traspaso" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("el diálogo es accesible", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Nuevo traspaso" }));
    const dialog = await screen.findByRole("dialog");
    expect(await seriousViolations(dialog)).toEqual([]);
  });
});

describe("G10 · retiro de fondos propios", () => {
  async function openWithdrawal(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: "Retirar fondos propios" }));
    const dialog = await screen.findByRole("dialog");
    await pick(user, "Caja de origen", cashBoxes()[0]!.id);
    await pick(user, "Caja de destino", cashBoxes()[1]!.id);
    return dialog;
  }

  it("muestra lo retirable y arma el retiro con los honorarios reconocidos", async () => {
    const create = vi.fn().mockResolvedValue({ ok: true, data: withdrawalDto(9) });
    const { user, createAction } = setup({}, { create });
    const dialog = await openWithdrawal(user);
    const advice = within(dialog).getByRole("region", { name: "Lo que podés retirar en ARS" });
    expect(within(advice).getByText(ars(380_500))).toBeTruthy();
    expect(within(advice).getAllByText(ars(300_000)).length).toBeGreaterThan(0);
    await user.click(
      within(dialog).getByRole("button", { name: "Usar todos los honorarios por retirar" }),
    );
    await user.type(within(dialog).getByLabelText("Monto"), "3.000,00");
    await user.click(within(dialog).getByRole("button", { name: "Registrar retiro" }));
    await waitFor(() => expect(createAction).toHaveBeenCalledTimes(1));
    expect(createAction.mock.calls[0]![0]).toMatchObject({
      kind: "own_funds_withdrawal",
      amount: 300_000,
      feesRecognizedAmount: 300_000,
    });
    expect(
      await screen.findByText(/Los honorarios retirados ya figuran como ingreso/),
    ).toBeTruthy();
  });

  it("el aviso del retiro depende de lo que se retira (BUG-GM512 hallazgo menor)", async () => {
    const onlyOwn = vi.fn().mockResolvedValue({
      ok: true,
      data: withdrawalDto(9, { feesRecognizedAmount: 0, ownFundsAmount: 300_000 }),
    });
    const a = setup({}, { create: onlyOwn });
    const dialog = await openWithdrawal(a.user);
    await a.user.type(within(dialog).getByLabelText("Monto"), "3.000,00");
    await a.user.click(within(dialog).getByRole("button", { name: "Registrar retiro" }));
    expect(await screen.findByText(/Eran fondos propios ya reconocidos/)).toBeTruthy();
    expect(screen.queryByText(/Los honorarios retirados ya figuran como ingreso/)).toBeNull();
    a.view.unmount();

    const mixed = vi.fn().mockResolvedValue({
      ok: true,
      data: withdrawalDto(9, { feesRecognizedAmount: 100_000, ownFundsAmount: 200_000 }),
    });
    const b = setup({}, { create: mixed });
    const dialogB = await openWithdrawal(b.user);
    await b.user.type(within(dialogB).getByLabelText("Monto"), "3.000,00");
    await b.user.click(within(dialogB).getByRole("button", { name: "Registrar retiro" }));
    expect(await screen.findByText(/el resto son fondos propios/)).toBeTruthy();
  });

  it("solo ofrece cajas de terceros de origen y propias de destino", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Retirar fondos propios" }));
    const dialog = await screen.findByRole("dialog");
    const from = within(dialog).getByLabelText("Caja de origen");
    const to = within(dialog).getByLabelText("Caja de destino");
    const text = (select: HTMLElement) =>
      within(select)
        .getAllByRole("option")
        .map((option) => option.textContent ?? "");
    expect(text(from).filter((name) => name.includes("propio"))).toEqual([]);
    expect(text(to).filter((name) => name.includes("terceros"))).toEqual([]);
  });

  it("avisa antes de enviar si el retiro supera lo retirable, y la API lo rechaza con la explicación", async () => {
    const create = vi.fn().mockResolvedValue(failure({ code: "INSUFFICIENT_THIRD_PARTY_FUNDS" }));
    const { user } = setup({}, { create });
    const dialog = await openWithdrawal(user);
    await user.type(within(dialog).getByLabelText("Monto"), "5.000,00");
    expect(await within(dialog).findByText(/supera lo retirable/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Registrar retiro" }));
    const message = await within(dialog).findByText(/dejaría sin cobertura a los terceros/);
    expect(message.textContent).toContain(arsRaw(380_500));
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("con un déficit previo no se retira nada, tampoco honorarios (O-61): lo explica", async () => {
    const create = vi.fn().mockResolvedValue(failure({ code: "INSUFFICIENT_THIRD_PARTY_FUNDS" }));
    const { user } = setup({ coverage: coverage(deficitCurrency()) }, { create });
    const dialog = await openWithdrawal(user);
    expect(
      within(dialog).getByText("Hay un déficit de fondos de terceros: no se puede retirar nada"),
    ).toBeTruthy();
    await user.type(within(dialog).getByLabelText("De los cuales, honorarios"), "1.000,00");
    await user.type(within(dialog).getByLabelText("Monto"), "1.000,00");
    await user.click(within(dialog).getByRole("button", { name: "Registrar retiro" }));
    const message = await within(dialog).findByText(
      /con un déficit no se retira nada, tampoco honorarios/,
    );
    expect(message.textContent).toContain(arsRaw(1_000_000));
    expect(message.textContent).toContain("Primero cubrí el déficit");
  });

  it("si no se pudo leer la cobertura igual se puede enviar: la API decide", async () => {
    const { user, createAction } = setup({ coverage: null });
    const dialog = await openWithdrawal(user);
    expect(within(dialog).queryByRole("region", { name: /Lo que podés retirar/ })).toBeNull();
    await user.type(within(dialog).getByLabelText("Monto"), "100,00");
    await user.click(within(dialog).getByRole("button", { name: "Registrar retiro" }));
    await waitFor(() => expect(createAction).toHaveBeenCalledTimes(1));
  });

  it("rechaza que los honorarios superen el monto antes de enviar", async () => {
    const { user, createAction } = setup();
    const dialog = await openWithdrawal(user);
    await user.type(within(dialog).getByLabelText("Monto"), "100,00");
    await user.type(within(dialog).getByLabelText("De los cuales, honorarios"), "200,00");
    await user.click(within(dialog).getByRole("button", { name: "Registrar retiro" }));
    expect(
      await within(dialog).findByText("Los honorarios no pueden superar el monto del traspaso."),
    ).toBeTruthy();
    expect(createAction).not.toHaveBeenCalled();
  });

  it("un 403 explica que el retiro es solo del dueño", async () => {
    const create = vi.fn().mockResolvedValue(failure({ kind: "forbidden", statusCode: 403 }));
    const { user } = setup({}, { create });
    const dialog = await openWithdrawal(user);
    await user.type(within(dialog).getByLabelText("Monto"), "100,00");
    await user.click(within(dialog).getByRole("button", { name: "Registrar retiro" }));
    expect(await within(dialog).findByText(/solo del dueño de la inmobiliaria/)).toBeTruthy();
  });
});

describe("G10 · reversa de un traspaso", () => {
  async function openReverse(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getAllByRole("button", { name: /^Revertir el traspaso del/ })[0]!);
    return screen.findByRole("dialog");
  }

  it("exige el motivo y revierte con el motivo codificado", async () => {
    const { user, reverseAction } = setup();
    const dialog = await openReverse(user);
    await user.click(within(dialog).getByRole("button", { name: "Revertir traspaso" }));
    expect(await within(dialog).findByText("Elegí el motivo.")).toBeTruthy();
    expect(reverseAction).not.toHaveBeenCalled();
    await user.selectOptions(within(dialog).getByLabelText("Motivo"), "wrong_amount");
    await user.click(within(dialog).getByRole("button", { name: "Revertir traspaso" }));
    await waitFor(() =>
      expect(reverseAction).toHaveBeenCalledWith(uuidOf(1), { reasonCode: "wrong_amount" }),
    );
    expect(await screen.findByText("Traspaso revertido.")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("si la caja de destino ya no tiene el dinero explica por qué no se puede", async () => {
    const reverse = vi.fn().mockResolvedValue(failure({ code: "INSUFFICIENT_THIRD_PARTY_FUNDS" }));
    const { user } = setup({}, { reverse });
    const dialog = await openReverse(user);
    await user.selectOptions(within(dialog).getByLabelText("Motivo"), "duplicate");
    await user.click(within(dialog).getByRole("button", { name: "Revertir traspaso" }));
    expect(
      await within(dialog).findByText(/la caja de destino ya no tiene ese dinero/),
    ).toBeTruthy();
  });

  it("un traspaso ya revertido responde ALREADY_REVERSED con su texto", async () => {
    const reverse = vi.fn().mockResolvedValue(failure({ code: "ALREADY_REVERSED" }));
    const { user } = setup({}, { reverse });
    const dialog = await openReverse(user);
    await user.selectOptions(within(dialog).getByLabelText("Motivo"), "other");
    await user.click(within(dialog).getByRole("button", { name: "Revertir traspaso" }));
    expect(await within(dialog).findByText(/ya estaba revertido/)).toBeTruthy();
  });

  it("el diálogo es accesible", async () => {
    const { user } = setup();
    const dialog = await openReverse(user);
    expect(await seriousViolations(dialog)).toEqual([]);
  });
});

function uuidOf(n: number): string {
  return transferDto(n).id;
}
