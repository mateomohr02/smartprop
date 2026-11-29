// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { cashAccountDto } from "@/test/management-cash";
import {
  PROP_A,
  SETTLEMENT_ID,
  TODAY,
  TZ,
  issuedSettlement,
  line,
  settlementDetail,
  uuid,
} from "../fixtures";

const actions = vi.hoisted(() => ({
  createSettlementAction: vi.fn(),
  setExclusionsAction: vi.fn(),
  issueSettlementAction: vi.fn(),
  paySettlementAction: vi.fn(),
  voidSettlementAction: vi.fn(),
  reverseSettlementPaymentAction: vi.fn(),
  resendSettlementEmailAction: vi.fn(),
  getSettlementPdfLinkAction: vi.fn(),
}));
const refresh = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());
const startDownload = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
vi.mock("../actions/settlements.actions", () => actions);
vi.mock("@/modules/management/documents/lib/prepare-file", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  startDownload,
}));

import { SettlementWorkspace } from "./settlement-workspace";

afterEach(() => vi.clearAllMocks());

const failure = (over: Record<string, unknown>) => ({
  ok: false,
  kind: "conflict",
  statusCode: 409,
  message: "texto de la API",
  fieldErrors: [],
  ...over,
});

const thirdParty = cashAccountDto(1, { name: "Caja de terceros", custody: "third_party" });
const ownBank = cashAccountDto(2, {
  name: "Banco propio",
  custody: "own",
  kind: "bank",
  ledgerAccountCode: "1.3",
});

function setup(
  settlement = settlementDetail(),
  over: Partial<React.ComponentProps<typeof SettlementWorkspace>> = {},
) {
  const user = userEvent.setup();
  const view = render(
    <SettlementWorkspace
      settlement={settlement}
      role="owner"
      timeZone={TZ}
      cashAccounts={[thirdParty, ownBank]}
      today={TODAY}
      {...over}
    />,
  );
  return { user, view };
}

/** Neto negativo: un cobro chico y un arrastre grande. */
function negativeNet(over: Parameters<typeof issuedSettlement>[0] = {}) {
  return issuedSettlement({
    lines: [
      line(1, {
        kind: "collection",
        amount: 1_000_000,
        label: "Cobro 10/2026 · Av. Siempreviva 742",
      }),
      line(2, {
        kind: "carryover",
        amount: -3_000_000,
        contract: null,
        property: null,
        periodMonth: null,
        label: "Arrastre de Liquidación 3",
      }),
    ],
    ...over,
  });
}

describe("G8 · vista previa del borrador", () => {
  it("muestra las líneas por inmueble, el arrastre al final, honorarios y el neto", async () => {
    const { view } = setup();
    expect(screen.getByRole("heading", { name: "Av. Siempreviva 742", level: 3 })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Calle Falsa 123", level: 3 })).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Arrastre y otros conceptos", level: 3 }),
    ).toBeTruthy();
    const totals = screen.getByRole("region", { name: "Totales" });
    expect(within(totals).getByText("$ 800.000,00")).toBeTruthy();
    expect(within(totals).getByText("-$ 40.250,00")).toBeTruthy();
    expect(within(totals).getByText("$ 749.750,00")).toBeTruthy();
    expect(within(totals).getByText("Se le transfiere al propietario.")).toBeTruthy();
    expect(screen.getByText(/no es un comprobante fiscal/)).toBeTruthy();
    expect(screen.getByText("Borrador")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Emitir liquidación" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Anular liquidación" })).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("un neto negativo se explica: se cierra sin transferencia y se arrastra", () => {
    setup(negativeNet());
    expect(screen.getByText(/se arrastra a la próxima liquidación/)).toBeTruthy();
    expect(screen.getAllByText("-$ 20.000,00").length).toBeGreaterThan(0);
  });

  it("avisa que el propietario no tiene email o CBU, sin impedir emitir", () => {
    setup(settlementDetail({ warnings: ["owner_without_email", "owner_without_cbu"] }));
    expect(screen.getByText(/no tiene email cargado/)).toBeTruthy();
    expect(screen.getByText(/no tiene CBU cargado/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Emitir liquidación" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });
});

describe("G8 · exclusiones de ítems", () => {
  const SHARE_B = uuid(202);

  it("dejar un ítem para la próxima envía el conjunto completo y avisa", async () => {
    actions.setExclusionsAction.mockResolvedValue({ ok: true, data: settlementDetail() });
    const { user } = setup();
    expect(screen.getByText("No dejaste ningún ítem para después.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Aplicar cambios" })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: /Calle Falsa 123/ }));
    expect(screen.getByText("1 cambio sin aplicar")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Aplicar cambios" }));
    await waitFor(() =>
      expect(actions.setExclusionsAction).toHaveBeenCalledWith(SETTLEMENT_ID, {
        excluded: [{ referenceType: "payment_owner_share", referenceId: SHARE_B }],
      }),
    );
    expect(await screen.findByText(/el borrador se recalculó/)).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("el arrastre no se puede excluir y los excluidos se pueden volver a incluir", async () => {
    actions.setExclusionsAction.mockResolvedValue({ ok: true, data: settlementDetail() });
    const { user } = setup(
      settlementDetail({
        excludedItems: [
          {
            referenceType: "payment_owner_share",
            referenceId: uuid(777),
            occurredOn: "2026-11-09",
            amount: 12_000_000,
            label: "Cobro 11/2026 · Calle Falsa 123",
          },
        ],
      }),
    );
    expect(screen.queryByRole("checkbox", { name: /Arrastre/ })).toBeNull();
    const excluded = screen.getByRole("checkbox", { name: /09\/11\/2026/ }) as HTMLInputElement;
    expect(excluded.checked).toBe(false);
    await user.click(excluded);
    await user.click(screen.getByRole("button", { name: "Aplicar cambios" }));
    await waitFor(() =>
      expect(actions.setExclusionsAction).toHaveBeenCalledWith(SETTLEMENT_ID, { excluded: [] }),
    );
  });

  it("descartar los cambios vuelve al estado guardado", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("checkbox", { name: /Calle Falsa 123/ }));
    await user.click(screen.getByRole("button", { name: "Descartar cambios" }));
    expect(screen.queryByText("1 cambio sin aplicar")).toBeNull();
  });

  it("SETTLEMENT_ITEMS_TAKEN: explica y refresca", async () => {
    actions.setExclusionsAction.mockResolvedValue(failure({ code: "SETTLEMENT_ITEMS_TAKEN" }));
    const { user } = setup();
    await user.click(screen.getByRole("checkbox", { name: /Calle Falsa 123/ }));
    await user.click(screen.getByRole("button", { name: "Aplicar cambios" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "ya los tomó otra liquidación",
    );
    expect(refresh).toHaveBeenCalled();
  });
});

describe("G8 · emitir", () => {
  it("pide confirmación, emite y deja el aviso después de refrescar", async () => {
    actions.issueSettlementAction.mockResolvedValue({ ok: true, data: issuedSettlement() });
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Emitir liquidación" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/neto \$ 749\.750,00/)).toBeTruthy();
    expect(actions.issueSettlementAction).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Emitir" }));
    await waitFor(() => expect(actions.issueSettlementAction).toHaveBeenCalledWith(SETTLEMENT_ID));
    expect(
      await screen.findByText("Liquidación 7 emitida. El PDF ya está disponible."),
    ).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("sin email avisa en la confirmación que el PDF se entrega a mano", async () => {
    const { user } = setup(settlementDetail({ warnings: ["owner_without_email"] }));
    await user.click(screen.getByRole("button", { name: "Emitir liquidación" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(/El propietario no tiene email: no se le envía nada/),
    ).toBeTruthy();
  });

  it("SETTLEMENT_ITEMS_TAKEN al emitir: cierra el diálogo, muestra el error y refresca", async () => {
    actions.issueSettlementAction.mockResolvedValue(failure({ code: "SETTLEMENT_ITEMS_TAKEN" }));
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Emitir liquidación" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Emitir" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "ya los tomó otra liquidación",
    );
    expect(refresh).toHaveBeenCalled();
  });

  it("un agente sin permiso recibe el 403 de la API y se le explica", async () => {
    actions.issueSettlementAction.mockResolvedValue(
      failure({ kind: "forbidden", statusCode: 403 }),
    );
    const { user } = setup(settlementDetail(), { role: "admin" });
    await user.click(screen.getByRole("button", { name: "Emitir liquidación" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Emitir" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain("No tenés permiso");
  });
});

describe("G8 · pagar con caja (neto positivo)", () => {
  it("exige la caja, ofrece solo cajas de terceros y paga con Idempotency-Key", async () => {
    actions.paySettlementAction.mockResolvedValue({
      ok: true,
      data: issuedSettlement({ status: "paid", paidOn: TODAY }),
    });
    const { user } = setup(issuedSettlement());
    await user.click(screen.getByRole("button", { name: "Registrar pago" }));
    const dialog = await screen.findByRole("dialog");
    const select = within(dialog).getByLabelText("Caja de pago");
    expect(within(select).queryByText(/Banco propio/)).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Registrar pago" }));
    expect(await within(dialog).findByText("Elegí la caja desde la que se paga.")).toBeTruthy();
    expect(actions.paySettlementAction).not.toHaveBeenCalled();

    await user.selectOptions(select, thirdParty.id);
    await user.type(within(dialog).getByLabelText("Referencia"), "TR-0001");
    await user.click(within(dialog).getByRole("button", { name: "Registrar pago" }));
    await waitFor(() => expect(actions.paySettlementAction).toHaveBeenCalledTimes(1));
    const [id, body, key] = actions.paySettlementAction.mock.calls[0]!;
    expect(id).toBe(SETTLEMENT_ID);
    expect(body).toEqual({ cashAccountId: thirdParty.id, paidOn: TODAY, reference: "TR-0001" });
    expect(typeof key).toBe("string");
    expect((key as string).length).toBeGreaterThanOrEqual(8);
    expect(await screen.findByText("Pago registrado: la liquidación quedó pagada.")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("tras un corte de red reintenta con la misma clave", async () => {
    actions.paySettlementAction.mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce({
      ok: true,
      data: issuedSettlement({ status: "paid", paidOn: TODAY }),
    });
    const { user } = setup(issuedSettlement());
    await user.click(screen.getByRole("button", { name: "Registrar pago" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Caja de pago"), thirdParty.id);
    await user.click(within(dialog).getByRole("button", { name: "Registrar pago" }));
    expect(await within(dialog).findByText(/No recibimos la respuesta/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Registrar pago" }));
    await waitFor(() => expect(actions.paySettlementAction).toHaveBeenCalledTimes(2));
    expect(actions.paySettlementAction.mock.calls[1]![2]).toBe(
      actions.paySettlementAction.mock.calls[0]![2],
    );
  });

  it("INSUFFICIENT_THIRD_PARTY_FUNDS se muestra en el campo de la caja", async () => {
    actions.paySettlementAction.mockResolvedValue(
      failure({ code: "INSUFFICIENT_THIRD_PARTY_FUNDS" }),
    );
    const { user } = setup(issuedSettlement());
    await user.click(screen.getByRole("button", { name: "Registrar pago" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Caja de pago"), thirdParty.id);
    await user.click(within(dialog).getByRole("button", { name: "Registrar pago" }));
    const message = await within(dialog).findByText(/no tiene fondos de terceros suficientes/);
    expect(message.id).toBe("pago-caja-error");
    expect(
      (within(dialog).getByLabelText("Caja de pago") as HTMLSelectElement).getAttribute(
        "aria-invalid",
      ),
    ).toBe("true");
  });

  it("SETTLEMENT_NOT_PAYABLE y BACKDATE_NOT_ALLOWED", async () => {
    actions.paySettlementAction.mockResolvedValueOnce(failure({ code: "SETTLEMENT_NOT_PAYABLE" }));
    const { user } = setup(issuedSettlement());
    await user.click(screen.getByRole("button", { name: "Registrar pago" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Caja de pago"), thirdParty.id);
    await user.click(within(dialog).getByRole("button", { name: "Registrar pago" }));
    expect(
      await within(dialog).findByText(/saldo que se le debe al propietario no alcanza/),
    ).toBeTruthy();

    actions.paySettlementAction.mockResolvedValueOnce(
      failure({ kind: "validation", statusCode: 422, code: "BACKDATE_NOT_ALLOWED" }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Registrar pago" }));
    expect(await within(dialog).findByText(/La fecha de pago no es válida/)).toBeTruthy();
  });

  it("sin cajas de terceros en la moneda no deja pagar y lo explica", async () => {
    const { user } = setup(issuedSettlement(), { cashAccounts: [ownBank] });
    await user.click(screen.getByRole("button", { name: "Registrar pago" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/No hay cajas de fondos de terceros activas/)).toBeTruthy();
    expect(
      (within(dialog).getByRole("button", { name: "Registrar pago" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("la fecha de pago futura se rechaza antes de enviar", async () => {
    const { user } = setup(issuedSettlement());
    await user.click(screen.getByRole("button", { name: "Registrar pago" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Caja de pago"), thirdParty.id);
    const date = within(dialog).getByLabelText("Fecha de pago");
    await user.clear(date);
    await user.type(date, "2026-12-30");
    await user.click(within(dialog).getByRole("button", { name: "Registrar pago" }));
    expect(await within(dialog).findByText("La fecha de pago no puede ser futura.")).toBeTruthy();
    expect(actions.paySettlementAction).not.toHaveBeenCalled();
  });
});

describe("G8 · cerrar sin caja (neto cero o negativo, O-58)", () => {
  it("no pide caja y envía el cuerpo sin cashAccountId", async () => {
    actions.paySettlementAction.mockResolvedValue({
      ok: true,
      data: negativeNet({ status: "paid", paidOn: TODAY }),
    });
    const { user } = setup(negativeNet());
    await user.click(screen.getByRole("button", { name: "Cerrar sin transferencia" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByLabelText("Caja de pago")).toBeNull();
    expect(within(dialog).getByText(/no sale plata de ninguna caja/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Cerrar liquidación" }));
    await waitFor(() => expect(actions.paySettlementAction).toHaveBeenCalledTimes(1));
    const [, body] = actions.paySettlementAction.mock.calls[0]!;
    expect(body).toEqual({ paidOn: TODAY });
    expect(body).not.toHaveProperty("cashAccountId");
    expect(await screen.findByText("Liquidación cerrada sin transferencia.")).toBeTruthy();
  });

  it("con neto cero tampoco pide caja", async () => {
    const zero = issuedSettlement({
      lines: [
        line(1, { kind: "collection", amount: 1_000_000 }),
        line(2, { kind: "fee", amount: -1_000_000 }),
      ],
    });
    const { user } = setup(zero);
    expect(zero.netAmount).toBe(0);
    await user.click(screen.getByRole("button", { name: "Cerrar sin transferencia" }));
    expect(within(await screen.findByRole("dialog")).queryByLabelText("Caja de pago")).toBeNull();
  });
});

describe("G8 · reenviar el email", () => {
  it("encola el reenvío (202) y avisa", async () => {
    actions.resendSettlementEmailAction.mockResolvedValue({ ok: true, data: { queued: true } });
    const { user } = setup(issuedSettlement());
    await user.click(screen.getByRole("button", { name: "Reenviar email" }));
    await waitFor(() =>
      expect(actions.resendSettlementEmailAction).toHaveBeenCalledWith(SETTLEMENT_ID),
    );
    expect(await screen.findByText(/El reenvío quedó en cola/)).toBeTruthy();
  });

  it("422 si el propietario no tiene email (O-60)", async () => {
    actions.resendSettlementEmailAction.mockResolvedValue(
      failure({ kind: "validation", statusCode: 422, code: "VALIDATION_ERROR" }),
    );
    const { user } = setup(issuedSettlement({ warnings: ["owner_without_email"] }));
    await user.click(screen.getByRole("button", { name: "Reenviar email" }));
    expect(
      await screen.findByText(/no tiene email cargado, así que no hay a dónde reenviar/),
    ).toBeTruthy();
  });

  it("un borrador no ofrece el reenvío", () => {
    setup();
    expect(screen.queryByRole("button", { name: "Reenviar email" })).toBeNull();
  });
});

describe("G8 · anular", () => {
  it("pide confirmación y anula", async () => {
    actions.voidSettlementAction.mockResolvedValue({
      ok: true,
      data: issuedSettlement({ status: "void", voidedAt: "2026-11-20T12:00:00.000Z" }),
    });
    const { user } = setup(issuedSettlement());
    await user.click(screen.getByRole("button", { name: "Anular liquidación" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/No se puede deshacer/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Anular" }));
    await waitFor(() => expect(actions.voidSettlementAction).toHaveBeenCalledWith(SETTLEMENT_ID));
    expect(await screen.findByText("Liquidación anulada.")).toBeTruthy();
  });

  it("una anulada muestra la marca y ninguna acción de estado", () => {
    setup(issuedSettlement({ status: "void", voidedAt: "2026-11-20T12:00:00.000Z" }));
    expect(screen.getByText("ANULADA", { selector: "p" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Anular liquidación" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Registrar pago" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reenviar email" })).toBeNull();
  });
});

describe("G8 · revertir el pago (solo el dueño)", () => {
  const paid = () =>
    issuedSettlement({
      status: "paid",
      paidOn: TODAY,
      paidCashAccount: { id: thirdParty.id, name: thirdParty.name },
      paymentReference: "TR-0001",
    });

  it("el dueño revierte con un motivo", async () => {
    actions.reverseSettlementPaymentAction.mockResolvedValue({
      ok: true,
      data: issuedSettlement(),
    });
    const { user } = setup(paid());
    expect(screen.getByText("TR-0001")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Revertir el pago" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Revertir pago" }));
    expect(await within(dialog).findByText("Elegí el motivo de la reversa.")).toBeTruthy();
    await user.selectOptions(within(dialog).getByLabelText("Motivo"), "wrong_account");
    await user.click(within(dialog).getByRole("button", { name: "Revertir pago" }));
    await waitFor(() =>
      expect(actions.reverseSettlementPaymentAction).toHaveBeenCalledWith(SETTLEMENT_ID, {
        reasonCode: "wrong_account",
      }),
    );
    expect(await screen.findByText(/volvió a quedar emitida/)).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("el administrador no ve el botón", () => {
    setup(paid(), { role: "admin" });
    expect(screen.queryByRole("button", { name: "Revertir el pago" })).toBeNull();
  });

  it("si el negativo ya se arrastró, no se ofrece y se explica (O-59)", () => {
    setup(negativeNet({ status: "paid", paidOn: TODAY, carriedInto: { id: uuid(9), number: 9 } }));
    expect(screen.queryByRole("button", { name: "Revertir el pago" })).toBeNull();
    expect(screen.getByText(/ya se arrastró a Liquidación 9 y se contaría dos veces/)).toBeTruthy();
  });

  it("409 de la API (arrastre) se explica dentro del diálogo y refresca", async () => {
    actions.reverseSettlementPaymentAction.mockResolvedValue(
      failure({ code: "INVALID_TRANSITION" }),
    );
    const { user } = setup(paid());
    await user.click(screen.getByRole("button", { name: "Revertir el pago" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Motivo"), "other");
    await user.click(within(dialog).getByRole("button", { name: "Revertir pago" }));
    expect(
      await within(dialog).findByText(/ya se arrastró a otra, y se contaría dos veces/),
    ).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("ALREADY_REVERSED y 403", async () => {
    actions.reverseSettlementPaymentAction.mockResolvedValueOnce(
      failure({ code: "ALREADY_REVERSED" }),
    );
    const { user } = setup(paid());
    await user.click(screen.getByRole("button", { name: "Revertir el pago" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Motivo"), "other");
    await user.click(within(dialog).getByRole("button", { name: "Revertir pago" }));
    expect(await within(dialog).findByText(/ya estaba revertido/)).toBeTruthy();
    actions.reverseSettlementPaymentAction.mockResolvedValueOnce(
      failure({ kind: "forbidden", statusCode: 403 }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Revertir pago" }));
    expect(await within(dialog).findByText(/No tenés permiso/)).toBeTruthy();
  });
});

describe("G8 · PDF", () => {
  it("el nombre accesible empieza con el texto visible y pide el enlace al tocar", async () => {
    actions.getSettlementPdfLinkAction.mockResolvedValue({
      ok: true,
      data: { url: "https://r2.example.com/liq?sig=abc", expiresAt: "2026-11-20T14:00:00.000Z" },
    });
    const { user } = setup(issuedSettlement());
    const button = screen.getByRole("button", { name: "Descargar PDF de Liquidación 7" });
    expect(button.textContent).toBe("Descargar PDF");
    expect(button.getAttribute("aria-label")?.startsWith(button.textContent ?? "")).toBe(true);
    expect(actions.getSettlementPdfLinkAction).not.toHaveBeenCalled();
    await user.click(button);
    await waitFor(() =>
      expect(startDownload).toHaveBeenCalledWith("https://r2.example.com/liq?sig=abc"),
    );
  });

  it("un borrador no tiene PDF", () => {
    setup();
    expect(screen.queryByRole("button", { name: /Descargar PDF/ })).toBeNull();
  });

  it("si el enlace falla lo avisa", async () => {
    actions.getSettlementPdfLinkAction.mockResolvedValue(
      failure({ kind: "unavailable", statusCode: 503 }),
    );
    const { user } = setup(issuedSettlement());
    await user.click(screen.getByRole("button", { name: /Descargar PDF/ }));
    expect(await screen.findByText(/No pudimos conectarnos/)).toBeTruthy();
    expect(startDownload).not.toHaveBeenCalled();
  });
});

describe("G8 · accesibilidad", () => {
  it("emitida y con los diálogos abiertos, sin violaciones graves", async () => {
    const { user, view } = setup(issuedSettlement());
    expect(await seriousViolations(view.container)).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Registrar pago" }));
    await screen.findByRole("dialog");
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("375 px: las tablas usan el patrón apilado del móvil (sin scroll horizontal) y los textos largos cortan", () => {
    const { view } = setup(
      settlementDetail({
        lines: [line(1, { kind: "collection", amount: 9_000_000_000_000, property: PROP_A })],
      }),
    );
    expect(view.container.querySelectorAll(".stack-wrap .stack-table").length).toBeGreaterThan(0);
  });
});
