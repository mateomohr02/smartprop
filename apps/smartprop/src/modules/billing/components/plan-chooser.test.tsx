// @vitest-environment jsdom
import type { CheckoutResultDto } from "@smartprop/shared";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { BASE, PREMIUM } from "@/test/billing";
import type { CheckoutAction } from "../hooks/use-checkout";
import type { ActionResult } from "../types/action-result";
import { PayNowButton } from "./pay-now-button";
import { PlanChooser } from "./plan-chooser";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

// jsdom no implementa <dialog>: se simula lo minimo que usa el dialogo de confirmacion.
beforeAll(() => {
  // axe usa `CSS.escape` para los ids referenciados (aria-describedby); jsdom no lo trae.
  const css = (globalThis as { CSS?: { escape?: (value: string) => string } }).CSS ?? {};
  css.escape ??= (value: string) => value; // los ids de la prueba no llevan caracteres especiales
  (globalThis as { CSS?: unknown }).CSS = css;
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});

afterEach(() => vi.clearAllMocks());

const URL_OK = "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=test";
const success = (checkoutUrl = URL_OK): ActionResult<CheckoutResultDto> => ({
  ok: true,
  data: { kind: "subscription", provider: "mercadopago", checkoutUrl },
});
const failure = (
  kind: "conflict" | "validation" | "unavailable" | "forbidden" | "rate_limited",
  code?: string,
): ActionResult<CheckoutResultDto> => ({
  ok: false,
  kind,
  statusCode: 409,
  ...(code ? { code } : {}),
  message: "texto de la API que no se muestra",
  fieldErrors: [],
});

function setup(action: CheckoutAction, hasSubscription = false) {
  const redirect = vi.fn();
  const view = render(
    <PlanChooser
      plans={[BASE, PREMIUM]}
      hasSubscription={hasSubscription}
      action={action}
      redirect={redirect}
    />,
  );
  return { redirect, view, user: userEvent.setup() };
}

describe("PlanChooser · alta y cambio de plan", () => {
  it("sin elegir plan muestra el error del formulario y no llama a la API", async () => {
    const action = vi.fn<CheckoutAction>();
    const { user } = setup(action);
    await user.click(screen.getByRole("button", { name: "Contratar con Mercado Pago" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Elegí un plan para continuar.");
    expect(action).not.toHaveBeenCalled();
  });

  it("elegir plan pide confirmacion con el precio; confirmar manda SOLO el planSlug y redirige al initPoint https", async () => {
    const action = vi.fn<CheckoutAction>().mockResolvedValue(success());
    const { user, redirect } = setup(action);
    await user.click(screen.getByRole("radio", { name: /Premium/ }));
    await user.click(screen.getByRole("button", { name: "Contratar con Mercado Pago" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Contratar el plan Premium")).toBeTruthy();
    expect(within(dialog).getByText(/\$ 45\.000,50 por mes/)).toBeTruthy();
    expect(action).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Ir a Mercado Pago" }));
    await waitFor(() => expect(redirect).toHaveBeenCalledWith(URL_OK));
    // El cliente nunca manda precio, tenantId ni nada mas que el plan.
    expect(action).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenCalledWith({ planSlug: "premium" });
    expect(Object.keys(action.mock.calls[0]![0] as object)).toEqual(["planSlug"]);
  });

  it("cambio de plan: el texto aclara que rige al confirmarse el primer pago (D24)", async () => {
    const action = vi.fn<CheckoutAction>().mockResolvedValue(success());
    const { user } = setup(action, true);
    await user.click(screen.getByRole("radio", { name: /Base/ }));
    await user.click(screen.getByRole("button", { name: "Cambiar de plan" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Cambiar al plan Base")).toBeTruthy();
    expect(
      within(dialog).getByText(/rige cuando Mercado Pago confirma el primer pago/),
    ).toBeTruthy();
  });

  it("cancelar en la confirmacion no llama a la API", async () => {
    const action = vi.fn<CheckoutAction>();
    const { user } = setup(action);
    await user.click(screen.getByRole("radio", { name: /Base/ }));
    await user.click(screen.getByRole("button", { name: "Contratar con Mercado Pago" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancelar" }),
    );
    expect(action).not.toHaveBeenCalled();
  });

  it("una direccion que no es https no se sigue (segunda barrera)", async () => {
    const action = vi.fn<CheckoutAction>().mockResolvedValue(success("http://evil.example/pay"));
    const { user, redirect } = setup(action);
    await user.click(screen.getByRole("radio", { name: /Base/ }));
    await user.click(screen.getByRole("button", { name: "Contratar con Mercado Pago" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Ir a Mercado Pago" }),
    );
    await waitFor(() =>
      expect(screen.getByText("No pudimos iniciar el pago. Probá de nuevo.")).toBeTruthy(),
    );
    expect(redirect).not.toHaveBeenCalled();
  });

  it.each([
    ["conflict", undefined, "Ya tenés contratado ese plan."],
    [
      "conflict",
      "INVALID_TRANSITION",
      "Tu inmobiliaria está dada de baja: para reactivarla escribinos.",
    ],
    ["validation", "PLAN_NOT_FOUND", "Ese plan ya no existe. Recargá la página y elegí otro."],
    [
      "validation",
      "PLAN_NOT_SELLABLE",
      "Ese plan todavía no se vende: elegí uno de los disponibles.",
    ],
    ["validation", undefined, "Ese plan no está disponible para contratar en este momento."],
    [
      "unavailable",
      undefined,
      "Mercado Pago no está disponible en este momento. Probá de nuevo en unos minutos.",
    ],
    [
      "forbidden",
      undefined,
      "Solo el dueño y los administradores pueden contratar o cambiar de plan.",
    ],
    ["rate_limited", undefined, "Hiciste muchos intentos. Esperá un rato y probá de nuevo."],
  ] as const)(
    "error %s/%s: mensaje en español, sin el texto de la API, y se puede reintentar",
    async (kind, code, text) => {
      const action = vi.fn<CheckoutAction>().mockResolvedValue(failure(kind, code));
      const { user, redirect } = setup(action);
      await user.click(screen.getByRole("radio", { name: /Base/ }));
      await user.click(screen.getByRole("button", { name: "Contratar con Mercado Pago" }));
      await user.click(
        within(await screen.findByRole("dialog")).getByRole("button", {
          name: "Ir a Mercado Pago",
        }),
      );
      expect((await screen.findByRole("alert")).textContent).toBe(text);
      expect(redirect).not.toHaveBeenCalled();
      expect(screen.queryByText(/texto de la API/)).toBeNull();
      expect(
        (screen.getByRole("button", { name: "Contratar con Mercado Pago" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
    },
  );

  it("con teclado: se elige el plan con flechas y se envia con Enter; axe sin errores graves", async () => {
    const action = vi.fn<CheckoutAction>().mockResolvedValue(success());
    const { user, view } = setup(action);
    expect(await seriousViolations(view.container)).toEqual([]);
    await user.tab();
    await user.keyboard("{ArrowDown}");
    expect((screen.getByRole("radio", { name: /Premium/ }) as HTMLInputElement).checked).toBe(true);
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Contratar con Mercado Pago" }),
    );
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("sin planes para elegir lo dice", () => {
    render(<PlanChooser plans={[]} hasSubscription action={vi.fn<CheckoutAction>()} />);
    expect(screen.getByText("No hay otros planes disponibles por ahora.")).toBeTruthy();
  });
});

describe("PayNowButton · pantalla de pago", () => {
  it("inicia el cobro del plan actual: solo viaja el planSlug", async () => {
    const action = vi.fn<CheckoutAction>().mockResolvedValue(success());
    const redirect = vi.fn();
    const user = userEvent.setup();
    render(<PayNowButton planSlug="premium" action={action} redirect={redirect} />);
    await user.click(screen.getByRole("button", { name: "Pagar con Mercado Pago" }));
    await waitFor(() => expect(redirect).toHaveBeenCalledWith(URL_OK));
    expect(action).toHaveBeenCalledWith({ planSlug: "premium" });
  });

  it("409 (repetir el plan actual con la suscripcion al dia): mensaje claro, sin el texto de la API", async () => {
    const action = vi.fn<CheckoutAction>().mockResolvedValue(failure("conflict"));
    const user = userEvent.setup();
    render(<PayNowButton planSlug="premium" action={action} redirect={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Pagar con Mercado Pago" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Ya tenés contratado ese plan.");
  });
});

describe("PlanChooser · D24.6 y cambio diferido", () => {
  it("vencida: se puede contratar el plan actual y la confirmacion habla de regularizar", async () => {
    const action = vi.fn<CheckoutAction>().mockResolvedValue(success());
    const redirect = vi.fn();
    const user = userEvent.setup();
    render(
      <PlanChooser
        plans={[BASE, PREMIUM]}
        hasSubscription
        overdue
        current={{ slug: "premium", name: "Premium", periodEnd: "2026-11-10" }}
        action={action}
        redirect={redirect}
      />,
    );
    expect(screen.getByText("Tu plan actual")).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: /Premium/ }));
    await user.click(screen.getByRole("button", { name: "Cambiar de plan" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/para regularizar tu suscripción/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Ir a Mercado Pago" }));
    await waitFor(() => expect(redirect).toHaveBeenCalled());
    expect(action).toHaveBeenCalledWith({ planSlug: "premium" });
  });

  it("downgrade con la suscripcion al dia: rige al fin del periodo pagado (el dia siguiente)", async () => {
    const user = userEvent.setup();
    render(
      <PlanChooser
        plans={[BASE]}
        hasSubscription
        current={{ slug: "premium", name: "Premium", periodEnd: "2026-12-10" }}
        action={vi.fn<CheckoutAction>()}
      />,
    );
    await user.click(screen.getByRole("radio", { name: /Base/ }));
    await user.click(screen.getByRole("button", { name: "Cambiar de plan" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(
        /Pasás al plan Base \(\$ 25\.000 por mes\) cuando termine tu período pagado, el 11\/12\/2026: hasta entonces seguís con Premium/,
      ),
    ).toBeTruthy();
  });

  it("upgrade con la suscripcion al dia: sin aviso de diferido", async () => {
    const user = userEvent.setup();
    render(
      <PlanChooser
        plans={[PREMIUM]}
        hasSubscription
        current={{ slug: "base", name: "Base", periodEnd: "2026-12-10" }}
        action={vi.fn<CheckoutAction>()}
      />,
    );
    await user.click(screen.getByRole("radio", { name: /Premium/ }));
    await user.click(screen.getByRole("button", { name: "Cambiar de plan" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText(/cuando termine tu período pagado/)).toBeNull();
    expect(
      within(dialog).getByText(/rige cuando Mercado Pago confirma el primer pago/),
    ).toBeTruthy();
  });
});
