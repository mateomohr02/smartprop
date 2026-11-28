// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { lesseeStatement, ownerStatement, statementSection, uuid } from "@/test/management-cash";

const mocks = vi.hoisted(() => ({ loadLesseeStatement: vi.fn(), loadOwnerStatement: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/modules/management/statements/server/loaders", () => mocks);

import LesseeStatementLoading from "./inquilino/[contractId]/loading";
import LesseeStatementNotFound from "./inquilino/[contractId]/not-found";
import LesseeStatementPage from "./inquilino/[contractId]/page";
import OwnerStatementPage from "./propietario/[personId]/page";

afterEach(() => vi.clearAllMocks());

const failed = (statusCode: number, code?: string) => ({ ok: false, statusCode, code });
const empty = statementSection({
  lines: [],
  openingBalance: 0,
  closingBalance: 0,
  totalDebit: 0,
  totalCredit: 0,
});

async function renderLessee(search: Record<string, string> = {}, id = uuid(1)) {
  return render(
    await LesseeStatementPage({
      params: Promise.resolve({ contractId: id }),
      searchParams: Promise.resolve(search),
    }),
  );
}

async function renderOwner(search: Record<string, string> = {}, id = uuid(4)) {
  return render(
    await OwnerStatementPage({
      params: Promise.resolve({ personId: id }),
      searchParams: Promise.resolve(search),
    }),
  );
}

describe("G11 · cuenta corriente del inquilino", () => {
  it("encabezado con el contrato, saldo que debe y tabla; accesible", async () => {
    mocks.loadLesseeStatement.mockResolvedValue({
      ok: true,
      data: lesseeStatement({ balanceDue: 45_000_000 }),
    });
    const view = await renderLessee({ desde: "2026-11-01", hasta: "2026-11-30" });
    expect(
      screen.getByRole("heading", { name: "Cuenta corriente del inquilino", level: 1 }),
    ).toBeTruthy();
    expect(screen.getByText("Contrato N.º 7 · San Martín 450, Paraná · Carla Gómez")).toBeTruthy();
    expect(screen.getByText("$ 450.000,00", { selector: "strong" })).toBeTruthy();
    expect(screen.getByText("Cuota 01/2026")).toBeTruthy();
    expect(mocks.loadLesseeStatement).toHaveBeenCalledWith(
      uuid(1),
      "?from=2026-11-01&to=2026-11-30",
      `/panel/gestion/cuenta-corriente/inquilino/${uuid(1)}?desde=2026-11-01&hasta=2026-11-30`,
    );
    expect(screen.getByRole("link", { name: "Volver al contrato" }).getAttribute("href")).toBe(
      `/panel/gestion/contratos/${uuid(1)}`,
    );
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("saldo a favor del inquilino (pagó de más) se muestra con signo", async () => {
    mocks.loadLesseeStatement.mockResolvedValue({
      ok: true,
      data: lesseeStatement({ balanceDue: -150_000 }),
    });
    await renderLessee();
    expect(screen.getByText("-$ 1.500,00", { selector: "strong" })).toBeTruthy();
    expect(screen.getByText("Negativo: el inquilino pagó de más.")).toBeTruthy();
  });

  it("estado vacío sin y con filtro", async () => {
    mocks.loadLesseeStatement.mockResolvedValue({
      ok: true,
      data: lesseeStatement({ sections: [empty] }),
    });
    const { unmount } = await renderLessee();
    expect(screen.getByText("Todavía no hay movimientos")).toBeTruthy();
    unmount();
    await renderLessee({ desde: "2026-01-01" });
    expect(screen.getByText("No hay movimientos en esas fechas")).toBeTruthy();
  });

  it("404 (contrato de otra inmobiliaria o id inválido), plan, 403, error y cargando", async () => {
    mocks.loadLesseeStatement.mockResolvedValue(failed(404));
    await expect(renderLessee()).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(renderLessee({}, "x")).rejects.toThrow("NEXT_NOT_FOUND");

    mocks.loadLesseeStatement.mockResolvedValue(failed(403, "FEATURE_NOT_AVAILABLE"));
    const a = await renderLessee();
    expect(screen.getByText("La gestión inmobiliaria no está habilitada")).toBeTruthy();
    a.unmount();

    mocks.loadLesseeStatement.mockResolvedValue(failed(403, "FORBIDDEN"));
    const b = await renderLessee();
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
    b.unmount();

    mocks.loadLesseeStatement.mockResolvedValue(failed(502));
    const c = await renderLessee();
    expect(screen.getByRole("alert")).toBeTruthy();
    c.unmount();

    render(<LesseeStatementLoading />);
    expect(screen.getByRole("status").textContent).toBe("Cargando la cuenta corriente");
    render(<LesseeStatementNotFound />);
    expect(screen.getByRole("link", { name: "Volver a contratos" })).toBeTruthy();
  });
});

describe("G11 · cuenta corriente del propietario", () => {
  it("un saldo por moneda: selector de moneda y pedido a la API con la moneda", async () => {
    mocks.loadOwnerStatement.mockResolvedValue({
      ok: true,
      data: ownerStatement({ currency: "USD", payable: 12_300 }),
    });
    const view = await renderOwner({ moneda: "USD" });
    expect(mocks.loadOwnerStatement.mock.calls[0]![1]).toBe("?currency=USD");
    expect(screen.getByText("Luis Ferreyra")).toBeTruthy();
    expect(screen.getByText("US$ 123,00", { selector: "strong" })).toBeTruthy();
    const chips = within(screen.getByRole("navigation", { name: "Moneda de la cuenta corriente" }));
    expect(chips.getByRole("link", { name: "Dólares (USD)" }).getAttribute("aria-current")).toBe(
      "true",
    );
    expect(chips.getByRole("link", { name: "Pesos (ARS)" }).getAttribute("href")).toBe(
      `/panel/gestion/cuenta-corriente/propietario/${uuid(4)}`,
    );
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("por defecto pesos; muestra una tarjeta por cuenta", async () => {
    mocks.loadOwnerStatement.mockResolvedValue({
      ok: true,
      data: ownerStatement({
        sections: [
          statementSection({}, { id: uuid(81), name: "Propietarios a liquidar" }),
          statementSection({}, { id: uuid(82), name: "Rentas devengadas" }),
        ],
      }),
    });
    await renderOwner();
    expect(mocks.loadOwnerStatement.mock.calls[0]![1]).toBe("?currency=ARS");
    expect(screen.getByRole("region", { name: "Propietarios a liquidar" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Rentas devengadas" })).toBeTruthy();
  });

  it("estado vacío, 403 del agente y 404", async () => {
    mocks.loadOwnerStatement.mockResolvedValue({
      ok: true,
      data: ownerStatement({ sections: [empty], payable: 0 }),
    });
    const a = await renderOwner();
    expect(screen.getByText("Todavía no hay movimientos")).toBeTruthy();
    a.unmount();

    mocks.loadOwnerStatement.mockResolvedValue(failed(403, "FORBIDDEN"));
    await renderOwner();
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();

    mocks.loadOwnerStatement.mockResolvedValue(failed(404));
    await expect(renderOwner()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
