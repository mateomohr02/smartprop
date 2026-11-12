// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { failureResult } from "../messages";
import type { ActionResult } from "../types/action-result";
import { NewPasswordForm } from "./new-password-form";

type Action = React.ComponentProps<typeof NewPasswordForm>["action"];

// Valores armados en runtime: los literales con forma de token los marca gitleaks.
const token = ["tok", "en", "de", "prueba"].join("-");
const password = "una-clave-larga-1";

function visit(search: string) {
  window.history.replaceState({}, "", `/restablecer${search}`);
}

function setup(mode: "reset" | "invitation", result: ActionResult = { ok: true, data: null }) {
  const action = vi.fn<Action>(async () => result);
  const view = render(<NewPasswordForm mode={mode} action={action} />);
  return { action, view, user: userEvent.setup() };
}

async function submit(
  user: ReturnType<typeof userEvent.setup>,
  pass = password,
  confirm = password,
) {
  await user.type(await screen.findByLabelText("Contraseña nueva"), pass);
  await user.type(screen.getByLabelText("Repetir contraseña"), confirm);
  await user.click(screen.getByRole("button", { name: /Cambiar contraseña|Activar mi cuenta/ }));
}

afterEach(() => visit(""));

describe("NewPasswordForm: manejo del token de la URL", () => {
  it("lee el token y lo saca de la URL, sin renderizarlo ni guardarlo", async () => {
    visit(`?token=${token}&otro=1`);
    const { view } = setup("reset");

    await waitFor(() => expect(window.location.search).toBe("?otro=1"));
    expect(window.location.href).not.toContain(token);
    expect(view.container.innerHTML).not.toContain(token);
    expect(JSON.stringify(Object.entries(window.localStorage))).not.toContain(token);
    expect(JSON.stringify(Object.entries(window.sessionStorage))).not.toContain(token);
  });

  it("sin token explica que el enlace no sirve y ofrece pedir otro", async () => {
    visit("");
    setup("reset");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("El enlace no es válido");
    expect(screen.getByRole("link", { name: "Pedir un enlace nuevo" }).getAttribute("href")).toBe(
      "/recuperar",
    );
    expect(screen.queryByLabelText("Contraseña nueva")).toBeNull();
  });
});

describe("NewPasswordForm: reseteo", () => {
  it("es accesible", async () => {
    visit(`?token=${token}`);
    const { view } = setup("reset");
    await screen.findByLabelText("Contraseña nueva");
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("valida largo minimo y coincidencia con el schema compartido", async () => {
    visit(`?token=${token}`);
    const { action, user } = setup("reset");
    await submit(user, "corta", "corta");
    expect(await screen.findByText("La contraseña debe tener al menos 10 caracteres")).toBeTruthy();

    await user.clear(screen.getByLabelText("Contraseña nueva"));
    await user.clear(screen.getByLabelText("Repetir contraseña"));
    await user.type(screen.getByLabelText("Contraseña nueva"), password);
    await user.type(screen.getByLabelText("Repetir contraseña"), "otra-distinta-123");
    await user.click(screen.getByRole("button", { name: "Cambiar contraseña" }));
    expect(await screen.findByText("Las contraseñas no coinciden")).toBeTruthy();
    expect(action).not.toHaveBeenCalled();
  });

  it("envia token + contraseña (sin la confirmacion) y muestra la confirmacion", async () => {
    visit(`?token=${token}`);
    const { action, user } = setup("reset");
    await submit(user);

    await waitFor(() => expect(action).toHaveBeenCalledWith({ token, password }));
    expect((await screen.findByRole("status")).textContent).toContain("cambiaste tu contraseña");
    expect(screen.getByRole("link", { name: "Ingresar" }).getAttribute("href")).toBe(
      "/ingresar?aviso=password-updated",
    );
  });

  it("un token vencido o usado corta el formulario y ofrece pedir otro enlace", async () => {
    visit(`?token=${token}`);
    const { user } = setup("reset", {
      ok: false,
      kind: "validation",
      message: "El enlace no es válido, venció o ya se usó. Pedí uno nuevo.",
    });
    await submit(user);

    expect((await screen.findByRole("alert")).textContent).toContain("venció o ya se usó");
    expect(screen.getByRole("link", { name: "Pedir un enlace nuevo" })).toBeTruthy();
    expect(screen.queryByLabelText("Contraseña nueva")).toBeNull();
  });
});

describe("NewPasswordForm: invitacion", () => {
  it("activa la cuenta y lleva al login con el aviso correspondiente", async () => {
    visit(`?token=${token}`);
    const { action, user } = setup("invitation");
    await submit(user);

    await waitFor(() => expect(action).toHaveBeenCalledWith({ token, password }));
    expect(await screen.findByText("Tu cuenta quedó activa.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ingresar" }).getAttribute("href")).toBe(
      "/ingresar?aviso=account-created",
    );
  });

  it("409: mensaje claro sin nombrar inmobiliarias, con enlaces y la invitacion sigue usable", async () => {
    visit(`?token=${token}`);
    const { action, view, user } = setup(
      "invitation",
      failureResult("invitation", { kind: "conflict" }),
    );
    await submit(user);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Ya existe una cuenta con ese email en SmartProp");
    expect(alert.textContent).toContain("otro email");
    expect(alert.textContent?.toLowerCase()).not.toMatch(/inmobiliaria [a-z]|tenant|sucursal de/);
    expect(screen.getByRole("link", { name: "Ingresar" }).getAttribute("href")).toBe("/ingresar");
    expect(screen.getByRole("link", { name: "Olvidé mi contraseña" }).getAttribute("href")).toBe(
      "/recuperar",
    );
    // Reintentable: el formulario sigue ahi y el token no se pierde.
    expect(screen.getByLabelText("Contraseña nueva")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Activar mi cuenta" }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    expect(action).toHaveBeenLastCalledWith({ token, password });
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});
