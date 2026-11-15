import { describe, expect, it } from "vitest";
import { UserLookupDtoSchema, UserLookupListResponseSchema } from "./index.js";

const USER_ID = "7d1c5f0e-2a3b-4c4d-8e9f-0a1b2c3d4e5f";
const TENANT_ID = "3f2b8a2e-6c1d-4f0a-9b7e-1a2b3c4d5e6f";

describe("UserLookupDto (reasignar)", () => {
  it("acepta { id, name } y una lista vacía o con usuarios", () => {
    expect(UserLookupDtoSchema.safeParse({ id: USER_ID, name: "Ana Pérez" }).success).toBe(true);
    expect(UserLookupListResponseSchema.safeParse([]).success).toBe(true);
    expect(UserLookupListResponseSchema.safeParse([{ id: USER_ID, name: "Ana" }]).success).toBe(
      true,
    );
  });

  it("solo expone id y name: descarta email, rol, estado y tenant", () => {
    const parsed = UserLookupDtoSchema.parse({
      id: USER_ID,
      name: "Ana",
      email: "ana@x.com",
      role: "owner",
      isActive: true,
      tenantId: TENANT_ID,
    });
    expect(parsed).toEqual({ id: USER_ID, name: "Ana" });
  });

  it("rechaza id inválido, nombre vacío y elementos mal formados", () => {
    expect(UserLookupDtoSchema.safeParse({ id: "x", name: "Ana" }).success).toBe(false);
    expect(UserLookupDtoSchema.safeParse({ id: USER_ID, name: "  " }).success).toBe(false);
    expect(UserLookupListResponseSchema.safeParse([{ id: USER_ID }]).success).toBe(false);
  });
});
