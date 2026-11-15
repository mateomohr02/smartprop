// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { errorItem, outboxJob, reviewItem, tenantListItem, uuid } from "@/test/admin";

const actions = vi.hoisted(() => ({
  approveNeighborhoodAction: vi.fn(),
  correctNeighborhoodAction: vi.fn(),
  mergeNeighborhoodAction: vi.fn(),
  resolveErrorAction: vi.fn(),
  reopenErrorAction: vi.fn(),
  retryOutboxJobAction: vi.fn(),
}));
const { loadCatalogReviews, loadErrors, loadFailedJobs, loadTenants, refresh } = vi.hoisted(() => ({
  loadCatalogReviews: vi.fn(),
  loadErrors: vi.fn(),
  loadFailedJobs: vi.fn(),
  loadTenants: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("@/modules/admin/server/loaders", () => ({
  loadCatalogReviews,
  loadErrors,
  loadFailedJobs,
  loadTenants,
}));
vi.mock("@/modules/admin/actions/review.actions", () => actions);
vi.mock("@/modules/admin/lib/datetime", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  currentTimeMs: () => Date.parse("2026-11-13T13:42:00.000Z"),
}));

import AdminReviewPage from "./page";

afterEach(() => vi.clearAllMocks());

const list = (items: unknown[], total = items.length) => ({
  ok: true,
  data: { items, page: 1, pageSize: 20, total, totalPages: total === 0 ? 0 : 1 },
});

const failure = (over: Record<string, unknown>) => ({
  ok: false,
  kind: "unknown",
  statusCode: 500,
  message: "",
  fieldErrors: [],
  ...over,
});

function setup(
  over: { reviews?: unknown; errors?: unknown; outbox?: unknown; tenants?: unknown } = {},
) {
  loadCatalogReviews.mockResolvedValue(over.reviews ?? list([reviewItem(10)]));
  loadErrors.mockResolvedValue(over.errors ?? list([errorItem(20)]));
  loadFailedJobs.mockResolvedValue(over.outbox ?? list([outboxJob(30)]));
  loadTenants.mockResolvedValue(over.tenants ?? list([tenantListItem(2, { slug: "piloto-2" })]));
}

async function renderPage(search: Record<string, string> = {}) {
  return render(await AdminReviewPage({ searchParams: Promise.resolve(search) }));
}

describe("B3 · estados de la pantalla", () => {
  it("las tres secciones del prototipo: ubicaciones, errores y envios fallidos", async () => {
    setup();
    const view = await renderPage();
    expect(screen.getByRole("heading", { name: "Revisión y errores", level: 1 })).toBeTruthy();
    const locations = screen.getByRole("region", { name: "Ubicaciones pendientes" });
    expect(within(locations).getByText("Barrio Las Acacias")).toBeTruthy();
    expect(within(locations).getByText("Crespo")).toBeTruthy();
    expect(within(locations).getByText("inmo-1")).toBeTruthy();
    expect(within(locations).getByText("Las Acacias (92%)")).toBeTruthy();
    expect(
      within(locations).getByRole("button", { name: "Fusionar con «Las Acacias»" }),
    ).toBeTruthy();
    const errors = screen.getByRole("region", { name: "Errores" });
    expect(within(errors).getByText("TypeError")).toBeTruthy();
    expect(within(errors).getByText("37")).toBeTruthy();
    expect(within(errors).getByText("hace 5 min")).toBeTruthy();
    expect(within(errors).getByText("piloto-2")).toBeTruthy();
    const outbox = screen.getByRole("region", { name: "Envíos fallidos (outbox)" });
    expect(within(outbox).getByRole("row", { name: /Actualización del sitio/ })).toBeTruthy();
    expect(within(outbox).getByText("timeout")).toBeTruthy();
    expect(within(outbox).getByText("6")).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("vacio en cada seccion", async () => {
    setup({ reviews: list([]), errors: list([]), outbox: list([]) });
    await renderPage();
    expect(screen.getByText("No hay ubicaciones pendientes")).toBeTruthy();
    expect(screen.getByText("No hay errores")).toBeTruthy();
    expect(screen.getByText("No hay envíos fallidos")).toBeTruthy();
  });

  it("cada seccion falla por separado: si una no carga, las otras siguen", async () => {
    setup({ errors: { ok: false, statusCode: 503 } });
    await renderPage();
    expect(screen.getByText("No pudimos cargar los errores")).toBeTruthy();
    expect(screen.getByText("Barrio Las Acacias")).toBeTruthy();
    expect(screen.getByRole("row", { name: /Actualización del sitio/ })).toBeTruthy();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).not.toMatch(/503|undefined|Error:/);
  });

  it("los filtros de errores viajan a la API y se pueden quitar; un error sin conteo se aclara", async () => {
    setup({
      errors: list([errorItem(21, { tenant: null, countKnown: false, count: 1 })]),
    });
    await renderPage({ estado: "resolved", app: "api", inmobiliaria: "sin", q: "Type" });
    expect(loadErrors).toHaveBeenCalledWith(
      "?status=resolved&search=Type&source=api&withoutTenant=true",
      "/admin/revision?q=Type&estado=resolved&app=api&inmobiliaria=sin",
    );
    expect(screen.getByText("Sin conteo")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Quitar filtros" })).toBeTruthy();
    expect(loadTenants).toHaveBeenCalled();
  });

  it("sin resultados con filtros pide quitarlos; el filtro de inmobiliaria usa las de la lista", async () => {
    setup({ errors: list([]) });
    await renderPage({ q: "nada" });
    expect(screen.getByText("No hay errores con esos filtros")).toBeTruthy();
    const select = screen.getByLabelText("Inmobiliaria");
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Todas", "Sin inmobiliaria", "Inmobiliaria 2"]);
  });
});

describe("B3 · ubicaciones pendientes (D9, L13)", () => {
  it("aprobar llama a la accion y refresca", async () => {
    setup();
    actions.approveNeighborhoodAction.mockResolvedValue({ ok: true, data: {} });
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: "Aprobar: Barrio Las Acacias" }));
    expect(actions.approveNeighborhoodAction).toHaveBeenCalledWith(uuid(10));
    expect(await screen.findByText("Barrio aprobado.")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("fusionar pide confirmacion y avisa cuantos registros se reasignaron", async () => {
    setup();
    actions.mergeNeighborhoodAction.mockResolvedValue({
      ok: true,
      data: { targetId: uuid(40), aliasId: uuid(10), reassigned: { properties: 3, listings: 1 } },
    });
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: "Fusionar con «Las Acacias»" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText("Fusionar «Barrio Las Acacias» con «Las Acacias»"),
    ).toBeTruthy();
    expect(actions.mergeNeighborhoodAction).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Sí, fusionar" }));
    expect(actions.mergeNeighborhoodAction).toHaveBeenCalledWith(uuid(10), uuid(40));
    expect(await screen.findByText(/Barrios fusionados\. 4 registros reasignados/)).toBeTruthy();
  });

  it("solo se ofrece fusionar con barrios aprobados (no con localidades ni con otro pendiente)", async () => {
    setup({
      reviews: list([
        reviewItem(10, {
          similar: [
            {
              id: uuid(41),
              kind: "locality",
              name: "Crespo",
              path: ["Crespo"],
              reviewStatus: "approved",
              similarity: 0.7,
            },
            {
              id: uuid(42),
              kind: "neighborhood",
              name: "Las Acacias II",
              path: ["Las Acacias II"],
              reviewStatus: "pending_review",
              similarity: 0.8,
            },
          ],
        }),
      ]),
    });
    await renderPage();
    expect(screen.queryByRole("button", { name: /^Fusionar con/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Aprobar: Barrio Las Acacias" })).toBeTruthy();
  });

  it("corregir el nombre valida con el schema compartido y llama a la accion", async () => {
    setup();
    actions.correctNeighborhoodAction.mockResolvedValue({ ok: true, data: {} });
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: "Corregir: Barrio Las Acacias" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("Nombre corregido");
    await user.clear(name);
    await user.type(name, "A");
    await user.click(within(dialog).getByRole("button", { name: "Guardar nombre" }));
    expect(
      await within(dialog).findByText("El nombre debe tener al menos 2 caracteres"),
    ).toBeTruthy();
    expect(actions.correctNeighborhoodAction).not.toHaveBeenCalled();
    await user.clear(name);
    await user.type(name, "Las Acacias Norte");
    await user.click(within(dialog).getByRole("button", { name: "Guardar nombre" }));
    expect(actions.correctNeighborhoodAction).toHaveBeenCalledWith(uuid(10), {
      name: "Las Acacias Norte",
    });
    expect(await screen.findByText(/Nombre corregido\. El barrio sigue pendiente/)).toBeTruthy();
  });

  it("si otra persona ya lo reviso (ALREADY_REVIEWED) avisa y actualiza la lista", async () => {
    setup();
    actions.approveNeighborhoodAction.mockResolvedValue(
      failure({
        kind: "conflict",
        statusCode: 409,
        code: "ALREADY_REVIEWED",
        message: "Ya revisado",
      }),
    );
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: "Aprobar: Barrio Las Acacias" }));
    expect(await screen.findByText(/Otra persona ya revisó este barrio/)).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("no muestra personas: el creador es solo el identificador de su inmobiliaria", async () => {
    setup();
    const view = await renderPage();
    expect(view.container.textContent).not.toMatch(/@|titular|dueño|usuario/i);
  });
});

describe("B3 · errores (D17) y envios fallidos (D15)", () => {
  it("resolver exige una nota de 5 caracteres o mas y queda en la accion", async () => {
    setup();
    actions.resolveErrorAction.mockResolvedValue({ ok: true, data: {} });
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: /^Resolver: TypeError/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Nota"), "ok");
    await user.click(within(dialog).getByRole("button", { name: "Marcar como resuelto" }));
    expect(
      await within(dialog).findByText(/La nota debe tener al menos 5 caracteres/),
    ).toBeTruthy();
    expect(actions.resolveErrorAction).not.toHaveBeenCalled();
    await user.clear(within(dialog).getByLabelText("Nota"));
    await user.type(within(dialog).getByLabelText("Nota"), "Corregido en el release a1b2c3d");
    await user.click(within(dialog).getByRole("button", { name: "Marcar como resuelto" }));
    expect(actions.resolveErrorAction).toHaveBeenCalledWith(uuid(20), {
      note: "Corregido en el release a1b2c3d",
    });
    expect(refresh).toHaveBeenCalled();
  });

  it("un error resuelto se puede reabrir; si ya cambio (409) lo explica", async () => {
    setup({ errors: list([errorItem(20, { status: "resolved" })]) });
    actions.reopenErrorAction.mockResolvedValue(
      failure({ kind: "conflict", statusCode: 409, code: "INVALID_TRANSITION", message: "x" }),
    );
    const user = userEvent.setup();
    await renderPage({ estado: "resolved" });
    await user.click(screen.getByRole("button", { name: /^Reabrir: TypeError/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Nota"), "Volvió a ocurrir");
    await user.click(within(dialog).getByRole("button", { name: "Reabrir el error" }));
    expect(actions.reopenErrorAction).toHaveBeenCalledWith(uuid(20), { note: "Volvió a ocurrir" });
    expect(await within(dialog).findByText(/El estado ya cambió/)).toBeTruthy();
  });

  it("«Ver stack» lleva al detalle del error", async () => {
    setup();
    await renderPage();
    expect(screen.getByRole("link", { name: /^Ver stack: TypeError/ }).getAttribute("href")).toBe(
      `/admin/revision/errores/${uuid(20)}`,
    );
  });

  it("reintentar un envio fallido pide una nota; el listado no trae contenido ni destinatarios", async () => {
    setup();
    actions.retryOutboxJobAction.mockResolvedValue({ ok: true, data: {} });
    const user = userEvent.setup();
    const view = await renderPage();
    const region = screen.getByRole("region", { name: "Envíos fallidos (outbox)" });
    // Solo ids y estado: la clave de idempotencia es `site:<id>:vN:revalidate`.
    expect(region.textContent).toContain(`site:${uuid(2)}:v7:revalidate`);
    expect(view.container.textContent).not.toMatch(/@|payload/i);
    await user.click(
      within(region).getByRole("button", { name: /^Reintentar: Actualización del sitio/ }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(
      within(dialog).getByLabelText("Nota (queda en la auditoría)"),
      "El sitio ya responde",
    );
    await user.click(within(dialog).getByRole("button", { name: "Reintentar" }));
    expect(actions.retryOutboxJobAction).toHaveBeenCalledWith(uuid(30), {
      note: "El sitio ya responde",
    });
    expect(refresh).toHaveBeenCalled();
  });

  it("filtra los envios por tipo y conserva las demas secciones", async () => {
    setup();
    await renderPage({ env_tipo: "email", ub_pagina: "2" });
    expect(loadFailedJobs).toHaveBeenCalledWith(
      "?status=failed&type=email",
      "/admin/revision?ub_pagina=2&env_tipo=email",
    );
    expect(loadCatalogReviews).toHaveBeenCalledWith(
      "?page=2",
      "/admin/revision?ub_pagina=2&env_tipo=email",
    );
    const form = screen.getByRole("search", { name: "Envíos fallidos (outbox)" });
    expect(form.querySelector('input[name="ub_pagina"]')?.getAttribute("value")).toBe("2");
  });
});
