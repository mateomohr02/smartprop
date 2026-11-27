import { EventEmitter } from "node:events";
import type { Request, Response } from "express";
import { describe, expect, it } from "vitest";
import { RateLimitedError } from "../../shared/ratelimit/rateLimit.middleware.js";
import { createUploadSlotGate } from "./documents.upload-gate.js";

function fakeResponse(userId: string | undefined, tenantId = "t1"): Response {
  const res = new EventEmitter() as unknown as Response;
  res.locals = (userId ? { session: { userId, tenantId } } : {}) as Response["locals"];
  return res;
}

function pass(gate: ReturnType<typeof createUploadSlotGate>, res: Response): unknown {
  let outcome: unknown = "pending";
  gate({} as Request, res, (error?: unknown) => {
    outcome = error ?? "ok";
  });
  return outcome;
}

describe("createUploadSlotGate (N1)", () => {
  it("rechaza con 429 al superar el cupo por usuario y no afecta a otro usuario", () => {
    const gate = createUploadSlotGate({ concurrency: 10, perUser: 2, perTenant: 99 });
    expect(pass(gate, fakeResponse("u1"))).toBe("ok");
    expect(pass(gate, fakeResponse("u1"))).toBe("ok");
    expect(pass(gate, fakeResponse("u1"))).toBeInstanceOf(RateLimitedError);
    expect(pass(gate, fakeResponse("u2"))).toBe("ok");
  });

  it("rechaza con 429 al superar el cupo por proceso, aunque sean usuarios distintos", () => {
    const gate = createUploadSlotGate({ concurrency: 2, perUser: 2, perTenant: 99 });
    expect(pass(gate, fakeResponse("u1"))).toBe("ok");
    expect(pass(gate, fakeResponse("u2"))).toBe("ok");
    expect(pass(gate, fakeResponse("u3"))).toBeInstanceOf(RateLimitedError);
  });

  it("rechaza con 429 al superar el cupo por tenant entre usuarios distintos, sin afectar a otro tenant", () => {
    const gate = createUploadSlotGate({ concurrency: 10, perUser: 5, perTenant: 2 });
    const first = fakeResponse("u1", "t1");
    expect(pass(gate, first)).toBe("ok");
    expect(pass(gate, fakeResponse("u2", "t1"))).toBe("ok");
    expect(pass(gate, fakeResponse("u3", "t1"))).toBeInstanceOf(RateLimitedError);
    expect(pass(gate, fakeResponse("u4", "t2"))).toBe("ok");
    first.emit("close");
    expect(pass(gate, fakeResponse("u3", "t1"))).toBe("ok");
  });

  it("el cupo se libera al cerrar la conexion sin terminar la respuesta (aborto del cliente)", () => {
    const gate = createUploadSlotGate({ concurrency: 1, perUser: 1, perTenant: 99 });
    const first = fakeResponse("u1");
    expect(pass(gate, first)).toBe("ok");
    expect(pass(gate, fakeResponse("u1"))).toBeInstanceOf(RateLimitedError);
    first.emit("close");
    expect(pass(gate, fakeResponse("u1"))).toBe("ok");
  });

  it("el cupo se libera una sola vez aunque lleguen `finish` y `close`", () => {
    const gate = createUploadSlotGate({ concurrency: 2, perUser: 2, perTenant: 99 });
    const first = fakeResponse("u1");
    const second = fakeResponse("u1");
    expect(pass(gate, first)).toBe("ok");
    expect(pass(gate, second)).toBe("ok");
    first.emit("finish");
    first.emit("close");
    // Si la liberacion se contara dos veces, el cupo del usuario quedaria en negativo y entrarian tres.
    expect(pass(gate, fakeResponse("u1"))).toBe("ok");
    expect(pass(gate, fakeResponse("u1"))).toBeInstanceOf(RateLimitedError);
  });

  it("sin sesion no toma cupo y rechaza", () => {
    const gate = createUploadSlotGate({ concurrency: 1, perUser: 1, perTenant: 99 });
    expect(pass(gate, fakeResponse(undefined))).toBeInstanceOf(RateLimitedError);
    expect(pass(gate, fakeResponse("u1"))).toBe("ok");
  });
});
