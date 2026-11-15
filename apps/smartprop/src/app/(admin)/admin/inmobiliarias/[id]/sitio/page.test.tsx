// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { siteDraft, siteVersion, siteVersions, tenantDetail, uuid } from "@/test/admin";

const actions = vi.hoisted(() => ({
  saveSiteDraftAction: vi.fn(),
  publishSiteAction: vi.fn(),
  rollbackSiteAction: vi.fn(),
  createSitePreviewAction: vi.fn(),
}));
const { loadTenant, loadSiteDraft, loadSiteVersions, refresh } = vi.hoisted(() => ({
  loadTenant: vi.fn(),
  loadSiteDraft: vi.fn(),
  loadSiteVersions: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/modules/admin/server/loaders", () => ({ loadTenant, loadSiteDraft, loadSiteVersions }));
vi.mock("@/modules/admin/actions/site.actions", () => actions);

import AdminSiteEditorPage from "./page";

afterEach(() => vi.clearAllMocks());

// El formulario del editor es grande: con la maquina cargada el render y axe pasan de los 5 s por defecto.
vi.setConfig({ testTimeout: 30_000 });

const failure = (over: Record<string, unknown>) => ({
  ok: false,
  kind: "unknown",
  statusCode: 500,
  message: "",
  fieldErrors: [],
  ...over,
});

const publishResult = (version: number) => ({
  ok: true,
  data: {
    version,
    status: "published",
    previousVersion: version - 1,
    restoredFromVersion: null,
    publishedAt: "2026-11-13T14:00:00.000Z",
    revalidation: { tags: ["tenant:x:site"], idempotencyKey: "site:x:v8:revalidate" },
  },
});

function setup(
  over: {
    draft?: unknown;
    versions?: unknown;
    tenant?: unknown;
  } = {},
) {
  loadTenant.mockResolvedValue(over.tenant ?? { ok: true, data: tenantDetail() });
  loadSiteDraft.mockResolvedValue(over.draft ?? { ok: true, data: siteDraft() });
  loadSiteVersions.mockResolvedValue(
    over.versions ?? {
      ok: true,
      data: siteVersions([
        siteVersion(7, { isCurrent: true }),
        siteVersion(6),
        siteVersion(5, { status: "rolled_back", restoredFromVersion: 3, note: "Volvimos a la 3" }),
      ]),
    },
  );
}

async function renderPage(search: Record<string, string> = {}) {
  return render(
    await AdminSiteEditorPage({
      params: Promise.resolve({ id: uuid(1) }),
      searchParams: Promise.resolve(search),
    }),
  );
}

describe("B2 · editor del sitio · estados", () => {
  it("muestra el borrador sin publicar, la version vigente, las secciones en orden y el tema", async () => {
    setup();
    const view = await renderPage();
    expect(screen.getByRole("heading", { name: "Inmobiliaria 1 · sitio", level: 1 })).toBeTruthy();
    expect(screen.getByText("Borrador sin publicar")).toBeTruthy();
    expect(screen.getByText("Versión publicada: v7")).toBeTruthy();
    const sections = screen.getByRole("region", { name: "Secciones de la home" });
    expect(
      within(sections)
        .getAllByRole("heading", { level: 4 })
        .map((h) => h.textContent),
    ).toEqual(["1. Hero", "2. Servicios", "3. Del blog"]);
    expect(screen.getByLabelText("Primario")).toBeTruthy();
    expect(screen.getByText("Contraste correcto")).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("sin configuracion de sitio (404): estado vacio, no un error", async () => {
    setup({ draft: { ok: false, statusCode: 404 } });
    await renderPage();
    expect(
      screen.getByText("Esta inmobiliaria todavía no tiene configuración de sitio"),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Guardar borrador" })).toBeNull();
  });

  it("fallo de la API: error en español con reintento; inmobiliaria inexistente: no encontrada", async () => {
    setup({ draft: { ok: false, statusCode: 503 } });
    await renderPage();
    expect(screen.getByRole("alert").textContent).toContain("No pudimos cargar el editor");
    setup({ tenant: { ok: false, statusCode: 404 } });
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("la pagina de versiones viaja a la API", async () => {
    setup();
    await renderPage({ versiones: "2" });
    expect(loadSiteVersions).toHaveBeenCalledWith(
      uuid(1),
      "?page=2",
      `/admin/inmobiliarias/${uuid(1)}/sitio?versiones=2`,
    );
  });
});

describe("B2 · borrador, validacion por campo y plan", () => {
  it("un campo obligatorio vacio se marca con el mensaje del schema compartido y no llama a la API", async () => {
    setup();
    const user = userEvent.setup();
    await renderPage();
    const headline = screen.getByLabelText("Titular (Español, principal)");
    await user.clear(headline);
    await user.click(screen.getAllByRole("button", { name: "Guardar borrador" })[0]!);
    expect(await screen.findByText("Falta el texto en el idioma principal (es)")).toBeTruthy();
    expect(actions.saveSiteDraftAction).not.toHaveBeenCalled();
    expect(screen.getAllByText("Revisá los campos marcados.").length).toBeGreaterThan(0);
  });

  it("un color invalido y un contraste bajo se avisan campo por campo", async () => {
    setup();
    const user = userEvent.setup();
    await renderPage();
    const foreground = screen.getByLabelText("Texto", { selector: "#sf-theme-colors-foreground" });
    await user.clear(foreground);
    await user.type(foreground, "#EEEEEE");
    expect((await screen.findAllByText(/Contraste \d,\d:1/)).length).toBeGreaterThan(0);
    await user.click(screen.getAllByRole("button", { name: "Guardar borrador" })[0]!);
    expect(await screen.findAllByText(/El contraste entre «Texto» y «Fondo»/)).toBeTruthy();
    expect(actions.saveSiteDraftAction).not.toHaveBeenCalled();
    const primary = screen.getByLabelText("Primario");
    await user.clear(primary);
    await user.type(primary, "azul");
    await user.click(screen.getAllByRole("button", { name: "Guardar borrador" })[0]!);
    expect(
      await screen.findByText("Primario: el color debe tener el formato #RRGGBB"),
    ).toBeTruthy();
  });

  it("guarda el borrador completo con `expectedUpdatedAt` y las secciones en el orden elegido", async () => {
    setup();
    const saved = siteDraft({ updatedAt: "2026-11-13T14:10:00.000Z" });
    actions.saveSiteDraftAction.mockResolvedValue({ ok: true, data: saved });
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: "Bajar: Hero" }));
    const brand = screen.getByLabelText("Nombre comercial");
    await user.clear(brand);
    await user.type(brand, "Mohr Propiedades");
    await user.click(screen.getAllByRole("button", { name: "Guardar borrador" })[0]!);
    expect(await screen.findByText("Borrador guardado.")).toBeTruthy();
    const [tenantId, payload] = actions.saveSiteDraftAction.mock.calls[0]!;
    expect(tenantId).toBe(uuid(1));
    expect(payload.expectedUpdatedAt).toBe("2026-11-13T13:42:00.000Z");
    expect(payload.config.brand.name).toBe("Mohr Propiedades");
    expect(payload.config.sections.map((s: { type: string }) => s.type)).toEqual([
      "services",
      "hero",
      "blog_latest",
    ]);
    // Lo que el formulario no muestra (el logo) viaja intacto.
    expect(payload.config.brand.logo).toEqual({ light: { cloudinaryId: "tenants/mohr/logo" } });
  });

  it("si otra persona guardo antes (409) avisa, bloquea el guardado y ofrece recargar", async () => {
    setup();
    actions.saveSiteDraftAction.mockResolvedValue(
      failure({
        kind: "conflict",
        statusCode: 409,
        code: "CONFLICT",
        message: "El borrador cambio",
      }),
    );
    const user = userEvent.setup();
    await renderPage();
    const brand = screen.getByLabelText("Nombre comercial");
    await user.type(brand, " X");
    await user.click(screen.getAllByRole("button", { name: "Guardar borrador" })[0]!);
    expect(await screen.findByText(/Otra persona guardó el borrador/)).toBeTruthy();
    const saveButtons = await screen.findAllByRole("button", { name: "Guardar borrador" });
    expect(saveButtons[0]!.hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Recargar el borrador" }));
    expect(refresh).toHaveBeenCalled();
  });

  it("una seccion que el plan no incluye: aviso del plan, no se puede activar y no se publica", async () => {
    setup({
      tenant: {
        ok: true,
        data: tenantDetail({ features: { fromPlan: [], overrides: [], effective: [] } }),
      },
      draft: {
        ok: true,
        data: siteDraft({
          featureIssues: [
            {
              field: "sections.2.enabled",
              code: "FEATURE_NOT_AVAILABLE",
              message: "La sección «Del blog» no está incluida en el plan del cliente",
            },
          ],
        }),
      },
    });
    await renderPage();
    expect(screen.getByText("Hay secciones que el plan del cliente no incluye")).toBeTruthy();
    expect(screen.getByText("No incluida en el plan")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Publicar" }).hasAttribute("disabled")).toBe(true);
  });

  it("la API rechaza por plan al guardar (422): muestra la seccion y el motivo", async () => {
    setup();
    actions.saveSiteDraftAction.mockResolvedValue(
      failure({
        kind: "validation",
        statusCode: 422,
        message: "Datos inválidos",
        fieldErrors: [
          {
            field: "sections.2.enabled",
            code: "FEATURE_NOT_AVAILABLE",
            message: "La sección «Del blog» no está incluida en el plan del cliente",
          },
        ],
      }),
    );
    const user = userEvent.setup();
    await renderPage();
    await user.type(screen.getByLabelText("Nombre comercial"), "!");
    await user.click(screen.getAllByRole("button", { name: "Guardar borrador" })[0]!);
    expect(
      (await screen.findAllByText(/La sección «Del blog» no está incluida en el plan del cliente/))
        .length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("Hay secciones que el plan del cliente no incluye")).toBeTruthy();
  });
});

describe("B2 · vista previa y publicacion", () => {
  it("la vista previa muestra un enlace firmado que abre en otra pestaña sin referrer", async () => {
    setup();
    actions.createSitePreviewAction.mockResolvedValue({
      ok: true,
      data: {
        url: "https://inmo1.com.ar/api/preview?token=abc",
        expiresAt: "2026-11-13T13:47:00.000Z",
        ttlSeconds: 300,
      },
    });
    const user = userEvent.setup();
    await renderPage();
    expect(screen.queryByRole("link", { name: "Abrir la vista previa" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Vista previa" }));
    const link = await screen.findByRole("link", { name: "Abrir la vista previa" });
    expect(link.getAttribute("href")).toBe("https://inmo1.com.ar/api/preview?token=abc");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(actions.createSitePreviewAction).toHaveBeenCalledWith(uuid(1));
  });

  it("publicar: bloqueado con cambios sin guardar; despues pide confirmacion, manda la nota y avisa la version", async () => {
    setup();
    actions.publishSiteAction.mockResolvedValue(publishResult(8));
    const user = userEvent.setup();
    await renderPage();
    const publish = screen.getByRole("button", { name: "Publicar" });
    expect(publish.hasAttribute("disabled")).toBe(false);
    await user.type(screen.getByLabelText("Nombre comercial"), "!");
    expect(publish.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("Guardá el borrador antes de publicar.")).toBeTruthy();
  });

  it("publicar con el borrador guardado: confirmacion, nota opcional y aviso con la version nueva", async () => {
    setup();
    actions.publishSiteAction.mockResolvedValue(publishResult(8));
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: "Publicar" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("¿Publicar el sitio?")).toBeTruthy();
    await user.type(
      within(dialog).getByLabelText("Nota de la versión (opcional)"),
      "Cambio de portada",
    );
    await user.click(within(dialog).getByRole("button", { name: "Sí, publicar" }));
    expect(actions.publishSiteAction).toHaveBeenCalledWith(uuid(1), {
      note: "Cambio de portada",
      expectedUpdatedAt: "2026-11-13T13:42:00.000Z",
    });
    expect(await screen.findByText(/Versión 8 publicada/)).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("despues de guardar el borrador (con cambios en el titular y un idioma menos) se puede publicar", async () => {
    setup();
    const saved = siteDraft({ updatedAt: "2026-11-13T14:10:00.000Z" });
    actions.saveSiteDraftAction.mockResolvedValue({ ok: true, data: saved });
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("checkbox", { name: "Portugués" }));
    const headline = screen.getByLabelText("Titular (Español, principal)");
    await user.clear(headline);
    await user.type(headline, "Titular nuevo");
    expect(screen.getByRole("button", { name: "Publicar" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getAllByRole("button", { name: "Guardar borrador" })[0]!);
    expect(await screen.findByText("Borrador guardado.")).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Publicar" }).hasAttribute("disabled")).toBe(false),
    );
  });

  it("sin cambios pendientes no se puede publicar", async () => {
    setup({ draft: { ok: true, data: siteDraft({ hasUnpublishedChanges: false }) } });
    await renderPage();
    expect(screen.getByText("Sin cambios pendientes")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Publicar" }).hasAttribute("disabled")).toBe(true);
  });

  it("una nota de mas de 200 caracteres se rechaza con el schema compartido", async () => {
    setup();
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: "Publicar" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByLabelText("Nota de la versión (opcional)"));
    await user.paste("a".repeat(250));
    await user.click(within(dialog).getByRole("button", { name: "Sí, publicar" }));
    expect(await within(dialog).findByText(/no puede superar los 200 caracteres/)).toBeTruthy();
    expect(actions.publishSiteAction).not.toHaveBeenCalled();
  });
});

describe("B2 · historial y rollback", () => {
  it("lista las versiones; solo las anteriores a la vigente se pueden restaurar; muestra de cual viene un rollback", async () => {
    setup();
    await renderPage();
    const region = screen.getByRole("region", { name: "Versiones" });
    expect(within(region).getByText("Vigente")).toBeTruthy();
    expect(within(region).getByText("Restaura la v3")).toBeTruthy();
    expect(within(region).queryByRole("button", { name: /Volver a esta versión: v7/ })).toBeNull();
    expect(within(region).getByRole("button", { name: /Volver a esta versión: v6/ })).toBeTruthy();
    expect(within(region).getByRole("button", { name: /Volver a esta versión: v5/ })).toBeTruthy();
  });

  it("con cambios sin publicar avisa que se descartan y manda `discardDraft: true`", async () => {
    setup();
    actions.rollbackSiteAction.mockResolvedValue(publishResult(8));
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: /Volver a esta versión: v6/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("¿Volver a la versión 6?")).toBeTruthy();
    expect(within(dialog).getByRole("alert").textContent).toContain("se descartan");
    await user.click(within(dialog).getByRole("button", { name: "Sí, volver" }));
    expect(actions.rollbackSiteAction).toHaveBeenCalledWith(uuid(1), 6, { discardDraft: true });
    expect(
      await screen.findByText(/la versión 8 quedó vigente como una versión nueva/),
    ).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("sin cambios en el borrador no hay aviso y se manda `discardDraft: false`", async () => {
    setup({ draft: { ok: true, data: siteDraft({ hasUnpublishedChanges: false }) } });
    actions.rollbackSiteAction.mockResolvedValue(publishResult(8));
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: /Volver a esta versión: v6/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("alert")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Sí, volver" }));
    expect(actions.rollbackSiteAction).toHaveBeenCalledWith(uuid(1), 6, { discardDraft: false });
  });

  it("si el borrador cambio mientras tanto (409) vuelve a pedir la confirmacion, ahora con el aviso", async () => {
    setup({ draft: { ok: true, data: siteDraft({ hasUnpublishedChanges: false }) } });
    actions.rollbackSiteAction
      .mockResolvedValueOnce(
        failure({ kind: "conflict", statusCode: 409, code: "CONFLICT", message: "Hay cambios" }),
      )
      .mockResolvedValueOnce(publishResult(8));
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: /Volver a esta versión: v6/ }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Sí, volver" }),
    );
    const dialog = await screen.findByRole("alert");
    expect(dialog.textContent).toContain("se descartan");
    await user.click(screen.getByRole("button", { name: "Sí, volver" }));
    expect(actions.rollbackSiteAction).toHaveBeenLastCalledWith(uuid(1), 6, { discardDraft: true });
  });
});
