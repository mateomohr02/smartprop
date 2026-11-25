import { describe, expect, it, vi } from "vitest";
import { revalidateMap, workerEnv } from "./env.js";
import { requeueFailedRevalidations, type Queryable } from "./requeue.js";
import { newState, newTenantState } from "./state.js";
import { mapFingerprint, workerNeedsRestart } from "./worker-restart.js";

const proc = (fingerprint?: string) => ({
  pid: 1234,
  match: "dist/worker/worker.js",
  ...(fingerprint ? { fingerprint } : {}),
});

describe("reinicio del worker cuando cambia el mapa de revalidacion", () => {
  it("la huella es estable para el mismo mapa y distinta si aparece un tenant", () => {
    const withoutAltos = newState(7100);
    delete withoutAltos.tenants.altos;
    const full = newState(7100);
    expect(mapFingerprint(revalidateMap(full))).toBe(mapFingerprint(revalidateMap(full)));
    expect(mapFingerprint(revalidateMap(withoutAltos))).not.toBe(
      mapFingerprint(revalidateMap(full)),
    );
  });

  it("el worker recibe exactamente el mapa que se huella", () => {
    const state = newState(7100);
    expect(workerEnv(state)["DEMO_REVALIDATE_MAP"]).toBe(revalidateMap(state));
  });

  it("reinicia si esta vivo con una huella distinta (mapa viejo)", () => {
    const fp = mapFingerprint("nuevo");
    expect(workerNeedsRestart(proc(mapFingerprint("viejo")), true, fp)).toBe(true);
  });

  it("reinicia si esta vivo y no tiene huella (lo lanzo una version anterior del CLI)", () => {
    expect(workerNeedsRestart(proc(), true, mapFingerprint("nuevo"))).toBe(true);
  });

  it("no toca un worker vivo con la huella vigente", () => {
    const fp = mapFingerprint("igual");
    expect(workerNeedsRestart(proc(fp), true, fp)).toBe(false);
  });

  it("no reinicia (solo arranca) si esta caido o nunca se lanzo", () => {
    const fp = mapFingerprint("x");
    expect(workerNeedsRestart(proc("otra"), false, fp)).toBe(false);
    expect(workerNeedsRestart(undefined, false, fp)).toBe(false);
  });

  it("un tenant nuevo en el estado cambia el mapa de un worker ya registrado", () => {
    const state = newState(7100);
    delete state.tenants.altos;
    const launched = mapFingerprint(revalidateMap(state));
    state.tenants.altos = newTenantState();
    expect(workerNeedsRestart(proc(launched), true, mapFingerprint(revalidateMap(state)))).toBe(
      true,
    );
  });
});

describe("reencolado de revalidaciones fallidas", () => {
  it("reencola solo `revalidate` en `failed`, una transaccion por tenant con su app.tenant_id", async () => {
    const calls: { sql: string; params?: unknown[] }[] = [];
    const query = vi.fn((sql: string, params?: unknown[]) => {
      calls.push({ sql, ...(params ? { params } : {}) });
      return Promise.resolve({ rowCount: sql.startsWith("UPDATE") ? 2 : null });
    });
    const total = await requeueFailedRevalidations({ query } as unknown as Queryable, ["t1", "t2"]);
    expect(total).toBe(4);
    const updates = calls.filter((c) => c.sql.startsWith("UPDATE"));
    expect(updates).toHaveLength(2);
    expect(updates[0]?.sql).toContain(`"type" = 'revalidate' AND "status" = 'failed'`);
    expect(updates[0]?.sql).toContain(`"status" = 'pending'`);
    expect(updates.map((u) => u.params)).toEqual([["t1"], ["t2"]]);
    expect(calls.filter((c) => c.sql.includes("set_config")).map((c) => c.params)).toEqual([
      ["t1"],
      ["t2"],
    ]);
    expect(calls.filter((c) => c.sql === "COMMIT")).toHaveLength(2);
  });

  it("si falla, hace ROLLBACK y propaga el error", async () => {
    const seen: string[] = [];
    const query = vi.fn((sql: string) => {
      seen.push(sql);
      return sql.startsWith("UPDATE") ? Promise.reject(new Error("boom")) : Promise.resolve({});
    });
    await expect(
      requeueFailedRevalidations({ query } as unknown as Queryable, ["t1"]),
    ).rejects.toThrow("boom");
    expect(seen).toContain("ROLLBACK");
    expect(seen).not.toContain("COMMIT");
  });
});
