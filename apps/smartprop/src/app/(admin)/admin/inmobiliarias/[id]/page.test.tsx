// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { tenantDetail, uuid } from "@/test/admin";
import { charge } from "@/test/billing-d43";

const actions = vi.hoisted(() => ({
  changeTenantStatusAction: vi.fn(),
  updateTenantFeaturesAction: vi.fn(),
  updateEmailSenderAction: vi.fn(),
  setEmailDomainStatusAction: vi.fn(),
  updateTenantAction: vi.fn(),
  createSetupChargeAction: vi.fn(),
  waiveSetupChargeAction: vi.fn(),
}));
const { loadTenant, loadTenantCharges, loadAdminPlans, loadTenantManagement, refresh } = vi.hoisted(
  () => ({
    loadTenantManagement: vi.fn(),
    loadTenant: vi.fn(),
    loadTenantCharges: vi.fn(),
    loadAdminPlans: vi.fn(),
    refresh: vi.fn(),
  }),
);

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/modules/admin/server/loaders", () => ({
  loadTenant,
  loadTenantCharges,
  loadAdminPlans,
}));
vi.mock("@/modules/management/overview/server/tenant-management", () => ({ loadTenantManagement }));
vi.mock("@/modules/admin/actions/tenant.actions", () => actions);
vi.mock("@/modules/admin/actions/charges.actions", () => actions);

import AdminTenantPage from "./page";

beforeEach(() => {
  loadTenantCharges.mockResolvedValue({ ok: true, data: { items: [] } });
  loadAdminPlans.mockResolvedValue({ ok: true, data: { items: [] } });
  loadTenantManagement.mockResolvedValue({ featureEnabled: true, stats: null });
});
afterEach(() => vi.clearAllMocks());

async function renderPage(id = uuid(1)) {
  return render(await AdminTenantPage({ params: Promise.resolve({ id }) }));
}

const failure = (over: Record<string, unknown>) => ({
  ok: false,
  kind: "unknown",
  statusCode: 500,
  message: "",
  fieldErrors: [],
  ...over,
});

describe("B1 · detalle de una inmobiliaria", () => {
  it("muestra estado, suscripcion, salud, despliegue y sitio; sin ningun dato de personas", async () => {
    loadTenant.mockResolvedValue({ ok: true, data: tenantDetail() });
    const view = await renderPage();
    expect(screen.getByRole("heading", { name: "Inmobiliaria 1", level: 1 })).toBeTruthy();
    expect(screen.getByText("Tanda 0 (piloto) · rama main", { exact: false })).toBeTruthy();
    const subscription = screen.getByRole("region", { name: "Suscripción" });
    expect(within(subscription).getByText("Premium")).toBeTruthy();
    expect(within(subscription).getByText("Mercado Pago")).toBeTruthy();
    expect(subscription.textContent).toMatch(/15\.000,00/);
    expect(screen.getByRole("region", { name: "Salud" }).textContent).toContain(
      "Sin señales de alerta.",
    );
    expect(screen.getByRole("region", { name: "Despliegue" }).textContent).toContain("a1b2c3d");
    expect(screen.getByRole("region", { name: "Sitio" }).textContent).toContain("v7");
    expect(screen.getByRole("link", { name: "Editar sitio" }).getAttribute("href")).toBe(
      `/admin/inmobiliarias/${uuid(1)}/sitio`,
    );
    expect(screen.getByRole("link", { name: "Onboarding y checklist" }).getAttribute("href")).toBe(
      `/admin/inmobiliarias/${uuid(1)}/onboarding`,
    );
    // SEC-15: nada de titular, usuarios, contactos ni leads.
    expect(view.container.textContent).not.toMatch(
      /titular|propietario|dueño|lead|contacto|usuarios/i,
    );
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("B4: monta la tarjeta «Gestión» con los conteos; si la lectura falla, avisa y el detalle sigue", async () => {
    loadTenant.mockResolvedValue({ ok: true, data: tenantDetail() });
    loadTenantManagement.mockResolvedValue(null);
    await renderPage();
    expect(loadTenantManagement).toHaveBeenCalledWith(uuid(1), expect.any(String));
    expect(screen.getByRole("heading", { name: "Gestión inmobiliaria" })).toBeTruthy();
    expect(screen.getByText(/No pudimos leer los conteos de gestión/)).toBeTruthy();
  });

  it("piloto exento: sin suscripcion; con avisos de pago y limitado a mano", async () => {
    loadTenant.mockResolvedValue({
      ok: true,
      data: tenantDetail({
        subscription: null,
        status: "past_due",
        statusReason: "admin_action",
        notices: [
          {
            code: "payment_past_due",
            severity: "warning",
            since: "2026-11-01",
            deadline: "2026-11-20",
          },
        ],
      }),
    });
    await renderPage();
    expect(screen.getByText("Piloto exento: no tiene suscripción ni cobro (D24).")).toBeTruthy();
    expect(screen.getByText("Limitada a mano por el superadmin.")).toBeTruthy();
    expect(screen.getByText(/Pago vencido: el panel se bloquea/)).toBeTruthy();
    expect(screen.getByText(/Fecha límite: 2026-11-20/)).toBeTruthy();
  });

  it("un id inexistente (404) o invalido es 'no encontrado'; un fallo de la API es un error con reintento", async () => {
    loadTenant.mockResolvedValue({ ok: false, statusCode: 404 });
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(renderPage("no-es-uuid")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(loadTenant).toHaveBeenCalledTimes(1);

    loadTenant.mockResolvedValue({ ok: false, statusCode: 503 });
    await renderPage();
    expect(screen.getByRole("alert").textContent).toContain("No pudimos cargar la inmobiliaria");
    expect(screen.getByRole("link", { name: "Reintentar" }).getAttribute("href")).toBe(
      `/admin/inmobiliarias/${uuid(1)}`,
    );
  });
});

describe("B1 · cobro de configuracion", () => {
  it("muestra generar link, bonificar y la lista de cobros; sin planes dice por que no se puede generar", async () => {
    loadTenant.mockResolvedValue({ ok: true, data: tenantDetail() });
    loadTenantCharges.mockResolvedValue({
      ok: true,
      data: {
        items: [charge({ status: "paid", checkoutUrl: null, paidAt: "2026-11-19T14:00:00.000Z" })],
      },
    });
    const view = await renderPage();
    expect(screen.getByRole("region", { name: "Generar link de configuración" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Bonificar configuración" })).toBeTruthy();
    expect(screen.getByRole("table", { name: "Cobros de la inmobiliaria" })).toBeTruthy();
    expect(screen.getByText(/No hay planes a la venta para elegir/)).toBeTruthy();
    expect(loadTenantCharges).toHaveBeenCalledWith(uuid(1), `/admin/inmobiliarias/${uuid(1)}`);
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("los planes salen de GET /admin/plans: solo los vendibles, y el link se genera de punta a punta", async () => {
    const plan = (n: number, slug: string, isSellable: boolean) => ({
      id: uuid(n),
      slug,
      name: slug === "premium" ? "Premium" : slug === "pro" ? "Pro" : "Base",
      isSellable,
      currency: "ARS",
      setupListAmount: 1_234_500,
      setupCallAmount: 777_700,
      prices: [],
    });
    loadTenant.mockResolvedValue({ ok: true, data: tenantDetail() });
    loadAdminPlans.mockResolvedValue({
      ok: true,
      data: { items: [plan(70, "premium", true), plan(71, "pro", false), plan(72, "base", true)] },
    });
    actions.createSetupChargeAction.mockResolvedValue({
      ok: true,
      data: charge({ amount: 777_700 }),
    });
    const user = userEvent.setup();
    await renderPage();
    expect(loadAdminPlans).toHaveBeenCalledWith(`/admin/inmobiliarias/${uuid(1)}`);
    const region = screen.getByRole("region", { name: "Generar link de configuración" });
    const options = within(within(region).getByLabelText("Plan")).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["Elegí un plan", "Premium", "Base"]);
    await user.selectOptions(within(region).getByLabelText("Plan"), uuid(70));
    // Ambos precios se muestran en el backoffice.
    expect(within(region).getByText("$ 12.345")).toBeTruthy();
    await user.click(within(region).getByRole("radio", { name: "En llamada" }));
    expect(within(region).getByText("$ 7.777")).toBeTruthy();
    await user.click(within(region).getByRole("button", { name: "Generar link" }));
    expect(actions.createSetupChargeAction).toHaveBeenCalledWith(uuid(1), {
      planId: uuid(70),
      variant: "call",
    });
    expect(await within(region).findByLabelText("Link de pago")).toBeTruthy();
  });

  it("si GET /admin/plans falla lo dice y no deja generar", async () => {
    loadTenant.mockResolvedValue({ ok: true, data: tenantDetail() });
    loadAdminPlans.mockResolvedValue({ ok: false, statusCode: 503 });
    await renderPage();
    expect(screen.getByText(/No pudimos cargar los planes/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Generar link" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("si los cobros no cargan, la seccion falla sola y el resto sigue", async () => {
    loadTenant.mockResolvedValue({ ok: true, data: tenantDetail() });
    loadTenantCharges.mockResolvedValue({ ok: false, statusCode: 503 });
    await renderPage();
    expect(screen.getByText("No pudimos cargar los cobros de la inmobiliaria.")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Suscripción" })).toBeTruthy();
  });
});

describe("B1 · cambio de estado manual", () => {
  async function fill(user: ReturnType<typeof userEvent.setup>, to: string, note: string) {
    const form = screen.getByRole("form", { name: "Estado de la inmobiliaria" });
    await user.selectOptions(within(form).getByLabelText("Nuevo estado"), to);
    if (note) await user.type(within(form).getByLabelText("Motivo del cambio"), note);
    await user.click(within(form).getByRole("button", { name: "Cambiar estado" }));
  }

  it("ofrece solo los destinos de la matriz del contrato y exige un motivo", async () => {
    loadTenant.mockResolvedValue({ ok: true, data: tenantDetail({ status: "active" }) });
    const user = userEvent.setup();
    await renderPage();
    const select = screen.getByLabelText("Nuevo estado");
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Elegí un estado", "Panel bloqueado", "Sitio suspendido", "Cancelada"]);
    await fill(user, "blocked", "corto");
    expect(await screen.findByText("Explicá el motivo (mínimo 10 caracteres)")).toBeTruthy();
    expect(actions.changeTenantStatusAction).not.toHaveBeenCalled();
  });

  it("pide confirmacion y llama a la accion con el motivo", async () => {
    loadTenant.mockResolvedValue({ ok: true, data: tenantDetail({ status: "active" }) });
    actions.changeTenantStatusAction.mockResolvedValue({
      ok: true,
      data: tenantDetail({ status: "blocked" }),
    });
    const user = userEvent.setup();
    await renderPage();
    await fill(user, "blocked", "Falta de pago confirmada");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("¿Cambiar el estado a «Panel bloqueado»?")).toBeTruthy();
    expect(actions.changeTenantStatusAction).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Sí, cambiar" }));
    expect(actions.changeTenantStatusAction).toHaveBeenCalledWith(uuid(1), {
      to: "blocked",
      reason: "admin_action",
      note: "Falta de pago confirmada",
    });
    expect(await screen.findByText("Estado actualizado.")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("activar una inmobiliaria en alta: la API lista lo que falta (ACTIVATION_BLOCKED)", async () => {
    loadTenant.mockResolvedValue({ ok: true, data: tenantDetail({ status: "provisioning" }) });
    actions.changeTenantStatusAction.mockResolvedValue(
      failure({
        kind: "conflict",
        statusCode: 409,
        code: "ACTIVATION_BLOCKED",
        message: "No se puede activar",
        fieldErrors: [
          {
            field: "status",
            message: "El dominio de email todavía no está verificado",
            code: "email_domain_unverified",
          },
          {
            field: "status",
            message: "El smoke test de onboarding no está en verde",
            code: "smoke_not_passed",
          },
        ],
      }),
    );
    const user = userEvent.setup();
    await renderPage();
    await fill(user, "active", "Todo revisado con el cliente");
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Sí, cambiar" }),
    );
    const alert = await screen.findByText("No se puede activar todavía");
    const box = alert.closest("[role=alert]") as HTMLElement;
    expect(within(box).getByText("El dominio de email todavía no está verificado")).toBeTruthy();
    expect(within(box).getByText("El smoke test de onboarding no está en verde")).toBeTruthy();
  });

  it("un estado final no ofrece cambios manuales", async () => {
    loadTenant.mockResolvedValue({ ok: true, data: tenantDetail({ status: "canceled" }) });
    await renderPage();
    expect(screen.getByText("No hay cambios manuales disponibles desde este estado.")).toBeTruthy();
    expect(screen.queryByLabelText("Nuevo estado")).toBeNull();
  });

  it("si el estado ya cambio (409 INVALID_TRANSITION) lo explica en español", async () => {
    loadTenant.mockResolvedValue({ ok: true, data: tenantDetail({ status: "active" }) });
    actions.changeTenantStatusAction.mockResolvedValue(
      failure({ kind: "conflict", statusCode: 409, code: "INVALID_TRANSITION", message: "x" }),
    );
    const user = userEvent.setup();
    await renderPage();
    await fill(user, "blocked", "Falta de pago confirmada");
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Sí, cambiar" }),
    );
    expect(await screen.findByText(/El estado ya cambió/)).toBeTruthy();
  });
});

describe("B1 · funcionalidades", () => {
  it("las del plan no se editan; se suman complementos y se conserva la lista completa", async () => {
    loadTenant.mockResolvedValue({
      ok: true,
      data: tenantDetail({
        features: {
          fromPlan: ["blog", "i18n"],
          overrides: [
            { featureKey: "ai", enabled: true, source: "custom", config: { tier: "beta" } },
          ],
          effective: ["blog", "i18n", "ai"],
        },
      }),
    });
    actions.updateTenantFeaturesAction.mockResolvedValue({ ok: true, data: {} });
    const user = userEvent.setup();
    await renderPage();
    const region = screen.getByRole("region", { name: "Funcionalidades" });
    expect(within(region).getAllByText("Incluida en el plan")).toHaveLength(2);
    await user.click(within(region).getByRole("checkbox", { name: "Métricas segmentadas" }));
    await user.selectOptions(
      within(region).getByLabelText("Origen: Métricas segmentadas"),
      "custom",
    );
    await user.click(within(region).getByRole("button", { name: "Guardar funcionalidades" }));
    expect(actions.updateTenantFeaturesAction).toHaveBeenCalledWith(uuid(1), {
      features: [
        { featureKey: "metrics.segmented", enabled: true, source: "custom", config: {} },
        { featureKey: "ai", enabled: true, source: "custom", config: { tier: "beta" } },
      ],
    });
    expect(await within(region).findByText("Funcionalidades actualizadas.")).toBeTruthy();
  });

  it("un error de la API (403) se muestra en español", async () => {
    loadTenant.mockResolvedValue({ ok: true, data: tenantDetail() });
    actions.updateTenantFeaturesAction.mockResolvedValue(
      failure({ kind: "forbidden", statusCode: 403, message: "Forbidden" }),
    );
    const user = userEvent.setup();
    await renderPage();
    const region = screen.getByRole("region", { name: "Funcionalidades" });
    await user.click(within(region).getByRole("checkbox", { name: "Gestión inmobiliaria" }));
    await user.click(within(region).getByRole("button", { name: "Guardar funcionalidades" }));
    expect(await within(region).findByText("No tenés permiso para esta acción.")).toBeTruthy();
  });
});

describe("B1 · remitente de email y datos", () => {
  it("el remitente fuera del dominio de la inmobiliaria muestra el error de campo de la API", async () => {
    loadTenant.mockResolvedValue({ ok: true, data: tenantDetail() });
    actions.updateEmailSenderAction.mockResolvedValue(
      failure({
        kind: "validation",
        statusCode: 422,
        message: "Datos inválidos",
        fieldErrors: [
          {
            field: "fromAddress",
            message: "El remitente debe ser una dirección del dominio de la inmobiliaria",
          },
        ],
      }),
    );
    const user = userEvent.setup();
    await renderPage();
    const region = screen.getByRole("region", { name: "Remitente de email" });
    const address = within(region).getByLabelText("Dirección remitente");
    await user.clear(address);
    await user.type(address, "info@otrodominio.com");
    await user.click(within(region).getByRole("button", { name: "Guardar remitente" }));
    expect(await within(region).findByText(/debe ser una dirección del dominio/)).toBeTruthy();
    expect(address.getAttribute("aria-invalid")).toBe("true");
  });

  it("marcar el dominio como verificado pide confirmacion", async () => {
    loadTenant.mockResolvedValue({
      ok: true,
      data: tenantDetail({
        emailSender: {
          fromAddress: "consultas@inmo1.com.ar",
          fromName: "Inmobiliaria 1",
          replyTo: null,
          domainStatus: "unverified",
        },
      }),
    });
    actions.setEmailDomainStatusAction.mockResolvedValue({ ok: true, data: {} });
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: "Marcar como verificado" }));
    const dialog = await screen.findByRole("dialog");
    expect(actions.setEmailDomainStatusAction).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Sí, marcar" }));
    expect(actions.setEmailDomainStatusAction).toHaveBeenCalledWith(uuid(1), {
      status: "verified",
    });
  });

  it("datos: solo viaja lo que cambio y sin cambios no se llama a la API", async () => {
    loadTenant.mockResolvedValue({ ok: true, data: tenantDetail() });
    actions.updateTenantAction.mockResolvedValue({ ok: true, data: tenantDetail() });
    const user = userEvent.setup();
    await renderPage();
    const region = screen.getByRole("region", { name: "Datos de la inmobiliaria" });
    await user.click(within(region).getByRole("button", { name: "Guardar datos" }));
    expect(await within(region).findByText("No hay cambios para guardar.")).toBeTruthy();
    expect(actions.updateTenantAction).not.toHaveBeenCalled();

    const domain = within(region).getByLabelText("Dominio propio");
    await user.clear(domain);
    await user.type(domain, "nuevodominio.com.ar");
    await user.click(within(region).getByRole("button", { name: "Guardar datos" }));
    expect(actions.updateTenantAction).toHaveBeenCalledWith(uuid(1), {
      domain: "nuevodominio.com.ar",
    });
  });

  it("dominio de la plataforma: el error sale del schema compartido, sin llamar a la API", async () => {
    loadTenant.mockResolvedValue({ ok: true, data: tenantDetail() });
    const user = userEvent.setup();
    await renderPage();
    const region = screen.getByRole("region", { name: "Datos de la inmobiliaria" });
    const domain = within(region).getByLabelText("Dominio propio");
    await user.clear(domain);
    await user.type(domain, "mohr.vercel.app");
    await user.click(within(region).getByRole("button", { name: "Guardar datos" }));
    expect(await within(region).findByText(/dominio propio de la inmobiliaria/)).toBeTruthy();
    expect(actions.updateTenantAction).not.toHaveBeenCalled();
  });
});
