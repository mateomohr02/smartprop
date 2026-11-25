import { afterEach, describe, expect, it, vi } from "vitest";
import { uuid } from "@/test/admin";

const { callAction } = vi.hoisted(() => ({ callAction: vi.fn() }));
vi.mock("@/lib/api/server/action-call", () => ({ callAction }));

import {
  clearTenantComplimentaryAction,
  setTenantComplimentaryAction,
} from "./complimentary.actions";

afterEach(() => vi.clearAllMocks());

const TENANT = uuid(1);

describe("setTenantComplimentaryAction", () => {
  it("hace PUT a la ruta del tenant con solo el motivo recortado", async () => {
    callAction.mockResolvedValue({ ok: true, data: {} });
    await setTenantComplimentaryAction(TENANT, { reason: "  Acuerdo comercial  " });
    const [endpoint, options] = callAction.mock.calls[0] as [
      string,
      { method: string; body: unknown },
    ];
    expect(endpoint).toBe(`/admin/tenants/${TENANT}/complimentary`);
    expect(options.method).toBe("PUT");
    expect(options.body).toEqual({ reason: "Acuerdo comercial" });
  });

  it.each([
    ["muy corto", { reason: "ab" }],
    ["muy largo", { reason: "x".repeat(201) }],
    ["con caracteres de control", { reason: "motivo\u0000raro" }],
    ["con un tenantId en el cuerpo", { reason: "Acuerdo comercial", tenantId: TENANT }],
    ["sin motivo", {}],
  ])("rechaza un motivo %s sin llamar a la API", async (_name, input) => {
    expect(await setTenantComplimentaryAction(TENANT, input)).toMatchObject({
      ok: false,
      kind: "validation",
    });
    expect(callAction).not.toHaveBeenCalled();
  });

  it("un id que no es uuid no llega a la API", async () => {
    expect(await setTenantComplimentaryAction("../x", { reason: "Acuerdo" })).toMatchObject({
      ok: false,
    });
    expect(callAction).not.toHaveBeenCalled();
  });
});

describe("clearTenantComplimentaryAction", () => {
  it("hace DELETE a la ruta del tenant sin cuerpo", async () => {
    callAction.mockResolvedValue({ ok: true, data: {} });
    await clearTenantComplimentaryAction(TENANT);
    const [endpoint, options] = callAction.mock.calls[0] as [
      string,
      { method: string; body?: unknown },
    ];
    expect(endpoint).toBe(`/admin/tenants/${TENANT}/complimentary`);
    expect(options.method).toBe("DELETE");
    expect(options.body).toBeUndefined();
  });

  it("un id que no es uuid no llega a la API", async () => {
    expect(await clearTenantComplimentaryAction("nope")).toMatchObject({ ok: false });
    expect(callAction).not.toHaveBeenCalled();
  });
});
