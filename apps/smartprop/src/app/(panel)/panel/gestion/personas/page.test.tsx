// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { page, summary } from "@/test/management";

const { loadPeople } = vi.hoisted(() => ({ loadPeople: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/panel/gestion/personas",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/modules/management/people/server/loaders", () => ({ loadPeople }));

import PeopleLoading from "./loading";
import PersonNotFound from "./not-found";
import PeoplePage from "./page";

afterEach(() => vi.clearAllMocks());

async function renderPage(search: Record<string, string> = {}) {
  return render(await PeoplePage({ searchParams: Promise.resolve(search) }));
}

describe("G2 · estados de la pantalla de personas", () => {
  it("con personas: tabla, filtros, paginación y botón de alta", async () => {
    loadPeople.mockResolvedValue(page([summary(1), summary(2)]));
    const view = await renderPage();
    expect(screen.getByRole("heading", { name: "Personas", level: 1 })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Persona 1" })).toBeTruthy();
    expect(screen.getByRole("search")).toBeTruthy();
    expect(screen.getByRole("link", { name: "+ Nueva persona" }).getAttribute("href")).toBe(
      "/panel/gestion/personas/nueva",
    );
    expect(screen.getByText(/2 resultados/)).toBeTruthy();
    expect(loadPeople).toHaveBeenCalledWith("", "/panel/gestion/personas");
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("vacío: invita a cargar la primera persona y no muestra los filtros", async () => {
    loadPeople.mockResolvedValue(page([]));
    await renderPage();
    expect(screen.getByText("Todavía no cargaste personas")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cargar la primera persona" })).toBeTruthy();
    expect(screen.queryByRole("search")).toBeNull();
  });

  it("sin resultados con filtros: lo dice y permite quitarlos", async () => {
    loadPeople.mockResolvedValue(page([]));
    await renderPage({ rol: "guarantor", q: "zzz" });
    expect(screen.getByText("No hay personas con esos filtros")).toBeTruthy();
    expect(loadPeople).toHaveBeenCalledWith(
      "?q=zzz&role=guarantor",
      "/panel/gestion/personas?q=zzz&rol=guarantor",
    );
    expect(screen.getAllByRole("link", { name: "Quitar filtros" }).length).toBeGreaterThan(0);
  });

  it("archivadas sin resultados: mensaje propio", async () => {
    loadPeople.mockResolvedValue(page([]));
    await renderPage({ archivadas: "1" });
    expect(screen.getByText("No hay personas archivadas.")).toBeTruthy();
  });

  it("la URL es entrada no confiable: parámetros inválidos se ignoran", async () => {
    loadPeople.mockResolvedValue(page([summary(1)]));
    await renderPage({ rol: "<script>", pagina: "-3", q: "ok" });
    expect(loadPeople).toHaveBeenCalledWith("?q=ok", "/panel/gestion/personas?q=ok");
  });

  it("error de la API: mensaje en español y reintentar, sin detalles técnicos", async () => {
    loadPeople.mockResolvedValue({ ok: false, statusCode: 503 });
    await renderPage();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("No pudimos cargar los datos");
    expect(alert.textContent).not.toMatch(/503|Error|undefined/);
    expect(screen.getByRole("link", { name: "Reintentar" })).toBeTruthy();
  });

  it("sin feature (403 FEATURE_NOT_AVAILABLE): estado neutro, no un error", async () => {
    loadPeople.mockResolvedValue({ ok: false, statusCode: 403, code: "FEATURE_NOT_AVAILABLE" });
    await renderPage();
    expect(screen.getByText("La gestión inmobiliaria no está habilitada")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("link", { name: "+ Nueva persona" })).toBeNull();
  });

  it("sin permiso (403 por rol): lo explica", async () => {
    loadPeople.mockResolvedValue({ ok: false, statusCode: 403, code: "FORBIDDEN" });
    await renderPage();
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
  });

  it("cargando y no encontrado", () => {
    const loading = render(<PeopleLoading />);
    expect(screen.getByText("Cargando personas")).toBeTruthy();
    loading.unmount();
    render(<PersonNotFound />);
    expect(screen.getByRole("link", { name: "Volver a personas" }).getAttribute("href")).toBe(
      "/panel/gestion/personas",
    );
  });
});
