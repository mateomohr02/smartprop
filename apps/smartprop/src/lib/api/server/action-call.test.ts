import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ApiError } from "../errors";

const { authedRequest } = vi.hoisted(() => ({ authedRequest: vi.fn() }));
vi.mock("./authed", () => ({ authedRequest }));

import { callAction } from "./action-call";

const schema = z.object({ ok: z.boolean() });

afterEach(() => authedRequest.mockReset());

describe("callAction", () => {
  it("devuelve los datos en una llamada exitosa y siempre en contexto de accion", async () => {
    authedRequest.mockResolvedValue({ ok: true });
    await expect(callAction("/x", { schema })).resolves.toEqual({ ok: true, data: { ok: true } });
    expect(authedRequest).toHaveBeenCalledWith(
      "/x",
      expect.objectContaining({ context: "action" }),
    );
  });

  it.each([
    [403, undefined, "forbidden"],
    [404, undefined, "not_found"],
    [409, "LISTING_CLOSED", "conflict"],
    [422, "PUBLISH_VALIDATION_FAILED", "validation"],
    [429, undefined, "rate_limited"],
    [503, undefined, "unavailable"],
    [500, undefined, "unknown"],
  ])("HTTP %i %s -> %s, con el codigo de dominio", async (statusCode, code, kind) => {
    authedRequest.mockRejectedValue(new ApiError("texto", { kind: "http", statusCode, code }));
    const result = await callAction("/x", { schema });
    expect(result).toMatchObject({ ok: false, kind, statusCode, ...(code ? { code } : {}) });
  });

  it("un 429 conserva el Retry-After y los demas fallos no lo traen", async () => {
    authedRequest.mockRejectedValue(
      new ApiError("mucho", { kind: "http", statusCode: 429, retryAfterSeconds: 90 }),
    );
    expect(await callAction("/x", { schema })).toMatchObject({
      ok: false,
      kind: "rate_limited",
      retryAfterSeconds: 90,
    });
    authedRequest.mockRejectedValue(new ApiError("mucho", { kind: "http", statusCode: 429 }));
    expect(await callAction("/x", { schema })).not.toHaveProperty("retryAfterSeconds");
    authedRequest.mockRejectedValue(new ApiError("x", { kind: "http", statusCode: 404 }));
    expect(await callAction("/x", { schema })).not.toHaveProperty("retryAfterSeconds");
  });

  it("FEATURE_NOT_AVAILABLE es 'bloqueado por plan' aunque sea 403", async () => {
    authedRequest.mockRejectedValue(
      new ApiError("plan", { kind: "http", statusCode: 403, code: "FEATURE_NOT_AVAILABLE" }),
    );
    expect(await callAction("/x", { schema })).toMatchObject({ ok: false, kind: "feature" });
  });

  it("conserva solo los errores por campo bien formados", async () => {
    authedRequest.mockRejectedValue(
      new ApiError("v", {
        kind: "http",
        statusCode: 422,
        code: "PUBLISH_VALIDATION_FAILED",
        errors: [
          { field: "listing.priceAmount", message: "Falta", code: "PRICE_REQUIRED" },
          { field: "solo-campo" },
          "texto suelto",
        ],
      }),
    );
    const result = await callAction("/x", { schema });
    expect(result).toMatchObject({
      ok: false,
      fieldErrors: [{ field: "listing.priceAmount", message: "Falta", code: "PRICE_REQUIRED" }],
    });
  });

  it("un error de red es 'no disponible'", async () => {
    authedRequest.mockRejectedValue(new ApiError("red", { kind: "network" }));
    expect(await callAction("/x", { schema })).toMatchObject({ ok: false, kind: "unavailable" });
  });

  it("lo que no es un ApiError (por ejemplo, un redirect de sesion o de pago) no se atrapa", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    authedRequest.mockRejectedValue(redirect);
    await expect(callAction("/x", { schema })).rejects.toBe(redirect);
  });
});
