// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { tenantListItem, uuid } from "@/test/admin";

const { loadTenants, createTenantAction, refresh } = vi.hoisted(() => ({
  loadTenants: vi.fn(),
  createTenantAction: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("@/modules/admin/server/loaders", () => ({ loadTenants }));
vi.mock("@/modules/admin/actions/tenant.actions", () => ({ createTenantAction }));

import AdminLoading from "./loading";
import AdminNotFound from "./not-found";
import AdminTenantsPage from "./page";

const page = (items: unknown[], total = items.length) => ({
  ok: true,
  data: { items, page: 1, pageSize: 20, total, totalPages: total === 0 ? 0 : 1 },
});

afterEach(() => vi.clearAllMocks());

async function renderPage(search: Record<string, string> = {}) {
  return render(await AdminTenantsPage({ searchParams: Promise.resolve(search) }));
}

describe("B1 · estados de la pantalla", () => {
  it("con inmobiliarias: tabla, filtros, paginacion y el boton de alta del prototipo", async () => {
    loadTenants.mockResolvedValue(
      page([
        tenantListItem(1),
        tenantListItem(2, { status: "past_due", planSlug: "base", wave: 1 }),
        tenantListItem(3, {
          status: "provisioning",
          planSlug: null,
          emailDomainStatus: "unverified",
          siteVersion: null,
          deployedVersion: null,
          onboarding: {
            status: "running",
            succeeded: 3,
            total: 8,
            nextStep: "invite_owner",
            failedStep: null,
          },
        }),
      ]),
    );
    const view = await renderPage();
    expect(screen.getByRole("heading", { name: "Inmobiliarias", level: 1 })).toBeTruthy();
    expect(screen.getByRole("button", { name: "+ Alta (genera comando onboard)" })).toBeTruthy();
    expect(screen.getByRole("search")).toBeTruthy();
    const table = screen.getByRole("table");
    expect(within(table).getByRole("link", { name: "Inmobiliaria 1" }).getAttribute("href")).toBe(
      `/admin/inmobiliarias/${uuid(1)}`,
    );
    expect(within(table).getByText("Pago vencido")).toBeTruthy();
    expect(within(table).getAllByText("0 · piloto")).toHaveLength(2);
    // La inmobiliaria en alta ofrece "Ver onboarding"; las demas, solo "Editar sitio".
    expect(within(table).getAllByRole("link", { name: "Ver onboarding" })).toHaveLength(1);
    expect(within(table).getByText("Onboarding 3/8")).toBeTruthy();
    expect(
      within(table).getAllByRole("link", { name: "Editar sitio" })[0]?.getAttribute("href"),
    ).toBe(`/admin/inmobiliarias/${uuid(1)}/sitio`);
    expect(screen.getByText("3 resultados", { exact: false })).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("vacio: invita a crear la primera y no muestra filtros", async () => {
    loadTenants.mockResolvedValue(page([]));
    await renderPage();
    expect(screen.getByText("Todavía no hay inmobiliarias")).toBeTruthy();
    expect(screen.queryByRole("search")).toBeNull();
    expect(screen.getByRole("button", { name: "Crear la primera" })).toBeTruthy();
  });

  it("sin resultados con filtros: lo dice y se pueden quitar", async () => {
    loadTenants.mockResolvedValue(page([]));
    await renderPage({ estado: "blocked", q: "xyz" });
    expect(screen.getByText("No hay inmobiliarias con esos filtros")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Quitar filtros" }).getAttribute("href")).toBe(
      "/admin",
    );
    expect(loadTenants).toHaveBeenCalledWith(
      "?search=xyz&status=blocked",
      "/admin?q=xyz&estado=blocked",
    );
  });

  it("error de la API: mensaje en español y reintentar, sin detalles tecnicos", async () => {
    loadTenants.mockResolvedValue({ ok: false, statusCode: 503 });
    await renderPage();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("No pudimos cargar las inmobiliarias");
    expect(alert.textContent).not.toMatch(/503|undefined|Error:/);
    expect(screen.getByRole("link", { name: "Reintentar" }).getAttribute("href")).toBe("/admin");
  });

  it("parametros invalidos de la URL se ignoran y se avisa", async () => {
    loadTenants.mockResolvedValue(page([tenantListItem(1)]));
    await renderPage({ estado: "<script>", pagina: "-2" });
    expect(loadTenants).toHaveBeenCalledWith("", "/admin");
    expect(screen.getByRole("alert").textContent).toContain("no son válidos");
  });

  it("cargando y no encontrado: textos en español y accesibles", async () => {
    const loading = render(<AdminLoading />);
    expect(screen.getByRole("status").textContent).toBe("Cargando…");
    expect(await seriousViolations(loading.container)).toEqual([]);
    loading.unmount();
    const notFound = render(<AdminNotFound />);
    expect(screen.getByRole("heading", { name: "No encontramos esa inmobiliaria" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Volver a Inmobiliarias" }).getAttribute("href")).toBe(
      "/admin",
    );
    expect(await seriousViolations(notFound.container)).toEqual([]);
  });
});

describe("B1 · alta de inmobiliaria", () => {
  it("muestra el comando onboard y no pide datos del titular", async () => {
    loadTenants.mockResolvedValue(page([tenantListItem(1)]));
    createTenantAction.mockResolvedValue({
      ok: true,
      data: {
        id: uuid(9),
        slug: "mohr",
        status: "provisioning",
        onboardCommand: "pnpm onboard mohr",
      },
    });
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: "+ Alta (genera comando onboard)" }));
    const dialog = screen.getByRole("dialog");
    // SEC-15: ningun campo de personas.
    expect(within(dialog).queryByLabelText(/email|titular|dueño|nombre del/i)).toBeNull();
    await user.type(within(dialog).getByLabelText("Identificador"), "mohr");
    await user.type(within(dialog).getByLabelText("Dominio propio"), "inmobiliariamohr.com.ar");
    await user.click(within(dialog).getByRole("button", { name: "Crear inmobiliaria" }));
    expect(createTenantAction).toHaveBeenCalledWith({
      slug: "mohr",
      domain: "inmobiliariamohr.com.ar",
      timezone: "America/Argentina/Cordoba",
      wave: 1,
    });
    expect(await within(dialog).findByText("pnpm onboard mohr")).toBeTruthy();
    expect(
      within(dialog).getByRole("link", { name: "Abrir la inmobiliaria" }).getAttribute("href"),
    ).toBe(`/admin/inmobiliarias/${uuid(9)}`);
    expect(refresh).toHaveBeenCalled();
  });

  it("errores por campo de la API (slug repetido) en el campo, sin cerrar", async () => {
    loadTenants.mockResolvedValue(page([tenantListItem(1)]));
    createTenantAction.mockResolvedValue({
      ok: false,
      kind: "conflict",
      statusCode: 409,
      code: "CONFLICT",
      message: "Ya existe una inmobiliaria con ese identificador",
      fieldErrors: [{ field: "slug", message: "Ya existe una inmobiliaria con ese identificador" }],
    });
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: "+ Alta (genera comando onboard)" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Identificador"), "mohr");
    await user.type(within(dialog).getByLabelText("Dominio propio"), "inmobiliariamohr.com.ar");
    await user.click(within(dialog).getByRole("button", { name: "Crear inmobiliaria" }));
    expect(
      await within(dialog).findByText("Ya existe una inmobiliaria con ese identificador"),
    ).toBeTruthy();
    expect(within(dialog).getByLabelText("Identificador").getAttribute("aria-invalid")).toBe(
      "true",
    );
  });

  it("validacion de campo con el schema compartido antes de llamar a la API", async () => {
    loadTenants.mockResolvedValue(page([tenantListItem(1)]));
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: "+ Alta (genera comando onboard)" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Identificador"), "admin");
    await user.type(within(dialog).getByLabelText("Dominio propio"), "mohr.vercel.app");
    await user.click(within(dialog).getByRole("button", { name: "Crear inmobiliaria" }));
    expect(await within(dialog).findByText("Ese identificador está reservado")).toBeTruthy();
    expect(within(dialog).getByText(/dominio propio de la inmobiliaria/)).toBeTruthy();
    expect(createTenantAction).not.toHaveBeenCalled();
  });
});
