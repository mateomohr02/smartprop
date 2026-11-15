// @vitest-environment jsdom
import {
  failOnboardingStep,
  initialOnboardingSteps,
  startOnboardingStep,
  succeedOnboardingStep,
  type OnboardingSteps,
} from "@smartprop/shared";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { checklist, onboardingRun, tenantDetail, uuid } from "@/test/admin";

const actions = vi.hoisted(() => ({
  updateChecklistItemAction: vi.fn(),
  retryOnboardingAction: vi.fn(),
}));
const { loadTenant, loadOnboardingRun, loadChecklist, refresh } = vi.hoisted(() => ({
  loadTenant: vi.fn(),
  loadOnboardingRun: vi.fn(),
  loadChecklist: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/modules/admin/server/loaders", () => ({ loadTenant, loadOnboardingRun, loadChecklist }));
vi.mock("@/modules/admin/actions/tenant.actions", () => actions);

import AdminOnboardingPage from "./page";

afterEach(() => vi.clearAllMocks());

const NOW = new Date("2026-11-13T13:42:00.000Z");

/** Pasos con los primeros `ok` exitosos y, si se pide, el siguiente fallido. */
function stepsUpTo(ok: number, failNext?: { code: string; message: string }): OnboardingSteps {
  let steps: OnboardingSteps = initialOnboardingSteps();
  const order = Object.keys(steps) as (keyof typeof steps)[];
  for (let i = 0; i < ok; i += 1) {
    const started = startOnboardingStep(steps, order[i]!, NOW);
    if (!started.ok) throw new Error("paso");
    const done = succeedOnboardingStep(started.steps, order[i]!, NOW, `res-${i}`);
    if (!done.ok) throw new Error("paso");
    steps = done.steps;
  }
  if (failNext) {
    const started = startOnboardingStep(steps, order[ok]!, NOW);
    if (!started.ok) throw new Error("paso");
    const failed = failOnboardingStep(started.steps, order[ok]!, NOW, failNext);
    if (!failed.ok) throw new Error("paso");
    steps = failed.steps;
  }
  return steps;
}

async function renderPage() {
  return render(await AdminOnboardingPage({ params: Promise.resolve({ id: uuid(1) }) }));
}

function setup(over: { run?: unknown; checklist?: unknown; tenant?: unknown } = {}) {
  loadTenant.mockResolvedValue(
    over.tenant ?? { ok: true, data: tenantDetail({ status: "provisioning" }) },
  );
  loadOnboardingRun.mockResolvedValue(over.run ?? { ok: true, data: null });
  loadChecklist.mockResolvedValue(over.checklist ?? { ok: true, data: checklist() });
}

describe("onboarding · pasos del script", () => {
  it("sin corrida (200 con data null): muestra el comando para empezar, no un error", async () => {
    setup();
    await renderPage();
    expect(screen.getByText("Todavía no se ejecutó el onboarding")).toBeTruthy();
    expect(screen.getByLabelText("Comando").textContent).toBe("pnpm onboard inmo-1");
  });

  it("con un paso fallido: lo marca, muestra el codigo de error y permite dejarlo listo para reintentar", async () => {
    setup({
      run: {
        ok: true,
        data: onboardingRun({
          status: "failed",
          runs: 2,
          steps: stepsUpTo(5, { code: "VERCEL_RATE_LIMITED", message: "Demasiados pedidos" }),
        }),
      },
    });
    actions.retryOnboardingAction.mockResolvedValue({ ok: true, data: onboardingRun() });
    const user = userEvent.setup();
    const view = await renderPage();
    const steps = screen.getByRole("region", { name: "Pasos de onboard" });
    expect(within(steps).getByText("Con un paso fallido · 5/8")).toBeTruthy();
    expect(within(steps).getByText("Se ejecutó 2 veces")).toBeTruthy();
    expect(within(steps).getByText(/VERCEL_RATE_LIMITED · Demasiados pedidos/)).toBeTruthy();
    expect(within(steps).getByText("Falló en: Crear el proyecto de Vercel")).toBeTruthy();
    expect(within(steps).getAllByText("Listo")).toHaveLength(5);
    await user.click(
      within(steps).getByRole("button", { name: "Marcar los pasos fallidos para reintentar" }),
    );
    expect(actions.retryOnboardingAction).toHaveBeenCalledWith(uuid(1));
    expect(await within(steps).findByText(/^Listo: volvé a ejecutar/)).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("terminado: sin comando ni reintento", async () => {
    setup({ run: { ok: true, data: onboardingRun({ status: "succeeded", steps: stepsUpTo(8) }) } });
    await renderPage();
    const steps = screen.getByRole("region", { name: "Pasos de onboard" });
    expect(within(steps).getByText("Terminado · 8/8")).toBeTruthy();
    expect(within(steps).queryByLabelText("Comando")).toBeNull();
  });

  it("falla de la API (no 404): error con reintento; una inmobiliaria inexistente es 404", async () => {
    setup({ run: { ok: false, statusCode: 503 } });
    await renderPage();
    expect(screen.getByRole("alert").textContent).toContain("No pudimos cargar el onboarding");
    setup({ tenant: { ok: false, statusCode: 404 } });
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

describe("onboarding · checklist guiada de DNS, email y Search Console", () => {
  it("agrupa los 14 items por DNS, email, Search Console y revision, con su avance", async () => {
    setup({
      checklist: {
        ok: true,
        data: checklist([
          { item: "dns_access", status: "done", completedAt: "2026-11-13T12:00:00.000Z" },
          {
            item: "search_console_property",
            status: "not_applicable",
            note: "El cliente ya la tenía verificada",
            completedAt: "2026-11-13T12:30:00.000Z",
          },
        ]),
      },
    });
    const view = await renderPage();
    const region = screen.getByRole("region", {
      name: "Checklist guiada de DNS, email y Search Console",
    });
    expect(within(region).getByText("2 de 14 resueltos")).toBeTruthy();
    for (const group of [
      "DNS y dominio",
      "Email desde el dominio de la inmobiliaria",
      "Search Console",
      "Revisión del cliente",
    ]) {
      expect(within(region).getByRole("heading", { name: group })).toBeTruthy();
    }
    expect(within(region).getAllByRole("listitem")).toHaveLength(14);
    expect(within(region).getByText("El cliente ya la tenía verificada")).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("marcar hecho llama a la accion con el item y refresca", async () => {
    setup();
    actions.updateChecklistItemAction.mockResolvedValue({ ok: true, data: checklist() });
    const user = userEvent.setup();
    await renderPage();
    await user.click(
      screen.getByRole("button", { name: /^Marcar hecho: Tenés acceso al DNS del dominio/ }),
    );
    expect(actions.updateChecklistItemAction).toHaveBeenCalledWith(uuid(1), "dns_access", {
      status: "done",
      note: null,
    });
    expect(await screen.findByText("Checklist actualizada.")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("«No aplica» exige una nota de 5 caracteres o mas", async () => {
    setup();
    actions.updateChecklistItemAction.mockResolvedValue({ ok: true, data: checklist() });
    const user = userEvent.setup();
    await renderPage();
    await user.click(
      screen.getByRole("button", { name: /^No aplica: Propiedad de Search Console/ }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Nota"), "no");
    await user.click(within(dialog).getByRole("button", { name: "Marcar «No aplica»" }));
    expect(await within(dialog).findByText(/Explicá por qué el ítem no aplica/)).toBeTruthy();
    expect(actions.updateChecklistItemAction).not.toHaveBeenCalled();
    await user.clear(within(dialog).getByLabelText("Nota"));
    await user.type(within(dialog).getByLabelText("Nota"), "Ya estaba verificada");
    await user.click(within(dialog).getByRole("button", { name: "Marcar «No aplica»" }));
    expect(actions.updateChecklistItemAction).toHaveBeenCalledWith(
      uuid(1),
      "search_console_property",
      {
        status: "not_applicable",
        note: "Ya estaba verificada",
      },
    );
  });

  it("deshacer un item resuelto lo vuelve a pendiente, sin nota", async () => {
    setup({
      checklist: {
        ok: true,
        data: checklist([
          { item: "dns_access", status: "done", completedAt: "2026-11-13T12:00:00.000Z" },
        ]),
      },
    });
    actions.updateChecklistItemAction.mockResolvedValue({ ok: true, data: checklist() });
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: /^Deshacer: Tenés acceso al DNS/ }));
    expect(actions.updateChecklistItemAction).toHaveBeenCalledWith(uuid(1), "dns_access", {
      status: "pending",
      note: null,
    });
  });

  it("error de la API al marcar: mensaje en español", async () => {
    setup();
    actions.updateChecklistItemAction.mockResolvedValue({
      ok: false,
      kind: "rate_limited",
      statusCode: 429,
      message: "Too many",
      fieldErrors: [],
    });
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: /^Marcar hecho: Tenés acceso al DNS/ }));
    expect(await screen.findByText(/demasiadas acciones seguidas/)).toBeTruthy();
  });

  it("una inmobiliaria en alta ofrece ir a la activacion", async () => {
    setup();
    await renderPage();
    expect(screen.getByRole("link", { name: "Ir al cambio de estado" }).getAttribute("href")).toBe(
      `/admin/inmobiliarias/${uuid(1)}`,
    );
  });
});
