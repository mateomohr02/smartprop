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

  it("GoogleExchange: ticket de texto con largo acotado", () => {
    expect(GoogleExchangeSchema.safeParse({ ticket: "t".repeat(40) }).success).toBe(true);
    expect(GoogleExchangeSchema.safeParse({ ticket: "corto" }).success).toBe(false);
    expect(GoogleExchangeSchema.safeParse({ ticket: "t".repeat(301) }).success).toBe(false);
    expect(GoogleExchangeSchema.safeParse({}).success).toBe(false);
    expect(GoogleExchangeSchema.safeParse({ ticket: 123 }).success).toBe(false);
  });
});
