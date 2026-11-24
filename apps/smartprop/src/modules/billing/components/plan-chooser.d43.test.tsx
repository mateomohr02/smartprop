// @vitest-environment jsdom
import type { BillingCycle, CheckoutResultDto, PlanSlug } from "@smartprop/shared";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { BASE_D43, FOREIGN_URL, MP_URL, PREMIUM_D43 } from "@/test/billing-d43";
import { SETUP_REQUIRED_TEXT } from "../messages";
import type { CheckoutAction } from "../hooks/use-checkout";
import type { ActionResult } from "../types/action-result";
import { PlanChooser, type PlanChooserProps } from "./plan-chooser";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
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

const ok = (data: CheckoutResultDto): ActionResult<CheckoutResultDto> => ({ ok: true, data });
const subscription = (url = MP_URL): ActionResult<CheckoutResultDto> =>
  ok({ kind: "subscription", provider: "mercadopago", checkoutUrl: url });
const failure = (
  kind: "conflict" | "validation" | "unavailable",
  code?: string,
): ActionResult<CheckoutResultDto> => ({
  ok: false,
  kind,
  statusCode: kind === "conflict" ? 409 : 422,
  ...(code ? { code } : {}),
  message: "texto de la API que no se muestra",
  fieldErrors: [],
});

function setup(
  action: CheckoutAction,
  props: Partial<PlanChooserProps> = {},
  current?: { slug: PlanSlug; name: string; billingCycle: BillingCycle },
) {
  const redirect = vi.fn();
  const view = render(
    <PlanChooser
      plans={[BASE_D43, PREMIUM_D43]}
      hasSubscription={current !== undefined}
      action={action}
      redirect={redirect}
      timeZone="America/Argentina/Cordoba"
      {...(current ? { current: { ...current, periodEnd: "2026-12-10" } } : {})}
      {...props}
    />,
  );
  return { view, redirect, user: userEvent.setup() };
}

const radio = (name: RegExp | string) => screen.getByRole("radio", { name }) as HTMLInputElement;
const off = (el: HTMLElement) => el.matches(":disabled");
const submit = (name: string) => screen.getByRole("button", { name });

describe("selector de periodo (D43.4)", () => {
  it("ofrece los periodos con precio y muestra el precio de cada plan en el elegido, con el ahorro", async () => {
    const { user, view } = setup(vi.fn<CheckoutAction>());
    const periods = ["Mensual", "Trimestral", "Anual"].map((name) => radio(name));
    expect(periods).toHaveLength(3);
    expect(periods[0]!.checked).toBe(true);
    expect(screen.queryByText(/Ahorrás/)).toBeNull();
    expect(screen.getAllByText("por mes")).toHaveLength(2);

    await user.click(radio("Trimestral"));
    const premium = radio(/Premium/).closest("label")!;
    expect(within(premium).getByText("$ 121.500")).toBeTruthy();
    expect(within(premium).getByText("cada 3 meses")).toBeTruthy();
    expect(within(premium).getByText("Ahorrás 10% frente a pagar mes a mes")).toBeTruthy();

    await user.click(radio("Anual"));
    expect(within(premium).getByText("$ 432.000")).toBeTruthy();
    expect(within(premium).getByText("por año")).toBeTruthy();
    expect(within(premium).getByText("Ahorrás 20% frente a pagar mes a mes")).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("un plan sin precio en ese periodo no se puede elegir y lo explica", async () => {
    const partial = {
      ...BASE_D43,
      prices: BASE_D43.prices!.filter((p) => p.billingCycle !== "quarterly"),
    };
    const { user } = setup(vi.fn<CheckoutAction>(), { plans: [partial, PREMIUM_D43] });
    await user.click(radio("Trimestral"));
    expect(radio(/Base/).disabled).toBe(true);
    expect(screen.getByText("No tiene precio para este período.")).toBeTruthy();
  });

  it("el alta manda planSlug y el billingCycle elegido, y la confirmacion trae el precio del periodo", async () => {
    const action = vi.fn<CheckoutAction>().mockResolvedValue(subscription());
    const { user, redirect } = setup(action);
    await user.click(radio("Trimestral"));
    await user.click(radio(/Premium/));
    await user.click(submit("Contratar con Mercado Pago"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/\$ 121\.500 cada 3 meses/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Ir a Mercado Pago" }));
    await waitFor(() => expect(redirect).toHaveBeenCalledWith(MP_URL));
    expect(action).toHaveBeenCalledWith({ planSlug: "premium", billingCycle: "quarterly" });
  });
});

describe("un cambio por vez (D43.5)", () => {
  const onPremium = { slug: "premium" as const, name: "Premium", billingCycle: "monthly" as const };
  const onBase = { slug: "base" as const, name: "Base", billingCycle: "monthly" as const };

  it("subir de plan y cambiar de periodo a la vez no se ofrece: se explica", async () => {
    const { user } = setup(vi.fn<CheckoutAction>(), {}, onBase);
    expect(radio(/Premium/).disabled).toBe(false);
    await user.click(radio("Trimestral"));
    expect(radio(/Premium/).disabled).toBe(true);
    expect(
      screen.getByText(/Para subir de plan mantené tu período actual \(Mensual\)/),
    ).toBeTruthy();
  });

  it("el plan y periodo actuales no se ofrecen; el mismo plan en otro periodo si (cambio de periodo)", async () => {
    const { user } = setup(vi.fn<CheckoutAction>(), {}, onPremium);
    expect(radio(/Premium/).disabled).toBe(true);
    expect(screen.getByText("Es tu plan y período actuales.")).toBeTruthy();
    await user.click(radio("Anual"));
    expect(radio(/Premium/).disabled).toBe(false);
    // Bajar de plan con otro periodo es un downgrade: rige al fin del periodo pagado.
    expect(radio(/Base/).disabled).toBe(false);
  });

  it("subir de plan: la confirmacion explica el prorrateo y no promete un monto", async () => {
    const action = vi.fn<CheckoutAction>().mockResolvedValue({
      ok: true,
      data: {
        kind: "proration",
        provider: "mercadopago",
        checkoutUrl: MP_URL,
        amount: 1_000_000,
        currency: "ARS",
        chargeId: "00000000-0000-4000-8000-000000000001",
      },
    });
    const { user, redirect } = setup(action, {}, onBase);
    await user.click(radio(/Premium/));
    await user.click(submit("Cambiar de plan"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Vamos a calcular la diferencia/)).toBeTruthy();
    expect(within(dialog).getByText(/válido por 48 horas/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Continuar" }));

    // proration: monto, link de pago de 48 h y sin redireccion automatica.
    const result = await screen.findByRole("region", {
      name: "Pagá la diferencia para subir de plan",
    });
    expect(within(result).getByText(/es \$ 10\.000\. El link de pago vale 48 horas/)).toBeTruthy();
    expect(
      within(result).getByRole("link", { name: "Pagar con Mercado Pago" }).getAttribute("href"),
    ).toBe(MP_URL);
    expect(redirect).not.toHaveBeenCalled();
    expect(action).toHaveBeenCalledWith({ planSlug: "premium", billingCycle: "monthly" });
  });

  it("cambio de periodo: la confirmacion dice desde cuando rige y el resultado muestra la fecha", async () => {
    const action = vi.fn<CheckoutAction>().mockResolvedValue(
      ok({
        kind: "scheduled",
        provider: "mercadopago",
        checkoutUrl: MP_URL,
        effectiveAt: "2026-12-11T03:00:00.000Z",
      }),
    );
    const { user, redirect } = setup(action, {}, onPremium);
    await user.click(radio("Anual"));
    await user.click(radio(/Premium/));
    await user.click(submit("Cambiar de plan"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Cambiar al período Anual")).toBeTruthy();
    expect(
      within(dialog).getByText(
        /Pasás al período Anual \(\$ 432\.000 por año\) cuando termine tu período pagado, el 11\/12\/2026/,
      ),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Ir a Mercado Pago" }));

    const result = await screen.findByRole("region", { name: "Cambio programado" });
    expect(within(result).getByText(/El cambio rige el 11\/12\/2026/)).toBeTruthy();
    expect(
      within(result).getByRole("link", { name: "Autorizar en Mercado Pago" }).getAttribute("href"),
    ).toBe(MP_URL);
    expect(redirect).not.toHaveBeenCalled();
    expect(action).toHaveBeenCalledWith({ planSlug: "premium", billingCycle: "annual" });
  });

  it("downgrade: rige al fin del periodo pagado, con el precio del periodo", async () => {
    const action = vi.fn<CheckoutAction>().mockResolvedValue(
      ok({
        kind: "scheduled",
        provider: "mercadopago",
        checkoutUrl: MP_URL,
        effectiveAt: "2026-12-11T03:00:00.000Z",
      }),
    );
    const { user } = setup(action, {}, onPremium);
    await user.click(radio(/Base/));
    await user.click(submit("Cambiar de plan"));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(
        /Pasás al plan Base \(\$ 25\.000 por mes\) cuando termine tu período pagado, el 11\/12\/2026/,
      ),
    ).toBeTruthy();
  });

  it("applied: el cambio ya rige sin cobro y la pantalla se actualiza", async () => {
    const action = vi.fn<CheckoutAction>().mockResolvedValue(ok({ kind: "applied" }));
    const { user, redirect } = setup(action, {}, onBase);
    await user.click(radio(/Premium/));
    await user.click(submit("Cambiar de plan"));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Continuar" }),
    );
    expect(await screen.findByText(/El cambio ya rige y no tiene un cobro adicional/)).toBeTruthy();
    expect(redirect).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
  });

  it("con un cambio pendiente no se pide otro: explica y deshabilita", async () => {
    const action = vi.fn<CheckoutAction>();
    const { user, view } = setup(action, { locked: "pending" }, onBase);
    expect(
      screen.getByText(
        "Hacés un cambio por vez: para pedir otro, primero cancelá el que está pendiente.",
      ),
    ).toBeTruthy();
    expect(off(radio(/Premium/))).toBe(true);
    expect((submit("Cambiar de plan") as HTMLButtonElement).disabled).toBe(true);
    await user.click(submit("Cambiar de plan"));
    expect(action).not.toHaveBeenCalled();
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

describe("configuracion pendiente (D43.3)", () => {
  it("el alta queda deshabilitada con la explicacion", async () => {
    const action = vi.fn<CheckoutAction>();
    const { user } = setup(action, { locked: "setup" });
    expect(screen.getByText(SETUP_REQUIRED_TEXT)).toBeTruthy();
    expect(off(radio(/Premium/))).toBe(true);
    expect((submit("Contratar con Mercado Pago") as HTMLButtonElement).disabled).toBe(true);
    await user.click(submit("Contratar con Mercado Pago"));
    expect(action).not.toHaveBeenCalled();
  });

  it("el 409 SETUP_REQUIRED de la API muestra el MISMO mensaje", async () => {
    const action = vi.fn<CheckoutAction>().mockResolvedValue(failure("conflict", "SETUP_REQUIRED"));
    const { user, redirect } = setup(action);
    await user.click(radio(/Premium/));
    await user.click(submit("Contratar con Mercado Pago"));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Ir a Mercado Pago" }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(SETUP_REQUIRED_TEXT);
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe("errores de D43 y links ajenos", () => {
  it.each([
    ["conflict", "CONFLICT", "Ya tenés ese plan y período contratados."],
    [
      "conflict",
      "PENDING_CHANGE_EXISTS",
      "Hay un cambio pendiente. Cancelalo antes de pedir otro.",
    ],
    [
      "validation",
      "VALIDATION_ERROR",
      "Ese cambio no se puede pedir así: si subís de plan, mantené tu período; el cambio de período se pide aparte. Un cambio por vez.",
    ],
  ] as const)("%s/%s: texto propio, sin el de la API", async (kind, code, text) => {
    const action = vi.fn<CheckoutAction>().mockResolvedValue(failure(kind, code));
    const { user } = setup(action);
    await user.click(radio(/Base/));
    await user.click(submit("Contratar con Mercado Pago"));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Ir a Mercado Pago" }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(text);
    expect(screen.queryByText(/texto de la API/)).toBeNull();
  });

  it.each([
    ["subscription", { kind: "subscription", provider: "mercadopago", checkoutUrl: FOREIGN_URL }],
    [
      "proration",
      {
        kind: "proration",
        provider: "mercadopago",
        checkoutUrl: FOREIGN_URL,
        amount: 100,
        currency: "ARS",
        chargeId: "00000000-0000-4000-8000-000000000001",
      },
    ],
    [
      "scheduled",
      {
        kind: "scheduled",
        provider: "mercadopago",
        checkoutUrl: FOREIGN_URL,
        effectiveAt: "2026-12-11T03:00:00.000Z",
      },
    ],
  ] as const)(
    "un resultado %s con un host que no es de Mercado Pago NO se usa: ni redireccion ni link",
    async (_name, data) => {
      const action = vi.fn<CheckoutAction>().mockResolvedValue(ok(data as CheckoutResultDto));
      const { user, redirect } = setup(
        action,
        {},
        {
          slug: "base",
          name: "Base",
          billingCycle: "monthly",
        },
      );
      await user.click(radio(/Premium/));
      await user.click(submit("Cambiar de plan"));
      await user.click(
        within(await screen.findByRole("dialog")).getByRole("button", {
          name: /Ir a Mercado Pago|Continuar/,
        }),
      );
      await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
      expect(redirect).not.toHaveBeenCalled();
      expect(document.querySelector(`a[href="${FOREIGN_URL}"]`)).toBeNull();
      expect(document.body.innerHTML).not.toContain(FOREIGN_URL);
    },
  );
});
