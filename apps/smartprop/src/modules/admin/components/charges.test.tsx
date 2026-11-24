// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { uuid } from "@/test/admin";
import { seriousViolations } from "@/test/axe";
import { FOREIGN_URL, MP_URL, SETUP_CALL_MARK, SETUP_LIST_MARK, charge } from "@/test/billing-d43";
import {
  SetupChargeForm,
  type CreateSetupChargeAction,
  type SetupPlanOption,
} from "./setup-charge-form";
import { TenantCharges } from "./tenant-charges";
import { WaiveSetupForm, type WaiveSetupAction } from "./waive-setup-form";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("../actions/charges.actions", () => ({
  createSetupChargeAction: vi.fn(),
  waiveSetupChargeAction: vi.fn(),
}));

beforeAll(() => {
  const css = (globalThis as { CSS?: { escape?: (value: string) => string } }).CSS ?? {};
  css.escape ??= (value: string) => value;
  (globalThis as { CSS?: unknown }).CSS = css;
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});

afterEach(() => vi.clearAllMocks());

const TZ = "America/Argentina/Cordoba";
const TENANT = uuid(1);
const PLAN_ID = uuid(70);
const PLANS: SetupPlanOption[] = [
  {
    id: PLAN_ID,
    slug: "premium",
    name: "Premium",
    setupListAmount: SETUP_LIST_MARK,
    setupCallAmount: SETUP_CALL_MARK,
  },
  { id: uuid(71), slug: "base", name: "Base", setupListAmount: 0, setupCallAmount: 0 },
];
const failure = (over: Record<string, unknown>) => ({
  ok: false as const,
  kind: "unknown" as const,
  statusCode: 500,
  message: "texto de la API",
  fieldErrors: [],
  ...over,
});

describe("Generar link de configuracion", () => {
  function setup(action?: CreateSetupChargeAction, plans = PLANS) {
    const create =
      action ??
      vi.fn<CreateSetupChargeAction>().mockResolvedValue({
        ok: true,
        data: charge({ amount: SETUP_CALL_MARK, expiresAt: "2026-11-21T15:00:00.000Z" }),
      });
    const view = render(
      <SetupChargeForm tenantId={TENANT} plans={plans} timeZone={TZ} action={create} />,
    );
    return { create, view, user: userEvent.setup() };
  }

  it("no tiene campo de monto: se elige plan y variante y se ve el monto que resulta del plan", async () => {
    const { user, view } = setup();
    expect(screen.queryByLabelText(/monto/i)).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    await user.selectOptions(screen.getByLabelText("Plan"), PLAN_ID);
    // Lista por defecto: 7 dias.
    expect(screen.getByText("$ 12.345")).toBeTruthy();
    expect(screen.getByText("7 días")).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "En llamada" }));
    expect(screen.getByText("$ 7.777")).toBeTruthy();
    expect(screen.getByText("48 horas")).toBeTruthy();
    expect(screen.getByText(/Generar un link nuevo cancela el anterior/)).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("un plan sin arancel cargado no se puede generar", async () => {
    const { user, create } = setup();
    await user.selectOptions(screen.getByLabelText("Plan"), uuid(71));
    expect(screen.getByText(/no tiene arancel de configuración cargado/)).toBeTruthy();
    const button = screen.getByRole("button", { name: "Generar link" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await user.click(button);
    expect(create).not.toHaveBeenCalled();
  });

  it("sin planes disponibles lo explica y no permite generar", () => {
    setup(undefined, []);
    expect(screen.getByText(/No hay planes a la venta para elegir/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Generar link" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("genera con { planId, variant } (sin monto), muestra monto, vencimiento y el link con copiar", async () => {
    const { user, create } = setup();
    // `userEvent.setup()` instala su propio portapapeles: se espia despues.
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await user.selectOptions(screen.getByLabelText("Plan"), PLAN_ID);
    await user.click(screen.getByRole("radio", { name: "En llamada" }));
    await user.click(screen.getByRole("button", { name: "Generar link" }));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(TENANT, { planId: PLAN_ID, variant: "call" }),
    );
    const done = await screen.findByRole("status");
    expect(within(done).getByText("Link generado")).toBeTruthy();
    expect(within(done).getByText(/Monto: \$ 7\.777 · Vence el 21\/11\/2026 12:00/)).toBeTruthy();
    expect((within(done).getByLabelText("Link de pago") as HTMLInputElement).value).toBe(MP_URL);
    await user.click(within(done).getByRole("button", { name: "Copiar link" }));
    expect(writeText).toHaveBeenCalledWith(MP_URL);
    expect(await within(done).findByText("Link copiado.")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("si copiar falla lo dice", async () => {
    const { user } = setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("no"));
    await user.selectOptions(screen.getByLabelText("Plan"), PLAN_ID);
    await user.click(screen.getByRole("button", { name: "Generar link" }));
    await user.click(await screen.findByRole("button", { name: "Copiar link" }));
    expect(await screen.findByText(/No pudimos copiar/)).toBeTruthy();
  });

  it("un link que no es de Mercado Pago no se muestra ni se puede copiar", async () => {
    const action = vi
      .fn<CreateSetupChargeAction>()
      .mockResolvedValue({ ok: true, data: charge({ checkoutUrl: FOREIGN_URL }) });
    const { user } = setup(action);
    await user.selectOptions(screen.getByLabelText("Plan"), PLAN_ID);
    await user.click(screen.getByRole("button", { name: "Generar link" }));
    expect(await screen.findByText(/no devolvió un link de pago válido/)).toBeTruthy();
    expect(document.body.innerHTML).not.toContain(FOREIGN_URL);
    expect(screen.queryByRole("button", { name: "Copiar link" })).toBeNull();
  });

  it("sin elegir plan el boton esta deshabilitado y no llama a la API", async () => {
    const { user, create } = setup();
    await user.click(screen.getByRole("button", { name: "Generar link" }));
    expect(
      (screen.getByRole("button", { name: "Generar link" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    ["conflict", "CONFLICT", /ya está pagada o bonificada/],
    ["validation", "PLAN_NOT_FOUND", /plan no está disponible/],
    ["unavailable", undefined, /No pudimos conectarnos/],
    ["forbidden", undefined, /No tenés permiso/],
  ] as const)("error %s/%s: texto en español", async (kind, code, text) => {
    const action = vi
      .fn<CreateSetupChargeAction>()
      .mockResolvedValue(failure({ kind, ...(code ? { code } : {}) }));
    const { user } = setup(action);
    await user.selectOptions(screen.getByLabelText("Plan"), PLAN_ID);
    await user.click(screen.getByRole("button", { name: "Generar link" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(text);
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("Bonificar configuracion", () => {
  function setup(action?: WaiveSetupAction) {
    const waive =
      action ??
      vi.fn<WaiveSetupAction>().mockResolvedValue({
        ok: true,
        data: charge({ status: "waived", checkoutUrl: null, expiresAt: null }),
      });
    const view = render(<WaiveSetupForm tenantId={TENANT} action={waive} />);
    return { waive, view, user: userEvent.setup() };
  }

  it("avisa que el motivo no debe incluir datos personales y exige entre 3 y 200 caracteres", async () => {
    const { user, waive, view } = setup();
    expect(screen.getByText(/No incluyas datos personales/)).toBeTruthy();
    await user.type(screen.getByLabelText("Motivo"), "ab");
    await user.click(screen.getByRole("button", { name: "Bonificar configuración" }));
    expect(await screen.findByText("El motivo debe tener al menos 3 caracteres")).toBeTruthy();
    await user.clear(screen.getByLabelText("Motivo"));
    await user.click(screen.getByRole("button", { name: "Bonificar configuración" }));
    expect(await screen.findByText(/al menos 3 caracteres/)).toBeTruthy();
    expect(waive).not.toHaveBeenCalled();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("el motivo de mas de 200 caracteres se rechaza con el schema compartido", async () => {
    const { user, waive } = setup();
    const box = screen.getByLabelText("Motivo") as HTMLTextAreaElement;
    box.removeAttribute("maxlength");
    await user.click(box);
    await user.paste("x".repeat(201));
    await user.click(screen.getByRole("button", { name: "Bonificar configuración" }));
    expect(await screen.findByText("El motivo no puede superar los 200 caracteres")).toBeTruthy();
    expect(waive).not.toHaveBeenCalled();
  });

  it("pide confirmacion y recien despues llama a la accion con el motivo", async () => {
    const { user, waive } = setup();
    await user.type(screen.getByLabelText("Motivo"), "Acuerdo comercial del piloto");
    await user.click(screen.getByRole("button", { name: "Bonificar configuración" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Bonificar la configuración")).toBeTruthy();
    expect(waive).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Sí, bonificar" }));
    await waitFor(() =>
      expect(waive).toHaveBeenCalledWith(TENANT, { reason: "Acuerdo comercial del piloto" }),
    );
    expect(await screen.findByText("Configuración bonificada.")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
    expect((screen.getByLabelText("Motivo") as HTMLTextAreaElement).value).toBe("");
  });

  it("cancelar la confirmacion no bonifica", async () => {
    const { user, waive } = setup();
    await user.type(screen.getByLabelText("Motivo"), "Acuerdo comercial");
    await user.click(screen.getByRole("button", { name: "Bonificar configuración" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancelar" }),
    );
    expect(waive).not.toHaveBeenCalled();
  });

  it("409 (ya paga o bonificada): mensaje en español; 422 del motivo va al campo", async () => {
    const conflict = vi
      .fn<WaiveSetupAction>()
      .mockResolvedValue(failure({ kind: "conflict", statusCode: 409, code: "CONFLICT" }));
    const first = setup(conflict);
    await first.user.type(screen.getByLabelText("Motivo"), "Acuerdo comercial");
    await first.user.click(screen.getByRole("button", { name: "Bonificar configuración" }));
    await first.user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Sí, bonificar" }),
    );
    expect((await screen.findByRole("alert")).textContent).toMatch(/ya está pagada o bonificada/);
    first.view.unmount();

    const invalid = vi.fn<WaiveSetupAction>().mockResolvedValue(
      failure({
        kind: "validation",
        statusCode: 422,
        fieldErrors: [{ field: "reason", message: "El motivo contiene caracteres no permitidos" }],
      }),
    );
    const second = setup(invalid);
    await second.user.type(screen.getByLabelText("Motivo"), "Acuerdo comercial");
    await second.user.click(screen.getByRole("button", { name: "Bonificar configuración" }));
    await second.user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Sí, bonificar" }),
    );
    expect(await screen.findByText("El motivo contiene caracteres no permitidos")).toBeTruthy();
    expect(screen.getByLabelText("Motivo").getAttribute("aria-invalid")).toBe("true");
  });
});

describe("Cobros de la inmobiliaria", () => {
  it("lista tipo, estado, monto, variante, vencimiento y pagado", async () => {
    const view = render(
      <TenantCharges
        timeZone={TZ}
        charges={{
          items: [
            charge(),
            charge({
              id: uuid(52),
              status: "paid",
              checkoutUrl: null,
              priceVariant: "list",
              amount: SETUP_LIST_MARK,
              paidAt: "2026-11-19T14:00:00.000Z",
            }),
            charge({
              id: uuid(53),
              kind: "proration",
              priceVariant: null,
              status: "expired",
              checkoutUrl: null,
              amount: 1_000_000,
            }),
            charge({ id: uuid(54), status: "waived", checkoutUrl: null, expiresAt: null }),
          ],
        }}
      />,
    );
    const table = screen.getByRole("table", { name: "Cobros de la inmobiliaria" });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(5);
    expect(rows[1]!.textContent).toContain("Configuración");
    expect(rows[1]!.textContent).toContain("Pendiente");
    expect(rows[1]!.textContent).toContain("$ 90.000");
    expect(rows[1]!.textContent).toContain("En llamada");
    expect(rows[1]!.textContent).toContain("21/11/2026");
    expect(rows[2]!.textContent).toContain("Pagado");
    expect(rows[2]!.textContent).toContain("Lista");
    expect(rows[2]!.textContent).toContain("$ 12.345");
    expect(rows[2]!.textContent).toContain("19/11/2026");
    expect(rows[3]!.textContent).toContain("Prorrateo");
    expect(rows[3]!.textContent).toContain("Vencido");
    expect(rows[4]!.textContent).toContain("Bonificado");
    // No hay links de pago en la lista.
    expect(view.container.querySelector("a")).toBeNull();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("vacio y error", () => {
    const empty = render(<TenantCharges timeZone={TZ} charges={{ items: [] }} />);
    expect(screen.getByText("Todavía no hay cobros para esta inmobiliaria.")).toBeTruthy();
    empty.unmount();
    render(<TenantCharges timeZone={TZ} charges={null} />);
    expect(screen.getByRole("alert").textContent).toBe(
      "No pudimos cargar los cobros de la inmobiliaria.",
    );
  });
});
