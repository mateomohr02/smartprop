// @vitest-environment jsdom
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import type { ActionResult } from "../types/action-result";
import { TwoFactorForm } from "./two-factor-form";

type Action = React.ComponentProps<typeof TwoFactorForm>["action"];

function setup(result: ActionResult = { ok: true, data: null }) {
  const action = vi.fn<Action>(async () => result);
  const view = render(<TwoFactorForm action={action} next="/admin" />);
  return { action, view, user: userEvent.setup() };
}

describe("TwoFactorForm", () => {
  it("campo numerico de 6 digitos con autocompletado de codigo y sin violaciones graves", async () => {
    const { view } = setup();
    const input = screen.getByLabelText("Código de verificación") as HTMLInputElement;
    expect(input.inputMode).toBe("numeric");
    expect(input.autocomplete).toBe("one-time-code");
    expect(input.maxLength).toBe(6);
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("solo deja escribir digitos", async () => {
    const { user } = setup();
    const input = screen.getByLabelText("Código de verificación") as HTMLInputElement;
    await user.type(input, "12ab3-4 56789");
    expect(input.value).toBe("123456");
  });

  it("exige 6 digitos antes de llamar a la accion", async () => {
    const { action, user } = setup();
    await user.type(screen.getByLabelText("Código de verificación"), "123");
    await user.click(screen.getByRole("button", { name: "Verificar" }));
    expect(await screen.findByText("El código debe tener 6 dígitos")).toBeTruthy();
    expect(action).not.toHaveBeenCalled();
  });

  it("envia el codigo y el next", async () => {
    const { action, user } = setup();
    await user.type(screen.getByLabelText("Código de verificación"), "123456");
    await user.click(screen.getByRole("button", { name: "Verificar" }));
    await waitFor(() => expect(action).toHaveBeenCalledWith({ code: "123456" }, "/admin"));
  });

  it("ante un codigo incorrecto muestra el error y limpia el campo para reintentar", async () => {
    const { user } = setup({
      ok: false,
      kind: "invalid",
      message: "El código es incorrecto o venció. Probá de nuevo.",
    });
    const input = screen.getByLabelText("Código de verificación") as HTMLInputElement;
    await user.type(input, "123456");
    await user.click(screen.getByRole("button", { name: "Verificar" }));

    expect((await screen.findByRole("alert")).textContent).toContain("incorrecto o venció");
    await waitFor(() => expect(input.value).toBe(""));
  });

  it("si el desafio vencio ofrece volver al primer paso", async () => {
    const { user } = setup({
      ok: false,
      kind: "expired",
      message: "La verificación venció. Volvé a ingresar con tu email y contraseña.",
    });
    await user.type(screen.getByLabelText("Código de verificación"), "123456");
    await user.click(screen.getByRole("button", { name: "Verificar" }));

    const alert = await screen.findByRole("alert");
    expect(alert.querySelector("a")?.getAttribute("href")).toBe("/ingresar");
  });

  it("con bloqueo temporal deshabilita el envio", async () => {
    const { user } = setup({
      ok: false,
      kind: "locked",
      message: "Demasiados intentos. Probá de nuevo en 5 minutos.",
      retryAfterSeconds: 300,
    });
    await user.type(screen.getByLabelText("Código de verificación"), "123456");
    await user.click(screen.getByRole("button", { name: "Verificar" }));
    await screen.findByRole("alert");
    expect((screen.getByRole("button", { name: "Verificar" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("al cargar con un bloqueo vigente muestra la espera, deshabilita el envio y no habla de 'venció'", () => {
    const action = vi.fn<Action>(async () => ({ ok: true, data: null }));
    render(<TwoFactorForm action={action} next="/admin" initialLockedSeconds={300} />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Demasiados intentos. Probá de nuevo en 5 minutos.");
    expect(alert.textContent).not.toContain("venció");
    expect((screen.getByRole("button", { name: "Verificar" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("al terminar la espera ofrece volver a ingresar la contraseña", () => {
    vi.useFakeTimers();
    try {
      const action = vi.fn<Action>(async () => ({ ok: true, data: null }));
      render(<TwoFactorForm action={action} next="/admin" initialLockedSeconds={2} />);
      act(() => {
        vi.advanceTimersByTime(2500);
      });
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toContain("Ya pasó la espera");
      expect(alert.querySelector("a")?.getAttribute("href")).toBe("/ingresar");
    } finally {
      vi.useRealTimers();
    }
  });

  it("el bloqueo de 1 hora muestra la espera y mantiene el envio deshabilitado", async () => {
    const { user } = setup({
      ok: false,
      kind: "locked",
      message: "Demasiados intentos. Probá de nuevo en 1 hora.",
      retryAfterSeconds: 3600,
    });
    await user.type(screen.getByLabelText("Código de verificación"), "123456");
    await user.click(screen.getByRole("button", { name: "Verificar" }));
    expect((await screen.findByRole("alert")).textContent).toContain("1 hora");
    expect((screen.getByRole("button", { name: "Verificar" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
