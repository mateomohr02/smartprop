// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { BASE, CATALOG, PREMIUM, payment, payments, subscription, uuid } from "@/test/billing";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/panel/x",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../actions/checkout.action", () => ({ checkoutAction: vi.fn() }));

import { SubscriptionScreen, type SubscriptionScreenProps } from "./subscription-screen";

afterEach(() => vi.clearAllMocks());

const TZ = "America/Argentina/Cordoba";
const NOW_ISO = "2026-11-19T15:00:00.000Z";
const ok = <T,>(data: T) => ({ ok: true as const, data });
const fail = (reason: "empty" | "forbidden" | "error") => ({
  ok: false as const,
  reason,
  statusCode: reason === "empty" ? 404 : reason === "forbidden" ? 403 : 503,
});

function screenWith(overrides: Partial<SubscriptionScreenProps> = {}) {
  const props: SubscriptionScreenProps = {
    role: "owner",
    profileStatus: "active",
    subscription: ok(subscription("active", "2026-12-10")),
    payments: ok(payments([payment()])),
    plans: ok(CATALOG),
    timeZone: TZ,
    nowIso: NOW_ISO,
    ...overrides,
  };
  return render(<SubscriptionScreen {...props} />);
}

describe("P8 · plan al dia", () => {
  it("muestra plan, estado, precio y proximo cobro formateados desde enteros", async () => {
    const view = screenWith();
    expect(screen.getByRole("heading", { name: "Suscripción", level: 1 })).toBeTruthy();
    const plan = screen.getByRole("region", { name: "Tu plan" });
    expect(within(plan).getByText("Premium")).toBeTruthy();
    expect(within(plan).getByText("Al día")).toBeTruthy();
    expect(within(plan).getByText(/^\$ 45\.000,50\s*$/)).toBeTruthy();
    expect(within(plan).getByText("11/12/2026 · $ 45.000,50")).toBeTruthy();
    expect(within(plan).getByText("10/12/2026")).toBeTruthy();
    // Sin avisos de pago y sin pedir datos de tarjeta.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByLabelText(/tarjeta|CVV|vencimiento/i)).toBeNull();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("'Disponible en otro plan' lista lo que el plan actual no incluye (Pro y Full, Próximamente)", () => {
    screenWith({ subscription: ok(subscription("active", "2026-12-10", { plan: BASE })) });
    const locked = document.querySelector("[data-locked='true']") as HTMLElement;
    expect(within(locked).getByText("Disponible en otro plan")).toBeTruthy();
    expect(within(locked).getByText("Segundo idioma del sitio")).toBeTruthy();
    expect(within(locked).getByText("Inteligencia artificial")).toBeTruthy();
  });

  it("Pro y Full se muestran como Próximamente y no se pueden elegir", () => {
    screenWith();
    const soon = screen.getByRole("region", { name: "Planes" });
    expect(within(soon).getAllByText("Próximamente")).toHaveLength(2);
    expect(within(soon).queryByRole("radio")).toBeNull();
  });

  it("cambio de plan: solo se ofrecen los vendibles que no son el actual", () => {
    screenWith();
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(1);
    expect((radios[0] as HTMLInputElement).value).toBe(BASE.slug);
    expect(screen.getByRole("button", { name: "Cambiar de plan" })).toBeTruthy();
    // Al dia: no hay boton de "pagar ahora".
    expect(screen.queryByRole("button", { name: "Pagar con Mercado Pago" })).toBeNull();
  });
});

describe("P8 · historial de pagos", () => {
  it("lista los pagos con su estado en español y la fecha en la zona de la inmobiliaria", () => {
    screenWith({
      payments: ok(
        payments([
          payment(),
          payment({
            id: uuid(2),
            status: "rejected",
            reference: "mp-pay-0002",
            paidAt: null,
            createdAt: "2026-11-11T02:30:00.000Z",
          }),
        ]),
      ),
    });
    const table = screen.getByRole("table", { name: "Pagos de la suscripción" });
    const rows = within(table).getAllByRole("row");
    expect(rows[1]?.textContent).toContain("11/10/2026");
    expect(rows[1]?.textContent).toContain("Aprobado");
    // 02:30 UTC del 11/11 es 10/11 en Cordoba.
    expect(rows[2]?.textContent).toContain("10/11/2026");
    expect(rows[2]?.textContent).toContain("Rechazado");
    expect(rows[2]?.textContent).toContain("mp-pay-0002");
  });

  it("vacio: dice que todavia no hay pagos", () => {
    screenWith({ payments: ok(payments([])) });
    expect(screen.getByText("Todavía no registramos pagos.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("error de la seccion: el resto de la pantalla sigue", () => {
    screenWith({ payments: fail("error") });
    expect(screen.getByText("No pudimos cargar el historial de pagos.")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Tu plan" })).toBeTruthy();
  });

  it("paginacion: anterior y siguiente en la URL", () => {
    screenWith({ payments: ok(payments([payment()], 3, 2)) });
    const nav = screen.getByRole("navigation", { name: "Paginación del historial de pagos" });
    expect(within(nav).getByRole("link", { name: "Anterior" }).getAttribute("href")).toBe(
      "/panel/suscripcion",
    );
    expect(within(nav).getByRole("link", { name: "Siguiente" }).getAttribute("href")).toBe(
      "/panel/suscripcion?pagina=3",
    );
    expect(within(nav).getByText("Página 2 de 3")).toBeTruthy();
  });
});

describe("P8 · pago vencido, bloqueo, suspension y baja (L11)", () => {
  it("past_due (gracia): aviso con la fecha limite, 'Pagar con Mercado Pago' y el panel sigue completo", () => {
    screenWith({
      profileStatus: "past_due",
      subscription: ok(subscription("past_due")),
    });
    expect(
      screen.getByText(
        "No pudimos cobrar tu suscripción. Regularizá antes del 18/11 para evitar el bloqueo del panel.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pagar con Mercado Pago" })).toBeTruthy();
    expect(screen.getByText("Vencido hace 8 días")).toBeTruthy();
  });

  it("blocked: titulo de pantalla de pago, texto del prototipo, unica accion y sitio online hasta el 26/11", async () => {
    const view = screenWith({
      profileStatus: "blocked",
      subscription: ok(subscription("blocked")),
    });
    expect(
      screen.getByRole("heading", { name: "Tu suscripción está vencida", level: 1 }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /Tu sitio sigue online y las consultas te siguen llegando por email hasta el 26\/11/,
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pagar con Mercado Pago" })).toBeTruthy();
    expect(screen.getByText(/Es la única acción disponible/)).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("site_suspended: avisa de la baja por fecha y mantiene el pago", () => {
    screenWith({
      profileStatus: "site_suspended",
      subscription: ok(subscription("site_suspended")),
    });
    expect(
      screen.getByRole("heading", { name: "Tu sitio está suspendido por falta de pago", level: 1 }),
    ).toBeTruthy();
    expect(screen.getByText(/antes del 11\/12/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pagar con Mercado Pago" })).toBeTruthy();
  });

  it("canceled: sin cambio de plan ni pago; para reactivar se escribe a SmartProp", () => {
    screenWith({
      profileStatus: "canceled",
      subscription: ok(subscription("canceled")),
    });
    expect(
      screen.getByRole("heading", { name: "Tu suscripción fue dada de baja", level: 1 }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pagar con Mercado Pago" })).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getAllByRole("link", { name: "Escribinos" })[0]?.getAttribute("href")).toBe(
      "/contacto",
    );
    expect(screen.getByText(/Tus datos personales se eliminan el 10\/05/)).toBeTruthy();
  });
});

describe("P8 · D24.6 y piloto exento", () => {
  it.each(["past_due", "blocked", "site_suspended"] as const)(
    "%s: se ofrecen TODOS los planes vendibles, el actual incluido",
    (status) => {
      screenWith({ profileStatus: status, subscription: ok(subscription(status)) });
      const radios = screen.getAllByRole("radio") as HTMLInputElement[];
      expect(radios.map((radio) => radio.value).sort()).toEqual(["base", "premium"]);
      expect(screen.getByText("Tu plan actual")).toBeTruthy();
    },
  );

  it("al dia: el plan actual no se ofrece (repetirlo es 409)", () => {
    screenWith();
    expect(screen.queryByText("Tu plan actual")).toBeNull();
    expect((screen.getAllByRole("radio") as HTMLInputElement[]).map((r) => r.value)).toEqual([
      "base",
    ]);
  });

  it("si los planes no cargan y esta vencida, ofrece el actual y los de la suscripcion", () => {
    screenWith({ subscription: ok(subscription("blocked")), plans: fail("error") });
    expect((screen.getAllByRole("radio") as HTMLInputElement[]).map((r) => r.value).sort()).toEqual(
      ["base", "premium"],
    );
  });

  it("piloto exento (suscripcion sin ciclo ni costo): sin proximo cobro ni 'pagado hasta'", () => {
    screenWith({
      subscription: ok(
        subscription("active", null, {
          price: { amount: 0, currency: "ARS" },
          nextCharge: null,
        }),
      ),
    });
    const plan = screen.getByRole("region", { name: "Tu plan" });
    expect(within(plan).getByText("Sin cobro programado")).toBeTruthy();
    expect(within(plan).queryByText("Pagado hasta")).toBeNull();
    expect(within(plan).getByText(/^\$ 0\s*$/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("P8 · cambio programado real (D24)", () => {
  it("muestra 'Tu plan pasa a Base el dd/mm' con lo que informa la API", () => {
    screenWith({
      subscription: ok(
        subscription("active", "2026-12-10", {
          pendingPlanSlug: "base",
          pendingStartsAt: "2026-12-11",
        }),
      ),
    });
    const plan = screen.getByRole("region", { name: "Tu plan" });
    expect(within(plan).getByText("Cambio programado")).toBeTruthy();
    expect(within(plan).getByText("Tu plan pasa a Base el 11/12/2026.")).toBeTruthy();
  });

  it("sin cambio programado (null) o con una API anterior (campos ausentes) no muestra nada", () => {
    for (const overrides of [{}, { pendingPlanSlug: undefined, pendingStartsAt: undefined }]) {
      const view = screenWith({
        subscription: ok(subscription("active", "2026-12-10", overrides)),
      });
      expect(screen.queryByText("Cambio programado")).toBeNull();
      view.unmount();
    }
  });
});

describe("P8 · sin suscripcion confirmada (404)", () => {
  it("estado vacio con el CTA de contratar y los planes vendibles", async () => {
    const view = screenWith({
      profileStatus: "provisioning",
      subscription: fail("empty"),
      payments: fail("empty"),
    });
    expect(screen.getByText("Todavía no tenés una suscripción activa")).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Contratar con Mercado Pago" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Historial de pagos" })).toBeNull();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("sin ningun plan a la venta (seed sin precios cargados): lo dice y no ofrece contratar", () => {
    screenWith({
      subscription: fail("empty"),
      plans: ok(CATALOG.map((plan) => ({ ...plan, isSellable: false }))),
    });
    expect(screen.getByText(/Todavía no hay planes a la venta/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Contratar con Mercado Pago" })).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("si los planes no cargan, lo dice y no ofrece contratar a ciegas", () => {
    screenWith({ subscription: fail("empty"), plans: fail("error") });
    expect(screen.getByText(/No pudimos cargar los planes/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Contratar con Mercado Pago" })).toBeNull();
  });
});

describe("P8 · error y roles (D10)", () => {
  it("error de la API: mensaje claro y reintentar, sin detalles tecnicos", () => {
    screenWith({ subscription: fail("error") });
    expect(screen.getByText("No pudimos cargar tu suscripción")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Reintentar" }).getAttribute("href")).toBe(
      "/panel/suscripcion",
    );
    expect(document.body.textContent).not.toMatch(/503|undefined/);
  });

  it("el agente ve solo el estado: sin montos, pagos, planes ni botones de pago", () => {
    screenWith({ role: "agent", profileStatus: "past_due" });
    expect(screen.getByText(/Solo el dueño y los administradores/)).toBeTruthy();
    expect(screen.getByText("Pago vencido")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText(/\$ /)).toBeNull();
  });

  it("un 403 de la API (rol) cae al mismo estado de solo lectura aunque el panel creyera otra cosa", () => {
    screenWith({ role: "admin", subscription: fail("forbidden") });
    expect(screen.getByText(/Solo el dueño y los administradores/)).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("owner y admin ven la pantalla completa", () => {
    for (const role of ["owner", "admin"] as const) {
      const view = screenWith({ role });
      expect(screen.getByRole("region", { name: "Tu plan" })).toBeTruthy();
      view.unmount();
    }
    expect(PREMIUM.slug).toBe("premium");
  });
});
