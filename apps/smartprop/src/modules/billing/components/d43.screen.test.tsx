// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { CATALOG, payments, subscription, uuid } from "@/test/billing";
import {
  CATALOG_D43,
  FOREIGN_URL,
  MP_URL,
  SETUP_CALL_MARK,
  SETUP_LIST_MARK,
  charge,
} from "@/test/billing-d43";
import { SETUP_REQUIRED_TEXT } from "../messages";
import { PendingChanges, type CancelPendingAction } from "./pending-changes";
import { SetupStatus } from "./setup-status";
import { SubscriptionScreen, type SubscriptionScreenProps } from "./subscription-screen";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
  usePathname: () => "/panel/suscripcion",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../actions/checkout.action", () => ({ checkoutAction: vi.fn() }));
vi.mock("../actions/pending-change.action", () => ({ cancelPendingChangeAction: vi.fn() }));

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
const NOW_ISO = "2026-11-19T15:00:00.000Z";
const ok = <T,>(data: T) => ({ ok: true as const, data });
const fail = (reason: "empty" | "forbidden" | "error") => ({
  ok: false as const,
  reason,
  statusCode: reason === "empty" ? 404 : reason === "forbidden" ? 403 : 503,
});

// Una configuracion cuyo link ya vencio pero sigue pendiente: el pago esta en proceso (Rapipago, Pago Facil).
const AWAITING = charge({
  expiresAt: "2026-11-19T10:00:00.000Z",
  checkoutUrl: null,
  paymentInProgress: true,
});
// Link vencido sin pago en curso (o API anterior que no manda la marca).
const LINK_EXPIRED = charge({ expiresAt: "2026-11-19T10:00:00.000Z", checkoutUrl: null });
const PRORATION = charge({
  id: uuid(51),
  kind: "proration",
  planSlug: "premium",
  priceVariant: null,
  amount: 1_000_000,
  expiresAt: "2026-11-21T15:00:00.000Z",
});

describe("SetupStatus", () => {
  const view = (setup: Parameters<typeof SetupStatus>[0]["setup"]) =>
    render(<SetupStatus setup={setup} timeZone={TZ} nowIso={NOW_ISO} />);

  it("pendiente: monto del cobro, vencimiento y 'Pagar configuracion' (misma pestana)", async () => {
    const { container } = view({ status: "pending", charge: charge() });
    const section = screen.getByRole("region", { name: "Configuración inicial" });
    expect(within(section).getByText("Pendiente de pago")).toBeTruthy();
    expect(within(section).getByText("$ 90.000")).toBeTruthy();
    expect(within(section).getByText("21/11/2026 12:00")).toBeTruthy();
    const pay = within(section).getByRole("link", { name: "Pagar configuración" });
    expect(pay.getAttribute("href")).toBe(MP_URL);
    expect(pay.getAttribute("target")).toBeNull();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("no revela la variante ni compara con otro precio", () => {
    view({ status: "pending", charge: charge({ priceVariant: "call" }) });
    expect(document.body.textContent).not.toMatch(/llamada|lista|descuento|ahorr/i);
  });

  it("en acreditacion: link vencido pero el cobro sigue pendiente; no hay boton de pago", () => {
    view({ status: "pending", charge: AWAITING });
    expect(screen.getByText("En acreditación")).toBeTruthy();
    expect(screen.getByText(/No pagues de nuevo/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Pagar configuración" })).toBeNull();
  });

  it("sin la marca paymentInProgress y con el link vencido: 'Link vencido', nunca 'en acreditacion'", () => {
    view({ status: "pending", charge: LINK_EXPIRED });
    expect(screen.getByText("Link vencido")).toBeTruthy();
    expect(screen.queryByText("En acreditación")).toBeNull();
    expect(screen.getByText(/El link de pago venció/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Pagar configuración" })).toBeNull();
  });

  it("con pago en curso pero cobro ya cerrado no muestra 'en acreditacion'", () => {
    view({
      status: "paid",
      charge: charge({ status: "paid", checkoutUrl: null, paymentInProgress: true }),
    });
    expect(screen.queryByText("En acreditación")).toBeNull();
  });

  it("nunca muestra el link de un cobro vencido, cancelado o cerrado", () => {
    for (const status of ["expired", "canceled", "paid", "waived"] as const) {
      const rendered = view({
        status: status === "paid" ? "paid" : status === "waived" ? "waived" : "pending",
        charge: charge({ status, checkoutUrl: MP_URL }),
      });
      expect(document.querySelector(`a[href="${MP_URL}"]`)).toBeNull();
      rendered.unmount();
    }
  });

  it("un host que no es de Mercado Pago no se renderiza", () => {
    view({ status: "pending", charge: charge({ checkoutUrl: FOREIGN_URL }) });
    expect(document.body.innerHTML).not.toContain(FOREIGN_URL);
    expect(screen.queryByRole("link", { name: "Pagar configuración" })).toBeNull();
    expect(screen.getByText(/Todavía no tenés el link de pago/)).toBeTruthy();
  });

  it("pagada con fecha en la zona de la inmobiliaria, bonificada y requerida", () => {
    const paid = view({
      status: "paid",
      charge: charge({ status: "paid", checkoutUrl: null, paidAt: "2026-11-19T02:30:00.000Z" }),
    });
    expect(screen.getByText("Pagada")).toBeTruthy();
    expect(screen.getByText("Pagaste la configuración el 18/11/2026.")).toBeTruthy();
    paid.unmount();
    const waived = view({ status: "waived" });
    expect(screen.getByText("Bonificada")).toBeTruthy();
    expect(screen.getByText(/no tenés que pagarla/)).toBeTruthy();
    waived.unmount();
    view({ status: "required" });
    expect(screen.getByText(/Todavía no tenés el link de pago de la configuración/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Escribinos" })).toBeTruthy();
  });
});

describe("PendingChanges", () => {
  function setup(
    props: Partial<Parameters<typeof PendingChanges>[0]> = {},
    action?: CancelPendingAction,
  ) {
    const cancel =
      action ?? vi.fn<CancelPendingAction>().mockResolvedValue(ok({ canceled: "proration" }));
    const rendered = render(
      <PendingChanges
        charges={[PRORATION]}
        hasScheduledChange={false}
        timeZone={TZ}
        nowIso={NOW_ISO}
        action={cancel}
        {...props}
      />,
    );
    return { cancel, rendered, user: userEvent.setup() };
  }

  it("sin nada pendiente no muestra la seccion", () => {
    setup({ charges: [], hasScheduledChange: false });
    expect(screen.queryByRole("region", { name: "Cambios pendientes" })).toBeNull();
  });

  it("prorrateo pendiente: monto, vencimiento, link de pago y 'un cambio por vez'", async () => {
    const { rendered } = setup();
    const section = screen.getByRole("region", { name: "Cambios pendientes" });
    expect(within(section).getByText("Diferencia para subir al plan Premium")).toBeTruthy();
    expect(within(section).getByText("$ 10.000")).toBeTruthy();
    expect(within(section).getByText("21/11/2026 12:00")).toBeTruthy();
    expect(within(section).getByText(/Hacés un cambio por vez/)).toBeTruthy();
    expect(
      within(section).getByRole("link", { name: "Pagar diferencia" }).getAttribute("href"),
    ).toBe(MP_URL);
    expect(await seriousViolations(rendered.container)).toEqual([]);
  });

  it("pago offline (Rapipago/Pago Facil): 'En acreditacion' y sin link", () => {
    setup({
      charges: [
        {
          ...PRORATION,
          expiresAt: "2026-11-19T10:00:00.000Z",
          checkoutUrl: null,
          paymentInProgress: true,
        },
      ],
    });
    expect(screen.getByText("En acreditación")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Pagar diferencia" })).toBeNull();
  });

  it("prorrateo con el link vencido y sin pago en curso: 'Link vencido', no 'en acreditacion'", () => {
    setup({
      charges: [{ ...PRORATION, expiresAt: "2026-11-19T10:00:00.000Z", checkoutUrl: null }],
    });
    expect(screen.getByText("Link vencido")).toBeTruthy();
    expect(screen.queryByText("En acreditación")).toBeNull();
    expect(screen.queryByRole("link", { name: "Pagar diferencia" })).toBeNull();
  });

  it("no muestra el link de un prorrateo vencido, cancelado, pagado ni de otro host", () => {
    for (const patch of [
      { status: "expired" as const },
      { status: "canceled" as const },
      { status: "paid" as const },
    ]) {
      const { rendered } = setup({
        charges: [{ ...PRORATION, ...patch }],
        hasScheduledChange: true,
      });
      expect(document.querySelector(`a[href="${MP_URL}"]`)).toBeNull();
      rendered.unmount();
    }
    setup({ charges: [{ ...PRORATION, checkoutUrl: FOREIGN_URL }] });
    expect(document.body.innerHTML).not.toContain(FOREIGN_URL);
  });

  it("solo un cambio programado: explica y permite cancelarlo", () => {
    setup({ charges: [], hasScheduledChange: true });
    expect(
      screen.getByText("Tenés un cambio programado. Para pedir otro, primero cancelalo."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancelar cambio pendiente" })).toBeTruthy();
  });

  it("cancelar pide confirmacion; confirmar llama a DELETE y actualiza", async () => {
    const { cancel, user } = setup();
    await user.click(screen.getByRole("button", { name: "Cancelar cambio pendiente" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Cancelar el cambio pendiente")).toBeTruthy();
    expect(cancel).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Sí, cancelar el cambio" }));
    await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Cambio cancelado.")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("volver en la confirmacion no cancela nada", async () => {
    const { cancel, user } = setup();
    await user.click(screen.getByRole("button", { name: "Cancelar cambio pendiente" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Volver" }),
    );
    expect(cancel).not.toHaveBeenCalled();
  });

  it("404 (ya no hay nada pendiente) se toma como un estado y se actualiza", async () => {
    const cancel = vi.fn<CancelPendingAction>().mockResolvedValue({
      ok: false,
      kind: "not_found",
      statusCode: 404,
      message: "x",
      fieldErrors: [],
    });
    const { user } = setup({}, cancel);
    await user.click(screen.getByRole("button", { name: "Cancelar cambio pendiente" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Sí, cancelar el cambio",
      }),
    );
    expect(await screen.findByText(/Ya no hay ningún cambio pendiente/)).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it.each([
    ["forbidden", "Solo el dueño y los administradores pueden cancelar un cambio pendiente."],
    [
      "unavailable",
      "No pudimos cancelar el cambio en este momento. Probá de nuevo en unos minutos.",
    ],
    ["unknown", "No pudimos cancelar el cambio. Probá de nuevo."],
  ] as const)("error %s: mensaje en español con role alert", async (kind, text) => {
    const cancel = vi.fn<CancelPendingAction>().mockResolvedValue({
      ok: false,
      kind,
      statusCode: 500,
      message: "texto de la API",
      fieldErrors: [],
    });
    const { user } = setup({}, cancel);
    await user.click(screen.getByRole("button", { name: "Cancelar cambio pendiente" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Sí, cancelar el cambio",
      }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(text);
    expect(refresh).not.toHaveBeenCalled();
  });
});

function screenWith(overrides: Partial<SubscriptionScreenProps> = {}) {
  const props: SubscriptionScreenProps = {
    role: "owner",
    profileStatus: "provisioning",
    subscription: fail("empty"),
    payments: fail("empty"),
    plans: ok(CATALOG_D43),
    charges: ok({ items: [] }),
    timeZone: TZ,
    nowIso: NOW_ISO,
    ...overrides,
  };
  return render(<SubscriptionScreen {...props} />);
}

describe("P8 · alta con la configuracion (D43.3)", () => {
  it("sin cobros: configuracion requerida y el alta deshabilitada con la explicacion", async () => {
    const view = screenWith();
    expect(screen.getByText(/Todavía no tenés el link de pago de la configuración/)).toBeTruthy();
    expect(screen.getByText(SETUP_REQUIRED_TEXT)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Contratar con Mercado Pago" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("link vencido sin pago en curso: lo dice y el alta sigue deshabilitada", () => {
    screenWith({ charges: ok({ items: [LINK_EXPIRED] }) });
    expect(screen.getByText("Link vencido")).toBeTruthy();
    expect(screen.queryByText("En acreditación")).toBeNull();
    expect(
      (screen.getByRole("button", { name: "Contratar con Mercado Pago" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("pendiente con link: boton de pago y alta deshabilitada", () => {
    screenWith({ charges: ok({ items: [charge()] }) });
    expect(screen.getByRole("link", { name: "Pagar configuración" }).getAttribute("href")).toBe(
      MP_URL,
    );
    expect(
      (screen.getByRole("button", { name: "Contratar con Mercado Pago" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("en acreditacion: sin boton de pago y alta deshabilitada", () => {
    screenWith({ charges: ok({ items: [AWAITING] }) });
    expect(screen.getByText("En acreditación")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Pagar configuración" })).toBeNull();
    expect(
      (screen.getByRole("button", { name: "Contratar con Mercado Pago" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it.each([
    ["pagada", charge({ status: "paid", checkoutUrl: null, paidAt: "2026-11-19T14:00:00.000Z" })],
    ["bonificada", charge({ status: "waived", checkoutUrl: null, expiresAt: null })],
  ])("%s: el alta se habilita", (_name, closed) => {
    screenWith({ charges: ok({ items: [closed] }) });
    expect(screen.queryByText(SETUP_REQUIRED_TEXT)).toBeNull();
    expect(
      (screen.getByRole("button", { name: "Contratar con Mercado Pago" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("si los cobros no cargan: lo dice y no deja contratar a ciegas", () => {
    screenWith({ charges: fail("error") });
    expect(screen.getByText(/No pudimos cargar el estado de la configuración/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Contratar con Mercado Pago" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});

describe("P8 · cambios pendientes y programados con suscripcion", () => {
  it("prorrateo pendiente: se muestra, el cambio queda bloqueado y se puede cancelar", () => {
    screenWith({
      subscription: ok(
        subscription("active", "2026-12-10", {
          plan: CATALOG_D43[0]!,
          pendingCharges: [PRORATION],
          setup: {
            status: "paid",
            charge: charge({ status: "paid", checkoutUrl: null, paidAt: NOW_ISO }),
          },
        }),
      ),
    });
    expect(screen.getByRole("region", { name: "Cambios pendientes" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancelar cambio pendiente" })).toBeTruthy();
    expect(
      screen.getByText(/Hacés un cambio por vez/, { selector: "[data-locked-reason]" }),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Cambiar de plan" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("cambio de periodo programado: se ve con su fecha y bloquea otro cambio", () => {
    screenWith({
      subscription: ok(
        subscription("active", "2026-12-10", {
          pendingBillingCycle: "quarterly",
          pendingStartsAt: null,
        }),
      ),
    });
    const plan = screen.getByRole("region", { name: "Tu plan" });
    expect(within(plan).getByText("Pasás al período Trimestral el 11/12/2026.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancelar cambio pendiente" })).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Cambiar de plan" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("plan y periodo programados a la vez", () => {
    screenWith({
      subscription: ok(
        subscription("active", "2026-12-10", {
          pendingPlanSlug: "base",
          pendingBillingCycle: "annual",
          pendingStartsAt: "2026-12-11",
        }),
      ),
    });
    expect(screen.getByText("Pasás al plan Base con período Anual el 11/12/2026.")).toBeTruthy();
  });

  it("al dia con precios por periodo: el plan actual se ofrece (para cambiar de periodo) y el selector aparece", () => {
    screenWith({
      subscription: ok(subscription("active", "2026-12-10", { plan: CATALOG_D43[1]! })),
    });
    expect(screen.getByRole("radio", { name: "Trimestral" })).toBeTruthy();
    const current = screen.getByRole("radio", { name: /Premium/ });
    expect(current.matches(":disabled")).toBe(true);
    expect(screen.getByText("Es tu plan y período actuales.")).toBeTruthy();
  });

  it("vencida: no aplica el bloqueo por cambio pendiente y regulariza con el periodo actual", () => {
    screenWith({
      profileStatus: "past_due",
      subscription: ok(subscription("past_due", "2026-11-10", { pendingCharges: [PRORATION] })),
    });
    expect(screen.getByRole("button", { name: "Pagar con Mercado Pago" })).toBeTruthy();
    expect(screen.queryByText(/Hacés un cambio por vez para/)).toBeNull();
  });
});

describe("D43 · el panel no muestra el arancel 'en llamada'", () => {
  const callText = /7\.777|777\.?700|7777/;
  const listText = /12\.345/;

  it("aunque la API mande setupCallAmount/setupListAmount en los planes, no se renderiza", async () => {
    const empty = screenWith();
    expect(CATALOG_D43[0]!.setupCallAmount).toBe(SETUP_CALL_MARK);
    expect(CATALOG_D43[0]!.setupListAmount).toBe(SETUP_LIST_MARK);
    expect(document.body.textContent).not.toMatch(callText);
    expect(document.body.textContent).not.toMatch(listText);
    expect(await seriousViolations(empty.container)).toEqual([]);
    empty.unmount();

    for (const status of ["active", "past_due"] as const) {
      const withSubscription = screenWith({
        profileStatus: status,
        subscription: ok(subscription(status, "2026-12-10", { plan: CATALOG_D43[1]! })),
        payments: ok(payments([])),
      });
      expect(document.body.textContent).not.toMatch(callText);
      expect(document.body.textContent).not.toMatch(listText);
      withSubscription.unmount();
    }
  });

  it("solo se muestra el monto del cobro generado, sin variante ni comparacion", () => {
    screenWith({ charges: ok({ items: [charge({ amount: 9_000_000, priceVariant: "call" })] }) });
    expect(screen.getByText("$ 90.000")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(callText);
    expect(document.body.textContent).not.toMatch(/llamada|descuento|lista/i);
  });

  it("el codigo del panel no lee setupCallAmount", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return walk(path);
        return /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
      });
    const billing = join(import.meta.dirname, "..");
    const offenders = walk(billing).filter((file) =>
      /setupCallAmount/.test(readFileSync(file, "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});

describe("regresion: los datos de la prueba usan planes sin D43", () => {
  it("CATALOG sin precios por periodo sigue sin selector", () => {
    screenWith({ plans: ok(CATALOG) });
    expect(screen.queryByRole("radio", { name: "Trimestral" })).toBeNull();
  });
});
