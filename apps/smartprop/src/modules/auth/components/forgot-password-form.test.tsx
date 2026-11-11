// @vitest-environment jsdom
import { FORGOT_PASSWORD_MESSAGE } from "@smartprop/shared";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import type { ActionResult } from "../types/action-result";
import { ForgotPasswordForm } from "./forgot-password-form";

type Action = React.ComponentProps<typeof ForgotPasswordForm>["action"];

function setup(result: ActionResult<string>) {
  const action = vi.fn<Action>(async () => result);
  const view = render(<ForgotPasswordForm action={action} />);
  return { action, view, user: userEvent.setup() };
}

describe("ForgotPasswordForm", () => {
  it("es accesible y valida el email", async () => {
    const { action, view, user } = setup({ ok: true, data: FORGOT_PASSWORD_MESSAGE });
    expect(await seriousViolations(view.container)).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Enviar instrucciones" }));
    expect(await screen.findByText("El email no es válido")).toBeTruthy();
    expect(action).not.toHaveBeenCalled();
  });

  it("responde siempre con el mismo mensaje generico, sin confirmar si el email existe", async () => {
    const { action, user } = setup({ ok: true, data: FORGOT_PASSWORD_MESSAGE });
    await user.type(screen.getByLabelText("Email"), "Cualquiera@Example.test");
    await user.click(screen.getByRole("button", { name: "Enviar instrucciones" }));

    await waitFor(() => expect(action).toHaveBeenCalledWith({ email: "cualquiera@example.test" }));
    const status = await screen.findByRole("status");
    expect(status.textContent).toBe(FORGOT_PASSWORD_MESSAGE);
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.getByRole("link", { name: "Volver a ingresar" }).getAttribute("href")).toBe(
      "/ingresar",
    );
  });

  it("muestra el error de servicio y deja reintentar", async () => {
    const { user } = setup({
      ok: false,
      kind: "unavailable",
      message: "No pudimos conectarnos con el servidor. Probá de nuevo en unos minutos.",
    });
    await user.type(screen.getByLabelText("Email"), "ana@example.test");
    await user.click(screen.getByRole("button", { name: "Enviar instrucciones" }));
    expect((await screen.findByRole("alert")).textContent).toContain("No pudimos conectarnos");
    expect(
      (screen.getByRole("button", { name: "Enviar instrucciones" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });
});
