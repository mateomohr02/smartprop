// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { errorDetail, uuid } from "@/test/admin";

const actions = vi.hoisted(() => ({
  resolveErrorAction: vi.fn(),
  reopenErrorAction: vi.fn(),
}));
const { loadError, refresh } = vi.hoisted(() => ({ loadError: vi.fn(), refresh: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/modules/admin/server/loaders", () => ({ loadError }));
vi.mock("@/modules/admin/actions/review.actions", () => actions);

import AdminErrorPage from "./page";

afterEach(() => vi.clearAllMocks());

async function renderPage(id = uuid(20)) {
  return render(await AdminErrorPage({ params: Promise.resolve({ id }) }));
}

describe("B3 · detalle de un error agrupado", () => {
  it("muestra tipo, mensaje, ruta, version, veces y el stack como texto", async () => {
    loadError.mockResolvedValue({ ok: true, data: errorDetail(20) });
    const view = await renderPage();
    expect(screen.getByRole("heading", { name: "Detalle del error", level: 1 })).toBeTruthy();
    expect(screen.getByText("Abierto")).toBeTruthy();
    expect(screen.getByText("TypeError")).toBeTruthy();
    expect(screen.getByText("GET /propiedades/[slug]")).toBeTruthy();
    expect(screen.getByText("a1b2c3d")).toBeTruthy();
    expect(screen.getByText("37")).toBeTruthy();
    expect(screen.getByText("piloto-2")).toBeTruthy();
    expect(screen.getByText(/at renderMedia/)).toBeTruthy();
    expect(screen.getByText(/ya vienen sin datos personales ni claves/)).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("el stack se muestra como texto y nunca se interpreta como HTML", async () => {
    loadError.mockResolvedValue({
      ok: true,
      data: errorDetail(20, { stack: '<img src=x onerror="alert(1)">\n<script>alert(2)</script>' }),
    });
    const view = await renderPage();
    expect(view.container.querySelector("img")).toBeNull();
    expect(view.container.querySelector("script")).toBeNull();
    expect(screen.getByText(/<img src=x onerror/)).toBeTruthy();
  });

  it("un error sin stack lo aclara", async () => {
    loadError.mockResolvedValue({ ok: true, data: errorDetail(20, { stack: null }) });
    await renderPage();
    expect(screen.getByText("No hay stack registrado.")).toBeTruthy();
  });

  it("resolver con nota y confirmar muestra el aviso", async () => {
    loadError.mockResolvedValue({ ok: true, data: errorDetail(20) });
    actions.resolveErrorAction.mockResolvedValue({
      ok: true,
      data: errorDetail(20, { status: "resolved" }),
    });
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: /^Marcar como resuelto: TypeError/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Nota"), "Corregido en a1b2c3d");
    await user.click(within(dialog).getByRole("button", { name: "Marcar como resuelto" }));
    expect(actions.resolveErrorAction).toHaveBeenCalledWith(uuid(20), {
      note: "Corregido en a1b2c3d",
    });
    expect(await screen.findByText("Error resuelto.")).toBeTruthy();
  });

  it("un error resuelto muestra el ultimo cambio con su nota y ofrece reabrir", async () => {
    loadError.mockResolvedValue({
      ok: true,
      data: errorDetail(20, {
        status: "resolved",
        lastStatusChange: { to: "resolved", at: "2026-11-13T13:00:00.000Z", note: "Corregido" },
      }),
    });
    await renderPage();
    expect(screen.getByText(/Resuelto · 13\/11\/2026 10:00 · Corregido/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Reabrir el error: TypeError/ })).toBeTruthy();
  });

  it("no existe (404) o el id es invalido: se explica; fallo de la API: error con reintento", async () => {
    loadError.mockResolvedValue({ ok: false, statusCode: 404 });
    await renderPage();
    expect(screen.getByRole("heading", { name: "No encontramos ese error" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Volver a errores" }).getAttribute("href")).toBe(
      "/admin/revision",
    );
    await expect(renderPage("no-es-uuid")).rejects.toThrow("NEXT_NOT_FOUND");
    loadError.mockResolvedValue({ ok: false, statusCode: 503 });
    await renderPage();
    expect(screen.getAllByRole("alert").at(-1)?.textContent).toContain(
      "No pudimos cargar el error",
    );
  });
});
