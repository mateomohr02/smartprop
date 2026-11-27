import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";

const { authedRequest } = vi.hoisted(() => ({ authedRequest: vi.fn() }));
vi.mock("@/lib/api/server/authed", () => ({ authedRequest }));
// `cache` de React solo memoiza dentro de un render: en la prueba se usa la funcion tal cual.
vi.mock("react", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, cache: <T>(fn: T) => fn };
});

import { loadManagementAvailability, loadPanelFeatures } from "./availability";

afterEach(() => vi.clearAllMocks());

function http(statusCode: number, code?: string) {
  return new ApiError("x", { kind: "http", statusCode, ...(code ? { code } : {}) });
}

function pathsCalled(): string[] {
  return authedRequest.mock.calls.map((call) => call[0] as string);
}

describe("loadManagementAvailability", () => {
  it("la sesion trae `management`: on, sin llamada de prueba", async () => {
    authedRequest.mockResolvedValue({ tenant: { features: ["management", "blog"] } });
    expect(await loadManagementAvailability("/panel")).toBe("on");
    expect(pathsCalled()).toEqual(["/session"]);
  });

  it("la sesion trae features sin `management`: off, sin llamada de prueba", async () => {
    authedRequest.mockResolvedValue({ tenant: { features: ["blog"] } });
    expect(await loadManagementAvailability("/panel")).toBe("off");
    expect(pathsCalled()).toEqual(["/session"]);
  });

  it("claves desconocidas de la API se ignoran", async () => {
    authedRequest.mockResolvedValue({ tenant: { features: ["algo_nuevo", "management"] } });
    expect(await loadManagementAvailability("/panel")).toBe("on");
  });

  it("la sesion no trae `features`: usa la llamada de prueba (on)", async () => {
    authedRequest.mockResolvedValueOnce({ tenant: { timezone: "America/Argentina/Cordoba" } });
    authedRequest.mockResolvedValueOnce({ items: [] });
    expect(await loadManagementAvailability("/panel")).toBe("on");
    expect(pathsCalled()).toEqual(["/session", "/management/people?pageSize=1"]);
  });

  it("respaldo: 403 FEATURE_NOT_AVAILABLE es off", async () => {
    authedRequest.mockResolvedValueOnce({ tenant: {} });
    authedRequest.mockRejectedValueOnce(http(403, "FEATURE_NOT_AVAILABLE"));
    expect(await loadManagementAvailability("/panel")).toBe("off");
  });

  it("respaldo: otro fallo es unknown", async () => {
    authedRequest.mockResolvedValueOnce({ tenant: {} });
    authedRequest.mockRejectedValueOnce(http(500));
    expect(await loadManagementAvailability("/panel")).toBe("unknown");
  });

  it("la sesion falla (5xx): cae al respaldo", async () => {
    authedRequest.mockRejectedValueOnce(http(503));
    authedRequest.mockResolvedValueOnce({ items: [] });
    expect(await loadManagementAvailability("/panel")).toBe("on");
  });
});

describe("loadPanelFeatures", () => {
  it("devuelve `management` solo con la gestion habilitada", async () => {
    authedRequest.mockResolvedValueOnce({ tenant: { features: ["management"] } });
    expect(await loadPanelFeatures("/panel")).toEqual(["management"]);
    authedRequest.mockResolvedValueOnce({ tenant: { features: [] } });
    expect(await loadPanelFeatures("/panel")).toEqual([]);
  });
});
