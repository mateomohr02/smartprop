# SmartProp — Diseño del módulo de Gestión Inmobiliaria

> **Estado:** diseño para una etapa **posterior al MVP-A**. Se revisa y valida antes de implementar, con feedback de las inmobiliarias piloto y **revisión de un contador**.
> **Plan comercial:** formará parte del plan 2 o 3 (a definir).
> **Fuera de alcance de este módulo:** facturación electrónica (ARCA), contabilidad formal (balances legales), retenciones impositivas, cobro online.
> Relacionado: [`decisiones.md`](decisiones.md) (D5, D12).

---

## 0. Por qué este documento explica contabilidad

El módulo de gestión mueve **dinero de terceros**: la inmobiliaria cobra alquileres en nombre de los propietarios, retiene sus honorarios, paga gastos y transfiere el resto. Si un número está mal, el propietario pierde confianza en la inmobiliaria y la inmobiliaria en SmartProp. Por eso el diseño no parte de pantallas sino de un **libro contable confiable**, y este documento explica los conceptos necesarios para alguien que no es contador.

---

## 1. Conceptos mínimos

| Concepto | Qué es | Ejemplo |
|---|---|---|
| **Mandato** | La inmobiliaria actúa en nombre del propietario (Código Civil y Comercial, arts. 1319–1334). La plata cobrada **no es de la inmobiliaria**: debe rendir cuentas | Cobra el alquiler de García, se queda con sus honorarios y le transfiere el resto |
| **Fondos de terceros** | Dinero que la inmobiliaria tiene pero pertenece a otros: alquileres por liquidar, depósitos en garantía, señas | El depósito de un inquilino es del inquilino hasta que se devuelve |
| **Fondos propios** | Lo que sí es de la inmobiliaria: honorarios, comisiones | El 6% de honorarios de administración |
| **Cuenta** | Un "bolsillo" donde se registra cuánto hay de algo | "Inquilino Pérez – a cobrar", "Banco – fondos de terceros" |
| **Partida doble** | Toda operación mueve el dinero **de un bolsillo a otro**: lo que entra en uno sale de otro. Nunca aparece ni desaparece dinero | Cobro de un alquiler: sube el banco y baja la deuda del inquilino |
| **Débito / crédito** | Los dos lados de cada movimiento. No significan "bueno/malo" ni "entra/sale": son convenciones (ver tabla 1.1) | — |
| **Devengado** | Registrar una deuda cuando nace, aunque todavía no se haya pagado | El día 1 nace la cuota del mes; se paga el día 8 |
| **Conciliación** | Comprobar que lo que dice el sistema coincide con lo que dice el banco | El extracto dice $1.000.000; el sistema también |

### 1.1 Débito y crédito sin dolor

Cada cuenta tiene un **saldo normal**:

| Tipo de cuenta | Qué representa | Aumenta con | Disminuye con |
|---|---|---|---|
| **Activo** | Lo que tengo o me deben | Débito | Crédito |
| **Gasto** | Lo que consumí | Débito | Crédito |
| **Pasivo** | Lo que debo (incluye la plata de terceros que guardo) | Crédito | Débito |
| **Ingreso** | Lo que gané | Crédito | Débito |
| **Patrimonio** | Lo que es del dueño del negocio | Crédito | Débito |

**Regla de oro:** en cada operación, **total de débitos = total de créditos**. Si no da igual, la operación se rechaza.

---

## 2. Principios de diseño (no negociables)

1. **Libro de partida doble.** Todo hecho económico (cuota, cobro, gasto, liquidación, comisión) se registra como una **transacción balanceada** de dos o más movimientos.
2. **Inmutabilidad.** Las transacciones **no se editan ni se borran**. Un error se corrige con una **transacción de reversa** (los mismos movimientos invertidos, con referencia a la original) y luego la transacción correcta. Se refuerza en la base de datos (sin permisos de `UPDATE`/`DELETE` sobre esas tablas, o triggers que lo impidan).
3. **Los saldos se calculan, no se guardan a mano.** El saldo de una cuenta es la suma de sus movimientos. Para rendimiento se pueden guardar fotos diarias del saldo, siempre recalculables.
4. **Separación de fondos.** La plata de terceros vive en cuentas distintas a la plata de la inmobiliaria. Se recomienda a las inmobiliarias una **cuenta bancaria exclusiva para fondos de terceros** (en Provincia de Buenos Aires, por ejemplo, ARBA habilita cuentas especiales para esos fondos — a verificar por jurisdicción).
5. **Una cuenta = una moneda.** Nunca se mezclan ARS y USD en la misma cuenta. Convertir es una operación explícita con el tipo de cambio registrado.
6. **Montos en enteros** (centavos). Nunca números con decimales flotantes.
7. **Idempotencia.** Cada transacción lleva una clave única de origen (ej. `cobro:<id>`): si el mismo cobro se envía dos veces, se registra una sola vez.
8. **Trazabilidad.** Cada transacción guarda quién la hizo, cuándo y qué la originó (cuota, cobro, liquidación, gasto…).
9. **Cierre de período.** Al cerrar un mes no se pueden cargar movimientos con fecha de ese mes; los ajustes van en el período abierto.

---

## 3. Plan de cuentas mínimo (por inmobiliaria)

Las cuentas marcadas con ⟨…⟩ se crean una por persona o contrato (sub-cuentas).

| Código | Cuenta | Tipo | Comentario |
|---|---|---|---|
| 1.1 | Caja – efectivo (ARS / USD) | Activo | Una por moneda |
| 1.2 | Banco – fondos de terceros | Activo | Cuenta bancaria exclusiva recomendada |
| 1.3 | Banco – operativo | Activo | Plata propia de la inmobiliaria |
| 1.4 | Inquilino ⟨contrato⟩ – a cobrar | Activo | Lo que debe cada inquilino |
| 1.5 | Adelantos a propietarios | Activo | Si la inmobiliaria garantiza el pago aunque el inquilino no haya pagado |
| 2.1 | Propietario ⟨persona⟩ – a pagar | Pasivo | Lo que la inmobiliaria le debe transferir |
| 2.2 | Rentas devengadas no cobradas ⟨propietario⟩ | Pasivo | Lo que el propietario recibirá cuando el inquilino pague |
| 2.3 | Depósitos en garantía ⟨contrato⟩ | Pasivo | Pertenecen al inquilino hasta su devolución |
| 2.4 | Proveedores ⟨persona⟩ – a pagar | Pasivo | Plomero, pintor, etc. |
| 2.5 | Agentes ⟨persona⟩ – comisiones a pagar | Pasivo | |
| 2.6 | Cobros sin identificar | Pasivo | Transferencias que llegaron y no se sabe de quién |
| 2.7 | Honorarios por retirar | Pasivo | Honorarios ganados que siguen en la cuenta de terceros |
| 4.1 | Honorarios de administración | Ingreso | |
| 4.2 | Comisiones por venta | Ingreso | |
| 4.3 | Honorarios por alquiler (nuevo contrato) | Ingreso | |
| 4.4 | Punitorios cobrados | Ingreso | Solo si el contrato asigna los punitorios a la inmobiliaria (si son del propietario, van a 2.1) |
| 5.1 | Comisiones de agentes | Gasto | |
| 5.2 | Gastos operativos | Gasto | Oficina, publicidad, servicios |
| 3.1 | Patrimonio | Patrimonio | |

---

## 4. Asientos tipo (ejemplos)

Contrato 123: inquilino **Pérez**, propietaria **García**, alquiler **$500.000**, honorarios de administración **6%**.

### A. El día 1 nace la cuota del mes (devengamiento)
| Cuenta | Débito | Crédito |
|---|---|---|
| 1.4 Inquilino Pérez – a cobrar | 500.000 | |
| 2.2 Rentas devengadas no cobradas – García | | 500.000 |

*Ahora el sistema sabe que Pérez debe $500.000. Si pasa el vencimiento sin pagar, es **mora**.*

### B. El día 8 Pérez paga por transferencia
| Cuenta | Débito | Crédito |
|---|---|---|
| 1.2 Banco – fondos de terceros | 500.000 | |
| 1.4 Inquilino Pérez – a cobrar | | 500.000 |
| 2.2 Rentas devengadas no cobradas – García | 500.000 | |
| 2.1 Propietaria García – a pagar | | 470.000 |
| 2.7 Honorarios por retirar | | 30.000 |
| | **1.000.000** | **1.000.000** |

*Los $30.000 de honorarios todavía están en la cuenta de terceros: por eso quedan en 2.7 "Honorarios por retirar". En esta versión simple, el ingreso de la inmobiliaria se reconoce cuando los retira a su cuenta operativa (asiento E).*

> ⚠️ **A validar con el contador:** si el ingreso de honorarios debe reconocerse al cobrar (B) o al retirar (E).

### C. Se paga al plomero $40.000 por una reparación a cargo de la propietaria
| Cuenta | Débito | Crédito |
|---|---|---|
| 2.1 Propietaria García – a pagar | 40.000 | |
| 1.2 Banco – fondos de terceros | | 40.000 |

### D. Liquidación mensual y transferencia a la propietaria
Liquidación: cobrado $500.000 − honorarios $30.000 − plomero $40.000 = **$430.000**.
| Cuenta | Débito | Crédito |
|---|---|---|
| 2.1 Propietaria García – a pagar | 430.000 | |
| 1.2 Banco – fondos de terceros | | 430.000 |

*El saldo de García queda en 0: se le rindió todo.*

### E. La inmobiliaria retira sus honorarios a su cuenta operativa
| Cuenta | Débito | Crédito |
|---|---|---|
| 1.3 Banco – operativo | 30.000 | |
| 1.2 Banco – fondos de terceros | | 30.000 |
| 2.7 Honorarios por retirar | 30.000 | |
| 4.1 Honorarios de administración | | 30.000 |

### F. Depósito en garantía (al firmar) y devolución (al terminar)
| Cuenta | Débito | Crédito |
|---|---|---|
| 1.2 Banco – fondos de terceros | 500.000 | |
| 2.3 Depósitos en garantía – contrato 123 | | 500.000 |

La devolución es el asiento inverso. Si se descuentan daños, una parte va a 2.1 (propietario) o a 2.4 (proveedor).

### G. Mora y punitorios
Si el contrato fija un punitorio diario, al registrar el cobro tardío se genera un cargo adicional al inquilino (débito en 1.4) con crédito en 2.1 (si es del propietario) o en 4.4 (si es de la inmobiliaria).

### H. Corrección de un error
Se cargó un cobro de **$50.000** en vez de **$500.000**:
1. **Reversa** de la transacción original (mismos movimientos, lados invertidos, con referencia a la original).
2. Nueva transacción con el monto correcto.

El historial muestra el error y su corrección: nada se borra.

### I. Venta con comisión compartida
Venta en **USD 100.000**; comisión 3% al vendedor y 3% al comprador = USD 6.000; el agente López cobra el 40% de lo que queda para la inmobiliaria; se compartió la operación 50/50 con otra inmobiliaria.
| Cuenta (USD) | Débito | Crédito |
|---|---|---|
| 1.3 Banco – operativo (USD) | 6.000 | |
| 4.2 Comisiones por venta | | 3.000 |
| 2.4 Inmobiliaria colaboradora – a pagar | | 3.000 |
| 5.1 Comisiones de agentes | 1.200 | |
| 2.5 Agente López – comisiones a pagar | | 1.200 |

### J. Ajuste por índice
Un ajuste **no genera asiento por sí mismo**: cambia el monto de las cuotas **futuras**. Se guarda el historial (índice, valores, fecha, monto anterior y nuevo) y se avisa al inquilino.

---

## 5. Controles automáticos

| Control | Qué verifica | Frecuencia |
|---|---|---|
| **Balance del libro** | Suma de saldos deudores = suma de saldos acreedores | En cada transacción |
| **Conciliación de tres vías** | Saldo del extracto bancario de fondos de terceros = saldo de la cuenta 1.2 en el sistema = suma de saldos de propietarios (2.1) + depósitos (2.3) + rentas pendientes en banco + cobros sin identificar (2.6) + honorarios por retirar (2.7) | Mensual (al cerrar el período) |
| **Propietarios sin rendir** | Propietarios con saldo a pagar de más de N días | Diario |
| **Cobros sin identificar** | Saldo de 2.6 distinto de 0 | Diario |

El saldo del extracto bancario se carga a mano o importando un CSV del banco (la conciliación automática con el banco queda fuera de esta etapa).

---

## 6. Modelo de datos del libro

```
LedgerAccount     (id, tenantId, code, name, type: asset|liability|income|expense|equity,
                   normalBalance: debit|credit, currency, partyId?, contractId?, isActive)
LedgerTransaction (id, tenantId, date, description, sourceType, sourceId,
                   idempotencyKey UNIQUE, reversesTransactionId?, periodId, createdBy, createdAt)
LedgerEntry       (id, transactionId, accountId, direction: debit|credit, amount BIGINT, currency)
AccountingPeriod  (id, tenantId, year, month, status: open|closed, closedBy, closedAt)
BalanceSnapshot   (accountId, date, balance)   -- caché recalculable
```

- Validación en el servicio **y** en la base: por transacción y por moneda, Σ débitos = Σ créditos.
- `LedgerTransaction` y `LedgerEntry` son **append-only**.
- Los módulos de negocio (cuotas, cobros, liquidaciones, gastos, comisiones) **no tocan saldos**: emiten transacciones a través de un único servicio `postTransaction()`.

---

## 7. Módulos de negocio y cómo usan el libro

| # | Módulo | Contenido | Asientos que genera |
|---|---|---|---|
| G1 | Personas | Entidad única con roles (propietario, inquilino, garante, comprador, proveedor, agente). DNI/CUIT, contacto, CBU | Crea sus sub-cuentas |
| G2 | Inmueble vs publicación | Ver D12 en `decisiones.md` | — |
| G3 | Autorizaciones | Mandato de venta/alquiler: exclusividad, vencimiento, comisión pactada | — |
| G4 | Contratos de locación | Tipo (vivienda, comercial, temporario), partes, plazos, monto y moneda, índice (ICL, IPC, CER, UVA, CAC, fijo, escalonado), periodicidad, desfase, día de vencimiento, punitorios, depósito, garantías, honorarios (% y a quién se cobran), renovación, rescisión | F |
| G5 | Cuotas | Generación mensual: alquiler + expensas + impuestos/servicios a cargo del inquilino + cargos programados − descuentos | A |
| G6 | Ajustes por índice | Índices de BCRA (ICL) e INDEC (IPC), cálculo, vista previa, aviso, historial | J (ninguno) |
| G7 | Cobranzas | Pagos totales/parciales, medio de pago, imputación a cuotas (las más viejas primero), recibo PDF numerado no fiscal | B, G |
| G8 | Cuentas corrientes | Vista del libro filtrada por persona o contrato | — |
| G9 | Liquidaciones a propietarios | Detalle: cobrado − honorarios − gastos = a transferir. PDF. Estados: borrador → emitida → pagada | D, E |
| G10 | Caja y bancos | Movimientos por cuenta, separando terceros/propios. Cierre de caja diario | Todos |
| G11 | Gastos | De la inmobiliaria y de los inmuebles, a cargo de quién, proveedor, comprobante | C |
| G12 | Operaciones de venta | Reserva → seña/boleto → escritura; montos, fechas, escribanía; vínculo con el lead (D6) | Señas en fondos de terceros, I |
| G13 | Comisiones | Por operación, reparto entre agentes, operaciones compartidas, liquidación a agentes | I |
| G14 | Vencimientos y alertas | Fin de contrato, ajustes próximos, mora, garantías y seguros, autorizaciones vencidas | — |
| G15 | Reclamos y mantenimiento | Incidencia, proveedor, presupuesto, a cargo de quién | C (al pagarse) |
| G16 | Documentos | Contratos, DNI, comprobantes en almacenamiento **privado** con URLs firmadas y de vida corta | — |
| G17 | Reportes | Morosidad, contratos vigentes y montos, liquidaciones, caja, comisiones, ingresos de la inmobiliaria, exportación del libro diario (CSV) para el contador | — |

---

## 8. Monedas

- Contratos y ventas pueden pactarse en **ARS o USD**.
- Cada cuenta tiene una sola moneda. Si un inquilino con contrato en USD paga en ARS, se registra una **operación de cambio** explícita con el tipo de cambio usado.
- **Abierto:** qué tipo de cambio se usa por defecto (oficial, MEP, el pactado en el contrato) y cómo se muestran reportes consolidados.

---

## 9. Fuera de esta etapa

| Funcionalidad | Motivo |
|---|---|
| Facturación electrónica (ARCA) | Excluida por decisión del alumno |
| Cobro online / cuenta recaudadora | Implica manejar dinero ajeno a través de la plataforma: implicancias regulatorias |
| Contabilidad formal (balances, plan de cuentas legal) | Lo hace el contador de la inmobiliaria; SmartProp exporta el libro diario |
| Retenciones e impuestos (IIBB, Ganancias, IVA de honorarios) | Requiere asesoramiento contable |
| Conciliación bancaria automática | El saldo bancario se ingresa a mano o por CSV |
| Portal de propietarios e inquilinos | Candidato a la etapa siguiente |
| Firma electrónica | Candidato a la etapa siguiente |
| Avisos masivos por WhatsApp | Costo de la API; en esta etapa los avisos son por email |

---

## 10. A validar antes de implementar

1. **Revisión de un contador** de este documento completo, en especial: reconocimiento del ingreso de honorarios (asiento B/E), punitorios, IVA de honorarios, depósito en garantía.
2. **Relevamiento con las 3 inmobiliarias piloto:** cómo administran hoy (planillas, otro software), qué reportes les piden los propietarios, cómo cobran (efectivo, transferencia), si garantizan el pago al propietario.
3. Vigencia del **DNU 70/2023** al momento de implementar (hay demandas judiciales).
4. **Fuente programática de índices:** el BCRA publica el ICL en archivos y comunicaciones "B"; no se confirmó un endpoint de API. IPC del INDEC.
5. **Honorarios por jurisdicción:** Colegio de Corredores Públicos Inmobiliarios de Entre Ríos (Ley 9739) y otras jurisdicciones (en CABA el inquilino no paga honorarios).
6. **Cuentas especiales para fondos de terceros** por jurisdicción.

---

## Fuentes consultadas (2026-11-09)

- Modern Treasury — *Accounting for Developers* (partida doble, saldo normal, inmutabilidad, saldos calculados): https://www.moderntreasury.com/accounting-for-developers
- Rentvine — *What is trust accounting in property management*: https://www.rentvine.com/blog/what-is-trust-accounting-property-management
- Hemlane — *Three-way reconciliation*: https://hemlane.com/resources/three-way-reconciliation-property-management/
- Oregon Real Estate Agency — guía de cuentas fiduciarias: https://www.oregon.gov/rea/brokerage/cta/Documents/CTA-Brochure.pdf
- Forms Legal — modelo de contrato de administración de inmueble (mandato, arts. 1319–1334 CCyC): https://forms-legal.com/argentina/real-estate/property/contrato-administracion-inmueble-argentina
- Infozona — ARBA y Banco Provincia, cuentas especiales para fondos de alquileres: https://www.infozona.com.ar/arba-y-banco-provincia-eliminan-las-retenciones-bancarias-en-las-cuentas-de-las-inmobiliarias/
- Software argentino de administración de alquileres: Ubiquo (https://ubiquo.com.ar/software-para-inmobiliarias.html), Cuadra (https://cuadra.ar/), Rentik (https://www.rentik.com.ar/), Habita (https://habita.ar/), Inmosoft (https://www.inmosoft.com.ar/), Rentaloop (https://rentaloop.com.ar/)
- DNU 70/2023 y ajustes: https://rents.ar/contrato-alquiler-argentina-2026 · https://simpleprop.com.ar/ley-alquileres-argentina-2026-dnu-70/
- BCRA — publicación del ICL (Comunicación B): https://www.bcra.gob.ar/archivos/Pdfs/comytexord/B13109.pdf

> Las fuentes de software son páginas comerciales; las de normativa no son oficiales. Nada de este documento reemplaza el asesoramiento contable o legal.
