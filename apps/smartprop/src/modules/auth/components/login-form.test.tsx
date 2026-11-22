// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import type { ActionResult } from "../types/action-result";
import { LoginForm } from "./login-form";

type LoginAction = React.ComponentProps<typeof LoginForm>["action"];

function setup(
  result: ActionResult | Promise<ActionResult> = { ok: true, data: null },
  next: string | null = null,
) {
  const action = vi.fn<LoginAction>(async () => result);
  const view = render(<LoginForm action={action} next={next} />);
  return { action, view, user: userEvent.setup() };
}

async function fill(user: ReturnType<typeof userEvent.setup>, email: string, password: string) {
  if (email) await user.type(screen.getByLabelText("Email"), email);
  if (password) await user.type(screen.getByLabelText("Contraseña"), password);
}

describe("LoginForm", () => {
  it("no tiene violaciones graves de accesibilidad y los campos tienen etiqueta", async () => {
    const { view } = setup();
    expect(screen.getByLabelText("Email")).toHaveProperty("autocomplete", "username");
    expect(screen.getByLabelText("Contraseña")).toHaveProperty("autocomplete", "current-password");
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("valida en español con los schemas compartidos y no llama a la accion", async () => {
    const { action, user } = setup();
    await user.click(screen.getByRole("button", { name: "Ingresar" }));

    expect(await screen.findByText("La contraseña es obligatoria")).toBeTruthy();
    expect(screen.getByLabelText("Email").getAttribute("aria-invalid")).toBe("true");
    expect(action).not.toHaveBeenCalled();
  });

  it("rechaza un email mal formado", async () => {
    const { action, user } = setup();
    await fill(user, "no-es-un-email", "algo");
    await user.click(screen.getByRole("button", { name: "Ingresar" }));
    expect(await screen.findByText("El email no es válido")).toBeTruthy();
    expect(action).not.toHaveBeenCalled();
  });

  it("envia el email normalizado, la contraseña tal cual y el next validado", async () => {
    const { action, user } = setup({ ok: true, data: null }, "/panel/leads");
    await fill(user, "  Ana@Example.TEST ", " clave con espacios ");
    await user.click(screen.getByRole("button", { name: "Ingresar" }));

    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(action).toHaveBeenCalledWith(
      { email: "ana@example.test", password: " clave con espacios " },
      "/panel/leads",
    );
  });

  it("muestra el error generico de credenciales como alerta y deja reintentar", async () => {
    const { user } = setup({
      ok: false,
      kind: "invalid",
      message: "Email o contraseña incorrectos.",
    });
    await fill(user, "ana@example.test", "x");
    await user.click(screen.getByRole("button", { name: "Ingresar" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Email o contraseña incorrectos.");
    expect((screen.getByRole("button", { name: "Ingresar" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("con el bloqueo temporal avisa la espera y deshabilita el envio", async () => {
    const { user } = setup({
      ok: false,
      kind: "locked",
      message: "Demasiados intentos. Probá de nuevo en 15 minutos.",
      retryAfterSeconds: 900,
    });
    await fill(user, "ana@example.test", "x");
    await user.click(screen.getByRole("button", { name: "Ingresar" }));

    expect((await screen.findByRole("alert")).textContent).toContain("15 minutos");
    expect((screen.getByRole("button", { name: "Ingresar" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("mientras envia muestra el estado de carga y bloquea un segundo envio", async () => {
    let finish!: (value: ActionResult) => void;
    const pending = new Promise<ActionResult>((resolve) => {
      finish = resolve;
    });
    const { action, user } = setup(pending);
    await fill(user, "ana@example.test", "x");
    await user.click(screen.getByRole("button", { name: "Ingresar" }));

    const busy = await screen.findByRole("button", { name: "Ingresando…" });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    await user.click(busy);
    expect(action).toHaveBeenCalledTimes(1);

    finish({ ok: true, data: null });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Ingresando…" })).toBeNull());
  });

  it("ofrece el enlace de recuperacion", () => {
    setup();
    expect(screen.getByRole("link", { name: "Olvidé mi contraseña" }).getAttribute("href")).toBe(
      "/recuperar",
    );
  });

  it("muestra los avisos de la URL", () => {
    render(<LoginForm action={vi.fn<LoginAction>()} next={null} notice="password-updated" />);
    expect(screen.getByRole("status").textContent).toContain("cambiaste tu contraseña");
  });

  describe("Google (D28)", () => {
    const START = "/smartprop/sesion/google/inicio";

    it("sin googleHref no hay boton ni separador", () => {
      setup();
      expect(screen.queryByRole("link", { name: "Continuar con Google" })).toBeNull();
      expect(screen.queryByRole("separator")).toBeNull();
    });

    it("con googleHref muestra el enlace debajo del formulario, con separador «o» y sin violaciones", async () => {
      const view = render(
        <LoginForm action={vi.fn<LoginAction>()} next={null} googleHref={START} />,
      );
      const link = screen.getByRole("link", { name: "Continuar con Google" });
      expect(link.getAttribute("href")).toBe(START);
      expect(link.querySelector("svg[aria-hidden='true']")).not.toBeNull();
      expect(screen.getByRole("separator").textContent).toBe("o");
      expect(
        screen.getByRole("link", { name: "Política de privacidad" }).getAttribute("href"),
      ).toBe("/privacidad");
      expect(await seriousViolations(view.container)).toEqual([]);
    });

    it("el aviso del rechazo de Google es generico", () => {
      render(<LoginForm action={vi.fn<LoginAction>()} next={null} notice="google" />);
      expect(screen.getByRole("alert").textContent).toContain(
        "No pudimos iniciar sesión con Google",
      );
    });
  });
});
