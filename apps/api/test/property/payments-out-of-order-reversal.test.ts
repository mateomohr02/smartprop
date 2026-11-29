import { registerPaymentsProperty } from "./payments-property-runner.js";

/**
 * PROPIEDADES DE COBRANZAS (GM4-10) con reversas FUERA DE ORDEN: se revierte cualquier cobro vigente, tambien uno del medio de la cadena
 * (decision O-50: la cuota se recompone repitiendo los cobros vigentes; los honorarios ya retenidos se acotan, sin devolucion). Verifica
 * INV-05, INV-10, INV-11 e INV-13 (con la tolerancia de redondeo que fija O-50) despues de cada tres operaciones y cierra con O-43.
 */
registerPaymentsProperty({
  title:
    "cobranzas con reversas fuera de orden · INV-05, INV-10, INV-11, INV-13 y O-43 (Postgres real, API y jobs reales)",
  seeds: [101, 2027, 31_337, 424_242, 7_777_777, 90_001, 555, 8_675_309],
  reverseMode: "any",
  closingTitle:
    "O-43: tras revertir un cobro previo y volver a cancelar la cuota, 2.2 cierra en 0 y la cuota reparte lo que acredito su asiento A (HALLAZGO GM4-10-H2)",
});
