import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "./client";
import { ApiError } from "./errors";

const fetchMock = vi.fn<typeof fetch>();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.test/api/v1/");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://example.test/smartprop");
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("apiRequest", () => {
  it("devuelve data de la respuesta estandar y envia credenciales", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ status: "success", data: { id: 1 } }));

    await expect(apiRequest<{ id: number }>("/me")).resolves.toEqual({ id: 1 });

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://api.example.test/api/v1/me");
    expect(init?.credentials).toBe("include");
    expect(init?.method).toBe("GET");
  });

  it("serializa el body como JSON", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ status: "success", data: null }, 201));

    await apiRequest("leads", { method: "POST", body: { name: "Ana" } });

    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.body).toBe('{"name":"Ana"}');
    expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
  });

  it("convierte un error de red en ApiError de tipo network", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    const error = await apiRequest("me").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: "network", statusCode: 0 });
  });

  it("convierte la respuesta de error estandar en ApiError con codigo", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        { status: "fail", message: "Tu suscripcion esta vencida", code: "SUBSCRIPTION_BLOCKED" },
        403,
      ),
    );

    const error = await apiRequest("properties").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.statusCode).toBe(403);
    expect(apiError.code).toBe("SUBSCRIPTION_BLOCKED");
    expect(apiError.message).toBe("Tu suscripcion esta vencida");
    expect(apiError.isSubscriptionBlocked).toBe(true);
  });

  it("conserva errors de validacion", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        { status: "fail", message: "Datos invalidos", errors: [{ field: "email" }] },
        400,
      ),
    );

    const error = (await apiRequest("leads").catch((e: unknown) => e)) as ApiError;
    expect(error.errors).toEqual([{ field: "email" }]);
    expect(error.isSubscriptionBlocked).toBe(false);
  });

  it("da un mensaje generico si el error no sigue el formato estandar", async () => {
    fetchMock.mockResolvedValue(new Response("<html>502</html>", { status: 502 }));

    const error = (await apiRequest("me").catch((e: unknown) => e)) as ApiError;
    expect(error).toMatchObject({ kind: "http", statusCode: 502 });
    expect(error.message).toMatch(/inesperado/);
  });

  it("rechaza un 200 que no sigue el formato estandar", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ hola: "mundo" }));

    await expect(apiRequest("me")).rejects.toMatchObject({ kind: "invalid-response" });
  });

  it("no usa localStorage ni sessionStorage", async () => {
    const getItem = vi.fn();
    const setItem = vi.fn();
    const storage = { getItem, setItem, removeItem: vi.fn(), clear: vi.fn() };
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("sessionStorage", storage);
    fetchMock.mockResolvedValue(jsonResponse({ status: "success", data: 1 }));

    await apiRequest("me");

    expect(getItem).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
  });
});
