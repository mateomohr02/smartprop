// @vitest-environment jsdom
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import type { TurnstileController } from "../lib/turnstile";
import type { CommercialInquiryFormState as State } from "@smartprop/shared";
import { ContactForm } from "./contact-form";

type Action = React.ComponentProps<typeof ContactForm>["action"];

function setup(
  result: State | Promise<State> = { status: "success" },
  options: { token?: () => Promise<string>; siteKey?: string | undefined } = {},
) {
  const action = vi.fn<Action>(async () => result);
  const controller = {
    prepare: vi.fn(async () => undefined),
    getToken: vi.fn(() => (options.token ? options.token() : Promise.resolve("token-ok"))),
    dispose: vi.fn(),
  } satisfies TurnstileController;
  const createController = vi.fn(() => controller);
  const siteKey = "siteKey" in options ? options.siteKey : "1x00000000000000000000BB";
  const view = render(
    <ContactForm action={action} turnstileSiteKey={siteKey} createController={createController} />,
  );
  return { action, controller, createController, view, user: userEvent.setup() };
}

async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Nombre"), "Ana Pérez");
  await user.type(screen.getByLabelText("Email"), "ana@example.com");
  await user.type(
    screen.getByLabelText("Consulta"),
    "Quiero conocer SmartProp para mi inmobiliaria",
  );
  await user.click(screen.getByRole("checkbox"));
}

describe("ContactForm", { timeout: 30_000 }, () => {
  it("estado idle: sin violaciones graves de accesibilidad, con etiquetas y honeypot fuera del orden de tabulacion", async () => {
    const { view } = setup();
    expect(await seriousViolations(view.container)).toEqual([]);
    const honeypot = document.getElementById("inquiry-website");
    expect(honeypot?.getAttribute("tabindex")).toBe("-1");
    expect(honeypot?.closest("[aria-hidden='true']")).not.toBeNull();
  });

  it("valida en español con el schema y no llama a la accion ni a Turnstile", async () => {
    const { action, controller, user } = setup();
    await user.click(screen.getByRole("button", { name: "Enviar consulta" }));
    expect(await screen.findByText("El nombre es obligatorio")).toBeTruthy();
    expect(screen.getByText("Tenés que aceptarlo para poder enviar la consulta")).toBeTruthy();
    expect(screen.getByLabelText("Nombre").getAttribute("aria-invalid")).toBe("true");
    expect(action).not.toHaveBeenCalled();
    expect(controller.getToken).not.toHaveBeenCalled();
  });

  it("Turnstile se prepara recien al tocar el formulario", async () => {
    const { controller, user } = setup();
    expect(controller.prepare).not.toHaveBeenCalled();
    await user.click(screen.getByLabelText("Nombre"));
    expect(controller.prepare).toHaveBeenCalled();
  });

  it("enviando: boton bloqueado y aria-busy; luego exito con foco en el mensaje", async () => {
    let finish: (value: State) => void = () => undefined;
    const pending = new Promise<State>((resolve) => (finish = resolve));
    const { action, user, view } = setup(pending);
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Enviar consulta" }));

    const button = await screen.findByRole("button", { name: "Enviando…" });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(view.container.querySelector("form")?.getAttribute("aria-busy")).toBe("true");
    await waitFor(() => expect(action).toHaveBeenCalled());
    expect(action).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Ana Pérez",
        email: "ana@example.com",
        consent: true,
        website: "",
        consentTextVersion: 1,
        turnstileToken: "token-ok",
      }),
    );

    await act(async () => finish({ status: "success" }));
    expect(await screen.findByText("¡Gracias! Recibimos tu consulta.")).toBeTruthy();
    expect(screen.getByRole("status")).toBeTruthy();
    expect(document.activeElement?.contains(screen.getByRole("status"))).toBe(true);
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("error de la API: avisa con role=alert y ofrece WhatsApp y email", async () => {
    const { user, view } = setup({ status: "error", reason: "unavailable" });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Enviar consulta" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("No pudimos enviar tu consulta");
    expect(screen.getByRole("link", { name: "WhatsApp" }).getAttribute("href")).toMatch(
      /^https:\/\/wa\.me\//,
    );
    expect(screen.getByRole("link", { name: "email" }).getAttribute("href")).toMatch(/^mailto:/);
    // El formulario sigue disponible para reintentar y conserva lo escrito.
    expect((screen.getByLabelText("Nombre") as HTMLInputElement).value).toBe("Ana Pérez");
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("Turnstile falla: mismo error, la accion no se llama", async () => {
    const { action, user } = setup(
      { status: "success" },
      { token: () => Promise.reject(new Error("turnstile")) },
    );
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Enviar consulta" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "No pudimos enviar tu consulta",
    );
    expect(action).not.toHaveBeenCalled();
  });

  it("limitado (429): avisa cuantos minutos esperar y bloquea el boton", async () => {
    const { user } = setup({ status: "rate_limited", retryAfterSeconds: 120 });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Enviar consulta" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("en 2 minutos");
    expect(screen.getByRole("button", { name: "Enviar consulta" }).hasAttribute("disabled")).toBe(
      true,
    );
  });

  it("errores de campo de la API se muestran en el campo", async () => {
    const { user } = setup({
      status: "error",
      reason: "validation",
      fieldErrors: [{ field: "email", message: "El email no es válido" }],
    });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Enviar consulta" }));
    expect(await screen.findByText("El email no es válido")).toBeTruthy();
    expect(screen.getByLabelText("Email").getAttribute("aria-invalid")).toBe("true");
  });

  it("sin clave de Turnstile no se ofrece el formulario, solo las otras vias", async () => {
    const { view } = setup({ status: "success" }, { siteKey: undefined });
    expect(screen.queryByRole("button", { name: "Enviar consulta" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("no está disponible");
    expect(screen.getByRole("link", { name: "WhatsApp" })).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("libera el widget al desmontar", () => {
    const { controller, view } = setup();
    view.unmount();
    expect(controller.dispose).toHaveBeenCalled();
  });
});
