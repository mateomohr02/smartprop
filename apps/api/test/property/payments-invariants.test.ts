import { registerPaymentsProperty } from "./payments-property-runner.js";

/**
 * PROPIEDADES DE COBRANZAS (GM4-10) con reversas EN ORDEN: solo se revierte el ultimo cobro vigente de cada contrato. Verifica INV-05,
 * INV-10, INV-11, INV-13 y O-43 despues de cada tres operaciones. El detalle de la propiedad esta en `payments-property-runner.ts`; las
 * reversas de cobros del medio de la cadena (decision O-50) viven en `payments-out-of-order-reversal.test.ts`.
 */
registerPaymentsProperty({
  title:
    "cobranzas · INV-05, INV-10, INV-11, INV-13 y O-43 sobre secuencias aleatorias (Postgres real, API y jobs reales)",
  seeds: [101, 2027, 31_337, 424_242, 7_777_777, 90_001, 555, 8_675_309],
  reverseMode: "latest",
  closingTitle:
    "O-43: tras cobros de pocos centavos, 2.2 de cada propietario cierra en 0 y cada cuota cancelada reparte lo que acredito su asiento A (HALLAZGO GM4-10-H1)",
});
