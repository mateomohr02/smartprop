import { describe, expect, it, vi } from "vitest";
import { LEADS_ENDPOINT, parseSubmitState, submitInquiry } from "./submit";

const reply = (state: unknown, status = 200) => new Response(JSON.stringify({ state }), { status });

describe("parseSubmitState", () => {
  it("exito", () => {
    expect(parseSubmitState({ state: { status: "success" } })).toEqual({ status: "success" });
  });

  it("limitado con y sin segundos", () => {
    expect(parseSubmitState({ state: { status: "rate_limited", retryAfterSeconds: 90 } })).toEqual({
      status: "rate_limited",
      retryAfterSeconds: 90,
    });
    expect(
      parseSubmitState({ state: { status: "rate_limited", retryAfterSeconds: null } }),
    ).toEqual({ status: "rate_limited", retryAfterSeconds: null });
    expect(parseSubmitState({ state: { status: "rate_limited", retryAfterSeconds: "x" } })).toEqual(
      {
        status: "rate_limited",
        retryAfterSeconds: null,
      },
    );
  });

  it("validacion con errores por campo; una lista mal formada queda vacia", () => {
    expect(
      parseSubmitState({
        state: {
          status: "error",
          reason: "validation",
          fieldErrors: [{ field: "email", message: "x" }],
        },
      }),
    ).toEqual({
      status: "error",
      reason: "validation",
      fieldErrors: [{ field: "email", message: "x" }],
    });
    expect(
      parseSubmitState({
        state: { status: "error", reason: "validation", fieldErrors: [{ campo: 1 }] },
      }),
    ).toEqual({ status: "error", reason: "validation", fieldErrors: [] });
  });

  it("todo lo demas es 'unavailable' (nunca se pierde la intencion de contacto)", () => {
    const unavailable = { status: "error", reason: "unavailable" };
    for (const junk of [
      null,
      {},
      { state: null },
      { state: { status: "sending" } },
      { state: { status: "idle" } },
      { state: { status: "error", reason: "otra" } },
      "texto",
    ]) {
      expect(parseSubmitState(junk)).toEqual(unavailable);
    }
  });
});

describe("submitInquiry", () => {
  it("POST JSON al servidor del sitio, mismo origen y sin cookies", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(reply({ status: "success" })));
    const state = await submitInquiry({ name: "Ana" }, fetchImpl as unknown as typeof fetch);
    expect(state).toEqual({ status: "success" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(LEADS_ENDPOINT);
    expect(url.startsWith("/")).toBe(true);
    expect(url.startsWith("//")).toBe(false);
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("omit");
    expect(JSON.parse(init.body as string)).toEqual({ name: "Ana" });
  });

  it("429 → limitado con los segundos", async () => {
    const fetchImpl = () =>
      Promise.resolve(reply({ status: "rate_limited", retryAfterSeconds: 300 }, 429));
    await expect(submitInquiry({}, fetchImpl as unknown as typeof fetch)).resolves.toEqual({
      status: "rate_limited",
      retryAfterSeconds: 300,
    });
  });

  it("red caida, timeout o cuerpo que no es JSON → 'unavailable'", async () => {
    const down = () => Promise.reject(new TypeError("fallo"));
    expect(await submitInquiry({}, down as unknown as typeof fetch)).toEqual({
      status: "error",
      reason: "unavailable",
    });
    const html = () => Promise.resolve(new Response("<html>502</html>", { status: 502 }));
    expect(await submitInquiry({}, html as unknown as typeof fetch)).toEqual({
      status: "error",
      reason: "unavailable",
    });
  });
});
