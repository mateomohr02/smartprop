import { describe, expect, it } from "vitest";
import { AuthProvidersSchema, GoogleExchangeSchema } from "./google.schema.js";

describe("contratos de Google (D28)", () => {
  it("AuthProviders: solo un booleano", () => {
    expect(AuthProvidersSchema.parse({ google: true })).toEqual({ google: true });
    expect(AuthProvidersSchema.parse({ google: false })).toEqual({ google: false });
    expect(AuthProvidersSchema.safeParse({}).success).toBe(false);
    expect(AuthProvidersSchema.safeParse({ google: "true" }).success).toBe(false);
  });

  it("AuthProviders no deja pasar campos extra (nada de secretos ni client id)", () => {
    expect(AuthProvidersSchema.parse({ google: true, clientId: "x", secret: "y" })).toEqual({
      google: true,
    });
  });

  it("GoogleExchange: ticket de texto con largo acotado y binding de 43 caracteres base64url", () => {
    const binding = "b".repeat(43);
    expect(GoogleExchangeSchema.safeParse({ ticket: "t".repeat(40), binding }).success).toBe(true);
    expect(GoogleExchangeSchema.safeParse({ ticket: "corto", binding }).success).toBe(false);
    expect(GoogleExchangeSchema.safeParse({ ticket: "t".repeat(401), binding }).success).toBe(
      false,
    );
    expect(GoogleExchangeSchema.safeParse({ binding }).success).toBe(false);
    expect(GoogleExchangeSchema.safeParse({ ticket: 123, binding }).success).toBe(false);
  });

  it("GoogleExchange: sin binding, o con uno mal formado, no valida", () => {
    const ticket = "t".repeat(40);
    expect(GoogleExchangeSchema.safeParse({ ticket }).success).toBe(false);
    for (const binding of [
      "",
      "b".repeat(42),
      "b".repeat(44),
      "b".repeat(42) + "=",
      "b".repeat(42) + "!",
      5,
    ]) {
      expect(GoogleExchangeSchema.safeParse({ ticket, binding }).success, String(binding)).toBe(
        false,
      );
    }
  });
});
