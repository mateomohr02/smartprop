import { describe, expect, it } from "vitest";
import { makeDraft } from "@/test-utils/preview-draft";
import { getPreviewStore, PreviewSessionStore } from "./session-store";

function clockStore(ttlMs = 1_000, max = 3) {
  const clock = { now: 1_000_000 };
  return { clock, store: new PreviewSessionStore(() => clock.now, ttlMs, max) };
}

describe("PreviewSessionStore", () => {
  it("guarda el borrador y lo devuelve con el identificador (opaco, 256 bits en base64url)", () => {
    const { store } = clockStore();
    const draft = makeDraft();
    const id = store.create(draft);
    expect(id).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(store.get(id)).toBe(draft);
  });

  it("los identificadores no se repiten", () => {
    const { store } = clockStore(1_000, 100);
    const ids = new Set(Array.from({ length: 50 }, () => store.create(makeDraft())));
    expect(ids.size).toBe(50);
  });

  it("vence: pasado el TTL no hay sesion y se descarta", () => {
    const { clock, store } = clockStore(1_000);
    const id = store.create(makeDraft());
    clock.now += 999;
    expect(store.get(id)).not.toBeNull();
    clock.now += 1;
    expect(store.get(id)).toBeNull();
    expect(store.size).toBe(0);
  });

  it("un identificador ausente, inventado o con otra forma no devuelve nada", () => {
    const { store } = clockStore();
    store.create(makeDraft());
    expect(store.get(undefined)).toBeNull();
    expect(store.get("")).toBeNull();
    expect(store.get("a".repeat(43))).toBeNull();
    expect(store.get("../../etc")).toBeNull();
    expect(store.get("x".repeat(500))).toBeNull();
  });

  it("delete cierra la sesion; borrar algo inexistente no falla", () => {
    const { store } = clockStore();
    const id = store.create(makeDraft());
    store.delete(id);
    store.delete(undefined);
    store.delete("no-existe");
    expect(store.get(id)).toBeNull();
  });

  it("tope de sesiones vivas: al llenarse desaloja la mas vieja", () => {
    const { store } = clockStore(10_000, 3);
    const ids = [1, 2, 3, 4].map(() => store.create(makeDraft()));
    expect(store.get(ids[0])).toBeNull();
    for (const id of ids.slice(1)) expect(store.get(id)).not.toBeNull();
    expect(store.size).toBe(3);
  });

  it("una sola tienda por proceso (cuelga de globalThis: el handler y la pagina pueden estar en bundles distintos)", () => {
    expect(getPreviewStore()).toBe(getPreviewStore());
  });
});
