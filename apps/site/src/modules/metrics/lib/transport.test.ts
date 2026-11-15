import { describe, expect, it, vi } from "vitest";
import {
  EVENTS_ENDPOINT,
  SEARCH_ENDPOINT,
  postJson,
  sendEvents,
  sendSearch,
  type TransportEnv,
} from "./transport";

describe("transporte del beacon", () => {
  it("los endpoints son del propio sitio (ruta relativa, mismo origen)", () => {
    for (const endpoint of [EVENTS_ENDPOINT, SEARCH_ENDPOINT]) {
      expect(endpoint.startsWith("/")).toBe(true);
      expect(endpoint.startsWith("//")).toBe(false);
    }
    expect(EVENTS_ENDPOINT).toBe("/api/e");
  });

  it("usa sendBeacon con un Blob JSON", async () => {
    const sendBeacon = vi.fn(() => true);
    const fetchImpl = vi.fn();
    const ok = sendEvents([{ type: "page_view" }], {
      sendBeacon,
      fetch: fetchImpl,
    } as TransportEnv);
    expect(ok).toBe(true);
    const [url, blob] = sendBeacon.mock.calls[0] as unknown as [string, Blob];
    expect(url).toBe("/api/e");
    expect(blob.type).toBe("application/json");
    expect(JSON.parse(await blob.text())).toEqual({ events: [{ type: "page_view" }] });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("si sendBeacon lo rechaza usa fetch con keepalive y sin cookies", () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    const ok = sendSearch(
      { locale: "es", resultCount: 3 },
      { sendBeacon: () => false, fetch: fetchImpl as unknown as typeof fetch },
    );
    expect(ok).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/e/s");
    expect(init.keepalive).toBe(true);
    expect(init.credentials).toBe("omit");
    expect(init.method).toBe("POST");
  });

  it("si sendBeacon lanza cae a fetch", () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    const ok = postJson(
      "/api/e",
      { a: 1 },
      {
        sendBeacon: () => {
          throw new Error("bloqueado");
        },
        fetch: fetchImpl as unknown as typeof fetch,
      },
    );
    expect(ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("un fetch que falla no genera error sin manejar", async () => {
    const fetchImpl = vi.fn(() => Promise.reject(new TypeError("red")));
    expect(
      postJson(
        "/api/e",
        {},
        { sendBeacon: undefined, fetch: fetchImpl as unknown as typeof fetch },
      ),
    ).toBe(true);
    await Promise.resolve();
  });

  it("sin ningun medio de envio devuelve false y no lanza", () => {
    expect(postJson("/api/e", {}, {})).toBe(false);
  });

  it("un cuerpo que no se puede serializar no lanza", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(postJson("/api/e", circular, { sendBeacon: () => true })).toBe(false);
  });
});
