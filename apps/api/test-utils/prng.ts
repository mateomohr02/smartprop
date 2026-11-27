/**
 * Generador pseudoaleatorio DETERMINISTICO para las pruebas basadas en propiedades (mulberry32). Misma semilla, misma secuencia:
 * una corrida que falla se reproduce con el numero de semilla que el nombre de la prueba lleva. No usa `Math.random` ni el
 * reloj, y no agrega dependencias (el repo no tiene fast-check).
 */
export interface Prng {
  /** Float en [0, 1). */
  next(): number;
  /** Entero en [min, max], ambos incluidos. */
  int(min: number, max: number): number;
  /** `true` con la probabilidad dada (0 a 1). */
  chance(probability: number): boolean;
  pick<T>(items: readonly T[]): T;
  /** Copia mezclada (Fisher-Yates). */
  shuffle<T>(items: readonly T[]): T[];
  /** Elige segun pesos; devuelve la clave. */
  weighted<K extends string>(weights: Readonly<Record<K, number>>): K;
}

export function createPrng(seed: number): Prng {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number): number => min + Math.floor(next() * (max - min + 1));
  return {
    next,
    int,
    chance: (probability) => next() < probability,
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) throw new RangeError("pick: lista vacia");
      return items[int(0, items.length - 1)] as T;
    },
    shuffle<T>(items: readonly T[]): T[] {
      const copy = [...items];
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = int(0, i);
        [copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
      }
      return copy;
    },
    weighted<K extends string>(weights: Readonly<Record<K, number>>): K {
      const entries = Object.entries(weights) as [K, number][];
      const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
      let roll = next() * total;
      for (const [key, weight] of entries) {
        roll -= weight;
        if (roll < 0) return key;
      }
      return entries[entries.length - 1]![0];
    },
  };
}

/** UUID v4 determinista a partir del generador (para IDs de personas y contratos de la corrida). */
export function prngUuid(prng: Prng): string {
  const hex = (n: number): string =>
    Array.from({ length: n }, () => prng.int(0, 15).toString(16)).join("");
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${prng.pick(["8", "9", "a", "b"])}${hex(3)}-${hex(12)}`;
}
