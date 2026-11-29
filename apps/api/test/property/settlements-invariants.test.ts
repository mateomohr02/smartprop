import { DEFAULT_WEIGHTS, registerSettlementsProperty } from "./settlements-property-runner.js";

/**
 * PROPIEDADES DE LIQUIDACIONES (GM5-11): INV-12, INV-07, libro balanceado y liquidado + pendiente = acreditado sobre secuencias
 * aleatorias de cobros, reversas, gastos, liquidaciones, traspasos y retiros. El detalle de cada propiedad esta en
 * `settlements-property-runner.ts`; el contraejemplo minimo del hallazgo H1 esta en `settlements-coverage-minimal.test.ts`.
 *
 * O-66 (hallazgo GM5-11-H1): reconocer un gasto que deja la cobertura de terceros negativa no se frena (L19-13), pero levanta
 * `coverage_deficit` (regla `INV-07-gasto-reconocido`).
 */
registerSettlementsProperty({
  title:
    "liquidaciones · INV-12, INV-07 y liquidado + pendiente = acreditado sobre secuencias aleatorias (Postgres real, API real)",
  seeds: [101, 2027, 31_337, 424_242, 7_777_777, 90_001, 555, 8_675_309],
  opsPerSeed: 45,
  weights: DEFAULT_WEIGHTS,
  closingTitle:
    "ninguna operacion viola INV-12, INV-07, la partida doble ni la identidad liquidado + pendiente = acreditado",
});
