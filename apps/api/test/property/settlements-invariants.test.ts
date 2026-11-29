import { DEFAULT_WEIGHTS, registerSettlementsProperty } from "./settlements-property-runner.js";

/**
 * PROPIEDADES DE LIQUIDACIONES (GM5-11): INV-12, INV-07, libro balanceado y liquidado + pendiente = acreditado sobre secuencias
 * aleatorias de cobros, reversas, gastos, liquidaciones, traspasos y retiros. El detalle de cada propiedad esta en
 * `settlements-property-runner.ts`; el contraejemplo minimo del hallazgo H1 esta en `settlements-coverage-minimal.test.ts`.
 *
 * HALLAZGO GM5-11-H1: reconocer un gasto que supera el saldo `2.1` del propietario deja la cobertura de terceros negativa por una
 * operacion del admin y sin alerta (L19-13 contra INV-07 y O-49). La regla `INV-07-gasto-reconocido` es la unica que falla:
 * `it.fails` hasta que se decida y corrija (D21).
 */
registerSettlementsProperty({
  title:
    "liquidaciones · INV-12, INV-07 y liquidado + pendiente = acreditado sobre secuencias aleatorias (Postgres real, API real)",
  seeds: [101, 2027, 31_337, 424_242, 7_777_777, 90_001, 555, 8_675_309],
  opsPerSeed: 45,
  weights: DEFAULT_WEIGHTS,
  closingTitle:
    "ninguna operacion viola INV-12, INV-07, la partida doble ni la identidad liquidado + pendiente = acreditado",
  knownBugs: {
    // BUG-GM5-11-H1 2026-11-28
    "INV-07-gasto-reconocido": "BUG-GM5-11-H1 2026-11-28",
  },
});
