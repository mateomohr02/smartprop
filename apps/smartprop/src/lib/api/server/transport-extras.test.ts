import { z } from "zod";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GM2-08: el cliente de servidor admite cabeceras extra (`Idempotency-Key`), cuerpos `multipart/form-data` (subida de
 * documentos) y respuestas 204 sin cuerpo (borrados).
 */

const jar = vi.hoisted(() => ({ cookies: new Map<string, string>() }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.cookies.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: () => undefined,
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));

import { authedRequest } from "./authed";
import { callApi } from "./transport";

const fetchMock = vi.fn<typeof fetch>();

beforeAll(() => {
  process.env.NEXT_PUBLIC_API_URL = "https://api.example.test/api/v1";
  process.env.NEXT_PUBLIC_APP_URL = "https://example.test/smartprop";
});
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  jar.cookies.set("sp_access", "a".repeat(20));
});
afterEach(() => {
  fetchMock.mockReset();
  jar.cookies.clear();
  vi.unstubAllGlobals();
});

const sent = () => {
  const [url, init] = fetchMock.mock.calls.at(-1) ?? [];
  return { url: String(url), init: init as RequestInit & { headers: Record<string, string> } };
};

describe("callApi · cabeceras extra y multipart", () => {
  it("manda la Idempotency-Key junto al cuerpo JSON, sin pisar Authorization ni Accept", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ status: "success", data: null })));
    await callApi("/management/contracts/x/deposit/receive", {
      method: "POST",
      body: { a: 1 },
      bearer: "tok",
      headers: {
        "Idempotency-Key": "clave-123",
        Authorization: "Bearer otro",
        Accept: "text/plain",
      },
    });
    const { url, init } = sent();
    expect(url).toBe("https://api.example.test/api/v1/management/contracts/x/deposit/receive");
    expect(init.headers["Idempotency-Key"]).toBe("clave-123");
    expect(init.headers.Authorization).toBe("Bearer tok");
    expect(init.headers.Accept).toBe("application/json");
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(init.body).toBe('{"a":1}');
  });

  it("con FormData no fija Content-Type (lo arma fetch con el boundary) y manda el cuerpo tal cual", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ status: "success", data: null })));
    const form = new FormData();
    form.set("kind", "contract");
    form.set("file", new File(["%PDF-1.7"], "a.pdf", { type: "application/pdf" }));
    await callApi("/management/documents", { method: "POST", formData: form, bearer: "tok" });
    const { init } = sent();
    expect(init.body).toBe(form);
    expect(init.headers["Content-Type"]).toBeUndefined();
    expect(init.headers.Authorization).toBe("Bearer tok");
  });
});

describe("authedRequest · respuestas 204", () => {
  it("un borrado sin cuerpo se lee como null", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(
      authedRequest("/management/documents/x", {
        method: "DELETE",
        schema: z.null(),
        context: "action",
      }),
    ).resolves.toBeNull();
  });

  it("las cabeceras extra llegan a la API en el primer intento", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ status: "success", data: { ok: true } })),
    );
    const data = await authedRequest("/management/contracts/x/deposit/return", {
      method: "POST",
      body: { a: 1 },
      headers: { "Idempotency-Key": "clave-456" },
      schema: z.object({ ok: z.boolean() }),
      context: "action",
    });
    expect(data).toEqual({ ok: true });
    expect(sent().init.headers["Idempotency-Key"]).toBe("clave-456");
  });

  it("los errores siguen lanzando ApiError con el codigo de dominio", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ status: "fail", code: "CONTRACT_OVERLAP", message: "x" }), {
        status: 409,
      }),
    );
    await expect(
      authedRequest("/management/contracts/x/activate", {
        method: "POST",
        body: {},
        schema: z.null(),
        context: "action",
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: "CONTRACT_OVERLAP" });
  });
});
