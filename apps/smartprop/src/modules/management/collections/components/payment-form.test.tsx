// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { TODAY, bankAccount, cashBox, contractDebt, paymentDetail, uuid } from "../fixtures";

const actions = vi.hoisted(() => ({
  createPaymentAction: vi.fn(),
  reversePaymentAction: vi.fn(),
  getReceiptLinkAction: vi.fn(),
}));
const refresh = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("../actions/collections.actions", () => actions);

import { PaymentForm } from "./payment-form";

afterEach(() => vi.clearAllMocks());

const bank = bankAccount(1);
const failure = (over: Record<string, unknown>) => ({
  ok: false,
  kind: "validation",
  statusCode: 422,
  message: "texto de la API",
  fieldErrors: [],
  ...over,
});

function setup(over: Partial<React.ComponentProps<typeof PaymentForm>> = {}) {
  const user = userEvent.setup();
  const view = render(
    <PaymentForm
      leaseId={uuid(1)}
      debt={contractDebt()}
      cashAccounts={[bank, cashBox(2)]}
      today={TODAY}
      role="owner"
      {...over}
    />,
  );
  return { user, view };
}

async function fill(user: ReturnType<typeof userEvent.setup>, amount = "200000") {
  await user.type(screen.getByLabelText("Monto"), amount);
  await user.selectOptions(screen.getByLabelText("Caja"), bank.id);
}

async function submitAndConfirm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Revisar y cobrar" }));
  const dialog = await screen.findByRole("dialog");
  await user.click(within(dialog).getByRole("button", { name: "Registrar cobro" }));
}

describe("G6 · formulario de cobro", () => {
  it("muestra la deuda a la fecha elegida y se puede cobrar toda", async () => {
    const { user } = setup();
    expect(screen.getByText("$ 500.000,00")).toBeTruthy();
    expect(screen.getByText("$ 5.000,00")).toBeTruthy();
    expect(screen.getByText("$ 505.000,00")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cobrar toda la deuda" }));
    expect((screen.getByLabelText("Monto") as HTMLInputElement).value).toBe("505000,00");
  });

  it("la vista previa imputa primero al punitorio y despues a las lineas mientras se escribe", async () => {
    const { user } = setup();
    expect(screen.getByText(/Escribí el monto para ver a qué cuotas/)).toBeTruthy();
    await user.type(screen.getByLabelText("Monto"), "200000");
    await user.selectOptions(screen.getByLabelText("Caja"), bank.id);
    const preview = screen.getByRole("region", { name: "Así se imputa el cobro" });
    expect(within(preview).getByText("$ 200.000,00")).toBeTruthy();
    expect(within(preview).getAllByText("$ 195.000,00").length).toBeGreaterThan(0);
    expect(within(preview).getAllByText("$ 5.000,00").length).toBeGreaterThan(0);
    expect(within(preview).getByText("Alquiler")).toBeTruthy();
    expect(within(preview).getByText("Cuota con saldo")).toBeTruthy();
    expect(within(preview).getByText(/Saldo \$ 305\.000,00/)).toBeTruthy();
  });

  it("los errores del contrato salen por campo antes de enviar y no se llama a la API", async () => {
    const { user } = setup();
    await user.type(screen.getByLabelText("Monto"), "900000");
    const amount = screen.getByLabelText("Monto");
    expect(await screen.findByText(/supera la deuda más los punitorios/)).toBeTruthy();
    expect(amount.getAttribute("aria-invalid")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Revisar y cobrar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Elegí la caja donde entró el cobro.")).toBeTruthy();
    expect(screen.getByLabelText("Caja").getAttribute("aria-invalid")).toBe("true");
    expect(actions.createPaymentAction).not.toHaveBeenCalled();
  });

  it("una fecha futura o de mas de 62 dias: el dueño puede fechar atras, el admin no", async () => {
    const owner = setup();
    const date = screen.getByLabelText("Fecha del cobro");
    fireEvent.change(date, { target: { value: "2026-08-21" } });
    expect(await screen.findByText("La fecha del cobro no puede ser futura.")).toBeTruthy();
    fireEvent.change(date, { target: { value: "2026-05-01" } });
    await waitFor(() =>
      expect(
        screen.queryByText("Solo el dueño puede cargar un cobro de hace más de 62 días."),
      ).toBeNull(),
    );
    owner.view.unmount();

    setup({ role: "admin" });
    fireEvent.change(screen.getByLabelText("Fecha del cobro"), { target: { value: "2026-05-01" } });
    expect(
      await screen.findByText("Solo el dueño puede cargar un cobro de hace más de 62 días."),
    ).toBeTruthy();
  });

  it("un cobro en efectivo solo ofrece cajas de efectivo", async () => {
    const { user } = setup();
    await user.selectOptions(screen.getByLabelText("Medio de pago"), "cash");
    const select = screen.getByLabelText("Caja") as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "Elegí la caja",
      "Efectivo de terceros 2",
    ]);
  });

  it("sin cajas de efectivo avisa y no deja enviar; sin cajas leidas, tambien", () => {
    const first = setup({ cashAccounts: [bank] });
    fireEvent.change(screen.getByLabelText("Medio de pago"), { target: { value: "cash" } });
    expect(screen.getByText(/necesitás una caja de efectivo/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Revisar y cobrar" }).hasAttribute("disabled")).toBe(
      true,
    );
    first.view.unmount();

    setup({ cashAccounts: null });
    expect(screen.getByText(/No pudimos leer las cajas/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Revisar y cobrar" }).hasAttribute("disabled")).toBe(
      true,
    );
  });

  it("registra el cobro con confirmacion, Idempotency-Key y muestra el recibo", async () => {
    actions.createPaymentAction.mockResolvedValue({ ok: true, data: paymentDetail(1) });
    const { user } = setup();
    await fill(user);
    await user.type(screen.getByLabelText("Referencia (opcional)"), "TR-884");
    await submitAndConfirm(user);

    expect(await screen.findByText("Cobro registrado")).toBeTruthy();
    expect(actions.createPaymentAction).toHaveBeenCalledTimes(1);
    const [body, key] = actions.createPaymentAction.mock.calls[0]!;
    expect(body).toEqual({
      contractId: uuid(1),
      cashAccountId: bank.id,
      amount: 20_000_000,
      receivedOn: TODAY,
      method: "bank_transfer",
      reference: "TR-884",
    });
    expect(typeof key).toBe("string");
    expect((key as string).length).toBeGreaterThanOrEqual(8);
    expect(screen.getByText("R 0001-00000121")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Ver el recibo R 0001-00000121 en PDF" }),
    ).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("un doble clic en confirmar no crea dos cobros", async () => {
    let resolve: (value: unknown) => void = () => undefined;
    actions.createPaymentAction.mockReturnValue(new Promise((r) => (resolve = r)));
    const { user } = setup();
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Revisar y cobrar" }));
    const confirm = within(await screen.findByRole("dialog")).getByRole("button", {
      name: "Registrar cobro",
    });
    await user.dblClick(confirm);
    expect(actions.createPaymentAction).toHaveBeenCalledTimes(1);
    resolve({ ok: true, data: paymentDetail(1) });
    expect(await screen.findByText("Cobro registrado")).toBeTruthy();
    expect(actions.createPaymentAction).toHaveBeenCalledTimes(1);
  });

  it("tras un corte de red el reintento identico reusa la misma clave; un 200 es exito", async () => {
    actions.createPaymentAction
      .mockResolvedValueOnce(failure({ kind: "unavailable", statusCode: 503, message: "" }))
      .mockResolvedValueOnce({ ok: true, data: paymentDetail(1) });
    const { user } = setup();
    await fill(user);
    await submitAndConfirm(user);
    expect(await screen.findByText(/No pudimos conectarnos\. Revisá tu conexión/)).toBeTruthy();
    expect(screen.getByText(/no se duplica el cobro/)).toBeTruthy();

    await submitAndConfirm(user);
    expect(await screen.findByText("Cobro registrado")).toBeTruthy();
    const [first, second] = actions.createPaymentAction.mock.calls;
    expect(first![1]).toBe(second![1]);
    expect(second![0]).toEqual(first![0]);
  });

  it("tras un rechazo definitivo el siguiente intento estrena clave", async () => {
    actions.createPaymentAction
      .mockResolvedValueOnce(failure({ code: "BACKDATE_NOT_ALLOWED" }))
      .mockResolvedValueOnce({ ok: true, data: paymentDetail(1) });
    const { user } = setup();
    await fill(user);
    await submitAndConfirm(user);
    expect(await screen.findByText(/no puede ser futura, anterior al último cobro/)).toBeTruthy();
    await submitAndConfirm(user);
    await screen.findByText("Cobro registrado");
    const [first, second] = actions.createPaymentAction.mock.calls;
    expect(first![1]).not.toBe(second![1]);
  });

  it.each([
    ["PAYMENT_EXCEEDS_DEBT", "Monto", /supera la deuda más los punitorios/],
    ["BACKDATE_NOT_ALLOWED", "Fecha del cobro", /La fecha no es válida/],
    ["CASH_ACCOUNT_CUSTODY_INVALID", "Caja", /fondos de terceros/],
  ])("el error %s de la API queda en el campo %s", async (code, label, text) => {
    actions.createPaymentAction.mockResolvedValue(failure({ code }));
    const { user } = setup();
    await fill(user);
    await submitAndConfirm(user);
    const field = await screen.findByLabelText(label);
    await waitFor(() => expect(field.getAttribute("aria-invalid")).toBe("true"));
    expect(screen.getAllByText(text).length).toBeGreaterThan(0);
  });

  it("el error de un campo que viene de la API (422) se muestra en ese campo", async () => {
    actions.createPaymentAction.mockResolvedValue(
      failure({
        fieldErrors: [{ field: "method", message: "El efectivo entra a una caja de efectivo" }],
      }),
    );
    const { user } = setup();
    await fill(user);
    await submitAndConfirm(user);
    expect(await screen.findByText("El efectivo entra a una caja de efectivo")).toBeTruthy();
  });

  it("un 409 NOTHING_TO_ALLOCATE y un 403 se muestran en español", async () => {
    actions.createPaymentAction.mockResolvedValueOnce(
      failure({ kind: "conflict", statusCode: 409, code: "NOTHING_TO_ALLOCATE" }),
    );
    const { user } = setup();
    await fill(user);
    await submitAndConfirm(user);
    expect(await screen.findAllByText(/no tiene deuda a esa fecha/)).not.toHaveLength(0);

    actions.createPaymentAction.mockResolvedValueOnce(
      failure({ kind: "forbidden", statusCode: 403 }),
    );
    await submitAndConfirm(user);
    expect(await screen.findByText(/Tu rol no puede hacer esta acción/)).toBeTruthy();
  });

  it("BUG-GM411-2 · si el cobro deja la deuda en cero la confirmacion sigue visible tras el refresh", async () => {
    actions.createPaymentAction.mockResolvedValue({ ok: true, data: paymentDetail(1) });
    const empty = { ...contractDebt(), installments: [] };
    const props = {
      leaseId: uuid(1),
      cashAccounts: [bank, cashBox(2)],
      today: TODAY,
      role: "owner" as const,
      emptyState: <p>No hay nada para cobrar</p>,
    };
    const { user, view } = setup({ emptyState: props.emptyState });
    await fill(user);
    await submitAndConfirm(user);
    expect(await screen.findByText("Cobro registrado")).toBeTruthy();
    // El router.refresh() trae la deuda en cero.
    view.rerender(<PaymentForm {...props} debt={empty as never} />);
    expect(screen.getByText("Cobro registrado")).toBeTruthy();
    expect(screen.getByText("R 0001-00000121")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Ver el recibo R 0001-00000121/ })).toBeTruthy();
    expect(screen.queryByText("No hay nada para cobrar")).toBeNull();
    // Al elegir otra accion, aparece el estado vacio.
    await user.click(screen.getByRole("button", { name: "Registrar otro cobro" }));
    expect(screen.getByText("No hay nada para cobrar")).toBeTruthy();
  });

  it("sin deuda y sin cobro recien hecho muestra el estado vacio de la pagina", () => {
    setup({
      debt: { ...contractDebt(), installments: [] } as never,
      emptyState: <p>No hay nada para cobrar</p>,
    });
    expect(screen.getByText("No hay nada para cobrar")).toBeTruthy();
    expect(screen.queryByLabelText("Monto")).toBeNull();
  });

  it("si la respuesta no llega (corte de red) avisa que no se pudo confirmar y reintentar es seguro", async () => {
    actions.createPaymentAction
      .mockRejectedValueOnce(new Error("fetch failed"))
      .mockResolvedValueOnce({ ok: true, data: paymentDetail(1) });
    const { user } = setup();
    await fill(user);
    await submitAndConfirm(user);
    expect(await screen.findByText(/No pudimos confirmar si el cobro se registró/)).toBeTruthy();
    expect(screen.getByText(/no se duplica/)).toBeTruthy();
    // La confirmacion sigue abierta con el aviso, lista para reenviar con la misma clave.
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/No pudimos confirmar/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Registrar cobro" }));
    expect(await screen.findByText("Cobro registrado")).toBeTruthy();
    const [first, second] = actions.createPaymentAction.mock.calls;
    expect(second![1]).toBe(first![1]);
  });

  it("registrar otro cobro vuelve al formulario vacio", async () => {
    actions.createPaymentAction.mockResolvedValue({ ok: true, data: paymentDetail(1) });
    const { user } = setup();
    await fill(user);
    await submitAndConfirm(user);
    await user.click(await screen.findByRole("button", { name: "Registrar otro cobro" }));
    expect((screen.getByLabelText("Monto") as HTMLInputElement).value).toBe("");
  });

  it("sin desborde ni violaciones graves de accesibilidad", async () => {
    const { user, view } = setup();
    await user.type(screen.getByLabelText("Monto"), "900000");
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});
