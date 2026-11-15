import { describe, expect, it, vi } from "vitest";
import { BATCH_SIZE, BeaconQueue, FLUSH_DELAY_MS, type QueueTimers } from "./queue";

function fakeTimers() {
  const scheduled = new Map<number, () => void>();
  let next = 1;
  const timers: QueueTimers = {
    set: (callback) => {
      const id = next++;
      scheduled.set(id, callback);
      return id;
    },
    clear: (handle) => {
      scheduled.delete(handle as number);
    },
  };
  return {
    timers,
    pending: () => scheduled.size,
    fire: () => {
      for (const [id, cb] of [...scheduled]) {
        scheduled.delete(id);
        cb();
      }
    },
  };
}

describe("BeaconQueue: lotes de hasta 20 eventos", () => {
  it("el limite del lote es el del contrato (20)", () => {
    expect(BATCH_SIZE).toBe(20);
  });

  it("junta eventos y los manda juntos al vencer el plazo", () => {
    const send = vi.fn();
    const t = fakeTimers();
    const queue = new BeaconQueue<number>(send, t.timers);
    queue.push(1);
    queue.push(2);
    expect(send).not.toHaveBeenCalled();
    expect(t.pending()).toBe(1);
    t.fire();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith([1, 2]);
    expect(queue.size).toBe(0);
  });

  it("al llegar a 20 manda el lote de inmediato y cancela el plazo", () => {
    const send = vi.fn();
    const t = fakeTimers();
    const queue = new BeaconQueue<number>(send, t.timers);
    for (let i = 0; i < 20; i++) queue.push(i);
    expect(send).toHaveBeenCalledTimes(1);
    expect((send.mock.calls[0]![0] as number[]).length).toBe(20);
    expect(t.pending()).toBe(0);
  });

  it("nunca manda mas de 20 por lote (flush de una cola grande)", () => {
    const send = vi.fn();
    const queue = new BeaconQueue<number>(send, fakeTimers().timers);
    // push() ya vacia al llegar a 20; un lote pendiente de 5 sale en el flush.
    for (let i = 0; i < 45; i++) queue.push(i);
    queue.flush();
    const sizes = send.mock.calls.map((c) => (c[0] as number[]).length);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(20);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(45);
  });

  it("flush manual (el visitante se va) manda lo pendiente y cancela el plazo", () => {
    const send = vi.fn();
    const t = fakeTimers();
    const queue = new BeaconQueue<string>(send, t.timers);
    queue.push("a");
    queue.flush();
    expect(send).toHaveBeenCalledWith(["a"]);
    expect(t.pending()).toBe(0);
    queue.flush();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("un envio que falla no rompe la cola ni lanza", () => {
    const send = vi.fn(() => {
      throw new Error("sin red");
    });
    const queue = new BeaconQueue<number>(send, fakeTimers().timers);
    queue.push(1);
    expect(() => queue.flush()).not.toThrow();
    expect(queue.size).toBe(0);
  });

  it("el plazo por defecto es de unos segundos, no de milisegundos", () => {
    expect(FLUSH_DELAY_MS).toBeGreaterThanOrEqual(1_000);
  });
});
