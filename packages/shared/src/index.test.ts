import { describe, expect, it } from "vitest";
import * as shared from "./index.js";

describe("@smartprop/shared", () => {
  it("expone el contrato del núcleo multi-tenant", () => {
    expect(shared.LoginSchema).toBeDefined();
    expect(shared.UserRoleSchema).toBeDefined();
    expect(shared.TenantDtoSchema).toBeDefined();
    expect(shared.apiSuccessSchema).toBeTypeOf("function");
  });
});
