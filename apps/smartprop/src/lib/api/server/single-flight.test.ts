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

  describe("barrido de vencidas", () => {
    it("al consultar otra clave se descartan las vencidas (acceso)", async () => {
      let now = 0;
      const flight = createSingleFlight<number>({ ttlMs: 100, now: () => now, sweepIntervalMs: 0 });
      await flight.run("a", async () => 1);
      await flight.run("b", async () => 2);
      expect(flight.size()).toBe(2);
      now = 101;
      await flight.run(
        "c",
        async () => 3,
        () => false,
      );
      expect(flight.size()).toBe(0);
    });

    it("un timer descarta las vencidas aunque nadie consulte, y no mantiene vivo el proceso", async () => {
      vi.useFakeTimers();
      try {
        const flight = createSingleFlight<number>({ ttlMs: 100, sweepIntervalMs: 50 });
        await flight.run("a", async () => 1);
        expect(flight.size()).toBe(1);
        await vi.advanceTimersByTimeAsync(200);
        expect(flight.size()).toBe(0);
        // Sin entradas, el timer se apaga.
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("tope de reintentos tras resultados inciertos", () => {
    const policy = { isTransient: (v: string) => v === "incierto", maxAttempts: 2, ttlMs: 1000 };

    it("permite el primer intento y UN reintento; despues devuelve el ultimo resultado sin ejecutar", async () => {
      const flight = createSingleFlight<string>({ ttlMs: 100, transient: policy });
      const task = vi.fn(async () => "incierto");
      for (let i = 0; i < 5; i++) await flight.run("k", task, () => false);
      expect(task).toHaveBeenCalledTimes(2);
    });

    it("vencida la ventana, la clave empieza de cero", async () => {
      let now = 0;
      const flight = createSingleFlight<string>({
        ttlMs: 100,
        now: () => now,
        transient: policy,
        sweepIntervalMs: 0,
      });
      const task = vi.fn(async () => "incierto");
      await flight.run("k", task, () => false);
      await flight.run("k", task, () => false);
      await flight.run("k", task, () => false);
      expect(task).toHaveBeenCalledTimes(2);
      now = 1001;
      await flight.run("k", task, () => false);
      expect(task).toHaveBeenCalledTimes(3);
    });

    it("un resultado definitivo reinicia la cuenta", async () => {
      const flight = createSingleFlight<string>({ ttlMs: 100, transient: policy });
      const results = ["incierto", "ok", "incierto"];
      const task = vi.fn(async () => results.shift() ?? "incierto");
      await flight.run("k", task, (v) => v === "ok");
      await flight.run("k", task, (v) => v === "ok"); // ok: se recuerda
      expect(task).toHaveBeenCalledTimes(2);
    });
  });
});
