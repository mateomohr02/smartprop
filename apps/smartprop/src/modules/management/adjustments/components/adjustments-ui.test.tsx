// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { adjustmentDetail, adjustmentSummary, uuid } from "@/test/management-gm3";

const actions = vi.hoisted(() => ({
  applyAdjustmentAction: vi.fn(),
  skipAdjustmentAction: vi.fn(),
  revertAdjustmentAction: vi.fn(),
}));
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/" }));
vi.mock("../actions/adjustments.actions", () => actions);

import { AdjustmentActions } from "./adjustment-actions";
import { AdjustmentPreview } from "./adjustment-preview";
import { AdjustmentsTable } from "./adjustments-table";

afterEach(() => vi.clearAllMocks());

const failure = (over: Record<string, unknown>) => ({
  ok: false,
  kind: "conflict",
  statusCode: 409,
  message: "texto de la API",
  fieldErrors: [],
  ...over,
});

const decrease = adjustmentDetail(1, {
  isDecrease: true,
  factorE6: 980_000,
  endIndexE6: 980_000_000,
  newAmount: 44_100_000,
});
const pending = adjustmentDetail(1, {
  status: "pending_index",
  newAmount: null,
  endIndexE6: null,
  factorE6: null,
  missingIndexValues: [{ series: "ipc", valueDate: "2026-10-01" }],
});
const applied = adjustmentDetail(1, {
  status: "applied",
  noticeStatus: "queued",
  noticeSentAt: "2026-11-14T10:00:00.000Z",
});

function setup(adjustment = adjustmentDetail()) {
  const user = userEvent.setup();
  const view = render(<AdjustmentActions adjustment={adjustment} />);
  return { user, view };
}

describe("G7 · lista de ajustes", () => {
  it("muestra inmueble, período, monto anterior y nuevo, estado y si frena la cuota", async () => {
    const { container } = render(
      <AdjustmentsTable
        items={[
          adjustmentSummary(1),
          adjustmentSummary(2, {
            status: "pending_index",
            newAmount: null,
            blocksInstallment: true,
          }),
        ]}
      />,
    );
    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(within(rows[1]!).getByText("Propuesto")).toBeTruthy();
    expect(within(rows[1]!).getByText(/\$ 450\.000,00 → \$ 477\.510,00/)).toBeTruthy();
    expect(within(rows[2]!).getByText("Esperando el índice")).toBeTruthy();
    expect(within(rows[2]!).getByText("Frena la cuota")).toBeTruthy();
    expect(within(rows[2]!).getByText("Pendiente de calcular")).toBeTruthy();
    expect(
      screen.getAllByRole("link", { name: /Ver el ajuste de San Martín/ })[0]!.getAttribute("href"),
    ).toBe(`/panel/gestion/ajustes/${uuid(81)}`);
    expect(await seriousViolations(container)).toEqual([]);
  });
});

describe("G7 · vista previa", () => {
  it("muestra ventana, niveles, factor, variación, montos y diferencia", async () => {
    const { container } = render(<AdjustmentPreview adjustment={adjustmentDetail()} />);
    const preview = within(screen.getByRole("region", { name: "Vista previa" }));
    expect(preview.getByText("Nivel inicial (01/12/2025)")).toBeTruthy();
    expect(preview.getByText("1.000,00")).toBeTruthy();
    expect(preview.getByText("Nivel final (01/12/2026)")).toBeTruthy();
    expect(preview.getByText("1.061,18")).toBeTruthy();
    expect(preview.getByText("1,06118")).toBeTruthy();
    expect(preview.getByText("+6,118 %")).toBeTruthy();
    expect(preview.getByText("$ 450.000,00")).toBeTruthy();
    expect(preview.getByText("$ 477.531,00")).toBeTruthy();
    expect(preview.getByText("+$ 27.531,00")).toBeTruthy();
    expect(screen.queryByText("Este ajuste baja el alquiler")).toBeNull();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("una baja se destaca", () => {
    render(<AdjustmentPreview adjustment={decrease} />);
    expect(screen.getByText("Este ajuste baja el alquiler")).toBeTruthy();
    expect(screen.getByText("-2,00 %")).toBeTruthy();
  });

  it("pendiente de índice: lista lo que falta y no inventa valores", () => {
    render(<AdjustmentPreview adjustment={{ ...pending, blocksInstallment: true }} />);
    expect(screen.getByText("Falta un valor del índice")).toBeTruthy();
    expect(screen.getByText("IPC (INDEC) del 01/10/2026")).toBeTruthy();
    expect(screen.getByText(/La cuota de este período espera este ajuste/)).toBeTruthy();
    expect(screen.getAllByText("No disponible").length).toBeGreaterThan(0);
    expect(screen.getByText("Pendiente de calcular")).toBeTruthy();
  });

  it("aplicado: informa el aviso al inquilino (en cola, desactivado, sin email)", () => {
    const view = render(<AdjustmentPreview adjustment={applied} />);
    expect(screen.getByText(/el envío quedó en cola/)).toBeTruthy();
    view.unmount();
    const off = render(<AdjustmentPreview adjustment={{ ...applied, noticeStatus: "disabled" }} />);
    expect(screen.getByText(/no avisa al inquilino de los ajustes/)).toBeTruthy();
    off.unmount();
    render(<AdjustmentPreview adjustment={{ ...applied, noticeStatus: "no_email" }} />);
    expect(screen.getByText(/no tiene un email cargado/)).toBeTruthy();
  });

  it("omitido: muestra el motivo y la nota", () => {
    render(
      <AdjustmentPreview
        adjustment={adjustmentDetail(1, {
          status: "skipped",
          skipReason: "agreed_no_adjustment",
          note: "Lo hablamos en la renovación",
        })}
      />,
    );
    expect(screen.getByText("Se acordó no ajustar este período")).toBeTruthy();
    expect(screen.getByText("Lo hablamos en la renovación")).toBeTruthy();
  });
});

describe("G7 · aplicar con índice", () => {
  it("pide confirmación y manda los niveles vistos en la vista previa", async () => {
    actions.applyAdjustmentAction.mockResolvedValue({ ok: true, data: applied });
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Aplicar ajuste" }));
    const dialog = await screen.findByRole("dialog", { name: "¿Aplicar este ajuste?" });
    expect(
      within(dialog).getByText(/pasa de \$ 450\.000,00 a \$ 477\.531,00 desde dic 2026/),
    ).toBeTruthy();
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    expect(actions.applyAdjustmentAction).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Aplicar ajuste" }));
    await waitFor(() =>
      expect(actions.applyAdjustmentAction).toHaveBeenCalledWith(uuid(81), {
        expectedStartIndexE6: 1_000_000_000,
        expectedEndIndexE6: 1_061_180_000,
      }),
    );
    expect(
      await screen.findByText(/Aplicamos el ajuste: el alquiler nuevo es \$ 477\.531,00/),
    ).toBeTruthy();
    expect(screen.getByText(/el envío quedó en cola/)).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("una baja exige la confirmación explícita antes de poder aplicarla", async () => {
    actions.applyAdjustmentAction.mockResolvedValue({ ok: true, data: applied });
    const { user } = setup(decrease);
    await user.click(screen.getByRole("button", { name: "Aplicar ajuste" }));
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", {
      name: "Aplicar la baja",
    }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    await user.click(
      within(dialog).getByRole("checkbox", { name: /baja el alquiler y quiero aplicarlo/ }),
    );
    expect(confirm.disabled).toBe(false);
    await user.click(confirm);
    await waitFor(() =>
      expect(actions.applyAdjustmentAction).toHaveBeenCalledWith(uuid(81), {
        expectedStartIndexE6: 1_000_000_000,
        expectedEndIndexE6: 980_000_000,
        acknowledgeDecrease: true,
      }),
    );
  });

  it("INDEX_CHANGED: cierra, avisa que el índice cambió y vuelve a leer la vista previa", async () => {
    actions.applyAdjustmentAction.mockResolvedValue(failure({ code: "INDEX_CHANGED" }));
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Aplicar ajuste" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Aplicar ajuste" }));
    expect(
      await screen.findByText(/El índice cambió desde que viste la vista previa/),
    ).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
  });

  it.each([
    ["INDEX_MISSING", /falta un valor del índice/i],
    ["ADJUSTMENT_PERIOD_ISSUED", /ya se emitió/],
    ["INVALID_TRANSITION", /ya resolvió este ajuste/],
  ])("%s tiene su texto claro", async (code, text) => {
    actions.applyAdjustmentAction.mockResolvedValue(failure({ code }));
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Aplicar ajuste" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Aplicar ajuste" }));
    expect(await screen.findByText(text)).toBeTruthy();
    if (code === "ADJUSTMENT_PERIOD_ISSUED") {
      expect(
        screen.getByRole("link", { name: "Ver las cuotas del contrato" }).getAttribute("href"),
      ).toBe(`/panel/gestion/contratos/${uuid(1)}/cuotas`);
    }
  });

  it("ADJUSTMENT_ORDER muestra la explicación en español de la API", async () => {
    actions.applyAdjustmentAction.mockResolvedValue(
      failure({
        code: "ADJUSTMENT_ORDER",
        message: "Hay un ajuste anterior sin resolver: resolvelo primero",
      }),
    );
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Aplicar ajuste" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Aplicar ajuste" }));
    expect(
      await screen.findByText("Hay un ajuste anterior sin resolver: resolvelo primero"),
    ).toBeTruthy();
  });

  it("un 403 se explica sin ocultar la causa", async () => {
    actions.applyAdjustmentAction.mockResolvedValue(
      failure({ kind: "forbidden", statusCode: 403 }),
    );
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Aplicar ajuste" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Aplicar ajuste" }));
    expect(await screen.findByText(/No tenés permiso para hacer esto/)).toBeTruthy();
  });

  it("pendiente de índice no ofrece aplicar con índice, pero sí monto manual y omitir", () => {
    setup(pending);
    expect(screen.queryByRole("button", { name: "Aplicar ajuste" })).toBeNull();
    expect(screen.getByRole("button", { name: "Cargar monto manual" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Omitir ajuste" })).toBeTruthy();
  });
});

describe("G7 · monto manual", () => {
  async function openManual(adjustment = adjustmentDetail()) {
    const ctx = setup(adjustment);
    await ctx.user.click(screen.getByRole("button", { name: "Cargar monto manual" }));
    const dialog = await screen.findByRole("dialog", { name: "Cargar el monto a mano" });
    return { ...ctx, dialog };
  }

  it("manda el entero en la unidad mínima y la nota", async () => {
    actions.applyAdjustmentAction.mockResolvedValue({
      ok: true,
      data: adjustmentDetail(1, {
        status: "applied",
        source: "manual",
        newAmount: 48_000_000,
        noticeStatus: "no_email",
      }),
    });
    const { user, dialog } = await openManual();
    await user.type(within(dialog).getByLabelText("Alquiler nuevo"), "480000");
    await user.type(within(dialog).getByLabelText("Nota"), "Acuerdo escalonado");
    await user.click(within(dialog).getByRole("button", { name: "Aplicar monto manual" }));
    await waitFor(() =>
      expect(actions.applyAdjustmentAction).toHaveBeenCalledWith(uuid(81), {
        manualAmount: 48_000_000,
        note: "Acuerdo escalonado",
      }),
    );
    expect(await screen.findByText(/el alquiler nuevo es \$ 480\.000,00/)).toBeTruthy();
    expect(screen.getByText(/no tiene un email cargado/)).toBeTruthy();
  });

  it("valida monto y nota antes de enviar", async () => {
    const { user, dialog } = await openManual();
    await user.click(within(dialog).getByRole("button", { name: "Aplicar monto manual" }));
    expect(await within(dialog).findByText("Cargá el monto nuevo")).toBeTruthy();
    expect(within(dialog).getByText("Escribí una nota para dejar constancia")).toBeTruthy();
    expect(actions.applyAdjustmentAction).not.toHaveBeenCalled();
  });

  it("un monto menor al actual es una baja: advierte y exige confirmar", async () => {
    actions.applyAdjustmentAction.mockResolvedValue({ ok: true, data: applied });
    const { user, dialog } = await openManual();
    await user.type(within(dialog).getByLabelText("Alquiler nuevo"), "400000");
    expect(within(dialog).getByText(/es menor al alquiler actual/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText("Nota"), "Rebaja acordada");
    await user.click(within(dialog).getByRole("button", { name: "Aplicar monto manual" }));
    expect(await within(dialog).findByText(/Marcá la casilla para confirmar/)).toBeTruthy();
    expect(actions.applyAdjustmentAction).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("checkbox"));
    await user.click(within(dialog).getByRole("button", { name: "Aplicar monto manual" }));
    await waitFor(() =>
      expect(actions.applyAdjustmentAction).toHaveBeenCalledWith(uuid(81), {
        manualAmount: 40_000_000,
        note: "Rebaja acordada",
        acknowledgeDecrease: true,
      }),
    );
  });

  it("un 422 por campo de la API se queda en el diálogo", async () => {
    actions.applyAdjustmentAction.mockResolvedValue(
      failure({
        kind: "validation",
        statusCode: 422,
        fieldErrors: [{ field: "note", message: "La nota contiene caracteres no permitidos" }],
      }),
    );
    const { user, dialog } = await openManual();
    await user.type(within(dialog).getByLabelText("Alquiler nuevo"), "480000");
    await user.type(within(dialog).getByLabelText("Nota"), "ok");
    await user.click(within(dialog).getByRole("button", { name: "Aplicar monto manual" }));
    expect(
      await within(dialog).findByText("La nota contiene caracteres no permitidos"),
    ).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Cargar el monto a mano" })).toBeTruthy();
    expect(router.refresh).not.toHaveBeenCalled();
  });
});

describe("G7 · omitir y revertir", () => {
  it("omitir con motivo y nota opcional", async () => {
    actions.skipAdjustmentAction.mockResolvedValue({
      ok: true,
      data: adjustmentDetail(1, { status: "skipped", skipReason: "contract_ending" }),
    });
    const user = userEvent.setup();
    render(<AdjustmentActions adjustment={adjustmentDetail()} />);
    await user.click(screen.getByRole("button", { name: "Omitir ajuste" }));
    const dialog = await screen.findByRole("dialog", { name: "¿Omitir este ajuste?" });
    await user.selectOptions(within(dialog).getByLabelText("Motivo"), "contract_ending");
    await user.click(within(dialog).getByRole("button", { name: "Omitir ajuste" }));
    await waitFor(() =>
      expect(actions.skipAdjustmentAction).toHaveBeenCalledWith(uuid(81), {
        reason: "contract_ending",
      }),
    );
    expect(await screen.findByText(/Omitimos el ajuste/)).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("revertir pide confirmación y avisa cuando la cuota ya se emitió", async () => {
    actions.revertAdjustmentAction.mockResolvedValueOnce(
      failure({ code: "ADJUSTMENT_PERIOD_ISSUED" }),
    );
    const user = userEvent.setup();
    render(<AdjustmentActions adjustment={applied} />);
    expect(screen.queryByRole("button", { name: "Aplicar ajuste" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Revertir ajuste" }));
    const dialog = await screen.findByRole("dialog", { name: "¿Revertir este ajuste?" });
    expect(actions.revertAdjustmentAction).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Revertir ajuste" }));
    expect(await screen.findByText(/ya se emitió/)).toBeTruthy();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("revertir con éxito vuelve al alquiler anterior", async () => {
    actions.revertAdjustmentAction.mockResolvedValue({
      ok: true,
      data: adjustmentDetail(1, { status: "reverted" }),
    });
    const user = userEvent.setup();
    render(<AdjustmentActions adjustment={applied} />);
    await user.click(screen.getByRole("button", { name: "Revertir ajuste" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Revertir ajuste" }));
    expect(await screen.findByText(/el alquiler volvió a \$ 450\.000,00/)).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("un ajuste omitido o revertido no ofrece acciones", () => {
    const view = render(
      <AdjustmentActions adjustment={adjustmentDetail(1, { status: "skipped" })} />,
    );
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    view.unmount();
    render(<AdjustmentActions adjustment={adjustmentDetail(1, { status: "reverted" })} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});
