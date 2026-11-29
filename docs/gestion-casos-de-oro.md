# SmartProp — Casos de oro de la gestión inmobiliaria (D47)

> **A validar por un contador antes de liberar (D47.6 y D47.8b).** Cada caso es un contrato con su secuencia de asientos calculada **a mano, con enteros de centavos**, que se convierte en una prueba automática (FUN-30 de [`seguridad-validacion.md`](seguridad-validacion.md) §6.6): el sistema debe reproducir **cada importe al centavo**. Si el contador cambia un supuesto, se corrige primero este documento y después el código y las pruebas.
> Los **valores de los índices son ilustrativos** (inventados para el cálculo), no son los publicados por el BCRA ni el INDEC. Los plazos y las ventanas de los índices son **supuestos a validar con un abogado**.
> Relacionado: [`gestion-inmobiliaria.md`](gestion-inmobiliaria.md) §3 (plan de cuentas) y §4 (asientos A a J) · [`modelo-datos.md`](modelo-datos.md) §8 · [`diagramas.md`](diagramas.md) L15 a L22.

---

## 0. Convenciones

- **Importes en centavos** (enteros). El importe en pesos va entre paréntesis solo para leer: 42.447.200 centavos = $ 424.472,00. Los puntos separan miles.
- **Redondeo mitad hacia arriba** sobre enteros: `redondeo(n / d) = (2n + d) / (2d)` con división entera. Es la función `roundHalfUp` de `packages/shared`, la única que usa el sistema.
- **Ajuste por índice:** `nuevo alquiler = redondeo(alquiler vigente × nivel final / nivel inicial)`. Los niveles están en **millonésimos** (`valueE6`): 106,118 → 106.118.000. La razón de dos niveles **encadena** las variaciones intermedias (no las suma).
- **Ventana del IPC:** efectivo el mes `E`, `fin = E − desfase` meses, `inicio = fin − periodicidad` meses; el IPC usa el nivel del **día 1** de cada mes. **Ventana del ICL:** `inicio` = inicio del período de ajuste (día del contrato o del último ajuste), `fin` = `E` − desfase en días.
- **Punitorios:** `redondeo(saldo de capital × tasa diaria en bp × días / 10.000)`, simple, con `días` = fecha de cobro − `interestFromDate` (el vencimiento o el último cobro de esa cuota).
- **Imputación:** cuotas más viejas primero; en cada una, el punitorio primero y luego las líneas por posición.
- **Honorarios de administración:** por propietario, **acumulados**: `honorario del cobro = redondeo(base cobrada acumulada × bp / 10.000) − honorarios ya retenidos`.
- **Reparto entre propietarios:** `splitByShares` acumulado por prefijos con propietarios ordenados por `personId`: el *i*-ésimo recibe `⌊x·C_i/10.000⌋ − ⌊x·C_(i−1)/10.000⌋`. Se aplica **línea por línea** de la cuota (alquiler, expensas, cargos…), no sobre el total: con varios propietarios, repartir el total puede diferir en 1 o 2 centavos (`modelo-datos.md` §8.3.6).
- **Cuentas:** las del plan de `gestion-inmobiliaria.md` §3 (`1.2` banco de terceros, `1.4` inquilino, `2.1` propietario, `2.2` rentas devengadas, `2.3` depósitos, `2.4` proveedores, `2.7` honorarios por retirar, `4.1` honorarios, `4.4` punitorios). Las sub-cuentas se nombran por la persona o el contrato.
- **Supuestos del contador** que estos casos fijan (D47.6): honorarios reconocidos al **retirarlos**; punitorios reconocidos **al cobrarlos**, al propietario o a la inmobiliaria según el contrato; depósito en su moneda sin actualizar; imputación a las cuotas más viejas primero; mora simple sobre el saldo vencido.

---
## CO-01 · Contrato DNU 70/2023 con IPC trimestral (ajustes encadenados)

**Qué prueba:** el cálculo encadenado del ajuste (FUN-17, L16-21), la ventana del IPC, la cuota ajustada, el cobro en término y los honorarios. Ramas: L15-03, L15-08, L15-09, L16-10, L16-12, L17-11.

**Datos del contrato**

| Dato | Valor |
|---|---|
| Régimen | `dnu70_2023` |
| Moneda y alquiler base | ARS · 40.000.000 centavos ($ 400.000,00) |
| Plazo | 2026-01-01 a 2027-12-31 (24 meses) |
| Índice y periodicidad | `ipc`, cada 3 meses, desfase de 2 meses |
| Vencimiento | día 10 · sin punitorios |
| Honorarios | 500 bp (5 %) sobre el alquiler (`rent`) |
| Propietario | García, 100 % (10.000 bp) |
| Cuotas de enero, febrero y marzo | 40.000.000 cada una (sin ajuste) |

**Niveles del IPC (ilustrativos, base 100 en noviembre de 2025)**

| Mes | Nov 2025 | Dic 2025 | Ene 2026 | Feb 2026 | Mar 2026 | Abr 2026 | May 2026 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Nivel | 100,000 | 102,500 | 104,550 | 106,118 | 108,665 | 110,947 | 112,944 |
| `valueE6` | 100.000.000 | 102.500.000 | 104.550.000 | 106.118.000 | 108.665.000 | 110.947.000 | 112.944.000 |
| Variación mensual | | 2,5 % | 2,0 % | 1,5 % | 2,4 % | 2,1 % | 1,8 % |

**Ajuste 1 · efectivo abril de 2026.** Ventana: fin = abril − 2 = **febrero 2026**; inicio = febrero − 3 = **noviembre 2025**.

- Factor: 106.118.000 / 100.000.000 = **1,06118** (la suma de variaciones daría 1,06: está mal).
- Nuevo alquiler = redondeo(40.000.000 × 106.118.000 / 100.000.000) = **42.447.200** ($ 424.472,00).
- Si se hubieran sumado las variaciones (6 %) daría 42.400.000: 47.200 centavos menos.

**Ajuste 2 · efectivo julio de 2026.** Ventana: fin = julio − 2 = **mayo 2026**; inicio = mayo − 3 = **febrero 2026**.

- Factor: 112.944.000 / 106.118.000 = 1,064325 (aprox.).
- Nuevo alquiler = redondeo(42.447.200 × 112.944.000 / 106.118.000) = **45.177.600** ($ 451.776,00).
- Verificación del **encadenamiento**: 40.000.000 × 112.944.000 / 100.000.000 = 45.177.600: el mismo resultado. Sumar las tres variaciones del trimestre (2,4 % + 2,1 % + 1,8 % = 6,3 %) daría 45.121.374: 56.226 centavos menos.

**Si falta el nivel de febrero 2026** el ajuste 1 queda `pending_index` **sin monto**, la cuota de abril **no se genera** y se alerta (L16-08, L15-08); al cargarlo (manual) pasa a `proposed` con los mismos números.

**Secuencia de asientos de la cuota de abril (ya ajustada) y su cobro en término, el 2026-04-08, por transferencia al banco de terceros**

**A · Devengamiento de la cuota de abril de 2026** · clave `installment:<cuota>:issue`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 1.4 Inquilino – a cobrar · contrato 1 | 42.447.200 |  |
| 2 | 2.2 Rentas devengadas no cobradas · García |  | 42.447.200 |
| | **Total ARS** | **42.447.200** | **42.447.200** |

**B · Cobro total el 2026-04-08** · clave `lease_payment:<cobro>`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 1.2 Banco – fondos de terceros | 42.447.200 |  |
| 2 | 1.4 Inquilino – a cobrar · contrato 1 |  | 42.447.200 |
| 3 | 2.2 Rentas devengadas no cobradas · García | 42.447.200 |  |
| 4 | 2.1 Propietario – a pagar · García |  | 40.324.840 |
| 5 | 2.7 Honorarios por retirar |  | 2.122.360 |
| | **Total ARS** | **84.894.400** | **84.894.400** |

Honorarios: redondeo(42.447.200 × 500 / 10.000) = **2.122.360** ($ 21.223,60). Al propietario le corresponden **40.324.840** ($ 403.248,40).

**Saldos finales** (saldo normal de cada cuenta; importes en centavos)

| Cuenta | Moneda | Saldo |
|---|---|---:|
| 1.2 Banco – fondos de terceros | ARS | 42.447.200 |
| 1.4 Inquilino – a cobrar · contrato 1 | ARS | 0 |
| 2.1 Propietario – a pagar · García | ARS | 40.324.840 |
| 2.2 Rentas devengadas no cobradas · García | ARS | 0 |
| 2.7 Honorarios por retirar | ARS | 2.122.360 |

Control: Σ débitos = Σ créditos en cada moneda (ARS).

**Resultado esperado al centavo:** cuota de abril 42.447.200 · honorarios 2.122.360 · a pagar a García 40.324.840 · cuota de julio 45.177.600.

---

## CO-02 · Contrato Ley 27.551 con ICL anual

**Qué prueba:** régimen `law27551` (ICL, 12 meses), ajuste por ICL con valores diarios, redondeo, y la validación del régimen. Ramas: L14-06, L16-10, L16-12, L17-11.

**Datos del contrato**

| Dato | Valor |
|---|---|
| Régimen | `law27551` |
| Moneda y alquiler base | ARS · 35.000.000 centavos ($ 350.000,00) |
| Plazo | 2026-03-01 a 2028-02-29 (24 meses) |
| Índice y periodicidad | `icl`, cada 12 meses, desfase 0 días |
| Vencimiento | día 10 · sin punitorios |
| Honorarios | 600 bp (6 %) sobre el alquiler |
| Propietario | López, 100 % |

**Validación del régimen (L14-06).** Crear un contrato `law27551` con `ipc` o con periodicidad distinta de 12 devuelve 422 `LEASE_REGIME_MISMATCH`; el mismo contrato con `dnu70_2023` y `ipc` es válido (CO-01).

**Valores del ICL (ilustrativos, diarios)**

| Fecha | 2026-03-01 | 2027-03-01 |
|---|---:|---:|
| ICL | 8,123456 | 9,876543 |
| `valueE6` | 8.123.456 | 9.876.543 |

**Ajuste efectivo marzo de 2027.** Ventana: inicio = 2026-03-01 (inicio del contrato); fin = 2027-03-01 − 0 días.

- Factor: 9.876.543 / 8.123.456 = 1,215806 (aprox.).
- Nuevo alquiler = redondeo(35.000.000 × 9.876.543 / 8.123.456) = **42.553.195** ($ 425.531,95).
- No hay un segundo ajuste: el siguiente caería en marzo de 2028, fuera del plazo (no se crea el `RentAdjustment`).

**Cuota de marzo de 2027 y cobro en término el 2027-03-09, en efectivo (caja de efectivo de terceros, `1.1`)**

**A · Devengamiento de la cuota de marzo de 2027** · clave `installment:<cuota>:issue`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 1.4 Inquilino – a cobrar · contrato 2 | 42.553.195 |  |
| 2 | 2.2 Rentas devengadas no cobradas · López |  | 42.553.195 |
| | **Total ARS** | **42.553.195** | **42.553.195** |

**B · Cobro total el 2027-03-09** · clave `lease_payment:<cobro>`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 1.1 Caja – efectivo | 42.553.195 |  |
| 2 | 1.4 Inquilino – a cobrar · contrato 2 |  | 42.553.195 |
| 3 | 2.2 Rentas devengadas no cobradas · López | 42.553.195 |  |
| 4 | 2.1 Propietario – a pagar · López |  | 40.000.003 |
| 5 | 2.7 Honorarios por retirar |  | 2.553.192 |
| | **Total ARS** | **85.106.390** | **85.106.390** |

Honorarios: redondeo(42.553.195 × 600 / 10.000) = 2.553.191,70 → **2.553.192** ($ 25.531,92). A López: **40.000.003** ($ 400.000,03).

**Saldos finales** (saldo normal de cada cuenta; importes en centavos)

| Cuenta | Moneda | Saldo |
|---|---|---:|
| 1.1 Caja – efectivo | ARS | 42.553.195 |
| 1.4 Inquilino – a cobrar · contrato 2 | ARS | 0 |
| 2.1 Propietario – a pagar · López | ARS | 40.000.003 |
| 2.2 Rentas devengadas no cobradas · López | ARS | 0 |
| 2.7 Honorarios por retirar | ARS | 2.553.192 |

Control: Σ débitos = Σ créditos en cada moneda (ARS).

**Resultado esperado al centavo:** nuevo alquiler 42.553.195 · honorarios 2.553.192 · a pagar a López 40.000.003.

---

## CO-03 · Cobro parcial con punitorios a la inmobiliaria

**Qué prueba:** imputación (punitorio primero), punitorios por días sobre el saldo, cobro parcial, honorarios acumulados, destino de punitorios a la inmobiliaria y retiro de fondos propios. Ramas: L17-12, L17-13, L17-14, L17-18, L17-23, L18-22, L18-24.

**Datos del contrato**

| Dato | Valor |
|---|---|
| Moneda y alquiler | ARS · 50.000.000 centavos ($ 500.000,00), sin ajustes |
| Vencimiento | día 10 · cuota de agosto de 2026, vence el **2026-08-10** |
| Punitorios | 10 bp por día (0,10 %), destino **`agency`** (la inmobiliaria) |
| Honorarios | 600 bp (6 %) sobre el alquiler |
| Propietario | García, 100 % |

**Cobro 1 · 2026-08-20, 20.000.000 ($ 200.000,00), transferencia al banco de terceros**

- Días de atraso: 2026-08-20 − 2026-08-10 = **10**.
- Punitorio = redondeo(50.000.000 × 10 × 10 / 10.000) = **500.000** ($ 5.000,00). Se imputa primero.
- Capital imputado: 20.000.000 − 500.000 = **19.500.000** a la línea de alquiler. Cuota `partial`; saldo de capital **30.500.000**; `interestFromDate` = 2026-08-20.
- Honorarios del cobro: redondeo(19.500.000 × 600 / 10.000) = **1.170.000**. Los punitorios de la inmobiliaria no son base.

**A · Devengamiento de la cuota de agosto de 2026** · clave `installment:<cuota>:issue`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 1.4 Inquilino – a cobrar · contrato 3 | 50.000.000 |  |
| 2 | 2.2 Rentas devengadas no cobradas · García |  | 50.000.000 |
| | **Total ARS** | **50.000.000** | **50.000.000** |

**B + G · Cobro 1 el 2026-08-20** · clave `lease_payment:<cobro 1>`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 1.2 Banco – fondos de terceros | 20.000.000 |  |
| 2 | 1.4 Inquilino – a cobrar · contrato 3 | 500.000 |  |
| 3 | 4.4 Punitorios cobrados |  | 500.000 |
| 4 | 1.4 Inquilino – a cobrar · contrato 3 |  | 20.000.000 |
| 5 | 2.2 Rentas devengadas no cobradas · García | 19.500.000 |  |
| 6 | 2.1 Propietario – a pagar · García |  | 18.330.000 |
| 7 | 2.7 Honorarios por retirar |  | 1.170.000 |
| | **Total ARS** | **40.000.000** | **40.000.000** |

**Cobro 2 · 2026-08-30, 30.805.000 ($ 308.050,00), cancela la cuota**

- Días desde el último cobro de la cuota: 2026-08-30 − 2026-08-20 = **10**, sobre el saldo de 30.500.000.
- Punitorio = redondeo(30.500.000 × 10 × 10 / 10.000) = **305.000** ($ 3.050,00). Capital: 30.500.000. Total: 30.805.000.
- Honorarios acumulados: redondeo(50.000.000 × 600 / 10.000) = 3.000.000; ya retenidos 1.170.000; **este cobro retiene 1.830.000**. Es lo mismo que cobrar todo junto.

**B + G · Cobro 2 el 2026-08-30** · clave `lease_payment:<cobro 2>`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 1.2 Banco – fondos de terceros | 30.805.000 |  |
| 2 | 1.4 Inquilino – a cobrar · contrato 3 | 305.000 |  |
| 3 | 4.4 Punitorios cobrados |  | 305.000 |
| 4 | 1.4 Inquilino – a cobrar · contrato 3 |  | 30.805.000 |
| 5 | 2.2 Rentas devengadas no cobradas · García | 30.500.000 |  |
| 6 | 2.1 Propietario – a pagar · García |  | 28.670.000 |
| 7 | 2.7 Honorarios por retirar |  | 1.830.000 |
| | **Total ARS** | **61.610.000** | **61.610.000** |

**Retiro de fondos propios el 2026-09-01** (solo el `owner`): honorarios reconocidos 3.000.000 (`2.7`) más punitorios ya reconocidos 805.000 (`4.4`), que están en el banco de terceros. Total retirado: **3.805.000**. Antes de retirar, la cobertura de terceros es: banco de terceros 50.805.000 − (`2.1` 47.000.000 + `2.7` 3.000.000) = 805.000 de fondos propios disponibles.

**E · Retiro de fondos propios (asiento E)** · clave `cash_transfer:<traspaso>`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 1.3 Banco – operativo | 3.805.000 |  |
| 2 | 1.2 Banco – fondos de terceros |  | 3.805.000 |
| 3 | 2.7 Honorarios por retirar | 3.000.000 |  |
| 4 | 4.1 Honorarios de administración |  | 3.000.000 |
| | **Total ARS** | **6.805.000** | **6.805.000** |

**Saldos finales** (saldo normal de cada cuenta; importes en centavos)

| Cuenta | Moneda | Saldo |
|---|---|---:|
| 1.2 Banco – fondos de terceros | ARS | 47.000.000 |
| 1.3 Banco – operativo | ARS | 3.805.000 |
| 1.4 Inquilino – a cobrar · contrato 3 | ARS | 0 |
| 2.1 Propietario – a pagar · García | ARS | 47.000.000 |
| 2.2 Rentas devengadas no cobradas · García | ARS | 0 |
| 2.7 Honorarios por retirar | ARS | 0 |
| 4.1 Honorarios de administración | ARS | 3.000.000 |
| 4.4 Punitorios cobrados | ARS | 805.000 |

Control: Σ débitos = Σ créditos en cada moneda (ARS).

**Resultado esperado al centavo:** punitorios 500.000 + 305.000 = 805.000 (a la inmobiliaria, `4.4`) · honorarios 1.170.000 + 1.830.000 = 3.000.000 (`4.1`, reconocidos al retirar) · a pagar a García 47.000.000 · cuota `paid`, cobertura de terceros exacta (banco de terceros = `2.1`).

**Variante CO-03b · el cobro 1 es menor que los punitorios.** Con un cobro de 300.000 el 2026-08-20: punitorio devengado 500.000; se imputan **300.000** al punitorio y **0** al capital; `lateFeeUnpaid` = 200.000; la cuota sigue `issued` con saldo de capital 50.000.000; `interestFromDate` pasa a 2026-08-20; honorarios 0 (no se cobró capital). El libro registra solo lo cobrado: Debe `1.4` 300.000 · Haber `4.4` 300.000 · Debe banco 300.000 · Haber `1.4` 300.000.

**Variante CO-03c · punitorios al propietario.** Con `lateFeeDestination = owner`, el Haber de los punitorios va a `2.1` García (no a `4.4`), **sin honorarios sobre ellos**; el neto del cobro 1 es 18.830.000.

---

## CO-04 · Liquidación con gasto del propietario y honorarios del 6 %

**Qué prueba:** reparto entre copropietarios (60/40), honorarios por propietario, gasto a cargo de los propietarios con proveedor, liquidación (borrador → emitida → pagada), pago, y retiro de honorarios; el total coincide con el ejemplo del diseño (430.000 pesos). Ramas: L17-19, L17-20, L19-01, L19-02, L19-09, L18-03, L18-06, L18-09, L18-14, L18-22.

**Datos**

| Dato | Valor |
|---|---|
| Contrato | ARS · alquiler 50.000.000 ($ 500.000,00) · vence el día 10 · sin punitorios · honorarios 600 bp sobre el alquiler |
| Propietarios | García 60 % (6.000 bp) y López 40 % (4.000 bp); García va primero (menor `personId`) |
| Cuota | septiembre de 2026, cobrada el **2026-09-08** completa, por transferencia al banco de terceros |
| Gasto | plomero (proveedor), 4.000.000 ($ 40.000,00) a cargo de los propietarios, registrado y pagado el **2026-09-12** desde el banco de terceros |
| Liquidaciones | una por propietario, fecha de corte **2026-09-30** |

**Reparto de la cuota (`splitByShares`):** García 30.000.000 · López 20.000.000. **Honorarios:** García redondeo(30.000.000 × 600 / 10.000) = 1.800.000; López 1.200.000; total 3.000.000 ($ 30.000,00). **Gasto:** García 2.400.000; López 1.600.000.

**A · Devengamiento de la cuota de septiembre** · clave `installment:<cuota>:issue`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 1.4 Inquilino – a cobrar · contrato 4 | 50.000.000 |  |
| 2 | 2.2 Rentas devengadas no cobradas · García |  | 30.000.000 |
| 3 | 2.2 Rentas devengadas no cobradas · López |  | 20.000.000 |
| | **Total ARS** | **50.000.000** | **50.000.000** |

**B · Cobro total el 2026-09-08** · clave `lease_payment:<cobro>`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 1.2 Banco – fondos de terceros | 50.000.000 |  |
| 2 | 1.4 Inquilino – a cobrar · contrato 4 |  | 50.000.000 |
| 3 | 2.2 Rentas devengadas no cobradas · García | 30.000.000 |  |
| 4 | 2.1 Propietario – a pagar · García |  | 28.200.000 |
| 5 | 2.2 Rentas devengadas no cobradas · López | 20.000.000 |  |
| 6 | 2.1 Propietario – a pagar · López |  | 18.800.000 |
| 7 | 2.7 Honorarios por retirar |  | 3.000.000 |
| | **Total ARS** | **100.000.000** | **100.000.000** |

_Nota: `2.7` es una sola cuenta de la inmobiliaria (no tiene sub-cuenta por propietario), así que el libro guarda **una sola fila** por el total de los honorarios (1.800.000 de García + 1.200.000 de López = 3.000.000), no una por propietario. El contenido contable es el mismo; en CO-04b la fila única es de 2.000.000._

**C · Reconocimiento del gasto (a cargo de los propietarios)** · clave `expense:<gasto>:register`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 2.1 Propietario – a pagar · García | 2.400.000 |  |
| 2 | 2.1 Propietario – a pagar · López | 1.600.000 |  |
| 3 | 2.4 Proveedores – a pagar · plomero |  | 4.000.000 |
| | **Total ARS** | **4.000.000** | **4.000.000** |

**C · Pago del gasto al proveedor** · clave `expense:<gasto>:pay`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 2.4 Proveedores – a pagar · plomero | 4.000.000 |  |
| 2 | 1.2 Banco – fondos de terceros |  | 4.000.000 |
| | **Total ARS** | **4.000.000** | **4.000.000** |

**Liquidación de García (cobro − honorarios − gasto)**

| Línea | Importe |
|---|---:|
| Cobrado, septiembre (su 60 %) | 30.000.000 |
| Honorarios 6 % | −1.800.000 |
| Gasto del plomero (su 60 %) | −2.400.000 |
| **Neto a transferir** | **25.800.000** ($ 258.000,00) |

**Liquidación de López:** cobrado 20.000.000 − honorarios 1.200.000 − gasto 1.600.000 = **17.200.000** ($ 172.000,00). Suma de los dos netos: 43.000.000 ($ 430.000,00): **430.000 pesos**, el mismo resultado del ejemplo D de `gestion-inmobiliaria.md`.

**D · Pago de la liquidación de García** · clave `settlement:<liq. García>:pay`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 2.1 Propietario – a pagar · García | 25.800.000 |  |
| 2 | 1.2 Banco – fondos de terceros |  | 25.800.000 |
| | **Total ARS** | **25.800.000** | **25.800.000** |

**D · Pago de la liquidación de López** · clave `settlement:<liq. López>:pay`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 2.1 Propietario – a pagar · López | 17.200.000 |  |
| 2 | 1.2 Banco – fondos de terceros |  | 17.200.000 |
| | **Total ARS** | **17.200.000** | **17.200.000** |

**E · Retiro de honorarios a la cuenta operativa** · clave `cash_transfer:<traspaso>`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 1.3 Banco – operativo | 3.000.000 |  |
| 2 | 1.2 Banco – fondos de terceros |  | 3.000.000 |
| 3 | 2.7 Honorarios por retirar | 3.000.000 |  |
| 4 | 4.1 Honorarios de administración |  | 3.000.000 |
| | **Total ARS** | **6.000.000** | **6.000.000** |

**Saldos finales** (saldo normal de cada cuenta; importes en centavos)

| Cuenta | Moneda | Saldo |
|---|---|---:|
| 1.2 Banco – fondos de terceros | ARS | 0 |
| 1.3 Banco – operativo | ARS | 3.000.000 |
| 1.4 Inquilino – a cobrar · contrato 4 | ARS | 0 |
| 2.1 Propietario – a pagar · García | ARS | 0 |
| 2.1 Propietario – a pagar · López | ARS | 0 |
| 2.2 Rentas devengadas no cobradas · García | ARS | 0 |
| 2.2 Rentas devengadas no cobradas · López | ARS | 0 |
| 2.4 Proveedores – a pagar · plomero | ARS | 0 |
| 2.7 Honorarios por retirar | ARS | 0 |
| 4.1 Honorarios de administración | ARS | 3.000.000 |

Control: Σ débitos = Σ créditos en cada moneda (ARS).

**Resultado esperado al centavo:** neto García 25.800.000 · neto López 17.200.000 · honorarios 3.000.000 · el banco de terceros queda en **0** y `2.1` de ambos en 0 (se rindió todo).

**Variante CO-04b · reparto con redondeo.** Alquiler de 33.333.333 ($ 333.333,33), mismos porcentajes. `splitByShares`: García ⌊33.333.333 × 6.000 / 10.000⌋ = **19.999.999**; López 33.333.333 − 19.999.999 = **13.333.334**. Honorarios: García redondeo(19.999.999 × 600 / 10.000) = **1.200.000** (1.199.999,94); López redondeo(13.333.334 × 600 / 10.000) = **800.000** (800.000,04); total 2.000.000. Netos: García 18.799.999; López 12.533.334; 18.799.999 + 12.533.334 + 2.000.000 = 33.333.333. **No queda ningún centavo suelto en `2.2`**: la cuota y el cobro usan la misma división. En el libro, `2.7` lleva una sola fila de 2.000.000 (1.200.000 + 800.000), como en CO-04.

---

## CO-05 · Contrato en USD con depósito en garantía

**Qué prueba:** cuentas y asientos por moneda (una cuenta = una moneda), depósito en garantía (asiento F) sin actualizar, devolución con una parte al propietario, y el rechazo de un cobro en otra moneda. Ramas: L14-15, L17-11, L17-06, FUN-26, SEC-41.

**Datos del contrato**

| Dato | Valor |
|---|---|
| Moneda y alquiler | **USD** · 80.000 centavos (US$ 800,00), sin ajustes (`indexType = none`) |
| Plazo | 2026-06-01 a 2028-05-31 · vence el día 5 · sin punitorios |
| Honorarios | 700 bp (7 %) sobre el alquiler |
| Depósito | 80.000 centavos (US$ 800,00), un mes; se recibe el 2026-05-28 en la caja de terceros en USD |
| Propietario | García, 100 % |

**F · Depósito en garantía recibido (al activar, 2026-05-28)** · clave `deposit:<contrato>:received`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 1.2 Banco – fondos de terceros (USD) | 80.000 |  |
| 2 | 2.3 Depósitos en garantía · contrato 5 (USD) |  | 80.000 |
| | **Total USD** | **80.000** | **80.000** |

**A · Devengamiento de la cuota de junio de 2026** · clave `installment:<cuota>:issue`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 1.4 Inquilino – a cobrar · contrato 5 (USD) | 80.000 |  |
| 2 | 2.2 Rentas devengadas no cobradas · García (USD) |  | 80.000 |
| | **Total USD** | **80.000** | **80.000** |

**Intento de cobro en pesos (2026-06-04).** Registrar el cobro con una caja en ARS devuelve 422 `CURRENCY_MISMATCH`: **no se crea ningún asiento ni recibo**; el libro no cambia (L17-06). El sistema no convierte monedas en la v1 (decisión abierta O-4).

**B · Cobro total en USD el 2026-06-04** · clave `lease_payment:<cobro>`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 1.2 Banco – fondos de terceros (USD) | 80.000 |  |
| 2 | 1.4 Inquilino – a cobrar · contrato 5 (USD) |  | 80.000 |
| 3 | 2.2 Rentas devengadas no cobradas · García (USD) | 80.000 |  |
| 4 | 2.1 Propietario – a pagar · García (USD) |  | 74.400 |
| 5 | 2.7 Honorarios por retirar (USD) |  | 5.600 |
| | **Total USD** | **160.000** | **160.000** |

Honorarios: redondeo(80.000 × 700 / 10.000) = **5.600** (US$ 56,00).

**D · Pago de la liquidación de García (2026-06-30)** · clave `settlement:<liquidación>:pay`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 2.1 Propietario – a pagar · García (USD) | 74.400 |  |
| 2 | 1.2 Banco – fondos de terceros (USD) |  | 74.400 |
| | **Total USD** | **74.400** | **74.400** |

**Fin del contrato, 2028-05-31.** Hay daños por 15.000 (US$ 150,00) a cargo del inquilino: se descuentan del depósito y son del propietario. Se devuelven al inquilino 65.000 (US$ 650,00). El depósito **no se actualizó** durante el contrato (D47.6).

**F · Devolución del depósito, con daños al propietario** · clave `deposit:<contrato>:returned`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 2.3 Depósitos en garantía · contrato 5 (USD) | 80.000 |  |
| 2 | 1.2 Banco – fondos de terceros (USD) |  | 65.000 |
| 3 | 2.1 Propietario – a pagar · García (USD) |  | 15.000 |
| | **Total USD** | **80.000** | **80.000** |

**D · Liquidación de los daños al propietario** · clave `settlement:<liquidación 2>:pay`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 2.1 Propietario – a pagar · García (USD) | 15.000 |  |
| 2 | 1.2 Banco – fondos de terceros (USD) |  | 15.000 |
| | **Total USD** | **15.000** | **15.000** |

**Saldos finales** (saldo normal de cada cuenta; importes en centavos)

| Cuenta | Moneda | Saldo |
|---|---|---:|
| 1.2 Banco – fondos de terceros | USD | 5.600 |
| 1.4 Inquilino – a cobrar · contrato 5 | USD | 0 |
| 2.1 Propietario – a pagar · García | USD | 0 |
| 2.2 Rentas devengadas no cobradas · García | USD | 0 |
| 2.3 Depósitos en garantía · contrato 5 | USD | 0 |
| 2.7 Honorarios por retirar | USD | 5.600 |

Control: Σ débitos = Σ créditos en cada moneda (USD).

**Resultado esperado al centavo:** honorarios 5.600 (US$ 56,00) · neto a García por la cuota 74.400 · depósito devuelto 65.000 y daños 15.000 · el banco de terceros en USD queda con **5.600**, igual a los honorarios por retirar; **todas las cuentas en ARS están en 0**: nunca se mezclan monedas.

---

## CO-06 · Corrección de un cobro por reversa (asiento H)

**Qué prueba:** la regla «los asientos no se editan ni se borran»: error de carga, reversa y cobro correcto; recibo anulado y numeración sin saltos; cuotas y saldos recalculados. Ramas: L22-05, L22-15, L17-23, L17-24, FUN-29.

**Datos:** alquiler 50.000.000 ($ 500.000,00), honorarios 600 bp, un solo propietario (García), cuota de octubre de 2026. El 2026-10-06 se carga por error un cobro de 5.000.000 ($ 50.000,00) en lugar de 50.000.000 ($ 500.000,00). El 2026-10-07 se corrige.

**A · Devengamiento de la cuota de octubre** · clave `installment:<cuota>:issue`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 1.4 Inquilino – a cobrar · contrato 6 | 50.000.000 |  |
| 2 | 2.2 Rentas devengadas no cobradas · García |  | 50.000.000 |
| | **Total ARS** | **50.000.000** | **50.000.000** |

**B · Cobro cargado por error (recibo R 0001-00000001)** · clave `lease_payment:<cobro 1>`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 1.2 Banco – fondos de terceros | 5.000.000 |  |
| 2 | 1.4 Inquilino – a cobrar · contrato 6 |  | 5.000.000 |
| 3 | 2.2 Rentas devengadas no cobradas · García | 5.000.000 |  |
| 4 | 2.1 Propietario – a pagar · García |  | 4.700.000 |
| 5 | 2.7 Honorarios por retirar |  | 300.000 |
| | **Total ARS** | **10.000.000** | **10.000.000** |

La cuota queda `partial` (saldo 45.000.000). **Corrección del 2026-10-07:** el `owner` o `admin` revierte el cobro con el motivo `wrong_amount`. El cobro pasa a `reversed`, el recibo 1 queda **anulado** (conserva su número) y la cuota vuelve a `issued` con saldo 50.000.000.

**H · Reversa del cobro 1 (los mismos movimientos con el lado invertido)** · clave `lease_payment:<cobro 1>:reversal`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 1.2 Banco – fondos de terceros |  | 5.000.000 |
| 2 | 1.4 Inquilino – a cobrar · contrato 6 | 5.000.000 |  |
| 3 | 2.2 Rentas devengadas no cobradas · García |  | 5.000.000 |
| 4 | 2.1 Propietario – a pagar · García | 4.700.000 |  |
| 5 | 2.7 Honorarios por retirar | 300.000 |  |
| | **Total ARS** | **10.000.000** | **10.000.000** |

**B · Cobro correcto (recibo R 0001-00000002)** · clave `lease_payment:<cobro 2>`

| # | Cuenta | Debe | Haber |
|---|---|---:|---:|
| 1 | 1.2 Banco – fondos de terceros | 50.000.000 |  |
| 2 | 1.4 Inquilino – a cobrar · contrato 6 |  | 50.000.000 |
| 3 | 2.2 Rentas devengadas no cobradas · García | 50.000.000 |  |
| 4 | 2.1 Propietario – a pagar · García |  | 47.000.000 |
| 5 | 2.7 Honorarios por retirar |  | 3.000.000 |
| | **Total ARS** | **100.000.000** | **100.000.000** |

**Saldos finales** (saldo normal de cada cuenta; importes en centavos)

| Cuenta | Moneda | Saldo |
|---|---|---:|
| 1.2 Banco – fondos de terceros | ARS | 50.000.000 |
| 1.4 Inquilino – a cobrar · contrato 6 | ARS | 0 |
| 2.1 Propietario – a pagar · García | ARS | 47.000.000 |
| 2.2 Rentas devengadas no cobradas · García | ARS | 0 |
| 2.7 Honorarios por retirar | ARS | 3.000.000 |

Control: Σ débitos = Σ créditos en cada moneda (ARS).

**Resultado esperado al centavo:** el historial conserva **cuatro** transacciones (cuota, cobro erróneo, reversa, cobro correcto): ninguna se modificó ni se borró. Saldos: banco de terceros 50.000.000 · `2.1` García 47.000.000 · `2.7` 3.000.000 · `1.4` y `2.2` en 0. Recibo 1 anulado, recibo 2 vigente: sin saltos en la numeración. Un `UPDATE` o `DELETE` sobre cualquiera de las transacciones falla (SEC-22).

**Variante CO-06b · el cobro erróneo ya estaba en una liquidación.** Si estaba en una liquidación **emitida**: la reversa se rechaza (409 `IN_ISSUED_SETTLEMENT`) hasta anular la liquidación. Si estaba en una liquidación **pagada**: la reversa se registra y se crea una parte `reversal` negativa por 4.700.000 que entra a la próxima liquidación del propietario como una línea que resta (L22-07).

---

## Cómo se convierten en pruebas

1. Cada caso se carga como *fixture* (contrato, índices, cuotas, cobros) con `FakeClock` y los fakes de `IndexProvider`, `DocumentStorage` y email.
2. La prueba de integración ejecuta los pasos por la API y el worker y compara **cada fila de cada asiento** y los **saldos finales** con las tablas de este documento (importes en centavos, igualdad exacta).
3. La prueba unitaria de `packages/shared` calcula los ajustes, punitorios, honorarios y repartos con las mismas funciones y valida los importes intermedios.
4. El PDF de la liquidación y del recibo se lee con `pdfjs-dist` y se comparan los importes al centavo.
5. Un caso nuevo del contador entra como **CO-07 en adelante**; los seis actuales no se debilitan para que una prueba pase.

## Pendientes de validación del contador (resumen de D47.6)

- ¿Los honorarios se reconocen al retirar (supuesto) o al cobrar? (CO-03, CO-04.)
- ¿Los punitorios de la inmobiliaria se reconocen al cobrarlos en `4.4` (supuesto) o al retirarlos? (CO-03.)
- ¿El orden de imputación (intereses, luego capital; alquiler antes que expensas) es el esperado? (CO-03.)
- ¿La mora simple sobre el saldo vencido es correcta, o corresponde otra base? (CO-03.)
- El depósito en garantía en su moneda sin actualizar y el destino de los daños. (CO-05.)
- El IVA de los honorarios y las retenciones están **fuera de la v1** (no aparecen en ningún caso).
