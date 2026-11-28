import { afterEach, describe, expect, it, vi } from "vitest";

const { callAction } = vi.hoisted(() => ({ callAction: vi.fn() }));
vi.mock("@/lib/api/server/action-call", () => ({ callAction }));

import { saveIndexValueAction } from "./indexes.actions";

afterEach(() => vi.clearAllMocks());

describe("saveIndexValueAction", () => {
  it("hace PUT a /admin/indexes/:series/:fecha con solo el valueE6", async () => {
    callAction.mockResolvedValue({ ok: true, data: {} });
    await saveIndexValueAction("icl", "2026-11-24", { valueE6: 8_123_456 });
    const [endpoint, options] = callAction.mock.calls[0] as [
      string,
      { method: string; body: unknown },
    ];
    expect(endpoint).toBe("/admin/indexes/icl/2026-11-24");
    expect(options.method).toBe("PUT");
    expect(options.body).toEqual({ valueE6: 8_123_456 });
  });

  it.each([
    ["serie desconocida", "uf", "2026-11-24", { valueE6: 1 }],
    ["IPC fuera del dia 1", "ipc", "2026-11-15", { valueE6: 1 }],
    ["fecha inexistente", "icl", "2026-02-31", { valueE6: 1 }],
    ["ruta manipulada", "icl", "../x", { valueE6: 1 }],
    ["valor cero", "icl", "2026-11-24", { valueE6: 0 }],
    ["valor negativo", "icl", "2026-11-24", { valueE6: -5 }],
    ["valor con decimales", "icl", "2026-11-24", { valueE6: 1.5 }],
    ["valor como texto", "icl", "2026-11-24", { valueE6: "8,5" }],
    ["sin valor", "icl", "2026-11-24", {}],
  ])("rechaza %s sin llamar a la API", async (_name, series, date, body) => {
    expect(await saveIndexValueAction(series, date, body)).toMatchObject({
      ok: false,
      kind: "validation",
    });
    expect(callAction).not.toHaveBeenCalled();
  });
});
