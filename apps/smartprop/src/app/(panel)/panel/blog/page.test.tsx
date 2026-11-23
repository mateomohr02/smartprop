// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { listItem, metrics, page, uuid } from "@/test/blog";

const { loadPosts, loadPostMetrics, loadPanelSession } = vi.hoisted(() => ({
  loadPosts: vi.fn(),
  loadPostMetrics: vi.fn(),
  loadPanelSession: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/panel/x",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/modules/lead/server/loaders", () => ({ loadUserLookup: async () => [] }));
vi.mock("@/modules/blog/server/loaders", () => ({ loadPosts, loadPostMetrics }));
vi.mock("@/modules/shell/server/loaders", () => ({
  loadPanelSession,
  sessionTimezone: (s: { tenant: { timezone: string } } | null) => s?.tenant.timezone,
}));

import BlogLoading from "./loading";
import BlogPage from "./page";

afterEach(() => vi.clearAllMocks());

async function renderPage(search: Record<string, string> = {}) {
  loadPanelSession.mockResolvedValue({ tenant: { timezone: "America/Argentina/Cordoba" } });
  return render(await BlogPage({ searchParams: Promise.resolve(search) }));
}

describe("Blog (lista) · estados de la pantalla", () => {
  it("con notas: tabla con estado, idiomas y metricas por nota, filtros y paginacion", async () => {
    loadPosts.mockResolvedValue(
      page([
        listItem(),
        listItem({
          id: uuid(2),
          status: "draft",
          title: "Borrador en portugués",
          locales: [
            { locale: "es", status: "approved" },
            { locale: "pt", status: "draft" },
          ],
        }),
      ]),
    );
    loadPostMetrics.mockResolvedValue(metrics([{ postId: uuid(1), views: 1234 }]));
    const view = await renderPage();

    expect(screen.getByRole("heading", { name: "Blog", level: 1 })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Nueva nota" }).getAttribute("href")).toBe(
      "/panel/blog/nueva",
    );
    const link = screen.getByRole("link", { name: "Cómo calcular el valor de tu casa" });
    expect(link.getAttribute("href")).toBe(`/panel/blog/${uuid(1)}/editar`);
    const table = screen.getByRole("table", { name: "Notas del blog" });
    const rows = within(table).getAllByRole("row");
    // Lecturas de la nota 1 (1.234) y de la 2 sin eventos en el periodo (0, no "—": las metricas cargaron).
    expect(rows[1]?.textContent).toContain("1.234");
    expect(rows[2]?.textContent).toContain("Borrador");
    expect(rows[2]?.textContent).toContain("Português (borrador)");
    expect(screen.getByRole("search")).toBeTruthy();
    expect(screen.getByText("2 notas", { exact: false })).toBeTruthy();
    expect(screen.getByRole("region", { name: /Métricas del blog/ })).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("vacio: invita a escribir la primera y no muestra filtros", async () => {
    loadPosts.mockResolvedValue(page([]));
    loadPostMetrics.mockResolvedValue(metrics());
    await renderPage();
    expect(screen.getByText("Todavía no escribiste notas")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Escribir la primera" }).getAttribute("href")).toBe(
      "/panel/blog/nueva",
    );
    expect(screen.queryByRole("search")).toBeNull();
  });

  it("sin resultados con filtros: lo dice y deja quitarlos; los filtros viajan a la API", async () => {
    loadPosts.mockResolvedValue(page([]));
    loadPostMetrics.mockResolvedValue(metrics());
    await renderPage({ estado: "archived", idioma: "pt", q: "casa" });
    expect(screen.getByText("No hay notas con esos filtros")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Quitar filtros" })).toBeTruthy();
    expect(loadPosts).toHaveBeenCalledWith(
      "?q=casa&status=archived&locale=pt",
      "/panel/blog?q=casa&estado=archived&idioma=pt",
    );
  });

  it("error de la API: mensaje en español y reintentar, sin detalles tecnicos", async () => {
    loadPosts.mockResolvedValue({ ok: false, locked: false, statusCode: 503 });
    loadPostMetrics.mockResolvedValue(metrics());
    await renderPage();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("No pudimos cargar tus notas");
    expect(screen.getByRole("link", { name: "Reintentar" }).getAttribute("href")).toBe(
      "/panel/blog",
    );
    expect(alert.textContent).not.toMatch(/503|Error|undefined/);
  });

  it("el plan no incluye el blog (403 FEATURE_NOT_AVAILABLE): 'Disponible en otro plan', no un error", async () => {
    loadPosts.mockResolvedValue({ ok: false, locked: true, statusCode: 403 });
    loadPostMetrics.mockResolvedValue(metrics());
    const view = await renderPage();
    expect(screen.getByText(/El blog está disponible en otro plan/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ver mi suscripción" }).getAttribute("href")).toBe(
      "/panel/suscripcion",
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(view.container.textContent).not.toMatch(/403|FEATURE_NOT_AVAILABLE|undefined|null/);
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("las metricas fallan: la lista sigue y las columnas muestran '—' (nunca 0)", async () => {
    loadPosts.mockResolvedValue(page([listItem()]));
    loadPostMetrics.mockResolvedValue({ ok: false, locked: false, statusCode: 503 });
    await renderPage();
    expect(screen.getByText("No pudimos cargar las métricas del blog.")).toBeTruthy();
    const row = within(screen.getByRole("table")).getAllByRole("row")[1];
    expect(row?.textContent).toContain("—");
    expect(row?.textContent).not.toMatch(/\b0\b/);
  });

  it("la URL es entrada no confiable: parametros invalidos se ignoran", async () => {
    loadPosts.mockResolvedValue(page([listItem()]));
    loadPostMetrics.mockResolvedValue(metrics());
    await renderPage({ estado: "<script>", pagina: "-3", idioma: "x" });
    expect(loadPosts).toHaveBeenCalledWith("", "/panel/blog");
  });

  it("paginacion: conserva los filtros en la URL y deshabilita los extremos", async () => {
    loadPosts.mockResolvedValue({
      ok: true,
      data: { items: [listItem()], page: 2, pageSize: 20, total: 45, totalPages: 3 },
    });
    loadPostMetrics.mockResolvedValue(metrics());
    await renderPage({ estado: "published", pagina: "2" });
    const nav = screen.getByRole("navigation", { name: "Paginación" });
    expect(within(nav).getByText("Página 2 de 3")).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Anterior" }).getAttribute("href")).toBe(
      "/panel/blog?estado=published",
    );
    expect(within(nav).getByRole("link", { name: "Siguiente" }).getAttribute("href")).toBe(
      "/panel/blog?estado=published&pagina=3",
    );
  });

  it("cargando: esqueleto anunciado una sola vez", () => {
    render(<BlogLoading />);
    expect(screen.getByRole("status").textContent).toBe("Cargando las notas del blog");
  });
});
