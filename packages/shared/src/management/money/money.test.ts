import { describe, expect, it } from "vitest";
import { MAX_AMOUNT as MAX_LISTING_AMOUNT } from "../../inventory/limits.js";
import {
  AmountBigintSchema,
  AmountSchema,
  BASIS_POINTS_TOTAL,
  MAX_MANAGEMENT_AMOUNT,
  MAX_MANAGEMENT_AMOUNT_BIGINT,
  MoneySchema,
  NonNegativeAmountSchema,
  ShareBpSchema,
  SignedAmountSchema,
  amountToBigInt,
  bigIntToAmount,
  isValidAmount,
  isValidNonNegativeAmount,
  roundHalfUp,
  splitByShares,
} from "./index.js";

/** Generador determinístico (LCG de 64 bits) para propiedades repetibles: nunca `Math.random` en una prueba. */
function lcg(seed: bigint): () => bigint {
  let state = seed;
  return () => {
    state = (state * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n;
    return state;
  };
}

describe("MAX_MANAGEMENT_AMOUNT", () => {
  it("es el CHECK de la base (9e15), cabe en un entero seguro y no pisa al MAX_AMOUNT de las publicaciones", () => {
    expect(MAX_MANAGEMENT_AMOUNT).toBe(9_000_000_000_000_000);
    expect(MAX_MANAGEMENT_AMOUNT).toBeLessThanOrEqual(Number.MAX_SAFE_INTEGER);
    expect(BigInt(MAX_MANAGEMENT_AMOUNT)).toBe(MAX_MANAGEMENT_AMOUNT_BIGINT);
    // El `MAX_AMOUNT` de inventory no cambia (expand): son dos topes distintos.
    expect(MAX_LISTING_AMOUNT).toBe(1_000_000_000_000);
  });
});

describe("validadores de importe", () => {
  it("isValidAmount: acepta 1 y el tope; rechaza 0, negativos, decimales, NaN, infinitos y no numéricos", () => {
    expect(isValidAmount(1)).toBe(true);
    expect(isValidAmount(42_447_200)).toBe(true);
    expect(isValidAmount(MAX_MANAGEMENT_AMOUNT)).toBe(true);
    expect(isValidAmount(0)).toBe(false);
    expect(isValidAmount(-1)).toBe(false);
    expect(isValidAmount(1.5)).toBe(false);
    expect(isValidAmount(MAX_MANAGEMENT_AMOUNT + 1)).toBe(false);
    expect(isValidAmount(Number.MAX_SAFE_INTEGER)).toBe(false);
    expect(isValidAmount(Number.NaN)).toBe(false);
    expect(isValidAmount(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isValidAmount("100")).toBe(false);
    expect(isValidAmount(100n)).toBe(false);
    expect(isValidAmount(null)).toBe(false);
  });

  it("isValidNonNegativeAmount: acepta 0; rechaza negativos y lo que isValidAmount rechaza", () => {
    expect(isValidNonNegativeAmount(0)).toBe(true);
    expect(isValidNonNegativeAmount(5)).toBe(true);
    expect(isValidNonNegativeAmount(-0.5)).toBe(false);
    expect(isValidNonNegativeAmount(-1)).toBe(false);
    expect(isValidNonNegativeAmount(MAX_MANAGEMENT_AMOUNT + 1)).toBe(false);
  });

  it("AmountSchema: válido 1 y el tope; inválido 0, negativo, decimal, tope+1, texto (mensajes en español)", () => {
    expect(AmountSchema.safeParse(1).success).toBe(true);
    expect(AmountSchema.safeParse(MAX_MANAGEMENT_AMOUNT).success).toBe(true);

    const zero = AmountSchema.safeParse(0);
    expect(zero.success).toBe(false);
    if (!zero.success) expect(zero.error.issues[0]?.message).toBe("El monto debe ser mayor a cero");

    const negative = AmountSchema.safeParse(-100);
    expect(negative.success).toBe(false);
    if (!negative.success)
      expect(negative.error.issues[0]?.message).toBe("El monto debe ser mayor a cero");

    const decimal = AmountSchema.safeParse(10.5);
    expect(decimal.success).toBe(false);
    if (!decimal.success) {
      expect(decimal.error.issues[0]?.message).toBe(
        "El monto debe ser un entero en la unidad mínima",
      );
    }

    const tooHigh = AmountSchema.safeParse(MAX_MANAGEMENT_AMOUNT + 1);
    expect(tooHigh.success).toBe(false);
    if (!tooHigh.success)
      expect(tooHigh.error.issues[0]?.message).toBe("El monto es demasiado alto");

    const text = AmountSchema.safeParse("100");
    expect(text.success).toBe(false);
    if (!text.success) expect(text.error.issues[0]?.message).toBe("El monto debe ser un número");
  });

  it("NonNegativeAmountSchema: válido 0; inválido negativo", () => {
    expect(NonNegativeAmountSchema.safeParse(0).success).toBe(true);
    expect(NonNegativeAmountSchema.safeParse(MAX_MANAGEMENT_AMOUNT).success).toBe(true);
    const negative = NonNegativeAmountSchema.safeParse(-1);
    expect(negative.success).toBe(false);
    if (!negative.success)
      expect(negative.error.issues[0]?.message).toBe("El monto no puede ser negativo");
  });

  it("SignedAmountSchema: acepta saldos negativos; rechaza decimales", () => {
    expect(SignedAmountSchema.safeParse(-2_500).success).toBe(true);
    expect(SignedAmountSchema.safeParse(0).success).toBe(true);
    expect(SignedAmountSchema.safeParse(0.1).success).toBe(false);
  });

  it("AmountBigintSchema: válido 1n y el tope; inválido 0n, negativo y tope+1", () => {
    expect(AmountBigintSchema.safeParse(1n).success).toBe(true);
    expect(AmountBigintSchema.safeParse(MAX_MANAGEMENT_AMOUNT_BIGINT).success).toBe(true);
    expect(AmountBigintSchema.safeParse(0n).success).toBe(false);
    expect(AmountBigintSchema.safeParse(-5n).success).toBe(false);
    expect(AmountBigintSchema.safeParse(MAX_MANAGEMENT_AMOUNT_BIGINT + 1n).success).toBe(false);
    expect(AmountBigintSchema.safeParse(100).success).toBe(false);
  });

  it("MoneySchema: monto + moneda de gestión; rechaza EUR (fuera de la v1)", () => {
    expect(MoneySchema.safeParse({ amount: 1000, currency: "ARS" }).success).toBe(true);
    expect(MoneySchema.safeParse({ amount: 1000, currency: "USD" }).success).toBe(true);
    const eur = MoneySchema.safeParse({ amount: 1000, currency: "EUR" });
    expect(eur.success).toBe(false);
    if (!eur.success) expect(eur.error.issues[0]?.message).toBe("La moneda no es válida");
  });

  it("amountToBigInt y bigIntToAmount: ida y vuelta, y rechazo de lo que no cabe", () => {
    expect(amountToBigInt(0)).toBe(0n);
    expect(amountToBigInt(MAX_MANAGEMENT_AMOUNT)).toBe(MAX_MANAGEMENT_AMOUNT_BIGINT);
    expect(() => amountToBigInt(-1)).toThrow(RangeError);
    expect(() => amountToBigInt(1.5)).toThrow(RangeError);
    expect(() => amountToBigInt(MAX_MANAGEMENT_AMOUNT + 1)).toThrow(RangeError);

    expect(bigIntToAmount(42_447_200n)).toBe(42_447_200);
    expect(bigIntToAmount(-300n)).toBe(-300);
    expect(() => bigIntToAmount(BigInt(Number.MAX_SAFE_INTEGER) + 1n)).toThrow(RangeError);
    expect(() => bigIntToAmount(-BigInt(Number.MAX_SAFE_INTEGER) - 1n)).toThrow(RangeError);
  });
});

describe("roundHalfUp", () => {
  it("mitad hacia arriba: .5 sube, por debajo baja, exactos no cambian", () => {
    expect(roundHalfUp(1n, 2n)).toBe(1n); // 0,5 -> 1
    expect(roundHalfUp(3n, 2n)).toBe(2n); // 1,5 -> 2
    expect(roundHalfUp(5n, 2n)).toBe(3n); // 2,5 -> 3
    expect(roundHalfUp(7n, 2n)).toBe(4n); // 3,5 -> 4
    expect(roundHalfUp(1n, 3n)).toBe(0n); // 0,33 -> 0
    expect(roundHalfUp(2n, 3n)).toBe(1n); // 0,67 -> 1
    expect(roundHalfUp(4n, 3n)).toBe(1n); // 1,33 -> 1
    expect(roundHalfUp(10n, 5n)).toBe(2n); // exacto
    expect(roundHalfUp(1n, 1n)).toBe(1n);
  });

  it("borde: 0 da 0 y .499 / .5 con divisor grande", () => {
    expect(roundHalfUp(0n, 7n)).toBe(0n);
    expect(roundHalfUp(4_999n, 10_000n)).toBe(0n);
    expect(roundHalfUp(5_000n, 10_000n)).toBe(1n);
    expect(roundHalfUp(14_999n, 10_000n)).toBe(1n);
    expect(roundHalfUp(15_000n, 10_000n)).toBe(2n);
  });

  it("borde: el máximo por un factor de índice (1e8) no pierde precisión", () => {
    expect(roundHalfUp(MAX_MANAGEMENT_AMOUNT_BIGINT * 100_000_000n, 100_000_000n)).toBe(
      MAX_MANAGEMENT_AMOUNT_BIGINT,
    );
    // 9e15 × 112.944.000 sobrepasa 2^53: con `number` se perdería; con bigint es exacto.
    const product = MAX_MANAGEMENT_AMOUNT_BIGINT * 112_944_000n;
    expect(Number.isSafeInteger(Number(product))).toBe(false);
    expect(roundHalfUp(product, 106_118_000n)).toBe(
      (2n * product + 106_118_000n) / (2n * 106_118_000n),
    );
  });

  it("CO-01: ajuste por IPC al centavo (encadenado, no suma de variaciones)", () => {
    // Ajuste 1: 40.000.000 × 106.118.000 / 100.000.000 = 42.447.200.
    expect(roundHalfUp(40_000_000n * 106_118_000n, 100_000_000n)).toBe(42_447_200n);
    // Ajuste 2: 42.447.200 × 112.944.000 / 106.118.000 = 45.177.600 (= 40.000.000 × 112.944.000 / 100.000.000).
    expect(roundHalfUp(42_447_200n * 112_944_000n, 106_118_000n)).toBe(45_177_600n);
    expect(roundHalfUp(40_000_000n * 112_944_000n, 100_000_000n)).toBe(45_177_600n);
  });

  it("CO-04: honorarios 600 bp sobre 30.000.000 y 20.000.000", () => {
    expect(roundHalfUp(30_000_000n * 600n, 10_000n)).toBe(1_800_000n);
    expect(roundHalfUp(20_000_000n * 600n, 10_000n)).toBe(1_200_000n);
  });

  it("rechaza numerador negativo, divisor cero o negativo y entradas que no son bigint", () => {
    expect(() => roundHalfUp(-1n, 2n)).toThrow(RangeError);
    expect(() => roundHalfUp(1n, 0n)).toThrow(RangeError);
    expect(() => roundHalfUp(1n, -2n)).toThrow(RangeError);
    expect(() => roundHalfUp(1 as unknown as bigint, 2n)).toThrow(TypeError);
    expect(() => roundHalfUp(1n, 2 as unknown as bigint)).toThrow(TypeError);
  });

  it("propiedad: el resultado es el entero más cercano y los empates suben (|2n − 2dr| ≤ d)", () => {
    const next = lcg(20260727n);
    for (let i = 0; i < 2_000; i += 1) {
      const n = next() % 10n ** 18n;
      const d = (next() % 10n ** 9n) + 1n;
      const r = roundHalfUp(n, d);
      expect(r * 2n * d - 2n * n).toBeGreaterThan(-d); // r no queda a medio paso o más por debajo...
      expect(r * 2n * d - 2n * n).toBeLessThanOrEqual(d); // ...ni más de medio paso arriba
      // Empate exacto (2n = (2k+1)d): el resultado es el de arriba.
      if ((2n * n) % (2n * d) === d) expect(r * 2n * d - 2n * n).toBe(d);
    }
  });
});

describe("splitByShares", () => {
  const sum = (parts: { amount: bigint }[]) => parts.reduce((acc, p) => acc + p.amount, 0n);

  it("CO-04: 50.000.000 entre García 6.000 bp y López 4.000 bp → 30.000.000 y 20.000.000", () => {
    const parts = splitByShares(50_000_000n, [
      { id: "p-garcia", shareBp: 6_000 },
      { id: "p-lopez", shareBp: 4_000 },
    ]);
    expect(parts).toEqual([
      { id: "p-garcia", amount: 30_000_000n },
      { id: "p-lopez", amount: 20_000_000n },
    ]);
  });

  it("CO-04b: 33.333.333 → García 19.999.999 y López 13.333.334; honorarios y netos al centavo", () => {
    const parts = splitByShares(33_333_333n, [
      { id: "p-garcia", shareBp: 6_000 },
      { id: "p-lopez", shareBp: 4_000 },
    ]);
    expect(parts).toEqual([
      { id: "p-garcia", amount: 19_999_999n },
      { id: "p-lopez", amount: 13_333_334n },
    ]);
    expect(sum(parts)).toBe(33_333_333n);

    const garcia = parts[0]?.amount ?? 0n;
    const lopez = parts[1]?.amount ?? 0n;
    const feeGarcia = roundHalfUp(garcia * 600n, 10_000n); // 1.199.999,94 -> 1.200.000
    const feeLopez = roundHalfUp(lopez * 600n, 10_000n); // 800.000,04 -> 800.000
    expect(feeGarcia).toBe(1_200_000n);
    expect(feeLopez).toBe(800_000n);
    expect(feeGarcia + feeLopez).toBe(2_000_000n);
    expect(garcia - feeGarcia).toBe(18_799_999n);
    expect(lopez - feeLopez).toBe(12_533_334n);
    expect(garcia - feeGarcia + (lopez - feeLopez) + feeGarcia + feeLopez).toBe(33_333_333n);
  });

  it("la suma de las partes es siempre el monto, sin ningún centavo suelto (tres propietarios)", () => {
    const shares = [
      { id: "a", shareBp: 3_333 },
      { id: "b", shareBp: 3_333 },
      { id: "c", shareBp: 3_334 },
    ];
    for (const amount of [0n, 1n, 2n, 3n, 99n, 100n, 101n, 33_333_333n, 100_000_001n]) {
      expect(sum(splitByShares(amount, shares))).toBe(amount);
    }
    // 1 centavo entre tres: cae en el primero que cruza un prefijo (determinístico).
    expect(splitByShares(1n, shares)).toEqual([
      { id: "a", amount: 0n },
      { id: "b", amount: 0n },
      { id: "c", amount: 1n },
    ]);
  });

  it("es determinístico: el orden de entrada no cambia el resultado (ordena por id)", () => {
    const forward = splitByShares(1_000_001n, [
      { id: "a", shareBp: 2_500 },
      { id: "b", shareBp: 2_500 },
      { id: "c", shareBp: 5_000 },
    ]);
    const shuffled = splitByShares(1_000_001n, [
      { id: "c", shareBp: 5_000 },
      { id: "a", shareBp: 2_500 },
      { id: "b", shareBp: 2_500 },
    ]);
    expect(shuffled).toEqual(forward);
    expect(forward.map((p) => p.id)).toEqual(["a", "b", "c"]);
  });

  it("no muta la entrada", () => {
    const shares = [
      { id: "z", shareBp: 5_000 },
      { id: "a", shareBp: 5_000 },
    ];
    splitByShares(10n, shares);
    expect(shares.map((s) => s.id)).toEqual(["z", "a"]);
  });

  it("un solo propietario recibe todo; 0 se reparte en ceros; el tope no desborda", () => {
    expect(splitByShares(123_456n, [{ id: "solo", shareBp: BASIS_POINTS_TOTAL }])).toEqual([
      { id: "solo", amount: 123_456n },
    ]);
    expect(splitByShares(0n, [{ id: "solo", shareBp: BASIS_POINTS_TOTAL }])).toEqual([
      { id: "solo", amount: 0n },
    ]);
    const big = splitByShares(MAX_MANAGEMENT_AMOUNT_BIGINT, [
      { id: "a", shareBp: 3_333 },
      { id: "b", shareBp: 6_667 },
    ]);
    expect(sum(big)).toBe(MAX_MANAGEMENT_AMOUNT_BIGINT);
  });

  it("propiedad: con reparto aleatorio, suma exacta y cada parte dentro de 1 centavo de su porcentaje", () => {
    const next = lcg(48151623n);
    for (let round = 0; round < 500; round += 1) {
      const count = Number(next() % 5n) + 1;
      // Reparte 10.000 bp en `count` partes de al menos 1 bp.
      const cuts = new Set<number>();
      while (cuts.size < count - 1) cuts.add(Number(next() % 9_999n) + 1);
      const points = [0, ...[...cuts].sort((x, y) => x - y), BASIS_POINTS_TOTAL];
      const shares = points.slice(1).map((end, i) => ({
        id: `p${String(i).padStart(2, "0")}`,
        shareBp: end - (points[i] ?? 0),
      }));
      const amount = next() % MAX_MANAGEMENT_AMOUNT_BIGINT;
      const parts = splitByShares(amount, shares);
      expect(sum(parts)).toBe(amount);
      parts.forEach((part, i) => {
        const exact = (amount * BigInt(shares[i]?.shareBp ?? 0)) / 10_000n;
        const diff = part.amount - exact;
        expect(diff >= -1n && diff <= 1n).toBe(true);
      });
    }
  });

  it("rechaza lo inválido: monto negativo o sobre el tope, sin partes, ids repetidos o vacíos", () => {
    const ok = [{ id: "a", shareBp: BASIS_POINTS_TOTAL }];
    expect(() => splitByShares(-1n, ok)).toThrow(RangeError);
    expect(() => splitByShares(MAX_MANAGEMENT_AMOUNT_BIGINT + 1n, ok)).toThrow(RangeError);
    expect(() => splitByShares(100n, [])).toThrow(RangeError);
    expect(() =>
      splitByShares(100n, [
        { id: "a", shareBp: 5_000 },
        { id: "a", shareBp: 5_000 },
      ]),
    ).toThrow(RangeError);
    expect(() => splitByShares(100n, [{ id: "", shareBp: BASIS_POINTS_TOTAL }])).toThrow(
      RangeError,
    );
    expect(() => splitByShares(100 as unknown as bigint, ok)).toThrow(TypeError);
  });

  it("rechaza porcentajes inválidos: 0, decimal, mayor a 10.000 y suma distinta de 10.000 (INV-08)", () => {
    expect(() =>
      splitByShares(100n, [
        { id: "a", shareBp: 0 },
        { id: "b", shareBp: BASIS_POINTS_TOTAL },
      ]),
    ).toThrow("entero de 1 a 10.000");
    expect(() => splitByShares(100n, [{ id: "a", shareBp: 5_000.5 }])).toThrow(RangeError);
    expect(() => splitByShares(100n, [{ id: "a", shareBp: 10_001 }])).toThrow(RangeError);
    expect(() =>
      splitByShares(100n, [
        { id: "a", shareBp: 5_000 },
        { id: "b", shareBp: 4_999 },
      ]),
    ).toThrow("sumar 10.000");
    expect(() =>
      splitByShares(100n, [
        { id: "a", shareBp: 6_000 },
        { id: "b", shareBp: 5_000 },
      ]),
    ).toThrow(RangeError);
  });
});

describe("ShareBpSchema", () => {
  it("válido 1 y 10.000; inválido 0, 10.001 y decimales", () => {
    expect(ShareBpSchema.safeParse(1).success).toBe(true);
    expect(ShareBpSchema.safeParse(10_000).success).toBe(true);
    const zero = ShareBpSchema.safeParse(0);
    expect(zero.success).toBe(false);
    if (!zero.success)
      expect(zero.error.issues[0]?.message).toBe("El porcentaje debe ser mayor a cero");
    const over = ShareBpSchema.safeParse(10_001);
    expect(over.success).toBe(false);
    if (!over.success)
      expect(over.error.issues[0]?.message).toBe("El porcentaje no puede superar el 100 %");
    expect(ShareBpSchema.safeParse(33.5).success).toBe(false);
  });
});
