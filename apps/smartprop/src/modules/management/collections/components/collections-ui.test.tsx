// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import {
  contractDebt,
  debtInstallment,
  paymentDetail,
  paymentSummary,
  reversedPayment,
  uuid,
  upcomingInstallment,
} from "../fixtures";

const actions = vi.hoisted(() => ({
  createPaymentAction: vi.fn(),
  reversePaymentAction: vi.fn(),
  getReceiptLinkAction: vi.fn(),
}));
const refresh = vi.hoisted(() => vi.fn());
const startDownload = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("../actions/collections.actions", () => actions);
vi.mock("@/modules/management/documents/lib/prepare-file", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  startDownload,
}));

import { DebtTable } from "./debt-table";
import { PaymentDetail } from "./payment-detail";
import { PaymentsTable } from "./payments-table";
import { ReceiptPdfButton } from "./receipt-pdf-button";

afterEach(() => vi.clearAllMocks());

const TZ = "America/Argentina/Cordoba";
const failure = (over: Record<string, unknown>) => ({
  ok: false,
  kind: "validation",
  statusCode: 422,
  message: "texto de la API",
  fieldErrors: [],
  ...over,
});

describe("G6 · deuda del contrato", () => {
  it("separa vencidas y por vencer, con punitorios estimados y totales", async () => {
    const debt = contractDebt([debtInstallment({ status: "partial" }), upcomingInstallment()]);
    const { container } = render(<DebtTable debt={debt} />);
    expect(screen.getByText("Vencida hace 10 días")).toBeTruthy();
    expect(screen.getByText("Por vencer")).toBeTruthy();
    expect(screen.getByText("Cobro parcial")).toBeTruthy();
    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(within(rows[1]!).getByText("$ 5.000,00")).toBeTruthy();
    expect(within(rows[2]!).getByText("$ 0,00")).toBeTruthy();
    expect(screen.getByText("$ 1.005.000,00")).toBeTruthy();
    expect(await seriousViolations(container)).toEqual([]);
  });
});

describe("G6 · lista de cobros", () => {
  it("muestra fecha, contrato, monto, medio, recibo y estado; el revertido dice ANULADO", async () => {
    const reversed = paymentSummary(2, {
      status: "reversed",
      receipt: { ...paymentSummary(2).receipt!, isVoided: true },
    });
    const { container } = render(<PaymentsTable items={[paymentSummary(1), reversed]} />);
    const rows = screen.getAllByRole("row");
    expect(within(rows[1]!).getByText("R 0001-00000121")).toBeTruthy();
    expect(within(rows[1]!).getByText("Vigente")).toBeTruthy();
    expect(within(rows[1]!).getByText("Transferencia")).toBeTruthy();
    expect(within(rows[2]!).getByText("Revertido")).toBeTruthy();
    expect(within(rows[2]!).getByText("ANULADO")).toBeTruthy();
    expect(
      screen
        .getAllByRole("link", { name: "Ver el cobro del 20/08/2026 del contrato 7" })[0]!
        .getAttribute("href"),
    ).toBe(`/panel/gestion/cobranzas/${uuid(101)}`);
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("en la pestaña de un contrato no repite la columna del contrato", () => {
    render(<PaymentsTable items={[paymentSummary(1)]} showContract={false} />);
    expect(screen.queryByRole("columnheader", { name: "Contrato" })).toBeNull();
  });
});

describe("G6 · recibo", () => {
  it("pide el enlace firmado al tocar y abre el PDF", async () => {
    actions.getReceiptLinkAction.mockResolvedValue({
      ok: true,
      data: { url: "https://r2.example.com/recibo?sig=abc", expiresAt: "2026-08-20T14:00:00.000Z" },
    });
    const user = userEvent.setup();
    render(<ReceiptPdfButton receiptId={uuid(201)} label="R 0001-00000121" />);
    expect(actions.getReceiptLinkAction).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Ver el recibo R 0001-00000121 en PDF" }));
    await waitFor(() =>
      expect(startDownload).toHaveBeenCalledWith("https://r2.example.com/recibo?sig=abc"),
    );
    expect(actions.getReceiptLinkAction).toHaveBeenCalledWith(uuid(201));
  });

  it("BUG-GM411-1 · el nombre accesible empieza con el texto visible y sin violaciones de axe", async () => {
    const { container } = render(
      <ReceiptPdfButton receiptId={uuid(201)} label="R 0001-00000121" />,
    );
    const button = screen.getByRole("button");
    const visible = button.textContent ?? "";
    expect(visible).toBe("Ver el recibo");
    // WCAG 2.5.3: el nombre accesible contiene el texto visible.
    expect(button.getAttribute("aria-label")).toContain(visible);
    expect(button.getAttribute("aria-label")).toBe("Ver el recibo R 0001-00000121 en PDF");
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("si no se puede abrir lo avisa en español", async () => {
    actions.getReceiptLinkAction.mockResolvedValue(
      failure({ kind: "unavailable", statusCode: 503 }),
    );
    const user = userEvent.setup();
    render(<ReceiptPdfButton receiptId={uuid(201)} label="R 0001-00000121" />);
    await user.click(screen.getByRole("button"));
    expect(await screen.findByText(/No pudimos conectarnos/)).toBeTruthy();
    expect(startDownload).not.toHaveBeenCalled();
  });
});

describe("G6 · detalle de un cobro", () => {
  it("el dueño ve imputacion, reparto con honorarios y puede revertir", async () => {
    const { container } = render(
      <PaymentDetail payment={paymentDetail(1)} role="owner" timeZone={TZ} />,
    );
    expect(screen.getByRole("heading", { name: "Imputación" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Reparto a propietarios" })).toBeTruthy();
    expect(screen.getByText("$ 11.700,00")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Revertir cobro" })).toBeTruthy();
    expect(screen.getByText("A la inmobiliaria")).toBeTruthy();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("el agente cobra pero no ve honorarios ni reparto ni puede revertir (O-46)", () => {
    render(
      <PaymentDetail payment={paymentDetail(1, { ownerShares: [] })} role="agent" timeZone={TZ} />,
    );
    expect(screen.queryByRole("heading", { name: "Reparto a propietarios" })).toBeNull();
    expect(screen.queryByText("Honorarios")).toBeNull();
    expect(screen.queryByRole("button", { name: "Revertir cobro" })).toBeNull();
    expect(screen.getByRole("button", { name: /Ver el recibo/ })).toBeTruthy();
  });

  it("aunque la API devolviera el reparto, el agente no lo ve", () => {
    render(<PaymentDetail payment={paymentDetail(1)} role="agent" timeZone={TZ} />);
    expect(screen.queryByText("Honorarios")).toBeNull();
    expect(screen.queryByText("$ 11.700,00")).toBeNull();
  });

  it("un cobro revertido muestra ANULADO, el motivo y no ofrece revertir de nuevo", () => {
    render(<PaymentDetail payment={reversedPayment()} role="admin" timeZone={TZ} />);
    expect(screen.getAllByText("ANULADO").length).toBeGreaterThan(0);
    expect(screen.getByText("El monto estaba mal")).toBeTruthy();
    expect(screen.getByText("Era la mitad")).toBeTruthy();
    expect(screen.getByText("21/08/2026")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Revertir cobro" })).toBeNull();
  });
});

describe("G6 · reversa del cobro", () => {
  async function openDialog() {
    const user = userEvent.setup();
    const view = render(<PaymentDetail payment={paymentDetail(1)} role="owner" timeZone={TZ} />);
    await user.click(screen.getByRole("button", { name: "Revertir cobro" }));
    const dialog = screen.getByRole("dialog", { name: "Revertir el cobro" });
    return { user, view, dialog };
  }

  it("exige el motivo y limita la nota a 140 caracteres, por campo y sin llamar a la API", async () => {
    const { user, dialog } = await openDialog();
    await user.click(within(dialog).getByRole("button", { name: "Revertir cobro" }));
    expect(await within(dialog).findByText("Elegí el motivo de la reversa.")).toBeTruthy();
    expect(within(dialog).getByLabelText("Motivo").getAttribute("aria-invalid")).toBe("true");

    await user.selectOptions(within(dialog).getByLabelText("Motivo"), "duplicate");
    await user.click(within(dialog).getByLabelText("Nota (opcional)"));
    await user.paste("x".repeat(141));
    expect(
      await within(dialog).findByText("La nota no puede superar los 140 caracteres."),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Revertir cobro" }));
    expect(actions.reversePaymentAction).not.toHaveBeenCalled();
  });

  it("revierte con motivo codificado y nota, avisa y refresca", async () => {
    actions.reversePaymentAction.mockResolvedValue({ ok: true, data: reversedPayment() });
    const { user, dialog } = await openDialog();
    await user.selectOptions(within(dialog).getByLabelText("Motivo"), "wrong_amount");
    await user.type(within(dialog).getByLabelText("Nota (opcional)"), "Era la mitad");
    await user.click(within(dialog).getByRole("button", { name: "Revertir cobro" }));
    await waitFor(() => expect(actions.reversePaymentAction).toHaveBeenCalledTimes(1));
    expect(actions.reversePaymentAction).toHaveBeenCalledWith(uuid(101), {
      reasonCode: "wrong_amount",
      note: "Era la mitad",
    });
    expect(await screen.findByText(/Cobro revertido\. El recibo quedó anulado/)).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it.each([
    ["ALREADY_REVERSED", "conflict", /ya estaba revertido/],
    ["IN_ISSUED_SETTLEMENT", "conflict", /liquidación emitida/],
  ])("el error %s se explica en el dialogo", async (code, kind, text) => {
    actions.reversePaymentAction.mockResolvedValue(failure({ code, kind, statusCode: 409 }));
    const { user, dialog } = await openDialog();
    await user.selectOptions(within(dialog).getByLabelText("Motivo"), "other");
    await user.click(within(dialog).getByRole("button", { name: "Revertir cobro" }));
    expect(await within(dialog).findByText(text)).toBeTruthy();
  });

  it("un 403 (la API decide) se muestra como fallo de permiso", async () => {
    actions.reversePaymentAction.mockResolvedValue(failure({ kind: "forbidden", statusCode: 403 }));
    const { user, dialog } = await openDialog();
    await user.selectOptions(within(dialog).getByLabelText("Motivo"), "other");
    await user.click(within(dialog).getByRole("button", { name: "Revertir cobro" }));
    expect(await within(dialog).findByText(/Tu rol no puede hacer esta acción/)).toBeTruthy();
  });
});
