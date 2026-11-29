// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { settingsDto } from "../../overview/fixtures";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/" }));

import { SettingsForm } from "./settings-form";

afterEach(() => vi.clearAllMocks());

const ok = (over = {}) => ({ ok: true as const, data: settingsDto(over) });

describe("G15 · configuración", () => {
  it("precarga los valores, muestra el recibo de ejemplo y la última corrida", async () => {
    const { container } = render(
      <SettingsForm settings={settingsDto()} canEdit updateAction={vi.fn()} />,
    );
    expect((screen.getByLabelText("Punto de numeración") as HTMLInputElement).value).toBe("3");
    expect(screen.getByText("Así se va a ver un recibo: R 0003-00000123")).toBeTruthy();
    expect(
      (screen.getByLabelText(/Los agentes pueden registrar cobros/) as HTMLInputElement).checked,
    ).toBe(false);
    expect((screen.getByLabelText("Propietario sin liquidar") as HTMLInputElement).value).toBe(
      "40",
    );
    expect(screen.getByText("13/11/2026")).toBeTruthy();
    expect(screen.getByText("Todavía no corrió")).toBeTruthy();
    // Sin cambios no hay nada que guardar.
    expect(
      (screen.getByRole("button", { name: "Guardar la configuración" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("guarda lo editado con el schema compartido y confirma", async () => {
    const action = vi.fn().mockResolvedValue(ok({ receiptPointOfSale: 5, agentsCanCollect: true }));
    const user = userEvent.setup();
    render(<SettingsForm settings={settingsDto()} canEdit updateAction={action} />);
    const point = screen.getByLabelText("Punto de numeración");
    await user.clear(point);
    await user.type(point, "5");
    await user.click(screen.getByLabelText(/Los agentes pueden registrar cobros/));
    await user.click(screen.getByRole("button", { name: "Guardar la configuración" }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(action).toHaveBeenCalledWith({
      receiptPointOfSale: 5,
      agentsCanCollect: true,
      unsettledOwnerAlertDays: 40,
      contractEndAlertDays: 90,
      adjustmentLeadDays: 30,
      alertDigestEnabled: true,
    });
    expect(await screen.findByText("Guardamos la configuración.")).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("un valor fuera de rango se marca en su campo y no llega a la API", async () => {
    const action = vi.fn();
    const user = userEvent.setup();
    render(<SettingsForm settings={settingsDto()} canEdit updateAction={action} />);
    const days = screen.getByLabelText("Anticipación del ajuste");
    await user.clear(days);
    await user.type(days, "120");
    await user.click(screen.getByRole("button", { name: "Guardar la configuración" }));
    expect(await screen.findByText(/no pueden superar 90/)).toBeTruthy();
    expect(days.getAttribute("aria-invalid")).toBe("true");
    expect(action).not.toHaveBeenCalled();
  });

  it("un campo vacío no se envía", async () => {
    const action = vi.fn();
    const user = userEvent.setup();
    render(<SettingsForm settings={settingsDto()} canEdit updateAction={action} />);
    await user.clear(screen.getByLabelText("Punto de numeración"));
    await user.click(screen.getByRole("button", { name: "Guardar la configuración" }));
    expect(await screen.findByText(/debe ser un número/)).toBeTruthy();
    expect(action).not.toHaveBeenCalled();
  });

  it("un 403 de la API se explica sin perder lo escrito", async () => {
    const action = vi.fn().mockResolvedValue({
      ok: false,
      kind: "forbidden",
      statusCode: 403,
      message: "Prohibido",
      fieldErrors: [],
    });
    const user = userEvent.setup();
    render(<SettingsForm settings={settingsDto()} canEdit updateAction={action} />);
    await user.click(screen.getByLabelText(/Enviar un resumen diario/));
    await user.click(screen.getByRole("button", { name: "Guardar la configuración" }));
    expect(await screen.findByText(/No tenés permiso para hacer esto/)).toBeTruthy();
    expect((screen.getByLabelText(/Enviar un resumen diario/) as HTMLInputElement).checked).toBe(
      false,
    );
  });

  it("para quien no es dueño es de lectura: campos deshabilitados y sin botón de guardar", () => {
    render(<SettingsForm settings={settingsDto()} canEdit={false} updateAction={vi.fn()} />);
    expect(screen.getByText(/Solo el dueño de la inmobiliaria puede cambiar/)).toBeTruthy();
    expect(screen.getByLabelText("Punto de numeración").matches(":disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: "Guardar la configuración" })).toBeNull();
  });
});
