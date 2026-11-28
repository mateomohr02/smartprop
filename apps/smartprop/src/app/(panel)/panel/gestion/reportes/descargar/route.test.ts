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
    new NextRequest(`http://localhost:3001/smartprop/panel/gestion/reportes/descargar?${query}`, {
      headers,
      nextConfig: { basePath: "/smartprop" },
    }),
  );
}

const csv = (body = "fecha,asiento\n2026-09-01,x\n") =>
  new Response(body, { status: 200, headers: { "Content-Type": "text/csv; charset=utf-8" } });
const error = (status: number, code: string) =>
  new Response(JSON.stringify({ status: "error", code, message: "x" }), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const location = (response: Response) => response.headers.get("location");

describe("descarga de reportes en CSV · proxy autenticado", () => {
  it("libro diario: pide el archivo a la API con el token y lo entrega como descarga, sin tocarlo", async () => {
    fetchMock.mockResolvedValue(csv("fecha\n'=CMD()\n"));
    const response = await call("reporte=libro&desde=2026-09-01&hasta=2026-09-30");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="libro-diario-2026-09-01_2026-09-30.csv"',
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toBe("fecha\n'=CMD()\n");
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      "https://api.example.test/api/v1/management/reports/ledger.csv?from=2026-09-01&to=2026-09-30",
    );
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token-de-prueba");
  });

  it("morosidad: manda los filtros con format=csv y sin paginar", async () => {
    fetchMock.mockResolvedValue(csv());
    const response = await call("reporte=morosidad&moneda=ARS&dias=30&fecha=2026-11-01&pagina=3");
    expect(response.headers.get("content-disposition")).toContain("morosidad.csv");
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "https://api.example.test/api/v1/management/reports/delinquency?asOf=2026-11-01&minDays=30&currency=ARS&format=csv",
    );
  });

  it("contratos vigentes: format=csv con la moneda", async () => {
    fetchMock.mockResolvedValue(csv());
    const response = await call("reporte=contratos&moneda=USD");
    expect(response.headers.get("content-disposition")).toContain("contratos-vigentes.csv");
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "https://api.example.test/api/v1/management/reports/active-contracts?currency=USD&format=csv",
    );
  });

  it("rango de más de 366 días: no llama a la API y vuelve a la pantalla con el aviso (D48 O-60)", async () => {
    const response = await call("reporte=libro&desde=2025-01-01&hasta=2026-11-01");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(location(response)).toBe(
      "https://example.test/smartprop/panel/gestion/reportes?reporte=libro&desde=2025-01-01&hasta=2026-11-01&aviso=rango",
    );
  });

  it("exactamente 366 días se acepta; 367 no", async () => {
    fetchMock.mockResolvedValue(csv());
    expect((await call("reporte=libro&desde=2025-12-31&hasta=2026-12-31")).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await call("reporte=libro&desde=2025-12-30&hasta=2026-12-31");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("libro sin fechas o con fechas que no existen: vuelve con aviso, sin llamar a la API", async () => {
    for (const query of ["reporte=libro", "reporte=libro&desde=2026-02-30&hasta=2026-03-01"]) {
      const response = await call(query);
      expect(location(response)).toContain("aviso=rango");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("422 de la API (otro motivo de validación): aviso de rango", async () => {
    fetchMock.mockResolvedValue(error(422, "VALIDATION_ERROR"));
    const response = await call("reporte=libro&desde=2026-09-01&hasta=2026-09-30");
    expect(location(response)).toContain("aviso=rango");
  });

  it("429: la sexta descarga del libro en una hora avisa del tope", async () => {
    fetchMock.mockResolvedValue(error(429, "RATE_LIMITED"));
    const response = await call("reporte=libro&desde=2026-09-01&hasta=2026-09-30");
    expect(location(response)).toContain("aviso=limite");
  });

  it("403 por rol y 403 por plan se distinguen; el panel bloqueado por pago va a la pantalla de pago", async () => {
    fetchMock.mockResolvedValueOnce(error(403, "FORBIDDEN"));
    expect(location(await call("reporte=contratos"))).toContain("aviso=permiso");
    fetchMock.mockResolvedValueOnce(error(403, "FEATURE_NOT_AVAILABLE"));
    expect(location(await call("reporte=contratos"))).toContain("aviso=plan");
    fetchMock.mockResolvedValueOnce(error(403, "SUBSCRIPTION_BLOCKED"));
    expect(location(await call("reporte=contratos"))).toBe(
      "https://example.test/smartprop/sesion/bloqueada",
    );
  });

  it("sin token o con 401: pasa por la renovación de sesión y vuelve a la pantalla", async () => {
    const noToken = await call("reporte=contratos", { access: null });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(location(noToken)).toBe(
      `https://example.test/smartprop/sesion/renovar?next=${encodeURIComponent("/panel/gestion/reportes?reporte=contratos")}`,
    );
    fetchMock.mockResolvedValue(error(401, "UNAUTHORIZED"));
    const expired = await call("reporte=contratos");
    expect(location(expired)).toContain("/sesion/renovar?next=");
  });

  it("fallo de red y error del servidor", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(location(await call("reporte=contratos"))).toContain("aviso=red");
    fetchMock.mockResolvedValueOnce(error(500, "INTERNAL_ERROR"));
    expect(location(await call("reporte=contratos"))).toContain("aviso=falla");
  });

  it("una respuesta 200 que no es CSV no se entrega como archivo", async () => {
    fetchMock.mockResolvedValue(
      new Response("<html>", { status: 200, headers: { "Content-Type": "text/html" } }),
    );
    expect(location(await call("reporte=contratos"))).toContain("aviso=falla");
  });

  it("un pedido que no viene de la propia app (otro sitio) no baja nada ni gasta el tope", async () => {
    for (const site of ["cross-site", "same-site", null]) {
      const response = await call("reporte=libro&desde=2026-09-01&hasta=2026-09-30", { site });
      expect(response.status).toBe(307);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
