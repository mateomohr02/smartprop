import { NextRequest } from "next/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ cookies: new Map<string, string>() }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.cookies.get(name);
      return value === undefined ? undefined : { name, value };
    },
  }),
}));

import { GET } from "./route";

const fetchMock = vi.fn<typeof fetch>();

beforeAll(() => {
  process.env.NEXT_PUBLIC_API_URL = "https://api.example.test/api/v1";
  process.env.NEXT_PUBLIC_APP_URL = "https://example.test/smartprop";
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  jar.cookies.clear();
});

function call(query: string, options: { site?: string | null; access?: string | null } = {}) {
  vi.stubGlobal("fetch", fetchMock);
  if (options.access !== null) jar.cookies.set("sp_access", options.access ?? "token-de-prueba");
  const headers: Record<string, string> = {};
  if (options.site !== null) headers["sec-fetch-site"] = options.site ?? "same-origin";
  return GET(
    new NextRequest(`http://localhost:3001/smartprop/panel/gestion/importar/plantilla?${query}`, {
      headers,
      nextConfig: { basePath: "/smartprop" },
    }),
  );
}

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const file = (type: string, body = "contenido") =>
  new Response(body, { status: 200, headers: { "Content-Type": type } });
const error = (status: number, code: string) =>
  new Response(JSON.stringify({ status: "error", code, message: "x" }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const location = (response: Response) => response.headers.get("location");

describe("descarga de la plantilla de importacion · proxy autenticado", () => {
  it("Excel: pide el archivo a la API con el token y lo entrega como descarga", async () => {
    fetchMock.mockResolvedValue(file(XLSX));
    const response = await call("formato=xlsx");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(XLSX);
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="plantilla-importacion.xlsx"',
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toBe("contenido");
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      "https://api.example.test/api/v1/management/imports/template?format=xlsx",
    );
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token-de-prueba");
  });

  it("CSV: se baja con su tipo y su nombre", async () => {
    fetchMock.mockResolvedValue(file("text/csv; charset=utf-8"));
    const response = await call("formato=csv");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="plantilla-importacion.csv"',
    );
  });

  it("un formato que no existe o un pedido de otro sitio vuelve a la pantalla sin llamar a la API", async () => {
    expect(location(await call("formato=pdf"))).toBe(
      "https://example.test/smartprop/panel/gestion/importar",
    );
    expect(location(await call("formato=csv", { site: "cross-site" }))).toBe(
      "https://example.test/smartprop/panel/gestion/importar",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sin sesion pasa por renovar y vuelve a la pantalla", async () => {
    const response = await call("formato=csv", { access: null });
    expect(location(response)).toBe(
      "https://example.test/smartprop/sesion/renovar?next=%2Fpanel%2Fgestion%2Fimportar",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("el 401 de la API pasa por renovar; el pago vencido lleva al pago", async () => {
    fetchMock.mockResolvedValueOnce(error(401, "UNAUTHORIZED"));
    expect(location(await call("formato=csv"))).toContain("/sesion/renovar");
    fetchMock.mockResolvedValueOnce(error(403, "SUBSCRIPTION_BLOCKED"));
    expect(location(await call("formato=csv"))).toBe(
      "https://example.test/smartprop/sesion/bloqueada",
    );
  });

  it("403 de rol, feature apagada, 5xx y red caida vuelven con su aviso", async () => {
    fetchMock.mockResolvedValueOnce(error(403, "FORBIDDEN"));
    expect(location(await call("formato=csv"))).toContain("aviso=permiso");
    fetchMock.mockResolvedValueOnce(error(403, "FEATURE_NOT_AVAILABLE"));
    expect(location(await call("formato=csv"))).toContain("aviso=plan");
    fetchMock.mockResolvedValueOnce(error(500, "INTERNAL"));
    expect(location(await call("formato=csv"))).toContain("aviso=falla");
    fetchMock.mockRejectedValueOnce(new Error("red"));
    expect(location(await call("formato=csv"))).toContain("aviso=red");
  });

  it("un 200 con otro tipo de contenido no se entrega", async () => {
    fetchMock.mockResolvedValue(file("text/html"));
    expect(location(await call("formato=xlsx"))).toContain("aviso=falla");
  });
});
