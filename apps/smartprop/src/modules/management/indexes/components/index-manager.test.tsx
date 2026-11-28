// @vitest-environment jsdom
import type { AdminIndexValueDto } from "@smartprop/shared";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import type { SaveIndexValueAction } from "../actions/indexes.actions";
import { buildIndexRows } from "../lib/gaps";
import { IndexManager } from "./index-manager";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});
afterEach(() => vi.clearAllMocks());

const TODAY = "2026-11-27";
const ADMIN = "11111111-2222-4333-8444-555555555555";

const ipc = (
  valueDate: string,
  valueE6: number,
  over: Partial<AdminIndexValueDto> = {},
): AdminIndexValueDto => ({
  series: "ipc",
  valueDate,
  valueE6,
  source: "provider",
  updatedAt: "2026-11-20T15:30:00.000Z",
  loadedBy: null,
  ...over,
});

/** Julio (proveedor), agosto falta (vencido), septiembre manual, octubre proveedor, noviembre falta (en plazo). */
const VALUES = [
  ipc("2026-10-01", 7_123_456_789),
  ipc("2026-09-01", 7_000_000_000, { source: "manual", loadedBy: ADMIN }),
  ipc("2026-07-01", 6_900_500_000),
];

function rowsFor(values: AdminIndexValueDto[]) {
  return buildIndexRows({ series: "ipc", values, from: "2026-07-01", today: TODAY }).rows;
}

const failure = (over: Record<string, unknown>) => ({
  ok: false as const,
  kind: "unknown" as const,
  statusCode: 500,
  message: "texto de la API",
  fieldErrors: [],
  ...over,
});

function setup(options: { values?: AdminIndexValueDto[]; save?: SaveIndexValueAction } = {}) {
  const save =
    options.save ??
    vi.fn<SaveIndexValueAction>().mockResolvedValue({
      ok: true,
      data: ipc("2026-10-01", 7_200_000_000, { source: "manual", loadedBy: ADMIN }),
    });
  const view = render(
    <IndexManager
      series="ipc"
      today={TODAY}
      rows={rowsFor(options.values ?? VALUES)}
      saveAction={save}
      timeZone="America/Argentina/Buenos_Aires"
    />,
  );
  return { save, view, user: userEvent.setup() };
}

describe("B5 · tabla de valores", () => {
  it("muestra fecha, valor legible con 6 decimales, origen, quien lo cargo y cuando", async () => {
    const { view } = setup();
    const table = screen.getByRole("table", { name: "Valores del índice IPC" });
    const october = within(table).getByRole("row", { name: /01\/10\/2026/ });
    expect(within(october).getByText("7.123,456789")).toBeTruthy();
    expect(within(october).getByText("Proveedor")).toBeTruthy();
    expect(within(october).getByText("Automático")).toBeTruthy();
    expect(within(october).getByText("20/11/2026 12:30")).toBeTruthy();
    const september = within(table).getByRole("row", { name: /01\/09\/2026/ });
    expect(within(september).getByText("Manual")).toBeTruthy();
    expect(within(september).getByText("Superadmin 11111111")).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("marca los faltantes: vencido (agosto) y esperado en plazo (noviembre), con el plazo de O-35", () => {
    setup();
    const august = screen.getByRole("row", { name: /01\/08\/2026/ });
    expect(within(august).getByText("Falta")).toBeTruthy();
    expect(within(august).getByText(/Venció el 20\/09\/2026/)).toBeTruthy();
    const november = screen.getByRole("row", { name: /01\/11\/2026/ });
    expect(within(november).getByText("Esperado")).toBeTruthy();
    expect(within(november).getByText(/Se espera hasta el 20\/12\/2026/)).toBeTruthy();
  });

  it("sin valores muestra el estado vacio y deja cargar uno", () => {
    setup({ values: [] });
    expect(screen.getByText("Todavía no hay valores en este rango")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cargar valor" })).toBeTruthy();
  });
});

describe("B5 · carga y correccion manual", () => {
  it("corregir un valor del proveedor: confirma avisando que pasa a manual y guarda valueE6 entero", async () => {
    const { user, save } = setup();
    await user.click(screen.getByRole("button", { name: "Corregir IPC del 01/10/2026" }));
    const dialog = screen.getByRole("dialog", { name: "Corregir un valor de IPC" });
    // La fecha no se cambia y el valor viene precargado.
    expect(within(dialog).getByText("01/10/2026")).toBeTruthy();
    const input = within(dialog).getByLabelText("Valor (nivel del índice)");
    expect((input as HTMLInputElement).value).toBe("7123,456789");

    await user.clear(input);
    await user.type(input, "7200.5");
    await user.click(within(dialog).getByRole("button", { name: "Revisar" }));

    expect(save).not.toHaveBeenCalled();
    expect(within(dialog).getByText("7.200,500000")).toBeTruthy();
    expect(
      within(dialog).getByText(
        /Hoy este valor es del proveedor \(7\.123,456789\)\. Al guardarlo pasa a ser manual/,
      ),
    ).toBeTruthy();

    await user.click(within(dialog).getByRole("button", { name: "Confirmar y guardar" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith("ipc", "2026-10-01", { valueE6: 7_200_500_000 });
    expect(await screen.findByText(/Guardamos IPC del 01\/10\/2026/)).toBeTruthy();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: /Corregir/ })).toBeNull();
  });

  it("corregir un valor manual avisa que lo reemplaza", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Corregir IPC del 01/09/2026" }));
    await user.click(screen.getByRole("button", { name: "Revisar" }));
    expect(screen.getByText(/Reemplaza el valor manual actual \(7\.000,000000\)/)).toBeTruthy();
    expect(screen.getByText(/Es el mismo valor que ya está guardado/)).toBeTruthy();
  });

  it("completar un faltante de un solo mes: fecha fija, valor nuevo, se crea como manual", async () => {
    const { user, save } = setup();
    await user.click(screen.getByRole("button", { name: /Cargar IPC: 01\/08\/2026/ }));
    const dialog = screen.getByRole("dialog", { name: "Cargar un valor de IPC" });
    await user.type(within(dialog).getByLabelText("Valor (nivel del índice)"), "6950,25");
    await user.click(within(dialog).getByRole("button", { name: "Revisar" }));
    expect(within(dialog).getByText(/Todavía no hay un valor para esta fecha/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Confirmar y guardar" }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith("ipc", "2026-08-01", { valueE6: 6_950_250_000 }),
    );
  });

  it("alta libre: elige el mes y detecta que ya hay un valor del proveedor", async () => {
    const { user, save } = setup();
    await user.click(screen.getByRole("button", { name: "Cargar valor" }));
    const dialog = screen.getByRole("dialog", { name: "Cargar un valor de IPC" });
    await user.type(within(dialog).getByLabelText("Mes (AAAA-MM)"), "2026-10");
    await user.type(within(dialog).getByLabelText("Valor (nivel del índice)"), "7.150,1");
    await user.click(within(dialog).getByRole("button", { name: "Revisar" }));
    expect(within(dialog).getByText("01/10/2026")).toBeTruthy();
    expect(within(dialog).getByText(/Hoy este valor es del proveedor/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Confirmar y guardar" }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith("ipc", "2026-10-01", { valueE6: 7_150_100_000 }),
    );
  });

  it.each([
    ["", "Ingresá el valor del índice."],
    ["abc", /no es un número/],
    ["-5", "El valor no puede ser negativo."],
    ["0", "El valor tiene que ser mayor a cero."],
    ["8,1234567", "El valor admite hasta 6 decimales."],
  ])("valor %j: muestra el error y no pasa a la confirmacion", async (text, message) => {
    const { user, save } = setup();
    await user.click(screen.getByRole("button", { name: /Cargar IPC: 01\/08\/2026/ }));
    const dialog = screen.getByRole("dialog");
    const input = within(dialog).getByLabelText("Valor (nivel del índice)");
    if (text) await user.type(input, text);
    await user.click(within(dialog).getByRole("button", { name: "Revisar" }));
    expect(within(dialog).getByText(message)).toBeTruthy();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(within(dialog).queryByRole("button", { name: "Confirmar y guardar" })).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it("rechaza una fecha futura o vacia antes de llamar a la API", async () => {
    const { user, save } = setup();
    await user.click(screen.getByRole("button", { name: "Cargar valor" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Valor (nivel del índice)"), "8,5");
    await user.click(within(dialog).getByRole("button", { name: "Revisar" }));
    expect(within(dialog).getByText("Elegí la fecha del valor.")).toBeTruthy();
    await user.type(within(dialog).getByLabelText("Mes (AAAA-MM)"), "2027-02");
    await user.click(within(dialog).getByRole("button", { name: "Revisar" }));
    expect(within(dialog).getByText("La fecha del valor no puede ser futura")).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });

  it("INDEX_VALUE_INVALID de la API vuelve al formulario con el error del campo en español", async () => {
    const save = vi.fn<SaveIndexValueAction>().mockResolvedValue(
      failure({
        kind: "validation",
        statusCode: 422,
        code: "INDEX_VALUE_INVALID",
        message: "El valor del índice es demasiado alto",
        fieldErrors: [{ field: "valueE6", message: "El valor del índice es demasiado alto" }],
      }),
    );
    const { user } = setup({ save });
    await user.click(screen.getByRole("button", { name: /Cargar IPC: 01\/08\/2026/ }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Valor (nivel del índice)"), "8,5");
    await user.click(within(dialog).getByRole("button", { name: "Revisar" }));
    await user.click(within(dialog).getByRole("button", { name: "Confirmar y guardar" }));
    expect(await within(dialog).findByText("El valor del índice es demasiado alto")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Revisar" })).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it.each([
    ["forbidden", 403, "No tenés permiso para esta acción."],
    [
      "rate_limited",
      429,
      "Hiciste demasiadas acciones seguidas. Esperá un momento y probá de nuevo.",
    ],
    ["unavailable", 503, "No pudimos conectarnos con el servidor. Probá de nuevo en un momento."],
  ] as const)("fallo %s: avisa en la confirmacion y no cierra", async (kind, statusCode, text) => {
    const save = vi.fn<SaveIndexValueAction>().mockResolvedValue(failure({ kind, statusCode }));
    const { user } = setup({ save });
    await user.click(screen.getByRole("button", { name: /Cargar IPC: 01\/08\/2026/ }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Valor (nivel del índice)"), "8,5");
    await user.click(within(dialog).getByRole("button", { name: "Revisar" }));
    await user.click(within(dialog).getByRole("button", { name: "Confirmar y guardar" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(text);
    expect(within(dialog).getByRole("button", { name: "Confirmar y guardar" })).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("Volver desde la confirmacion conserva lo escrito y Cancelar no guarda", async () => {
    const { user, save } = setup();
    await user.click(screen.getByRole("button", { name: /Cargar IPC: 01\/08\/2026/ }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Valor (nivel del índice)"), "8,5");
    await user.click(within(dialog).getByRole("button", { name: "Revisar" }));
    await user.click(within(dialog).getByRole("button", { name: "Volver" }));
    expect(
      (within(dialog).getByLabelText("Valor (nivel del índice)") as HTMLInputElement).value,
    ).toBe("8,5");
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(save).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
