import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ApiErrorResponseSchema,
  ApiErrorSchema,
  ApiFailSchema,
  apiSuccessSchema,
} from "./index.js";

describe("apiSuccessSchema", () => {
  const schema = apiSuccessSchema(z.object({ id: z.string() }));

  it("acepta { status, data } y message opcional", () => {
    expect(schema.safeParse({ status: "success", data: { id: "1" } }).success).toBe(true);
    expect(schema.safeParse({ status: "success", data: { id: "1" }, message: "ok" }).success).toBe(
      true,
    );
  });

  it("rechaza data inválida o un status distinto", () => {
    expect(schema.safeParse({ status: "success", data: { id: 1 } }).success).toBe(false);
    expect(schema.safeParse({ status: "fail", data: { id: "1" } }).success).toBe(false);
    expect(schema.safeParse({ status: "success" }).success).toBe(false);
  });
});

describe("ApiFail / ApiError", () => {
  it("fail acepta code opcional y errores por campo", () => {
    expect(ApiFailSchema.safeParse({ status: "fail", message: "No encontrado" }).success).toBe(
      true,
    );
    expect(
      ApiFailSchema.safeParse({
        status: "fail",
        message: "Tu suscripción está vencida",
        code: "SUBSCRIPTION_BLOCKED",
      }).success,
    ).toBe(true);
    expect(
      ApiFailSchema.safeParse({
        status: "fail",
        message: "Datos inválidos",
        code: "VALIDATION_ERROR",
        errors: [{ field: "email", message: "El email no es válido" }],
      }).success,
    ).toBe(true);
  });

  it("fail rechaza un code desconocido, errors mal formados o status error", () => {
    expect(ApiFailSchema.safeParse({ status: "fail", message: "x", code: "NOPE" }).success).toBe(
      false,
    );
    expect(
      ApiFailSchema.safeParse({ status: "fail", message: "x", errors: [{ field: "a" }] }).success,
    ).toBe(false);
    expect(ApiFailSchema.safeParse({ status: "error", message: "x" }).success).toBe(false);
  });

  it("error (5xx) acepta INTERNAL_ERROR y exige message", () => {
    expect(
      ApiErrorSchema.safeParse({
        status: "error",
        message: "Error interno",
        code: "INTERNAL_ERROR",
      }).success,
    ).toBe(true);
    expect(ApiErrorSchema.safeParse({ status: "error" }).success).toBe(false);
  });

  it("la unión discrimina por status", () => {
    expect(ApiErrorResponseSchema.safeParse({ status: "fail", message: "x" }).success).toBe(true);
    expect(ApiErrorResponseSchema.safeParse({ status: "error", message: "x" }).success).toBe(true);
    expect(ApiErrorResponseSchema.safeParse({ status: "success", message: "x" }).success).toBe(
      false,
    );
  });
});
