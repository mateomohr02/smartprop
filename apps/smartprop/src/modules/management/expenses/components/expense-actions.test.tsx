// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { cashAccountDto } from "@/test/management-cash";
import { TODAY, expenseDto, expenseSummary } from "../fixtures";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));

import { ExpenseActions, type ExpenseActionsProps } from "./expense-actions";
import { ExpenseDetail } from "./expense-detail";
import { ExpensesTable } from "./expenses-table";

afterEach(() => vi.clearAllMocks());

const own = cashAccountDto(1, { name: "Banco propio", custody: "own" });
const third = cashAccountDto(2, {
  name: "Banco terceros",
  custody: "third_party",
  balance: 9_000_000,
});
const failure = (over: Record<string, unknown>) => ({
  ok: false,
  kind: "conflict",
  statusCode: 409,
  message: "texto de la API",
  fieldErrors: [],
  ...over,
});

function setup(over: Partial<ExpenseActionsProps> = {}) {
  const user = userEvent.setup();
  const payAction = vi.fn().mockResolvedValue({ ok: true, data: expenseDto({ status: "paid" }) });
  const voidAction = vi.fn().mockResolvedValue({ ok: true, data: expenseDto({ status: "void" }) });
  const view = render(
    <ExpenseActions
      expense={expenseDto()}
      accounts={[own, third]}
      today={TODAY}
      payAction={payAction as never}
      voidAction={voidAction as never}
      {...over}
    />,
  );
  return { user, view, payAction, voidAction };
}

describe("G9 · pagar un gasto", () => {
  it("de propietarios ofrece solo cajas de terceros y paga con una Idempotency-Key", async () => {
    const { user, payAction } = setup();
    await user.click(screen.getByRole("button", { name: "Pagar" }));
    const dialog = await screen.findByRole("dialog");
    const select = within(dialog).getByLabelText("Caja");
    const names = within(select)
      .getAllByRole("option")
      .map((o) => o.textContent ?? "");
    expect(names.some((n) => n.includes("Banco terceros"))).toBe(true);
    expect(names.some((n) => n.includes("Banco propio"))).toBe(false);
    await user.selectOptions(select, third.id);
    await user.click(within(dialog).getByRole("button", { name: "Registrar pago" }));
    await waitFor(() => expect(payAction).toHaveBeenCalledTimes(1));
    const [id, body, key] = payAction.mock.calls[0]!;
    expect(id).toBe(expenseDto().id);
    expect(body).toEqual({ cashAccountId: third.id, paidOn: TODAY });
    expect(typeof key).toBe("string");
    expect(await screen.findByText("Pago registrado.")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("de la inmobiliaria ofrece solo cajas propias", async () => {
    const { user } = setup({ expense: expenseDto({ chargedTo: "agency", shares: [] }) });
    await user.click(screen.getByRole("button", { name: "Pagar" }));
    const dialog = await screen.findByRole("dialog");
    const names = within(within(dialog).getByLabelText("Caja"))
      .getAllByRole("option")
      .map((o) => o.textContent ?? "");
    expect(names.some((n) => n.includes("Banco propio"))).toBe(true);
    expect(names.some((n) => n.includes("Banco terceros"))).toBe(false);
  });

  it("exige elegir la caja antes de enviar", async () => {
    const { user, payAction } = setup();
    await user.click(screen.getByRole("button", { name: "Pagar" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Registrar pago" }));
    expect(await within(dialog).findByText("Elegí la caja de pago.")).toBeTruthy();
    expect(payAction).not.toHaveBeenCalled();
  });

  it("EXPENSE_CUSTODY_MISMATCH de la API (custodia de la caja) se explica en el campo", async () => {
    const pay = vi
      .fn()
      .mockResolvedValue(
        failure({ kind: "validation", statusCode: 422, code: "EXPENSE_CUSTODY_MISMATCH" }),
      );
    const { user } = setup({ payAction: pay as never });
    await user.click(screen.getByRole("button", { name: "Pagar" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Caja"), third.id);
    await user.click(within(dialog).getByRole("button", { name: "Registrar pago" }));
    expect(await within(dialog).findByText(/no corresponde a este gasto/)).toBeTruthy();
  });

  it("saldo insuficiente (409) se explica", async () => {
    const pay = vi.fn().mockResolvedValue(failure({ code: "INSUFFICIENT_THIRD_PARTY_FUNDS" }));
    const { user } = setup({ payAction: pay as never });
    await user.click(screen.getByRole("button", { name: "Pagar" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Caja"), third.id);
    await user.click(within(dialog).getByRole("button", { name: "Registrar pago" }));
    expect(await within(dialog).findByText(/no tiene saldo suficiente/)).toBeTruthy();
  });

  it("un corte de red conserva la clave", async () => {
    const pay = vi
      .fn()
      .mockResolvedValueOnce(failure({ kind: "unavailable", statusCode: 503 }))
      .mockResolvedValueOnce({ ok: true, data: expenseDto({ status: "paid" }) });
    const { user } = setup({ payAction: pay as never });
    await user.click(screen.getByRole("button", { name: "Pagar" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Caja"), third.id);
    await user.click(within(dialog).getByRole("button", { name: "Registrar pago" }));
    expect(await within(dialog).findByText(/Podés reintentar/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Registrar pago" }));
    await waitFor(() => expect(pay).toHaveBeenCalledTimes(2));
    expect(pay.mock.calls[1]![2]).toBe(pay.mock.calls[0]![2]);
  });

  it("un gasto pagado no ofrece pagar de nuevo; sí anular", () => {
    setup({
      expense: expenseDto({
        status: "paid",
        paidOn: TODAY,
        paidCashAccount: { id: third.id, name: "Banco terceros" },
      }),
    });
    expect(screen.queryByRole("button", { name: "Pagar" })).toBeNull();
    expect(screen.getByRole("button", { name: "Anular" })).toBeTruthy();
    expect(screen.getByText("Ya está pagado.")).toBeTruthy();
  });

  it("el diálogo de pago es accesible", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Pagar" }));
    expect(await seriousViolations(await screen.findByRole("dialog"))).toEqual([]);
  });
});

describe("G9 · anular un gasto", () => {
  it("exige el motivo y anula con el motivo codificado", async () => {
    const { user, voidAction } = setup();
    await user.click(screen.getByRole("button", { name: "Anular" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Anular gasto" }));
    expect(await within(dialog).findByText("Elegí el motivo.")).toBeTruthy();
    expect(voidAction).not.toHaveBeenCalled();
    await user.selectOptions(within(dialog).getByLabelText("Motivo"), "entered_in_error");
    await user.click(within(dialog).getByRole("button", { name: "Anular gasto" }));
    await waitFor(() =>
      expect(voidAction).toHaveBeenCalledWith(expenseDto().id, { reasonCode: "entered_in_error" }),
    );
    expect(await screen.findByText("Gasto anulado.")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("IN_ISSUED_SETTLEMENT: explica que primero hay que anular la liquidación", async () => {
    const voided = vi.fn().mockResolvedValue(failure({ code: "IN_ISSUED_SETTLEMENT" }));
    const { user } = setup({ voidAction: voided as never });
    await user.click(screen.getByRole("button", { name: "Anular" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Motivo"), "duplicate");
    await user.click(within(dialog).getByRole("button", { name: "Anular gasto" }));
    expect(await within(dialog).findByText(/liquidación emitida/)).toBeTruthy();
  });

  it("un gasto anulado no ofrece acciones", () => {
    setup({ expense: expenseDto({ status: "void" }) });
    expect(screen.queryByRole("button", { name: "Pagar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Anular" })).toBeNull();
  });

  it("el diálogo de anulación es accesible", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Anular" }));
    expect(await seriousViolations(await screen.findByRole("dialog"))).toEqual([]);
  });
});

describe("G9 · ficha y lista", () => {
  it("la ficha muestra las partes por propietario, que suman el monto", async () => {
    const { container } = render(<ExpenseDetail expense={expenseDto()} />);
    const table = within(screen.getByRole("table", { name: "Partes por propietario" }));
    expect(table.getByText("Luis Ferreyra")).toBeTruthy();
    expect(table.getByText("Marta Ferreyra")).toBeTruthy();
    expect(screen.getByText("Por pagar")).toBeTruthy();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("un gasto del inquilino muestra el reintegro; uno anulado, el aviso", () => {
    render(
      <ExpenseDetail
        expense={expenseDto({
          chargedTo: "lessee",
          status: "void",
          voidedAt: "2026-11-12T12:00:00.000Z",
          contract: { id: "00000000-0000-4000-8000-000000000321", number: 7 },
          reimbursement: {
            templateId: "00000000-0000-4000-8000-000000000322",
            periodMonth: "2026-12-01",
            amount: 8_500_000,
          },
        })}
      />,
    );
    expect(screen.getByText("Reintegro al inquilino")).toBeTruthy();
    expect(screen.getByText(/Este gasto está anulado/)).toBeTruthy();
  });

  it("un gasto de la inmobiliaria no tiene partes", () => {
    render(<ExpenseDetail expense={expenseDto({ chargedTo: "agency", shares: [] })} />);
    expect(screen.queryByText("Partes por propietario")).toBeNull();
  });

  it("la lista muestra estado, responsable y monto; en el celular son tarjetas apiladas", async () => {
    const { container } = render(
      <ExpensesTable
        items={[
          expenseSummary(1),
          expenseSummary(2, {
            status: "paid",
            chargedTo: "agency",
            property: null,
            supplier: null,
          }),
          expenseSummary(3, { status: "void" }),
        ]}
      />,
    );
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText("Por pagar")).toBeTruthy();
    expect(within(rows[1]!).getByText("Pagado")).toBeTruthy();
    expect(within(rows[1]!).getByText("De la inmobiliaria")).toBeTruthy();
    expect(within(rows[1]!).getByText("Sin inmueble")).toBeTruthy();
    expect(within(rows[2]!).getByText("Anulado")).toBeTruthy();
    expect(container.querySelector(".stack-wrap .stack-table")).toBeTruthy();
    expect(await seriousViolations(container)).toEqual([]);
  });
});
