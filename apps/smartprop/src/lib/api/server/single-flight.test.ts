import { describe, expect, it, vi } from "vitest";
import { createSingleFlight } from "./single-flight";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("createSingleFlight", () => {
  it("ejecuta una sola vez con pedidos concurrentes y todos reciben el mismo resultado", async () => {
    const flight = createSingleFlight<string>({ ttlMs: 1000 });
    const gate = deferred<string>();
    const task = vi.fn(() => gate.promise);

    const calls = Array.from({ length: 10 }, () => flight.run("sesion-1", task));
    gate.resolve("renovado");

    expect(await Promise.all(calls)).toEqual(Array(10).fill("renovado"));
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("claves distintas no se serializan entre si", async () => {
    const flight = createSingleFlight<string>({ ttlMs: 1000 });
    const task = vi.fn(async () => "x");
    await Promise.all([flight.run("a", task), flight.run("b", task)]);
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("recuerda el resultado durante el TTL y despues vuelve a ejecutar", async () => {
    let now = 1000;
    const flight = createSingleFlight<number>({ ttlMs: 500, now: () => now });
    let count = 0;
    const task = async () => ++count;

    expect(await flight.run("k", task)).toBe(1);
    now += 499;
    expect(await flight.run("k", task)).toBe(1);
    now += 2;
    expect(await flight.run("k", task)).toBe(2);
  });

  it("no recuerda un resultado si shouldRemember lo descarta", async () => {
    const flight = createSingleFlight<string>({ ttlMs: 1000 });
    const task = vi.fn(async () => "unavailable");
    await flight.run("k", task, () => false);
    await flight.run("k", task, () => false);
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("acota la cantidad de entradas recordadas", async () => {
    const flight = createSingleFlight<number>({ ttlMs: 10_000, maxEntries: 2 });
    const task = vi.fn(async () => 1);
    await flight.run("a", task);
    await flight.run("b", task);
    await flight.run("c", task);
    await flight.run("a", task); // "a" ya fue desalojada
    expect(task).toHaveBeenCalledTimes(4);
  });
});
