import { describe, expect, it } from "vitest";
import { TransferOwnershipFormSchema } from "./transfer-ownership-form.schema";

const ID = "7d1c5f0e-2a3b-4c4d-8e9f-0a1b2c3d4e5f";

describe("TransferOwnershipFormSchema", () => {
  it("acepta usuario, contraseña y confirmacion", () => {
    expect(
      TransferOwnershipFormSchema.safeParse({ userId: ID, password: "x", confirm: true }).success,
    ).toBe(true);
  });

  it("rechaza sin confirmar, sin contraseña y sin usuario", () => {
    expect(
      TransferOwnershipFormSchema.safeParse({ userId: ID, password: "x", confirm: false }).success,
    ).toBe(false);
    expect(
      TransferOwnershipFormSchema.safeParse({ userId: ID, password: "", confirm: true }).success,
    ).toBe(false);
    expect(
      TransferOwnershipFormSchema.safeParse({ userId: "", password: "x", confirm: true }).success,
    ).toBe(false);
  });
});
