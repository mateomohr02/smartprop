// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import {
  draftInstallment,
  installmentDetail,
  installmentSummary,
  line,
  uuid,
} from "@/test/management-gm3";

const actions = vi.hoisted(() => ({
  replaceInstallmentLinesAction: vi.fn(),
  issueInstallmentAction: vi.fn(),
  discardInstallmentAction: vi.fn(),
  voidInstallmentAction: vi.fn(),
}));
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/" }));
vi.mock("../actions/installments.actions", () => actions);

import { InstallmentActions } from "./installment-actions";
import { InstallmentDetail } from "./installment-detail";
import { InstallmentLinesEditor } from "./installment-lines-editor";
import { InstallmentsTable } from "./installments-table";
import { LeaseTabs } from "./lease-tabs";

afterEach(() => vi.clearAllMocks());

const failure = (over: Record<string, unknown>) => ({
  ok: false,
  kind: "conflict",
  statusCode: 409,
  message: "texto de la API",
  fieldErrors: [],
  ...over,
});

describe("G5 · pestañas del contrato", () => {
  it("el dueño ve Resumen, Cuotas, Cobros y Ajustes; el agente no ve Ajustes", () => {
    const owner = render(<LeaseTabs leaseId={uuid(1)} active="installments" role="owner" />);
    const nav = within(screen.getByRole("navigation", { name: "Secciones del contrato" }));
    expect(nav.getAllByRole("link").map((a) => a.textContent)).toEqual([
      "Resumen",
      "Cuotas",
      "Cobros",
      "Ajustes",
    ]);
    expect(nav.getByRole("link", { name: "Cuotas" }).getAttribute("aria-current")).toBe("page");
    expect(nav.getByRole("link", { name: "Ajustes" }).getAttribute("href")).toBe(
      `/panel/gestion/ajustes?contrato=${uuid(1)}`,
    );
    owner.unmount();
    render(<LeaseTabs leaseId={uuid(1)} active="summary" role="agent" />);
    expect(screen.queryByRole("link", { name: "Ajustes" })).toBeNull();
    // Cobros la ve cualquier rol: para el agente la API decide segun `agentsCanCollect`.
    expect(screen.getByRole("link", { name: "Cobros" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Resumen" }).getAttribute("aria-current")).toBe("page");
  });
});

describe("G5 · lista de cuotas", () => {
  it("muestra período, vencimiento, total, saldo, estado y si está vencida", async () => {
    const { container } = render(
      <InstallmentsTable
        leaseId={uuid(1)}
        items={[
          installmentSummary(1, {
            status: "partial",
            isOverdue: true,
            daysOverdue: 12,
            paidAmount: 10_000_000,
            balanceAmount: 35_000_000,
          }),
          installmentSummary(2, {
            periodMonth: "2026-12-01",
            dueDate: "2026-12-10",
            status: "draft",
            reviewReason: "partial_period",
          }),
          installmentSummary(3, {
            periodMonth: "2026-10-01",
            status: "paid",
            balanceAmount: 0,
            paidAmount: 45_000_000,
          }),
        ]}
      />,
    );
    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(4);
    expect(within(rows[1]!).getByText("Cobro parcial")).toBeTruthy();
    expect(within(rows[1]!).getByText("Vencida hace 12 días")).toBeTruthy();
    expect(within(rows[2]!).getByText("Borrador")).toBeTruthy();
    expect(within(rows[2]!).getByText("Período parcial")).toBeTruthy();
    expect(within(rows[2]!).getByText("Provisorio")).toBeTruthy();
    expect(within(rows[3]!).getByText("Pagada")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Ver la cuota de nov 2026" }).getAttribute("href"),
    ).toBe(`/panel/gestion/contratos/${uuid(1)}/cuotas/${uuid(21)}`);
    expect(await seriousViolations(container)).toEqual([]);
  });
});

describe("G5 · detalle de una cuota", () => {
  it("un borrador explica el motivo de revisión en español y no repite las líneas", () => {
    for (const [reason, title] of [
      ["partial_period", "El período está incompleto"],
      ["variable_amount", "Falta cargar un monto variable"],
      ["negative_total", "El total da negativo"],
    ] as const) {
      const view = render(
        <InstallmentDetail
          installment={draftInstallment({ reviewReason: reason })}
          timeZone="America/Argentina/Cordoba"
          showLines={false}
        />,
      );
      expect(screen.getByText(title)).toBeTruthy();
      expect(screen.getByText("Total provisorio")).toBeTruthy();
      expect(screen.queryByRole("heading", { name: "Líneas de la cuota" })).toBeNull();
      view.unmount();
    }
  });

  it("una cuota emitida muestra líneas, cobrado y saldo; una anulada lo avisa", () => {
    const view = render(
      <InstallmentDetail
        installment={installmentDetail(1, {
          status: "partial",
          paidAmount: 10_000_000,
          balanceAmount: 35_000_000,
          isOverdue: true,
          daysOverdue: 3,
          lines: [
            line(1),
            line(2, { kind: "discount", description: "Bonificación", amount: -500_000 }),
          ],
        })}
        timeZone="America/Argentina/Cordoba"
        showLines
      />,
    );
    expect(screen.getByText("Vencida hace 3 días")).toBeTruthy();
    expect(screen.getByText("Cobrado")).toBeTruthy();
    expect(screen.getByText("Saldo")).toBeTruthy();
    expect(screen.getByText(/Se resta del total/)).toBeTruthy();
    expect(screen.getByText("-$ 5.000,00")).toBeTruthy();
    view.unmount();
    render(
      <InstallmentDetail
        installment={installmentDetail(1, { status: "void", voidedAt: "2026-11-14T10:00:00.000Z" })}
        timeZone="America/Argentina/Cordoba"
        showLines
      />,
    );
    expect(screen.getByText(/Esta cuota está anulada/)).toBeTruthy();
  });
});

describe("G5 · edición de las líneas de un borrador", () => {
  function setup(installment = draftInstallment()) {
    const user = userEvent.setup();
    const view = render(<InstallmentLinesEditor installment={installment} />);
    return { user, view };
  }

  it("completa el monto variable, guarda con enteros y refresca", async () => {
    actions.replaceInstallmentLinesAction.mockResolvedValue({ ok: true, data: draftInstallment() });
    const { user } = setup();
    expect(screen.getByText("$ 450.000,00 (provisorio)")).toBeTruthy();
    await user.type(screen.getByLabelText("Monto", { selector: "#line-1-amount" }), "35000,50");
    expect(screen.getByText("$ 485.000,50")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Guardar las líneas" }));
    await waitFor(() => expect(actions.replaceInstallmentLinesAction).toHaveBeenCalledTimes(1));
    const [id, body] = actions.replaceInstallmentLinesAction.mock.calls[0] as [
      string,
      { lines: { amount: number; templateId: string | null }[] },
    ];
    expect(id).toBe(uuid(21));
    expect(body.lines.map((l) => l.amount)).toEqual([45_000_000, 3_500_050]);
    expect(body.lines[1]?.templateId).toBe(uuid(60));
    expect(await screen.findByText(/Guardamos las líneas/)).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("no envía si falta un monto y lo marca en el campo", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Guardar las líneas" }));
    expect(await screen.findByText("Cargá el monto")).toBeTruthy();
    expect(actions.replaceInstallmentLinesAction).not.toHaveBeenCalled();
    expect(
      screen.getByLabelText("Monto", { selector: "#line-1-amount" }).getAttribute("aria-invalid"),
    ).toBe("true");
  });

  it("un descuento mayor que los cargos deja el total negativo: avisa y no envía", async () => {
    const { user } = setup(
      draftInstallment({
        lines: [
          line(1, { amount: 10_000 }),
          line(2, { kind: "discount", description: "Bonificación", amount: -50_000 }),
        ],
      }),
    );
    expect(screen.getByText("El total no puede ser negativo.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Guardar las líneas" }));
    expect(await screen.findByText("El total de la cuota no puede ser negativo")).toBeTruthy();
    expect(actions.replaceInstallmentLinesAction).not.toHaveBeenCalled();
  });

  it("agrega y quita líneas, y no deja quitar la última", async () => {
    const { user } = setup(draftInstallment({ lines: [line(1)] }));
    expect(
      (screen.getByRole("button", { name: "Quitar la línea 1" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.click(screen.getByRole("button", { name: "Agregar una línea" }));
    expect(screen.getByText("Línea 2")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Quitar la línea 2" }));
    expect(screen.queryByText("Línea 2")).toBeNull();
  });

  it("muestra el error por campo de la API y el texto del 409 si ya no es borrador", async () => {
    actions.replaceInstallmentLinesAction.mockResolvedValueOnce(
      failure({
        kind: "validation",
        statusCode: 422,
        fieldErrors: [
          { field: "lines.1.amount", message: "El monto de la línea debe ser mayor a cero" },
        ],
      }),
    );
    const { user } = setup();
    await user.type(screen.getByLabelText("Monto", { selector: "#line-1-amount" }), "100");
    await user.click(screen.getByRole("button", { name: "Guardar las líneas" }));
    expect(await screen.findByText("El monto de la línea debe ser mayor a cero")).toBeTruthy();
    expect(screen.getByText("Revisá los datos ingresados.")).toBeTruthy();

    actions.replaceInstallmentLinesAction.mockResolvedValueOnce(
      failure({ code: "INVALID_TRANSITION" }),
    );
    await user.click(screen.getByRole("button", { name: "Guardar las líneas" }));
    expect(await screen.findByText(/La cuota ya no está en borrador/)).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("es accesible por teclado y sin violaciones graves", async () => {
    const { view } = setup();
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

describe("G5 · emitir y descartar un borrador", () => {
  const complete = draftInstallment({
    lines: [line(1), line(2, { kind: "expenses", description: "Expensas", amount: 3_000_000 })],
    totalAmount: 48_000_000,
  });

  it("dueño: emite con confirmación y refresca", async () => {
    actions.issueInstallmentAction.mockResolvedValue({ ok: true, data: complete });
    const user = userEvent.setup();
    render(<InstallmentActions installment={complete} role="owner" />);
    await user.click(screen.getByRole("button", { name: "Emitir cuota" }));
    const dialog = await screen.findByRole("dialog", { name: "¿Emitir esta cuota?" });
    expect(within(dialog).getByText(/\$ 480\.000,00/)).toBeTruthy();
    expect(actions.issueInstallmentAction).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Emitir cuota" }));
    await waitFor(() => expect(actions.issueInstallmentAction).toHaveBeenCalledWith(uuid(21)));
    expect(await screen.findByText(/Emitimos la cuota/)).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("con un monto sin cargar no se puede emitir y se explica", () => {
    render(<InstallmentActions installment={draftInstallment()} role="admin" />);
    const issue = screen.getByRole("button", { name: "Emitir cuota" }) as HTMLButtonElement;
    expect(issue.disabled).toBe(true);
    expect(screen.getByText(/Completá los montos que faltan/)).toBeTruthy();
  });

  it("ajuste sin resolver (409 ADJUSTMENT_ORDER): explica y lleva a los ajustes del contrato", async () => {
    actions.issueInstallmentAction.mockResolvedValue(failure({ code: "ADJUSTMENT_ORDER" }));
    const user = userEvent.setup();
    render(<InstallmentActions installment={complete} role="owner" />);
    await user.click(screen.getByRole("button", { name: "Emitir cuota" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Emitir cuota" }));
    expect(await screen.findByText(/ajuste de alquiler sin resolver/)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Resolver los ajustes del contrato" }).getAttribute("href"),
    ).toBe(`/panel/gestion/ajustes?contrato=${uuid(1)}`);
  });

  it("descartar pide confirmación; si falla, muestra el error", async () => {
    actions.discardInstallmentAction.mockResolvedValueOnce(
      failure({ kind: "forbidden", statusCode: 403 }),
    );
    const user = userEvent.setup();
    render(<InstallmentActions installment={complete} role="admin" />);
    await user.click(screen.getByRole("button", { name: "Descartar borrador" }));
    const dialog = await screen.findByRole("dialog", { name: "¿Descartar este borrador?" });
    expect(actions.discardInstallmentAction).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Descartar borrador" }));
    expect(await screen.findByText(/No tenés permiso para hacer esto/)).toBeTruthy();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("el agente no ve emitir ni descartar y se le explica", () => {
    render(<InstallmentActions installment={complete} role="agent" />);
    expect(screen.queryByRole("button", { name: "Emitir cuota" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Descartar borrador" })).toBeNull();
    expect(screen.getByText(/lo hace el dueño o un administrador/)).toBeTruthy();
  });

  it("una cuota con cobros, pagada o anulada no ofrece acciones", () => {
    for (const over of [
      { status: "partial", paidAmount: 100 },
      { status: "paid", paidAmount: 45_000_000, balanceAmount: 0 },
      { status: "void" },
    ] as const) {
      const { container, unmount } = render(
        <InstallmentActions installment={installmentDetail(1, over)} role="owner" />,
      );
      expect(container.textContent).toBe("");
      unmount();
    }
  });
});

describe("G5 · anular una cuota emitida sin cobros (L22-09/10)", () => {
  async function openDialog(role: "owner" | "admin" = "owner") {
    const user = userEvent.setup();
    const view = render(<InstallmentActions installment={installmentDetail(1)} role={role} />);
    await user.click(screen.getByRole("button", { name: "Anular cuota" }));
    const dialog = await screen.findByRole("dialog", { name: "Anular la cuota" });
    return { user, dialog, view };
  }

  it("dueño y admin la ven; el agente no", () => {
    const owner = render(<InstallmentActions installment={installmentDetail(1)} role="admin" />);
    expect(screen.getByRole("button", { name: "Anular cuota" })).toBeTruthy();
    owner.unmount();
    render(<InstallmentActions installment={installmentDetail(1)} role="agent" />);
    expect(screen.queryByRole("button", { name: "Anular cuota" })).toBeNull();
  });

  it("pide el motivo, no llama a la API sin él, y al confirmar anula y refresca", async () => {
    actions.voidInstallmentAction.mockResolvedValue({
      ok: true,
      data: installmentDetail(1, { status: "void" }),
    });
    const { user, dialog } = await openDialog();
    await user.click(within(dialog).getByRole("button", { name: "Anular cuota" }));
    expect(await within(dialog).findByText("Elegí el motivo de la anulación.")).toBeTruthy();
    expect(actions.voidInstallmentAction).not.toHaveBeenCalled();

    await user.selectOptions(within(dialog).getByLabelText("Motivo"), "entered_in_error");
    await user.click(within(dialog).getByRole("button", { name: "Anular cuota" }));
    await waitFor(() =>
      expect(actions.voidInstallmentAction).toHaveBeenCalledWith(uuid(21), {
        reasonCode: "entered_in_error",
      }),
    );
    expect(await screen.findByText(/Anulamos la cuota/)).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("con cobros (409 INSTALLMENT_HAS_PAYMENTS) el motivo queda en pantalla tras el refresh hasta cerrarlo", async () => {
    actions.voidInstallmentAction.mockResolvedValue(failure({ code: "INSTALLMENT_HAS_PAYMENTS" }));
    const { user, dialog, view } = await openDialog("admin");
    await user.selectOptions(within(dialog).getByLabelText("Motivo"), "duplicate");
    await user.click(within(dialog).getByRole("button", { name: "Anular cuota" }));
    expect(await screen.findByText(/ya tiene cobros: no se puede anular/)).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
    // El refresh trae la cuota con cobros: ya no se ofrece anular, pero el aviso sigue.
    view.rerender(
      <InstallmentActions
        installment={installmentDetail(1, { status: "partial", paidAmount: 500 })}
        role="admin"
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Anular cuota" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toMatch(/ya tiene cobros: no se puede anular/);
    await user.click(screen.getByRole("button", { name: "Cerrar aviso" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("repetirla (409 ALREADY_REVERSED) deja el aviso de que ya estaba anulada tras el refresh", async () => {
    actions.voidInstallmentAction.mockResolvedValue(failure({ code: "ALREADY_REVERSED" }));
    const { user, dialog, view } = await openDialog();
    await user.selectOptions(within(dialog).getByLabelText("Motivo"), "other");
    await user.click(within(dialog).getByRole("button", { name: "Anular cuota" }));
    expect(await screen.findByText(/ya estaba anulada/)).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
    view.rerender(
      <InstallmentActions installment={installmentDetail(1, { status: "void" })} role="owner" />,
    );
    expect(screen.queryByRole("button", { name: "Anular cuota" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toMatch(/ya estaba anulada/);
  });

  it("un 403 se muestra en español y sin violaciones graves de accesibilidad", async () => {
    actions.voidInstallmentAction.mockResolvedValue(
      failure({ kind: "forbidden", statusCode: 403 }),
    );
    const { user, dialog, view } = await openDialog();
    await user.selectOptions(within(dialog).getByLabelText("Motivo"), "other");
    await user.click(within(dialog).getByRole("button", { name: "Anular cuota" }));
    expect(await within(dialog).findByText(/No tenés permiso para hacer esto/)).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});
