# Estado del desarrollo

**Hito en curso:** M11 (endurecimiento y lanzamiento; M5 a M10 integrados en `main`)   **Última actualización:** 2026-11-24, sobre `main` `480fc4b`

> Las secciones que siguen a «Estado actual» son el **registro histórico** del desarrollo (de M0 a la corrida del 2026-11-15) y se conservan tal cual. Lo vigente está en «Estado actual (2026-11-23)».

## Hitos
| Hito | Estado | Aprobado por el humano |
|---|---|---|
| M0 | ✅ cerrado | 2026-11-10 |
| M1 | ✅ cerrado | 2026-11-12 |
| M2 | ✅ cerrado | 2026-11-12 |
| M3 | ✅ cerrado | 2026-11-13 |
| M4 | ✅ cerrado | 2026-11-14 |
| M5 | ✅ integrado en `main` (QA de cierre `90c1b26`) | pendiente de registrar |
| M6 | ✅ integrado en `main` (QA de cierre `90c1b26`; métricas en tiempo real `cb7406d`) | pendiente de registrar |
| M7 | ✅ integrado en `main` (QA de cierre `90c1b26`) | pendiente de registrar |
| M8 | ✅ integrado en `main` (QA de cierre `90c1b26`) | pendiente de registrar |
| M9 | ✅ integrado en `main` (QA de cierre `90c1b26`) | pendiente de registrar |
| M10 | ✅ integrado en `main` (QA de cierre `90c1b26`) | pendiente de registrar |
| M11 | 🔄 en curso: Lighthouse medido, resto pendiente (k6, restauración de backup, revisión de seguridad completa) | — |
| GM0 | 🔄 preparación de la gestión v1 (D47): diseño detallado integrado en `feat/gestion`; pendientes del humano (R2, contador, planilla de un piloto) | — |
| GM1 | ✅ integrado en `feat/gestion` (PR #5 a #9): libro, ajustes, router con la feature, pruebas y revisión de seguridad (dos pasadas) | pendiente (demo) |
| GM2 | ✅ cerrado en `feat/gm2-modulos` (PR #10 y #11): personas, titulares, contratos, depósito, documentos en R2, panel, aislamiento, E2E-14b y tres pasadas de seguridad | pendiente (demo) |
| GM3 | ✅ integrado en `feat/gestion` (PR #13, CI verde en el runner propio): cuotas, índices, ajustes, alertas, emails, backoffice de índices, panel G5/G7/G12/B5, aislamiento, casos de oro, E2E-14c y dos pasadas de seguridad | pendiente (demo) |
| GM4 | ✅ cerrado en `feat/gm4-cobranzas` (PR contra `feat/gestion` con el CI en el runner propio): cajas, cobranzas, recibos PDF, anulación de cuotas, deuda, mora, cuentas corrientes, panel G6/G10/G11, aislamiento, golden, propiedades, E2E-14d/e y circuito estricto de pagos | demo al final (GM6) |
| GM5 | ✅ cerrado en `feat/gm5-liquidaciones` (2026-11-29): gastos, liquidaciones a propietarios, traspasos, retiro de fondos propios, cobertura de terceros, reportes y CSV, panel G8/G9/G10/G13, aislamiento, golden, propiedades, E2E-14f y circuito estricto de pagos | demo al final (GM6) |
| GM6 | ✅ cerrado en `feat/gm6-importacion` (2026-11-30): importación desde planilla, alertas restantes, resumen, configuración, aislamiento completo, golden, propiedades, E2E-14g y E2E-14h y revisión de seguridad completa del módulo; se integra en `feat/gestion`, **no en `main`** | demo al final (GM7) |
| GM7 | ⏳ entorno de validación, contador, compuerta completa, prueba del humano y PR único `feat/gestion` → `main` (D47.8) | — |

Fuera del plan de hitos y ya integrado: decisiones D28 a D37 (login con Google, token de emails, cuentas reales en la demo, emails HTML, filtros y financiación, visitas, métricas por publicación, Inicio, tema de once colores y demo de SmartProp). El detalle está en «Estado actual (2026-11-23)».

## Estado actual (2026-11-27): gestión inmobiliaria v1 (D47, D48)

**Rama de integración:** `feat/gestion` (no entra a `main` ni a staging hasta GM7; D47.2). El CI completo corre en los PR contra esa rama. Staging sigue con `main` (PR #2 y #3 del 2026-11-27) y se usa para captar clientes.

**Hecho:**
- D47 (alcance I1–I16, R2, ampliación de D20, supuestos contables) y D48 (O-1 a O-18 adoptadas por recomendación, provisionales).
- Informe de mercado: [`../gestion-informe-plan.md`](../gestion-informe-plan.md).
- Diseño detallado (Fase 1): `modelo-datos.md` §8 (31 tablas, INV-01 a INV-14, migraciones 063 a 068), `diagramas.md` L14 a L22, `arquitectura.md` «Gestión», `seguridad-validacion.md` SEC-19 a SEC-41 y FUN-16 a FUN-33, `gestion-casos-de-oro.md` (CO-01 a CO-06), `matriz-trazabilidad.md` §7 y el plan de tareas `plan-gestion.md`.

**GM1 (núcleo del libro) — 2026-11-27.** PR #5 (GM0-03 `btree_gist`), #6 (contratos), #7 (migración 063), #8 (router y ajustes), #9 (módulo `ledger`, propiedades, aislamiento, E2E-14a y correcciones de seguridad). Revisión de seguridad con el circuito estricto: primera pasada APPROVED WITH OBSERVATIONS (1 importante y 8 menores), corregidas; verificación final APPROVED WITH OBSERVATIONS con un interbloqueo posible entre monedas, corregido. Políticas nuevas en D48 (O-19 a O-24).

**Deuda registrada de GM1 (no bloquea):**
- El tope de volumen del libro suma todos los débitos del tenant en cada asiento: agregar un índice o un acumulado por tenant y moneda si la prueba de carga (GM6-09) lo muestra lento.
- El tope solo lo aplica `ledger.service`: todo módulo de GM2 en adelante escribe en el libro **solo** por `postTransaction()` (regla ya en `plan-gestion.md` §6.4).
- FK compuestas de `LedgerAccount.personId` y `contractId`: criterio de aceptación de GM2-02 (migración 064), con su prueba en SEC-21.
- Localmente la suite de integración completa satura Docker en esta máquina: los agentes corren sus archivos y la suite completa la corre el CI del PR.

**GM2 (personas, contratos y documentos) — 2026-11-27.** PR #10 (contratos de shared, migración 064 con `purgedAt`, `DocumentStorage` con SigV4 propia) y PR #11 (módulos `people`, `leases`, `documents`, barrido, `GET /session` con `tenant.features`, panel G2–G5 con documentos por cámara, suites de aislamiento de personas, contratos y documentos, E2E-14b con 11 casos). Seguridad con el circuito estricto: revisión (3 importantes y 6 menores, corregidos), verificación (N1 importante y 2 menores, corregidos) y re-verificación aprobada; los menores finales también corregidos. Decisión nueva: D48 O-25 (el agente no enumera documentos de personas).

**Deuda registrada de GM2 (no bloquea):**
- La conexión de la transacción del request queda retenida mientras se recibe una subida (se abre en `authenticate`); está acotada por el cupo de subidas (por usuario 2, por tenant 2, por proceso ≤ mitad del pool) y el plazo de 30 s.
- La prueba E2E no verifica los bytes descargados: el almacenamiento de prueba vive en la memoria de la API. Se verifica contra R2 real en GM7 (o con un `R2_ENDPOINT` de prueba y un S3 falso en `infra/fakes`).
- El depósito desde el panel necesita cajas, que llegan en GM4: hasta entonces la pantalla avisa y no deja enviar (nada va a `main` antes de GM7).
- La ficha de una persona enlaza solo sus contratos como inquilina (la API no filtra por titular ni por garante).
- `LeaseContractUpdateSchema` admite `currency` aunque la base la declara inmutable (la API responde 422): quitarla del schema en un *contract* posterior.

**GM3 (cuotas, índices, ajustes y alertas) — 2026-11-28.** Rama `feat/gm3-modulos`: contratos de shared (`computeAdjustment` encadenado, ventanas IPC/ICL, CO-01 y CO-02 al centavo), migración 065 (`IndexValue` global con la receta `globalRls: "index"`), `IndexProvider` (BCRA e INDEC por API JSON/CSV, sin dependencias, con plausibilidad O-41), jobs `index-sync`, `installments-generate`, `adjustments-prepare` y `management-alerts`, emails de ajuste y resumen diario, adjuntos en `EmailMessage`, backoffice de índices (B5) y panel G5 cuotas, G7 ajustes y G12 alertas. Calidad: aislamiento con dos zonas horarias, casos de oro de punta a punta, propiedades INV-06/INV-09 y E2E-14c (21 pruebas). Seguridad: revisión con un bloqueante (revertir un ajuste con cuotas posteriores emitidas: sobrecobro), corregido con O-40; verificación final aprobada. Dos defectos del E2E corregidos (resumen diario por mail; texto de descartar borrador). Decisiones nuevas: D48 O-31 a O-41.

**Deuda registrada de GM3 (no bloquea):**
- Fuentes reales de índices sin verificar (id de serie del BCRA y del INDEC, formato, si el ICL se publica en fin de semana): GM0-02.
- Plausibilidad de índices: sin tope acumulado dentro de un lote; un hueco largo del ICL puede rechazar un lote legítimo (falla segura con aviso).
- El aviso de índice faltante no corre si ningún tenant tiene la feature.
- El asiento A se fecha el día de emisión (a validar con el contador).

**CI (2026-11-28):** se agotaron los minutos de GitHub Actions del ciclo. Hasta que se renueve, el CI corre en un runner propio en la PC del humano (variable `CI_RUNNER`); el CI al subir ramas corre solo en `main`. **Al renovarse el ciclo:** el humano pone un tope de gasto de USD 10–20 en Billing → Budgets, el orquestador borra `CI_RUNNER` y baja el runner (pasos en la documentación del runner).

**GM4 (cobranzas) — 2026-11-28.** Rama `feat/gm4-cobranzas`: contrato de shared (`allocatePayment`, `computeLateFee`, `computeFee`, `computeOwnerShares`; CO-03/05/06), migración 066 (`LeasePayment`, `PaymentAllocation`, `PaymentOwnerShare`, `Receipt` con disparadores: INV-11 diferido, recibos sin saltos, append-only), módulos `cash`, `collections` (idempotencia por clave y tenant, orden de bloqueos contrato → cuotas → caja → moneda → secuencia), `receipts` + `shared/pdf` (pdfmake 0.3.14, PDF en R2, «ANULADO» como documento aparte), anulación de cuotas emitidas y deuda, mora (`overdue`) y cuentas corrientes; panel G6 cobranzas, G10 caja y bancos, G11 cuentas corrientes, anular cuota. Calidad: aislamiento 880/880 con `agentsCanCollect` activado y apagado, golden CO-03/05/06, propiedades INV-05/10/11/13 (encontraron H1 y H2 en el reparto por propietario, corregidos con O-56), concurrencia (10 pedidos), E2E-14d (38) y E2E-14e (10). Seguridad con el circuito estricto: revisión APROBADO CON OBSERVACIONES (1 medio: carrera baja de caja ∥ cobro; 5 bajos), correcciones y verificación final **APROBADO**. Decisiones nuevas: D48 O-42 a O-56.

**Deuda registrada de GM4 (no bloquea):**
- Primera generación del PDF de un recibo: retiene una conexión y abre otra (fila `pending` independiente); una ráfaga de recibos nuevos puede agotar el pool (error, no bloqueo). Medir en k6 (GM6-09); si molesta, renderizar fuera de la transacción.
- El admin no puede revertir ningún cobro en una moneda que ya tiene déficit de cobertura (falla cerrada; el owner sí puede). El panel debería explicar el rechazo.
- `PaymentOwnerShare` guarda un bruto por cobro y propietario, no por cuota (O-56): con cobros de varias cuotas y reversas intermedias, el cierre por cuota puede diferir en centavos (el `2.2` del contrato cierra en 0).
- `DocumentUploadFieldsSchema` debería excluir `receipt` en un *contract* posterior (hoy lo rechaza el servicio).
- Devolver un depósito desde una caja inactiva lo rechaza el libro (casi inalcanzable: desactivar con saldo da 409).
- Prototipo sin G6, G10 ni G11 (GM0-04).
- A validar con el contador: O-43/O-56 (reparto y neto negativo al Debe de `2.1`), O-44, O-50.

**Siguiente:** GM7 (ver «Cierre de GM6»). Por pedido del humano (2026-11-28), GM4 a GM6 se encadenaron sin demo intermedia; la demo es al final.

**Pendiente del humano (no bloquea GM1):**
1. GM0-01: cuenta de Cloudflare R2 con un bucket privado y un token limitado a ese bucket (hasta entonces se usa el almacenamiento falso).
2. GM0-02: contador para D47.6 y los casos de oro; abogado para las ventanas de índices y los regímenes (O-1, O-17); planilla anonimizada de un piloto.
3. Revisar D48 (O-1 a O-18) y vetar las que no comparta.
4. GM7-01: aprobar el entorno de validación separado de staging (puede tener costo).

## Cierre de GM5 (2026-11-29)

**GM5 (gastos, liquidaciones, caja, retiros y reportes) — 2026-11-29.** Rama `feat/gm5-liquidaciones`, con las tareas GM5-01 a GM5-13 integradas por `chore: merge ...`:
- **GM5-01** contrato de shared: enums, códigos de error, gastos, liquidaciones, traspasos, cobertura y reportes CSV (D48 O-57 a O-61).
- **GM5-02** migración 067 (`Expense`, `ExpenseOwnerShare`, `OwnerSettlement` y sus líneas, `CashTransfer`; D48 O-62 y O-63).
- **GM5-03** módulo `expenses` (partes por propietario, reintegro al inquilino, pago con custodia, anulación); **GM5-04** módulo `settlements`; **GM5-05** traspasos, retiro de fondos propios y cobertura de terceros; **GM5-06** reportes de morosidad y contratos vigentes y libro diario en CSV (con el tope de 5 por hora, SEC-32); **GM5-X1** `readThirdPartyFunds` verificado y con pruebas.
- **GM5-07** email `settlement_issued` con el PDF adjunto leído de R2.
- **GM5-08 a GM5-10** panel: G8 liquidaciones, G9 gastos, G10 traspasos, retiro y cobertura, G13 reportes.
- **GM5-11** golden CO-04 y CO-04b, retiro de CO-03 por la API, propiedades y aislamiento; **GM5-12** E2E-14f (50 pruebas); **GM5-13** correcciones de la revisión de seguridad (O-67, O-68, INV-07 con una sola consulta de cobertura, migración 068 y tabla `SettlementPayAttempt`).
- Correcciones intermedias: H1 de GM5-11 (reconocer un gasto que deja la cobertura negativa abre `coverage_deficit`, O-66), defectos BUG-GM512-1 a 3 del E2E-14f y pasada de estilo de las pantallas de GM4 y GM5.

**Decisiones provisorias del hito (por recomendación; las valida el humano):**
- **O-64** gastos: el gasto a cargo de la inmobiliaria exige proveedor; pagar desde una caja de terceros respeta INV-07; el reintegro del inquilino va a la primera cuota sin emitir.
- **O-65** emitir una liquidación exige que el borrador siga siendo lo que se vio (`SETTLEMENT_ITEMS_TAKEN`); pago idempotente; una liquidación anulada con número entrega un PDF aparte «ANULADA».
- **O-66** reconocer un gasto que deja la cobertura de terceros negativa no se frena, pero abre la alerta `coverage_deficit` (INV-07 pasa a tener dos excepciones: la reversa y el reconocimiento de un gasto).
- **O-67** el pago de una liquidación es idempotente por `Idempotency-Key` guardada por intento (`SettlementPayAttempt`); un reintento tardío tras la reversa da 409 `ALREADY_REVERSED` y nunca paga dos veces.
- **O-68** los PDF del sistema (`receipt` y `settlement`) no se borran a mano; el reenvío del email de una liquidación lleva un tope de 5 por hora por usuario y liquidación.

**Pruebas:** golden CO-03 (retiro de fondos propios), CO-04 y CO-04b al centavo; propiedades INV-07 e INV-12 estables 10/10 corridas; aislamiento 938/938; E2E-14f 50/50 (los `test.fail` de BUG-GM512 ya se quitaron con sus correcciones); revisión de seguridad estricta **APROBADA** tras las correcciones de GM5-13. La matriz de trazabilidad (§7.1, §7.2 y §7.8) tiene el detalle por rama.

**Deuda registrada de GM5 (no bloquea):**
- El render del PDF de la liquidación y su subida a R2 corren con la secuencia de numeración ya tomada: si R2 está lento, la disponibilidad se resiente (medir en GM6-09).
- La exportación del libro en streaming retiene la transacción y la conexión mientras dura; el CSV de morosidad se arma en memoria, sin paginar.
- El `advisory lock` de idempotencia usa un hash de 64 bits: una colisión entre tenants solo causa una espera, no un cruce de datos.
- Los PDF con nombres y direcciones guardados en R2 no se purgan al anonimizar: confirmar la política de retención con el humano.
- Pagar un gasto desde una caja propia sin saldo responde `INSUFFICIENT_THIRD_PARTY_FUNDS` (con el mensaje correcto, sin hablar de terceros): decisión del humano si quiere un código propio (por ejemplo `INSUFFICIENT_CASH_FUNDS`).
- El fixture `seed-expense-*` de la siembra común no tiene asiento de reconocimiento.
- El fake de Resend no reenvía los adjuntos a Mailpit: el E2E verifica el PDF por el registro de envíos del worker de la prueba.
- L18-08 (`SETTLEMENT_ITEMS_TAKEN`) y L18-16 (`SETTLEMENT_NOT_PAYABLE`) no tienen E2E, solo integración; la carga k6 de la exportación del libro sigue pendiente (GM6-09).
- En «Registrar cobro» el resumen de deuda aparece dos veces: decidir con el humano.
- La bandeja de alertas G12 ordena por gravedad: con muchas alertas `overdue` críticas, otras críticas pueden quedar fuera de la primera página (revisar en GM6-08 o con el humano).
- El E2E «E2E-14 libro» deja el punto de venta de A en 7 y `agentsCanCollect` en `true`: debería restaurarlos al terminar.
- Vercel: el paso «ignorar build» falla en ramas que no son `main` porque `VERCEL_GIT_PREVIOUS_SHA` no existe en el clon (el preview de las ramas de gestión está roto); se arregla en el panel de Vercel y **requiere permiso del humano**.
- El CI corre en un runner local en la PC del humano: las corridas pesadas en paralelo (agentes y CI) producen timeouts. Evitar solapar el CI con corridas locales pesadas.
- Siguen abiertas las deudas de GM4 listadas más arriba (PDF del recibo con conexión retenida, rechazo al revertir con déficit de cobertura, `PaymentOwnerShare` por cobro, `receipt` en `DocumentUploadFieldsSchema`, depósito desde caja inactiva, prototipo sin G6/G10/G11 y validación contable de O-43/O-44/O-50/O-56); GM5 las hereda sin cambios. Se suma a la validación contable el neto negativo y el reparto de O-64 a O-67.


## Cierre de GM6 (2026-11-30)

**GM6 (importación desde planilla, alertas restantes, resumen y piloto) — 2026-11-30.** Rama `feat/gm6-importacion`, con las tareas GM6-01 a GM6-11 integradas por `chore: merge ...`:
- **GM6-01** contratos de shared: enums, códigos `IMPORT_*`, importación, conteos del backoffice, resumen del panel y severidad de `owner_unsettled` y `coverage_deficit` (D48 O-69 a O-72).
- **GM6-02** migración 069 (`ImportJob`, `ImportRow`, conteos de gestión; `failureCode`, `createdBy`, `confirmedBy`; D48 O-73). **GM6-05** jobs `management-stats` y `management-sweep` de importaciones y ruta de conteos del backoffice.
- **GM6-03** lector de CSV y XLSX sin fórmulas, plantilla, validación por fila, vista previa y rutas de plantilla, subida, vista previa y cancelar. **GM6-04** confirmar y aplicar en el worker (handler `management_import`, todo o nada, saldos de apertura contra `3.1`; O-76).
- **GM6-06** alertas `owner_unsettled` y `coverage_deficit` en el job diario y `GET /overview` (O-74, O-75).
- **GM6-07** panel G14 importar (plantilla, subida, vista previa, resultado). **GM6-08** panel G1 resumen, G12 con resumen por tipo y gravedad (bandeja compacta), G15 configuración y tarjeta B4 del backoffice con solo conteos; Resumen y Configuración en el menú de Gestión.
- **GM6-09** suite de aislamiento completa del módulo (`management-all.iso`), barrido de datos personales (`management-pii.iso`), golden de la importación, propiedades de la importación e INV-14, k6 de gestión. **GM6-10** E2E-14g (importación y alertas) y E2E-14h (recorrido de la gestión). **GM6-11** revisión de seguridad completa del módulo y correcciones.
- Correcciones intermedias: BUG-GM609-1 (apertura de más de 100 movimientos: se parte en asientos de 100, O-77, `db36ddc`), BUG-GM610-1 (confirmar responde 202) y BUG-GM610-2 (`field` en los errores de archivo) en `a6b2363`, rótulos de alertas del resumen diario tomados de shared, concordancia de los mensajes de días de los ajustes, bandeja G12 densa, y las pruebas de integración que esperaban 200 al confirmar.

**Decisiones provisorias del hito (por recomendación; las valida el humano):**
- **O-69** el CSV trae las siete hojas en un archivo con `#hoja,<nombre>`; inmuebles y contratos llevan un `codigo` y las personas se referencian por tipo y número de documento.
- **O-70** los propietarios van en la fila del inmueble (hasta 4); los saldos de inquilinos se importan como cuotas adeudadas con el asiento A; los de propietarios y cajas, contra `3.1`.
- **O-71** el asiento de apertura se fecha el día local de la confirmación; los cargos programados no se importan; importes con hasta 2 decimales y sin separador de miles.
- **O-72** `ImportJob.failureCode`; `/overview` informa cuotas del mes por estado y «a liquidar» como suma de saldos positivos de `2.1`.
- **O-73** retención y estados de la importación: `data` se vacía al cancelar o vencer y a los 7 días de terminada; `errors` solo guarda `{field, code}`; el mismo archivo no se importa dos veces.
- **O-74** `owner_unsettled` cuenta los días desde el primer crédito en `2.1` posterior a la última liquidación emitida o pagada.
- **O-75** `coverage_deficit` usa un solo criterio en todas sus vías: el déficit de INV-07 por moneda.
- **O-76** saldos de apertura en una transacción por moneda; confirmar dos veces responde 409 sin encolar otro job; la vista previa valida el teléfono como el worker.
- **O-77** la apertura de cada moneda se parte en asientos de hasta 100 movimientos, todos en la misma transacción del job.
- **O-78** jobs largos del outbox con `maxRuntimeMs` y reserva renovable; barrido de importaciones sin progreso; se vuelve a leer el estado del tenant y la feature al aplicar; caché por transacción del libro.

**Pruebas:**
- Aislamiento completo del módulo (`management-all.iso`): **1142** pruebas en verde, más el barrido de datos personales (`management-pii.iso`, SEC-30, INV-14).
- Golden CO-01 a CO-06 más el de la importación (saldos de apertura al centavo); propiedades INV-01 a INV-14 más las de la importación (todo o nada, balance, idempotencia).
- E2E-14g (23 pruebas) y E2E-14h (7 pruebas): importación con 22 filas con error, alertas en dos zonas horarias y axe (graves y críticas) más 375 px sin desborde en 29 pantallas de G1 a G15, G14, G12 y B4.
- Revisión de seguridad completa del módulo **APROBADA** tras corregir **M1** (un `.xlsx` hostil de 12 KB bloqueaba el event loop unos 3,7 s y usaba unos 400 MB: se topean celdas, strings y etiquetas antes de parsear y la lectura corre en un hilo con plazo y tope de memoria, `01777fb`) y **M2** (importación colgada: reserva renovable, barrido y `STATE_CHANGED`, `db36ddc`); verificación final aprobada. La matriz de trazabilidad (§7.9 y §7.10) tiene el detalle por rama.

**Deuda registrada de GM6 (no bloquea):**
- **Carga:** la medición k6 y NF-07 (importar 5.000 filas en menos de 60 s; unos 45 s medidos en una PC cargada) quedan pendientes en el entorno de validación (GM7-01); `tests/load/management.js` está verificado solo con `node --check`.
- **Tope descomprimido del XLSX:** 4 MB por hoja (10 MB en total). Una planilla de 5.000 filas por 19 columnas con strings en línea no entra; Excel y LibreOffice usan strings compartidos y sí entran. Subir el tope solo si un piloto lo necesita.
- **Cupo de subidas:** es por proceso; con 2 réplicas de la API, hasta 4 subidas simultáneas.
- **Firma de la importación:** el rol queda fijo en `admin` con `confirmedBy` y no se revalida el rol del usuario al aplicar (a criterio del humano).
- **Caché del libro por transacción:** supone que no se asienta dentro de savepoints; hoy ningún flujo lo hace, y agregar uno exige revisar la caché (nota en el código).
- **Barrido de importaciones:** marca `failed` (`INTERNAL_ERROR`) las que no avanzan hace 60 minutos; documentarlo en el runbook de operación (GM7).
- **Resend falso:** no reenvía los adjuntos a Mailpit (ya en GM5); el E2E los verifica por el registro de envíos del worker.
- **Demo:** los avisos de índices ICL sin cargar aparecen en la demo mientras no corra `index-sync` con datos reales (GM0-02).
- Siguen abiertas, sin cambios y sin duplicarse aquí, las deudas de GM4 y GM5 listadas arriba (incluida la validación contable de O-43/O-44/O-50/O-56 y de O-64 a O-67).

**Siguiente: GM7.**
1. GM7-01: el humano aprueba el entorno de validación separado de staging (puede tener costo); allí se corren k6, NF-07 y los bytes contra R2 real.
2. El contador valida los casos de oro (FUN-30) y las decisiones contables.
3. Compuerta completa del módulo: CI, aislamiento, golden, propiedades, E2E y revisión de seguridad final.
4. Prueba del humano con la demo.
5. PR único `feat/gestion` → `main` (D47.8).

Pendiente del humano además: validar D48 O-1 a O-78 (lista en `COWORK.md`) y la cuenta de R2 (GM0-01).


## Estado anterior (2026-11-24): D43 cobros y D44 plantillas y demos

Integrado en `main` `480fc4b` (fast-forward desde `8a217cb`, sin push). Compuertas corridas por el orquestador sobre ese commit: `TURBO_FORCE=true pnpm run ci` (con gitleaks, sin hallazgos) ✅ · `test:isolation` 568 ✅ · `test:integration` 2036 (api) + 11 (onboard) ✅ · `build` ✅ · `test:e2e` 433/433 ✅.

**D43 (cobros con Mercado Pago).** Configuración por Checkout Pro (link del superadmin, variantes lista/en llamada, bonificación), suscripción por preaprobación con 4 períodos y precios por ciclo (`PlanPrice`), upgrade con prorrateo, downgrade y cambio de período programados, aprobación demorada (webhook + cron `billing-pending-poll`), pagos vencidos. Migraciones 054–061. Auditoría: dos revisiones de seguridad, una revisión adversarial (H1–H3, M4–M7, M9 corregidos) y una verificación final (APPROVED WITH OBSERVATIONS); deuda M8, M10, M11 y M12 en `apps/api/src/modules/billing/README.md`. E2E-13 (16 pruebas) contra el simulador.

**D44.** Variantes de plantilla `classic` (sin cambios), `editorial` y `essential` en `apps/site/src/templates/`; sección «Demos» en la landing; demos públicas Costa Norte (editorial) y Altos del Valle (essential) en `scripts/demo`; cuentas reales por `DEMO_SUPERADMIN_EMAIL` y `DEMO_SMARTPROP_OWNER_EMAIL`.

**Staging** (`docs/desarrollo/staging.md`): Railway (Postgres 16, web, worker, release; 32 migraciones previas a D43) y Vercel (`smartprop-app-staging` en `staging.smartbusiness.ar`, Preview protegido). Despliega `main` anterior; falta redeploy con `480fc4b`. Modo de emails `allowlist` disponible.

**Pendiente del humano:**
1. Credenciales de staging: Cloudinary, `MP_ACCESS_TOKEN` (vendedora de prueba), `MP_WEBHOOK_SECRET`, Resend (`EMAIL_DELIVERY_MODE=allowlist` y `EMAIL_ALLOWLIST`), `MAP_TILES_ORIGIN`; el worker de staging no arranca sin ellas.
2. Sandbox de Mercado Pago: la preaprobación responde `400 User bad request`; cargar `MP_TEST_BUYER_EMAIL` (email exacto del comprador de prueba) y `MP_CHECK_MIN_AMOUNT=1` en `apps/api/.env.sandbox.local` y volver a correr `pnpm --filter @smartprop/api mp:sandbox-check`. Validar también la cancelación de la preaprobación superada (H3) y los valores de `operation_type` (M7).
3. Decidir si el superadmin entra con Google (hoy solo contraseña + 2FA, por diseño).
4. Prueba intermitente conocida: E2E-04 «reenviar con la pantalla desactualizada» falló una vez en una corrida completa y pasa sola.

## Estado actual (2026-11-23)

### Compuertas en `main` `5270038`
Cifras reportadas por el orquestador al pedir esta actualización (este documento no las volvió a correr):

| Compuerta | Resultado |
|---|---|
| CI (`pnpm run ci`: lint, typecheck, test, build) | verde |
| Suite de aislamiento (bloqueante) | 545 pruebas, verde |
| Integración (Postgres real, RLS activo) | ≈ 1860 pruebas, verde |
| E2E (Playwright, varios tenants) | 410 de 410 |
| `test:perf` (latencia p95 < 300 ms del tiempo real) | existe (`apps/api/vitest.perf.config.ts`) pero **no corre en la CI** |
| k6 (NF-01) y restauración de backup (NF-04) | sin hacer (`tests/load` no existe): M11 |

### Integrado en `main` desde la corrida del 2026-11-15 (`2b170ca`)
| Qué | Merge / commit |
|---|---|
| DEMO-01b: demo con todo integrado (Mercado Pago local, pagos de demo) | `7a612af` |
| Rediseño visual: panel y backoffice, plantilla del sitio, comercial y login; base «azul metálico» de SmartProp con fuentes propias | `f973039`, `f188332`, `02e338d`, `993bb76`, `faef29e`, `3ee464c`, `1dd1882`, `b417820`, `433adea` |
| Pantalla de usuarios del panel (invitar, cambiar rol, desactivar, transferir titularidad) y reenvío de invitación | `917dd70`, `940f6f4`, `bd5d3fd`, `80411bb` |
| Mapas: CSP de teselas en runtime y teselas OSM en la demo | `0cfc24a`, `ae4e86d` |
| **D29** · token de los emails de invitación y recuperación (lo genera el worker; cierra la brecha del 2026-11-15) | `8463d16` |
| **D28** · inicio de sesión con Google (OIDC + PKCE, `User.googleSub`, migración 052) | `f313db2`, `32111c5` (E2E sin agotar el límite por IP) |
| Aviso del rollback del editor de sitio; botón «Perdido» y política de privacidad | `3c12e8d`, `128358c` |
| **D30** · cuentas reales de Resend y Cloudinary en la demo | `5e4fe13` |
| **D31** · emails HTML con los colores de la inmobiliaria | `ed6875f` |
| QA de cierre de M5 a M10 (Lighthouse, exportación, matriz) | `90c1b26` |
| Demo: métricas activas en los sitios y formulario de consultas con IP local | `cc57ff5`, `c1e9cbc` |
| LCP del sitio comercial y zod sin `eval` | `b36a1c4` |
| Métricas en tiempo real en todo el panel (tope de 7 días abiertos, alerta de atraso, MET-06 vivo == resumen) | `cb7406d` |
| Decisiones D32 a D37 registradas | `ab49cc1`, `c25bb45`, `0158160` |
| Contratos de `shared` de D32 a D36 | `a7b3b76`, `c9ddb7c` |
| **D32–D34** · backend: migración 053 (`Listing.financingAvailable`/`financingDetail`, `MetricEvent.entry`, `MetricSummary.visits`, tabla `ListingImpressionDay`), filtros públicos, ingesta con `search_impression`, `GET /metrics/listings/:id` | `21876be` |
| **D32–D36** · panel: ficha `/smartprop/panel/propiedades/[id]`, Inicio con «Últimas consultas» (D35), «Visitas» vs «Páginas vistas», financiación en el asistente | `4f236b1` |
| **D32–D36** · sitio: filtros nuevos, `GET /public/amenities`, beacon con `entry` y señales de la entrada, rediseño y tema de once colores (D36) | `73b4d99`, `ba10106`, `41be630` |
| **D37** · tenant «SmartProp» en la demo (sitio en el puerto base + 7, 10 publicaciones, fotos de Unsplash) | `9c93258` |
| Selector de idioma con abreviatura visible y nombre completo para lectores | `dd35fcd`, `37bca51` |
| E2E: la entrada con UTM cuenta como una vista de página (D34) | `5270038` |

### Decisiones D28 a D37 (todas en `docs/decisiones.md`)
| ID | Tema | Dónde está en la documentación |
|---|---|---|
| D28 | Login con Google | `arquitectura.md` (Auth), `modelo-datos.md` (`User.googleSub`), `seguridad-validacion.md` (notas de SEC-14), matriz §5.7 |
| D29 | Token de emails de invitación y recuperación | `modelo-datos.md` (`Invitation.tokenExpiresAt`), matriz §5.6 |
| D30 | Resend y Cloudinary reales en la demo | `demo-final.md` §1.1, matriz §5.8 |
| D31 | Emails HTML con el tema del tenant | `arquitectura.md` (emails), matriz §5.8 |
| D32 | Filtros, financiación, expensas | `modelo-datos.md`, `arquitectura.md`, `seguridad-validacion.md` (SEC-18, FUN-13, FUN-14), matriz §5.9 |
| D33 | Visitas vs páginas vistas | `modelo-datos.md`, `diagramas.md` (L05), `seguridad-validacion.md` (MET-10), matriz §5.9 |
| D34 | Apariciones y métricas por publicación | `modelo-datos.md`, `arquitectura.md`, `seguridad-validacion.md` (SEC-16, SEC-17, MET-09, MET-11), matriz §5.9 |
| D35 | Inicio con «Últimas consultas» | `arquitectura.md`, `seguridad-validacion.md` (FUN-09, FUN-15), matriz §5.10 |
| D36 | Tema de once colores y rediseño del sitio | `arquitectura.md`, matriz §5.10 |
| D37 | Tenant SmartProp en la demo | `demo-final.md`, matriz §5.10 |

### Deudas conocidas (no bloquean lo integrado; las de seguridad y rendimiento bloquean el lanzamiento)
**Pruebas**
- `e2e-03-panel-leads` (línea 347) es intermitente: falló 1 de 3 corridas.
- Una prueba del panel (el 409 del admin del sitio) es intermitente bajo carga de la máquina.
- `e2e-02-sitio-prototipo` (el «Blog» en el menú) depende de los datos y del orden de ejecución.
- Sin E2E propio para los filtros nuevos y la financiación (D32), ni para la ficha de la propiedad, las apariciones y el desglose por campaña (D34): están cubiertos por integración y pruebas unitarias (matriz §5.9).
- Demo: `pnpm demo` / `demo:reset` puede arrancar la API con un `dist` viejo si el caché de Turbo no lo regenera (pasó el 2026-11-23: sitios en 500 por contrato). Hasta arreglar el script, recompilar con `turbo run build --force` antes del reset.
- Caché de Turbo: a veces sirve builds viejos de `next build`/`dist` (sitios en 500, «Failed to find Server Action» en E2E). Mitigado en la demo con huella de build y `--force`; falta corregir la causa (entradas/salidas de las tareas en `turbo.json`). Mientras tanto, compuertas con `TURBO_FORCE=true`.
- D40: el filtro `contains` de las tablas no usa índice (p95 medido 253 ms en el peor caso combinado); vigilar en el k6 de M11 y, si crece, índice trigram o tope de filtros agregados.
- D40: el 422 de una clave `f.*` desconocida refleja la clave (recortada a 60, en JSON); opcional usar un path genérico.
- El prototipo `docs/prototipo` no refleja D35–D42 (Inicio, tablas tipo planilla, barras apiladas, mapa en la ficha del panel).
- `leads-panel.int` («crea una nota o una llamada… mueve el updatedAt») es intermitente: compara el reloj de Node con el de Postgres (falló 1 vez, 3 de 3 al repetir). Y `apps/site` `visit.test.ts` («el evento con señales sigue siendo válido…») pasó los 5 s bajo carga de la CI (855/855 al repetir).
- Panel (mapa de la ficha): la CSP toma `MAP_TILES_ORIGIN` al compilar (`next.config.ts`); cambiar el proveedor de teselas exige recompilar el panel.
- `pnpm test:perf` (latencia p95 de las lecturas en tiempo real) no corre en la CI; el gate de carga k6 de M11 (`tests/load`) todavía no existe.

**Rendimiento**
- LCP de la home del sitio de la inmobiliaria: 2,3 a 2,6 s en mobile (meta < 2,5 s). Pendiente servir las tipografías en woff2 propios con precarga (M11). Lighthouse no se volvió a medir tras el rediseño de D36.

**Seguridad (menores, a cerrar antes de producción)**
- `safeActionUrl` (`apps/api/src/integrations/email/html-layout.ts`) acepta `http(s)`: en producción debe exigir `https`.
- UTM con texto libre en el cliente (observación de la revisión de seguridad: la API ignora el valor cuando trae `@`; no se volvió a verificar en el código al escribir esto).
- Los logos SVG que suben los tenants deben sanearse.
- Recortar las comodidades repetidas antes de juntarlas en el proxy del sitio.

**Producto y documentación**
- «Visitas 30d» del listado de propiedades no avisa de días pendientes de procesar (la ficha y el resto del panel sí, con `hasPendingDays`).
- Placeholders sin completar en la política de privacidad.
- El prototipo `docs/prototipo/index.html` sigue mostrando el bloque «Lo que buscan y no tenés» en el Inicio (D35 lo reemplazó por «Últimas consultas»); no se edita en esta pasada.
- Las imágenes PNG de `docs/img/v0.1` (E01, E02, E05) no reflejan D28 a D34; manda el Mermaid de `modelo-datos.md`.
- Las fotos de la demo de SmartProp son mayormente de lugares fuera de la Argentina.

**Pendiente de M11:** k6 (NF-01), Lighthouse en CI, restauración de backup (NF-04), revisión de seguridad completa, y el cierre formal de M5 a M10 con el humano.

## Tareas del hito en curso (M0)
| ID | Tarea | Rol | Rama | Depende de | Archivos | Estado | Pruebas |
|---|---|---|---|---|---|---|---|
| M0-01 | git init (rama `main`), pnpm workspaces, Turborepo, `packages/config`, Husky + lint-staged, commitlint | platform-engineer | `feat/m0-01-monorepo` | — | raíz (`package.json`, `turbo.json`, `pnpm-workspace.yaml`, `.gitignore`, `.husky/**`), `packages/config/**`, `packages/shared/` (vacío) | ✅ integrado (61bbf39) | `pnpm lint`/`typecheck` verdes en commit vacío |
| M0-02 | Docker Compose: Postgres 16 (`unaccent`, `pg_trgm`), Mailpit, servidor de fakes (MP, Vercel, Cloudinary, Resend, Georef) | platform-engineer | `feat/m0-02-compose` | M0-01 | `docker-compose*.yml`, `infra/**`, `.env.example` | ✅ integrado | `docker compose up` sano |
| M0-03 | Esqueleto `apps/api` (`env.ts` Zod, `AppError`, `catchAsync`, `sendResponse`, `/health`) | backend-engineer | `feat/m0-03-api-skeleton` | M0-01 | `apps/api/**` | ✅ integrado (cfceace) | unit + integración de `/health` |
| M0-04a | Esqueleto `apps/site` (cliente de API, `env.ts`, layout) | site-engineer | `feat/m0-04a-site-skeleton` | M0-01 | `apps/site/**` | ✅ integrado (bfc4fb3) | build verde |
| M0-04b | Esqueleto `apps/smartprop` (cliente de API, `env.ts`, layout, `noindex` en panel/admin) | panel-engineer | `feat/m0-04b-smartprop-skeleton` | M0-01 | `apps/smartprop/**` | ✅ integrado (68f03b6) | build verde |
| M0-05 | CI (GitHub Actions): lint, typecheck, unit, integración Testcontainers, escaneo de secretos, audit, caché Turbo, `turbo-ignore` | platform-engineer | `feat/m0-05-ci` | M0-01 (y 03/04 para tener qué correr) | `.github/**`, `scripts/**` | ✅ integrado | pipeline verde (validado local; no hay push) |
| M0-06 | Arnés de pruebas: Vitest, Supertest, Testcontainers, Playwright con 2 sitios + smartprop + api + worker, seed de prueba | qa-engineer (+ platform) | `feat/m0-06-harness` | M0-02..04 | `tests/**`, `apps/*/test-utils/**` | ✅ integrado | un E2E "hola mundo" por app |

## Tareas del hito en curso (M1)
Contrato primero (M1-01). Una migración por vez, en serie: M1-02 → M1-03 → M1-04/M1-06/M1-07 (sin migración propia salvo la suya, en orden).
| ID | Tarea | Rol | Depende de | Archivos | Estado | Cierra con |
|---|---|---|---|---|---|---|
| M1-01 | Contratos: enums de roles, estados de tenant, códigos de error, sobre de respuesta; schemas de login, usuario, invitación, recuperación | contracts | M0 | `packages/shared/**` | ✅ integrado (1d13fbc) | Tests de schemas |
| M1-02 | Modelos y migraciones `Tenant`, `User`, `RefreshToken`, `Invitation`, `PasswordResetToken`, `LoginRateLimit`, `AuditLog`, `ErrorLog`, `OutboxJob` (sin RLS aún) | backend | M1-01 | `apps/api/src/db/**` | 🔄 lanzada | Integración |
| M1-03 | Aislamiento: roles de DB, RLS con FORCE, guard del ORM, transacción por request/job, `app.role` (D20) + 5 funciones SECURITY DEFINER (D20 ampliada) | backend | M1-02 | `apps/api/src/db/**`, `apps/api/src/shared/tenancy/**` | ⬜ (desbloqueada) | SEC-01/09/10/11/12 (arnés) |
| M1-04 | Auth: login, refresh rotativo, logout, invitaciones, recuperación, bloqueo temporal, 2FA TOTP superadmin, revocación al desactivar | backend | M1-03 | `apps/api/src/modules/auth/**`, `user/**` | ⬜ | SEC-05, 07, T8; L12 |
| M1-05 | Middlewares en el orden de L01; ZodError → 422 | backend | M1-03 | `apps/api/src/shared/middlewares/**` | ⬜ | L01; SEC-02, 04 |
| M1-06 | Outbox + worker (`SKIP LOCKED`, reintentos, idempotencia), advisory lock del cron, `Clock` | backend | M1-02 | `apps/api/src/shared/outbox/**`, `worker/**` | ⬜ | FUN-02 |
| M1-07 | `ErrorLog` nativo con filtro de datos personales + rate limit sobre Postgres | backend | M1-02 | `apps/api/src/shared/errorlog/**`, `ratelimit/**` | ⬜ | SEC-08 |
| M1-08 | Login y layout del panel y backoffice con guard por prefijo y rol (`proxy.ts`) | panel | M1-04 | `apps/smartprop/**` | ⬜ | E2E-04 |
| M1-09 | Suite de aislamiento automática (rutas, jobs, catálogo `pg_policies`) | qa | M1-05 | `apps/api/test/isolation/**`, `tests/**` | ⬜ | SEC-01/02/09/10/11/12 bloqueante |
| M1-D | Deuda de seguridad de M0 (M-1, M-2, M-3 y bajos B-1..B-4) | platform / backend / panel | M0 | ver Deuda registrada | ⬜ | antes de cerrar M1 |

## Decisiones de M1
- 2026-11-10 · Hueco de D20 (consultas previas al tenant) **resuelto**: D20 ampliada (cinco funciones `SECURITY DEFINER`, SEC-13 y SEC-14), confirmada por el humano; ver `decisiones.md`.
- Dudas abiertas: `User` no tiene nombre en el modelo (lo usarán el panel y la asignación de leads); `LoginResponse` no cubre la redirección al pago para tenants bloqueados (se asume 403 `SUBSCRIPTION_BLOCKED` en el panel); `Tenant` necesita `siteApiKeyEnc` además de `revalidateSecretEnc` (D20 ampliada devuelve la clave del sitio cifrada).

## Orden y paralelismo (M0, histórico)
1. M0-01 (solo, toca la raíz).
2. En paralelo, sin archivos en común: M0-02, M0-03, M0-04a, M0-04b (cada uno en su directorio; M0-02 es el único que toca la raíz con `docker-compose*.yml`/`infra/`).
3. M0-05 (toca `.github/**`, `scripts/**`) puede arrancar apenas esté M0-01, pero cierra después de 03/04.
4. M0-06 al final.

## Bloqueos y dudas escaladas al humano
| Fecha | Tarea | Duda | Opciones | Recomendación | Respuesta |
|---|---|---|---|---|---|
| 2026-11-10 | M0-02, M0-06, integración | (RESUELTO: Docker y pnpm instalados) Docker no estaba instalado en esta máquina (`docker` no se encuentra), y Postgres real/Testcontainers/Mailpit dependen de él | A) instalás Docker Desktop (WSL2) · B) Postgres 16 nativo + Mailpit binario, sin Testcontainers (se aparta del diseño) · C) avanzar con M0-01/03/04 y pausar el resto | A | pendiente |
| 2026-11-10 | M0-01 | `pnpm` no está instalado; `corepack` sí | A) `corepack enable` + `corepack prepare pnpm@latest --activate` (modifica tu Node global) · B) usar `corepack pnpm` sin tocar el global | A, con tu OK | pendiente |

## Desvíos aceptados
| Fecha | Tarea | Desvío | Aprobado por |
|---|---|---|---|

## Deuda registrada
| Fecha | Origen | Descripción | Hito previsto |
|---|---|---|---|

## Notas de integración M0 (2026-11-10)
- Pendiente de decisión (menor): ZodError responde 400 en el esqueleto de la API; `plan-desarrollo.md` §5 habla de 422. Se alinea en M1-05 (`validateBody`) salvo que el humano indique otra cosa.
- Pendiente: mover el plugin de Next a `@smartprop/config/eslint/next` (hoy lo suma cada app); tarea menor de platform en M0-05.
- Sitio: falta migrar a `app/[locale]/` en M4 y reemplazar el envelope local por el schema de `packages/shared`.
- Panel (Next 16): el guard de M1-08 usa `proxy.ts`, no `middleware.ts`.
- Next genera `next-env.d.ts` con CRLF; agregarlo a `.prettierignore` (M0-05).

## Deuda registrada (revisión de seguridad de M0: aprobado, sin bloqueantes)
| Fecha | Origen | Descripción | Hito previsto |
|---|---|---|---|
| 2026-11-10 | M-1 | Acotar allowlists de gitleaks (`.env.example`, `dist/`, `infra/fakes`, `tests/shared`) a archivos o valores puntuales | M1 (antes de cerrar) |
| 2026-11-10 | M-2 | `noindex` fuera de producción también en la parte comercial de `apps/smartprop` + prueba | M1 (antes de cerrar) |
| 2026-11-10 | M-3 | `errorHandler`: mensaje genérico en todo 5xx; stack solo con `NODE_ENV=development`; ZodError a 422 | M1-05 |
| 2026-11-10 | B-1..B-4 | Fakes: quitar `urlencoded` y restringir `url` del webhook a loopback; `redact` en pino; CI: pasar `github.base_ref` y `matrix.app` por `env:`; `C:\Windows` en secrets-scan | M1 |
| 2026-11-10 | QA M0-06 | Fake de Resend no reenvía a Mailpit (E2E-01 lo necesita) | M5 |
| 2026-11-10 | QA M0-06 | Tenant del sitio no observable (home estática); acceder a la API con firma HMAC y tenant correcto | M4 |
| 2026-11-10 | M0-05 | `REQUIRE_TESTS=1` en los jobs de integración, contrato, aislamiento y E2E cuando existan las suites; quitar `@next/eslint-plugin-next` sin uso en `apps/site`; advertencia moderada de minimatch | M1 |
| 2026-11-10 | Seguridad | CSP en `apps/site` y `apps/smartprop` antes del blog; `trust proxy`, CSRF/SameSite | M1 / M7 |

## Punto de reanudación (2026-11-10, límite de uso alcanzado)
- Integradas en main: M1-01, M1-01b, M1-01c, M1-02, M1-D1, M1-D2 (todas con ci, integración y E2E verdes).
- **M1-03** lista en la rama `feat/m1-03-isolation` (commit `048a78a`, 2ª iteración que cierra B1 y las 4 decisiones del humano). Resultados del agente: aislamiento 100 tests, integración 88, E2E 12. **NO integrada**: falta que yo corra las compuertas sobre main + merge, y **re-pasar por el security-reviewer** (B1 era bloqueante).
- Dudas abiertas que M1-03 reporta: (1) quién actualiza `Tenant.status` en el job de suscripciones (system no tiene UPDATE; opciones: política UPDATE de status para system / función SECURITY DEFINER nueva / contexto superadmin); (2) actualizar la skill smartprop-aislamiento (receta `tenantIsolationPolicy()` excluye superadmin/system) y registrar app.user_id y app.audit_tenant_id en decisiones.md; (3) del revisor: `migrator` con BYPASSRLS (rol dueño sin login) y roles de login por pool (backoffice/worker): decisión del humano.
- Siguiente: integrar M1-03 → M1-06, M1-07 (backend, en paralelo), M1-04, M1-05 → M1-08 (panel), M1-09 (qa) → cierre M1 con security-reviewer y demo. Pendiente chico: reemplazar enums provisorios de ErrorLog en `apps/api/src/db/constants.ts` por los de shared.

## Actualización 2026-11-11
- **M1-03 integrada** (`ae911a1`) tras 2ª revisión de seguridad: aprobada (B1 cerrado). Compuertas en main: ci 0, integración 88, aislamiento 100, E2E 12.
- En curso: **M1-06** (outbox, worker, Clock) y **M1-07** (ErrorLog nativo, errorHandler seguro con 422, rate limit). Siguen: M1-04, M1-05, M1-08, M1-09.
- Deuda nueva (BAJOS de la re-revisión de M1-03): L-1 `RefreshToken` con `tenantId` nulo y `userId` no superadmin (acotar la política con EXISTS o rechazar en el refresh); L-2 reincidencia de `ErrorLog` sin tenant (ON CONFLICT DO NOTHING; lo cubre M1-07); L-3 regla ESLint eludible (MemberExpression `query`, prohibir `pg` fuera de `db/`, `noInlineConfig`); L-4 renombrar el describe a "SEC-15" y actualizar la matriz; L-5 timeout de conexión del bootstrap; L-6 documentar PostgreSQL ≥ 15.
- Deuda: las suites de integración y aislamiento se saltean en silencio si Docker no corre (debe fallar); activar `REQUIRE_TESTS=1` en CI (M1-09).
- Decisiones abiertas para el humano: `Tenant.status` en el job de suscripciones (`system` no tiene UPDATE); M2 `migrator` con BYPASSRLS (rol dueño sin login) y M3 roles de login por pool (backoffice/worker).

## Actualización 2026-11-11 (tarde)
- **Integradas en main** (`5cfb3a0`, ff desde `int/m1-06-07`): M1-06 (outbox, worker, Clock), M1-07 (ErrorLog, errorHandler seguro, rate limit), M1-06b (migración 010: `system` sobre `OutboxJob` nulo y `Tenant.status`) y las correcciones de seguridad. Revisión de seguridad: **aprobadas**. Compuertas: ci 0, integración 156, aislamiento 142, E2E 12.
- **En curso:** M1-07b (MEDIOS 1 a 3 de la revisión: ReDoS del fingerprint, `sanitizeError` con errores de DB, errores de `JSON.parse`; y BAJOS 4 a 6) y M1-05 (middlewares L01, JWT, registro de rutas, cableado). **Orden obligatorio:** integrar M1-07b antes de M1-05 (M1-05 activa el cableado de `errorLog`, lo que vuelve activo el MEDIO-1).
- Siguen: M1-04 (auth), M1-08 (panel), M1-09 (qa), cierre de M1.
- Deuda BAJA de la última revisión: runner secuencial (un handler lento frena a todos los tenants: tope por tenant/ronda), `CHECK` de `OutboxJob` nulo solo `admin_alert`, IPv6 sin redactar en el scrubber.
- Decisiones del humano registradas: tercera ampliación de D20 (`7b44d2a`); refuerzos M2/M3 diferidos a M11.

## Punto de reanudación (2026-11-11, límite de uso alcanzado)
- **En main (`902c9dd`)**, con ci/integración 337/aislamiento 227/E2E 12 en verde: M1-01…M1-09 (contratos, modelos, aislamiento D20 + 3 ampliaciones, outbox/worker, ErrorLog/rate limit, middlewares L01, auth completa + endurecimiento M1-04b, suite de aislamiento generada, login y shell del panel). Todas pasaron revisión de seguridad.
- **Pendiente de integrar:**
  - `feat/m1-08b-panel-hardening` (commit `5b71607`): panel ajustado al contrato final (refresh `raced`, 2FA reintento, `/sesion/renovar`, server-only, HSTS, noindex). Reportó ci 0, E2E 12, 226 tests del panel. **Falta:** merge + compuertas en main + revisión de seguridad corta (sesión/cookies).
  - `feat/m1-04c-auth-residuals`: tarea **todavía corriendo** al momento del corte (tope de cola de bcrypt, secretos distintos dos a dos, relleno de forgot, contador 2FA, migración 011 con mensaje claro, teardown de Testcontainers, notas de despliegue). Su reporte llegará por notificación; **falta** merge, compuertas y revisión.
- **Cierre de M1 (pendiente):** QA corre E2E del hito y verifica ramas L01/L12; actualizar matriz; entrada de M1 en `COWORK.md`; guion de demo; aprobación del humano.
- Decisiones abiertas para el humano al cierre: estados del tenant en panel/sitio (403/503), endpoint de invitación y `GET /auth/me` (hoy `sp_profile`), token de reseteo en fragmento, CSP con nonce antes de producción/blog, `REQUIRE_TESTS=1` y Docker en el runner de CI.

## Cierre de M1 (2026-11-12)
- **En main** (`22a48ed`): M1-01…M1-09, M1-04b, M1-04c, M1-06b, M1-07b, M1-08b, M1-08c y el cierre QA. Todas las tareas con revisión de seguridad aprobada.
- **Compuertas:** `pnpm run ci` 0 (gitleaks sin hallazgos) · integración 351 · aislamiento 227 · E2E 56 (con Postgres real, API, panel y dos sitios) · panel 245 pruebas.
- **Ramas de L01 y L12:** una prueba por rama en `matriz-trazabilidad.md` §3.1; sin prueba E2E por falta de funciones (rutas públicas, `requireFeature`, admin, reloj): 503 público, 403 por feature, superadmin sin `validateSubscription`, 500 sin detalles.
- **Deuda registrada para M2+:**
  - `transferOwnership` verifica la contraseña dentro de la transacción (requiere opción en `route-registry`/`authenticate`).
  - Semáforo de bcrypt global: carriles separados o límite en Cloudflare antes del lanzamiento (MEDIO-1 de M1-04c).
  - `run-e2e.ts`: construir sin caché de `.next` (la caché de turbo restauró un `.next` viejo y rompió las acciones del servidor).
  - Ventana fija de los límites (BUG-QA-3).
  - CSP con nonce y token en fragmento antes de producción o del blog; Authenticated Origin Pulls y bcrypt nativo (M11); M2/M3 de seguridad (dueño sin `BYPASSRLS` y roles por pool) en M11.
  - `REQUIRE_TESTS=1` y Docker en el runner de CI; handlers y crons reales en el catálogo de jobs; rutas `admin` reales.
  - Endpoint de invitación y `GET /auth/me`; enrolamiento de TOTP del superadmin (M9).
- **Decisiones del humano pendientes:** política del contador 2FA (reinicio al bloquear: ≈240 intentos/día vs 10), ventana fija vs deslizante, actualizar L12 (G1: 401 genérico en vez de 403 "Cuenta desactivada"; H1: pantalla de pago dentro de `/panel`), invitar un email existente en otro tenant (409 recién al aceptar), uso de `test.fail`, y los estados del tenant en panel/sitio (403/503).

## Decisiones del humano al cierre de M1 (2026-11-12) y trabajo derivado
D21 registrada (`decisiones.md`). Tareas derivadas: M1-10 (2FA progresivo + aviso por outbox, rate limit deslizante, invitación pendiente/409: backend), M1-10b (mensaje al invitado: panel), M1-10c (chequeo CI de `test.fail` y regeneración de la imagen de L12: plataforma). M2 arranca con contratos primero.

## Tareas del hito en curso (M2 · Catálogos y ubicaciones)
Contrato primero. Una migración por vez. Sin pantallas en M2 (P3 y B3 llegan en M3 y M9): la API y las pruebas son lo que se demuestra. Decisiones: D9 y su ampliación del 2026-11-12 (provincias AR: Entre Ríos, Santa Fe, Córdoba, Misiones; Brasil: SC, RS, PR con IBGE; barrios pendientes visibles solo para su creador).
| ID | Tarea | Rol | Depende de | Cierra con |
|---|---|---|---|---|
| M2-01 | Contratos de catálogo: país/provincia/departamento/localidad/barrio, tipos de inmueble, amenities, tipos de ambiente, búsqueda de ubicaciones, alta de barrio, revisión (aprobar, corregir, fusionar) | contracts | M1 | Tests de schemas |
| M2-02 | Modelos y migración de catálogos globales (RLS por `createdByTenantId` en `Neighborhood`, alias, índices `unaccent`/trigramas, grants) + actualización del catálogo de la suite de aislamiento (tablas globales) | backend | M2-01 | Integración; SEC-10..13 intactos |
| M2-03 | Snapshot versionado (Georef AR + IBGE BR), script de generación, seed idempotente, fakes de Georef e IBGE | platform + backend | M2-02 | FUN-08 (parte seed) |
| M2-04 | Módulo `catalog`: `GET /catalog/locations?q=`, `POST /catalog/neighborhoods` (pending, aviso al superadmin por outbox), `GET /catalog/property-types`, `/catalog/amenities` | backend | M2-02, M2-03 | Integración; FUN-08; SEC-01 |
| M2-05 | Backoffice: `GET /admin/catalog/reviews`, aprobar, corregir, fusionar (reasigna referencias con un registro extensible y deja alias; la búsqueda por el nombre viejo sigue funcionando) | backend | M2-04 | FUN-08; ramas de L13 |
| M2-06 | QA: E2E-08 en lo disponible hasta M3 (alta, uso inmediato, aviso, fusión, alias, aislamiento de pendientes), matriz, mutaciones | qa | M2-05 | E2E-08 (parcial), L13 |

## Actualización 2026-11-12 (tarde)
- **En main** (`f582f19`): D21 (M1-10: 2FA progresivo 1 h/24 h sin reinicio con aviso por outbox sin tenant, rate limit de ventana deslizante con `Retry-After` exacto, invitaciones pendientes y 409 al aceptar), M1-10b (mensaje al invitado), M1-10c (`pnpm check:test-fail` en CI e imagen de L12), M2-01 (contratos de catálogo) y M2-02 (migración 013: tablas globales con RLS; barrios pendientes visibles solo para su creador y el superadmin). Compuertas: ci 0 · integración 403 · aislamiento 282 · E2E 56. M1-10 y M2-02 con revisión de seguridad aprobada.
- **Pendientes que salieron de las revisiones (registradas):**
  - D21.1 incompleta de punta a punta: falta el **handler de email `superadmin_2fa_locked`** (sin handler el runner deja el job `failed` tras 5 intentos). Va con la integración de email (M5) o con un handler provisional; no se cierra D21.1 hasta enviarse el aviso. El README de auth dice que el job queda `pending`: corregirlo.
  - **Runbook de desbloqueo del superadmin** (borrar las filas de `LoginRateLimit` de bloqueo y fallos por `keyHash` con el rol `migrator` y rotar la contraseña).
  - `TWO_FACTOR_LOCK_*_MS` sin máximo (la limpieza borra a las 24 h): poner `.max(86_400_000)`; `placeTwoFactorLock` debe usar `ON CONFLICT DO NOTHING` o savepoint; aclarar en el README que el contador ponderado es una aproximación (hasta `limit+1`).
  - Mover `InvitationDto` a `@smartprop/shared`.
  - M2-04/M2-05: al aprobar un barrio poner `createdByTenantId = NULL`; cuota de pendientes por tenant (p. ej. 50) y rate limit del endpoint; validar el barrio bajo RLS antes de insertar propiedades (M3); el destino de una fusión debe estar `approved`; la purga de un tenant debe borrar antes sus pendientes; `POST /admin/catalog/:id/correct` (agregar a `arquitectura.md`); alta de un barrio existente devuelve el existente sin revelar pendientes ajenos.
  - Propuesta de tenants sobre `PropertyType`/`Amenity`/`RoomType` con revisión (línea de D9): diferida; hoy solo escribe el superadmin.
- **Siguiente:** M2-03 (snapshot Georef + IBGE, seed, fakes) y mover el DTO de invitaciones; luego M2-04, M2-05 y M2-06.

## Actualización 2026-11-12 (noche): M2-03 integrada con Brasil pendiente
- **En main** (`967f405`): snapshot versionado de Argentina (Georef: Entre Ríos, Santa Fe, Córdoba, Misiones; 4 provincias, 79 departamentos, 1225 localidades; 225 KB), seed idempotente como `migrator`, seed de tipos de inmueble, amenities y ambientes, interfaz `GeoSource` con implementaciones real y falsa, fakes de Georef e IBGE. Compuertas: ci 0 · integración 424 · aislamiento 282 · E2E 56.
- **PENDIENTE (hueco explícito, no cerrado):** el snapshot **no incluye Brasil** (Santa Catarina, Rio Grande do Sul y Paraná, D9 ampliada): `servicodados.ibge.gov.br` no responde desde esta máquina/red (timeout de conexión; Georef sí responde). No se inventaron datos. Hay que regenerar el snapshot con `node scripts/snapshots/build-geo-snapshot.mjs` desde una red con acceso a IBGE y commitear el JSON; la prueba del snapshot exige los 3 estados en cuanto el archivo declara la fuente IBGE. M2 no se cierra sin esto o sin una decisión del humano.
- **Decisión pendiente del humano:** Georef devuelve localidades censales y "Entidades" homónimas dentro del mismo departamento (p. ej. 41 en Córdoba); se guardan todas con slug desambiguado por `externalId`; la categoría (`categoria`) queda solo en el snapshot. Recomendado: aceptar para el MVP-A y decidir una columna `category` al armar el buscador.
- **Deuda de pruebas:** `auth-credentials.int.test.ts` ("tiempo parejo" de `forgot`, tolerancia 100 ms) falló una vez con 251 ms bajo carga y pasó en las 2 corridas siguientes: estabilizar con más muestras/medianas (sin relajar la garantía).

## Decisión del humano sobre M2 (2026-11-12)
- **Brasil queda fuera de M2** (IBGE inaccesible desde esta red): se carga en un hito posterior. Registrado en `decisiones.md` (D9, punto 6). Esto cierra el hueco que bloqueaba M2.
- El resto del cierre de M2 lo resuelve el orquestador; el humano autorizó pedir los permisos que hagan falta. La aprobación explícita del hito sigue siendo del humano.

## Cierre de M2 (2026-11-12)
- **En main** (`73f6f31`): M2-01/01b (contratos de catálogo e `InvitationDto`), M2-02 (migración 013: catálogos globales con RLS; barrios pendientes visibles solo para su creador y el superadmin), M2-03 (snapshot de Argentina, seed idempotente, fakes), M2-04 (módulo `catalog`: búsqueda, alta de barrios, catálogos), M2-05 (backoffice: bandeja, aprobar, corregir, fusionar; migración 014), M2-06 (E2E-08 por API, carrera aprobar↔fusionar, matriz §3.2/§5.1, 5 mutaciones). Cada pieza sensible con revisión de seguridad aprobada.
- **Compuertas:** `pnpm run ci` 0 (gitleaks sin hallazgos) · `check:test-fail` y `--release` en 0 (152 archivos, 0 `test.fail`) · integración 514 · aislamiento 294 · E2E 65 (build limpio; 3 corridas seguidas sin intermitencias según QA).
- **Brasil:** fuera de M2 por decisión del humano (D9, punto 6); se carga en un hito posterior.
- **Diferido a M3 y siguientes:** E2E-08 "la publicación queda en el barrio correcto" (necesita `Property`/`Listing`; 🟧 en la matriz); reasignación de referencias de tablas de tenant por el worker (registro de referencias solo admite tablas globales hasta entonces); pantallas P3 (M3) y B3 (M9); handler real de email para `admin_alert`/`superadmin_2fa_locked` (M5, D21.1); `worker.runOnce()` de las fixtures E2E.
- **Deuda registrada (BAJA):** trigger de ambigüedad de nombres sin candado propio (todo escritor de aprobados debe tomar `lockLocality`); `lock_timeout` en el candado de localidad; confirmar que `down` de la 014 corre en transacción; tope global de pendientes (hoy 50 por tenant) y métrica; índices trigram en `Province`/`Department` antes de cargar Brasil; cuota de pendientes sin lock (puede pasarse por 1–2); la purga de un tenant debe borrar antes sus barrios pendientes; el alta de barrio sigue sin `expectOwnMarkers` en la suite de aislamiento (cerrado en M2-05: verificar); localidades homónimas de Georef (categoría solo en el snapshot); estabilizar la prueba de tiempo parejo de `forgot`; `POST /admin/catalog/:id/correct` y las respuestas 409 de catálogo por reflejar en `arquitectura.md`; README de auth todavía dice que el job de 2FA queda `pending`.
- **Decisión de plataforma pendiente (menor):** E2E-08 corre en un proyecto Playwright `catalogo` después del proyecto principal (si falla el principal, no corre); y `pnpm test:e2e -- <archivo>` no filtra por turbo.
- **Estado del hito:** cerrado a la espera de la aprobación del humano. Guion: `docs/desarrollo/demo-m2.md`.

## Tareas del hito en curso (M3 · Inventario)
Contrato primero. Una migración por vez, en serie. Pantallas: P2 (lista de propiedades) y P3 (alta y edición) del prototipo. **Fuera de M3** (llegan en M4): páginas públicas del sitio (listado, detalle, mapa, 404/410, sitemap) y el endpoint `/api/revalidate` del sitio; por eso FUN-05 (404/410) y FUN-06 (precio visible en el sitio en < 1 minuto) y el tramo "sitio" de E2-02 quedan 🟧 hasta M4. Sin traducción automática (toda IA está fuera del MVP-A): las traducciones las carga y aprueba una persona.
| ID | Tarea | Rol | Depende de | Cierra con |
|---|---|---|---|---|
| M3-01 | Contratos: `Property`, `Listing`, traducciones, medios, historial, transiciones de L02, validación de publicación, firma de subida | contracts | M2 | Tests de schemas |
| M3-02 | Modelos y migración 015 (tablas de tenant con RLS y guard: `Property`, `PropertyMedia`, `PropertyRoom`, `PropertyAmenity`, `Listing`, `ListingTranslation`, `ListingStatusHistory`) + suite de aislamiento | backend | M3-01 | Integración; SEC-10..13 |
| M3-03 | Módulo `property` y `listing`: CRUD, duplicar, borrador, validación de publicación (matrícula del tenant, campos, portada con texto alternativo), transiciones de L02 con historial, "cerrada no se reabre", slugs por idioma, roles de D10, `AuditLog` | backend | M3-02 | FUN-05 (API), FUN-11; ramas de L02; SEC-01 |
| M3-04 | Medios: interfaz `Cloudinary` (real y falsa), firma de subida restringida a la carpeta del tenant, registro, orden, borrado | backend | M3-02 | Integración; SEC |
| M3-05 | Revalidación por outbox (L08): cada cambio de una publicación encola el job con los tags `tenant:<id>:*`, handler que llama al sitio con `REVALIDATE_SECRET` (interfaz real y falsa), reintentos y alerta; y reasignación por tenant de `Property.neighborhoodId` tras una fusión de barrios (registro de referencias de M2) | backend | M3-03 | FUN-06 (API/outbox), FUN-08 completo; ramas de L08 |
| M3-06 | Panel P2 y P3: lista con filtros, alta y edición en pasos, ubicación del catálogo con búsqueda y "barrio nuevo", fotos ordenables, borrador, duplicar, publicar y transiciones | panel | M3-03, M3-04 | E2E; accesibilidad |
| M3-07 | QA: E2E-02 y E2E-02b (hasta donde llega sin el sitio), E2E-08 completo, FUN-11 (medición con el prototipo), matriz, mutaciones | qa | M3-05, M3-06 | E2E-02/02b/08, L02, L08 |

## Decisiones de contrato de M3 (2026-11-12, orquestador; se aprueban con el hito)
- `Listing.priceAmount` es `bigint` en la base (ARS en centavos supera `int4`); el contrato admite hasta 1e12. En borrador puede ser nulo; para publicar debe ser > 0.
- `Property.localityId` es opcional en borrador y obligatorio para publicar.
- La validación geográfica del contrato es el rectángulo de Argentina (Brasil está diferido, D9 punto 6); la API la afina con el catálogo.
- Endpoints de medios agregados a `arquitectura.md`: registrar, editar texto alternativo y borrar. `tour` queda fuera de M3 (no hay dónde guardar su URL).
- El texto "cochera" de P3 es una comodidad del catálogo; "Visitas 30d" y "Leads" de P2 llegan con M5 y M6.
- Pendiente de corregir en `decisiones.md` D1.4: menciona `PropertyTranslation`; vale `ListingTranslation` (`modelo-datos.md` y D12).

## Decisión del humano sobre M3 (2026-11-13)
- **D22:** el agente pausa y reactiva; cerrar y eliminar son de owner/admin. UC-06 alineado.
- **Estado de M3 (2026-11-13):** en main M3-01..M3-04b y el endurecimiento de M3-03 (compuertas verdes: ci 0, integración 775, aislamiento 328, E2E 65). Rama `fix/m3-08-pool-ratelimit` (162026d, pool propio para el rate limit) lista, sin revisión de seguridad ni integración.
- **Interrumpido por límite de uso (reanuda 07:50):** revisión de seguridad de M3-03h + M3-08 (agente `ad196bb5fec096728`), M3-09 contratos (`a82a480b9d51f8cce`), M3-05 revalidación (`a95db0338cca58940`). Reanudarlos con SendMessage.
- **Siguiente:** M3-06 (panel P2/P3) tras M3-09; M3-07 (QA) al final. Pendiente además: `createErrorLogService` usa el pool principal.

## Avance de M3 (2026-11-13)
- **En main:** M3-01..M3-05, M3-08 (pool propio del rate limit), M3-09 (contratos). Compuertas sobre main: `pnpm run ci` 0, integración 823, aislamiento 330, E2E 65. Todas las piezas sensibles con revisión de seguridad aprobada.
- **Falta de M3:** M3-06 (panel P2/P3, en curso) y M3-07 (QA: E2E-02/02b, E2E-08 completo, FUN-11, matriz, mutaciones).
- **Deuda registrada (revisiones de M3):**
  - IMPORTANTE antes de producción: el cliente de revalidación valida el host solo por sintaxis; falta resolver DNS y rechazar IP privada/loopback/link-local, fijar la IP resuelta y rechazar TLD `.internal/.local/.localhost` (SSRF ciego). Tarea para el hito de despliegue (M11) o antes de M4.
  - Al implementar el alta de `Tenant.domain` (backoffice): unicidad y `isValidSiteHost`.
  - Consolidación de jobs de revalidación: ventana de milisegundos entre `nextRunAt` y commit; confirmar que borrados/cierres pasan `listingId`.
  - `DATA_ENCRYPTION_KEY` del worker: validar 32 bytes base64 en el schema; el despliegue del worker debe definirla.
  - Pool: `ErrorLog` en el pool principal (tope de concurrencia), rol propio del pool del limitador, advertir si el presupuesto de conexiones supera `max_connections`, endurecer el control negativo de `pool-concurrency`.
  - Lease vencido agotado no genera `admin_alert` (runner); regla de portada aún no unificada con `validatePublishable`; cambio de código 422 de precio vacío (`PUBLISH_VALIDATION_FAILED`, sin consumidores).
  - Contrato con el sitio para M4: `POST https://<domain>/api/revalidate`, `Authorization: Bearer <secreto>`, `Idempotency-Key`, body `{tags}`.

## Cierre de M3 (2026-11-13)
- **En main** (`1125ef9`): M3-01..M3-09 (contratos, modelos y migraciones 015/016, API de inmuebles y publicaciones, medios y Cloudinary, revalidación por outbox, reasignación de barrios, barrido de huérfanos, panel P2/P3, QA). Cada pieza sensible con revisión de seguridad aprobada.
- **Compuertas:** `pnpm run ci` 0 · `check:test-fail --release` 0 (205 archivos) · integración 823 (3 corridas seguidas en verde tras estabilizar dos pruebas dependientes de la carga) · aislamiento 337 · E2E 104.
- **Pendiente de M3 (🟧):** FUN-05 y FUN-06 parte sitio y tramo sitio de E2-02 (M4); FUN-11 con usuarios piloto (cota KLM 1,6 min); alerta visible en backoffice y email (M5/M9).
- **Diferencias P2/P3 con el prototipo:** asistente de 3 pasos, latitud/longitud sin mapa, sin autoguardado, sin columnas Visitas/Leads, textos distintos en algunos rótulos (declaradas en `e2e-02-prototipo-p2-p3`).
- **Decisión del humano pendiente:** el panel no usa `next-intl` (CLAUDE.md lo lista en el stack): ¿se mantiene el patrón de constantes hasta M4 o se incorpora ahora?
- **Deuda:** ver "Avance de M3"; además `LocationSearchResultDto` sin `localityId` en barrios (el front compara `path`); miniaturas `z.url()` sin restringir a https/Cloudinary; smoke contra Cloudinary real en ambiente aparte.
- **Estado del hito:** cerrado a la espera de la aprobación del humano. Guion: `docs/desarrollo/demo-m3.md`.

## Decisiones del humano (2026-11-13)
- **M3 aprobado.** Se avanza a M4.
- **next-intl:** el panel mantiene el patrón de textos como constantes en español; `next-intl` se incorpora en `apps/site` (M4), que sí necesita idiomas. Se evalúa para el panel junto con la internacionalización del panel, no antes.

## Tareas del hito en curso (M4 · Sitio público)
Contrato primero. Una migración por vez, en serie. Pantallas S1–S4 del prototipo (home, listado con filtros y mapa, detalle, legales). **Fuera de M4** (llegan después): formulario de contacto funcional y leads (M5; en S3 solo el contenedor y el fallback a WhatsApp si el diseño lo pide), beacon de métricas y `/api/e` (M6), blog S5 (M7), editor de `TenantSite` con borrador, vista previa y versiones (M9; en M4 el `TenantSite` se carga por seed/script). Sin traducción automática: solo se publica el idioma con traducción aprobada por una persona. Ningún sitio sale a producción sin dominio propio (el `noindex` fuera de producción se mantiene).
| ID | Tarea | Rol | Depende de | Cierra con |
|---|---|---|---|---|
| M4-01 | Contratos: `TenantSite` y registro de secciones, tema (variables CSS, contraste AA), DTOs públicos (sitio, tarjeta, detalle, puntos de mapa, ubicaciones, datos de sitemap), filtros de listado en URL, reglas de idioma | contracts | M3 | Tests de schemas; DTOs sin campos prohibidos |
| M4-02 | Modelo `TenantSite` (+ seed) con RLS y guard; rutas públicas de la API: `/public/site`, `/public/listings`, `/public/listings/map`, `/public/listings/:locale/:slug` (404 pausada, 410 cerrada), `/public/locations`, `/public/sitemap`; firma HMAC del sitio, tags de caché, ubicación aproximada salvo `showExactLocation`, solo idiomas con traducción aprobada | backend | M4-01 | SEC-01, SEC-02 con rutas `public` reales; FUN-05 (API), FUN-07 (API) |
| M4-03 | Base del sitio: proxy firmado HMAC, tema por variables, registro de secciones, `app/[locale]/` con next-intl, `/api/revalidate` (contrato del worker), 301 a dominio canónico, `noindex` fuera de producción, consentimiento de cookies (RT-07), robots con política de bots de IA | site | M4-01 | Pruebas de proxy y de `revalidate`; FUN-06 parte sitio |
| M4-04 | Páginas S1–S4: home, listado con filtros en la URL, mapa Leaflet con carga diferida, detalle con schema.org, legales, 404/410, sitemap; ISR con tags `tenant:<id>:*` | site | M4-02, M4-03 | E2E-01 (sin leads), E2E-09, FUN-05/06/07 parte sitio |
| M4-05 | QA: E2E del sitio con dos tenants (aislamiento visible), 404/410, precio en < 1 min, i18n, Lighthouse y axe, `routes.iso` con rutas `public`, matriz, mutaciones | qa | M4-04 | E2E-01, E2E-09; NF-02, NF-03; SEC-02 |

## Decisiones de contrato de M4 (2026-11-13)
- **Del humano:** URL del detalle `/<operación>/<slug>` en el idioma principal y `/<locale>/<operación>/<slug>` en los secundarios; el detalle **no muestra al agente** (contacto = el de la inmobiliaria); el filtro del listado admite ambientes y dormitorios (la UI muestra el que corresponde al tipo).
- **Del orquestador (se aprueban con el hito):** precios en la URL en unidades enteras de moneda y en el API en unidad mínima (`toPublicListingsQuery`); slug de ubicación único por tenant entre sus ubicaciones activas, garantizado por el backend; legales dentro de `/public/site` (se separan si pesan); sin sección "contacto" ni emails de leads en `TenantSite` (M5); lista cerrada de fuentes: system, inter, montserrat, poppins, lora, playfair-display; `hreflang` `en` a secas; una publicación con `priceVisible=false` no participa del filtro ni del orden por precio.
- **Inconsistencias de docs a corregir con la aprobación:** D8 (`properties` por `listings`), D1.4 (`PropertyTranslation` por `ListingTranslation`; rutas `/pt/imoveis/...`), D1.5 (carpeta `tenants/<slug>/` vs `smartprop/<tenantId>/`).
- M4-01 integrado en main (`ce49be2`): contratos en `packages/shared/src/site/` (412 tests de shared, `ci` 0).

## Cierre de M4 (2026-11-14)
- **En main** (`c513054`): M4-01..M4-06 (contratos, API pública, base del sitio, páginas S1–S4, QA, corrección de LCP). Revisión de seguridad aprobada en cada pieza sensible, incluido el cambio de consentimiento de M4-06.
- **Compuertas:** lint y typecheck OK · `pnpm run ci` 0 · `check:test-fail --release` 0 (276 archivos) · integración y aislamiento verdes · E2E 177 · Lighthouse mobile OK (home LCP 1.839 ms, detalle 1.832 ms, medianas; corridas altas de 2,4 s).
- **Defecto BUG-M4-05-1 (LCP) corregido** en M4-06 (banner server-rendered, Zod y `next-intl` fuera del navegador, Radix y Leaflet diferidos).
- **Pendiente 🟧:** E2E-01 completo (M5), E2E-07/beacon (M6), blog (M7), segundo idioma con plan real (M8), editor/vista previa (M9), INP en campo y despliegue real (M11).
- **Decisiones para aprobar con el hito:** (1) decisiones de contrato de M4 y corrección de docs D8/D1.4/D1.5 (ver arriba); (2) ventana de hasta 5 s de la compuerta del 410; (3) el mapa sin agrupación de marcadores.
- **Deuda menor (revisión M4-06):** acotar el selector del script temprano al banner; borrar cookies de terceros también en el script temprano; documentar dependencia de `'unsafe-inline'` (CSP) o prueba si se activa SRI; reforzar regex de imports de `shared` en cliente.
- **Deuda previa vigente:** SSRF/DNS en el cliente de revalidación (antes de producción), límite por IP en el borde (M11), `/public/property-types`, `localityId` en `LocationSearchResultDto`, miniaturas `z.url()`, `Tenant.domain` validación (M9), guard NODE_ENV del seed, entropía de `PUBLIC_LOCATION_SECRET`.
- **Estado del hito:** cerrado a la espera de la aprobación del humano. Guion: `docs/desarrollo/demo-m4.md`.

## Decisiones del humano (2026-11-14)
- **M4 aprobado** (con sus decisiones de contrato, la ventana de 5 s del 410 y el mapa sin agrupación). Se corrigieron en `docs/decisiones.md` D1.4/D1.5/D8 (`ListingTranslation`, `smartprop/<tenantId>/`, tag `listings`).
- **Se avanza con M5 (CRM de leads, E2E-01) y M6 (Métricas).** Orden: contratos de ambos primero; luego backend de M5 y M6 en paralelo (módulos y migraciones separadas, una migración por vez); site y panel en serie porque comparten layout, proxy y navegación.

## Tareas del hito en curso (M5 · CRM de leads y M6 · Métricas)
Contrato primero (M5-01 y M6-01, un solo agente de contratos, dos commits). Migraciones en serie por número reservado: M5 = 018–019, M6 = 020–021 (independientes entre sí). Backend de M5 y M6 en paralelo en worktrees; site y panel en serie (comparten layout, proxy y navegación). Fuera de M5/M6: blog (M7), planes y `TenantFeature` reales (M8; el gating por plan se prueba con la fuente de features inyectada), editor de `TenantSite` (M9), IA, portales, alertas a visitantes.
| ID | Tarea | Rol | Depende de | Cierra con |
|---|---|---|---|---|
| M5-01 | Contratos de leads: contacto, lead, actividades, visitas, pipeline L04 y motivo de pérdida, formulario público (5 estados), DTOs del panel, payloads de emails | contracts | M4 | Tests de schemas; DTOs sin PII fuera del panel |
| M6-01 | Contratos de métricas: eventos del beacon, canales, `MetricRejection`, DTOs de resumen y rangos, gating por plan, RT-12 | contracts | M4 | Tests de schemas |
| M5-02 | Modelos y migraciones (RLS, guard), endpoint público de contacto (honeypot, Turnstile fake, rate limit), deduplicación, pipeline L04 (`firstResponseAt`, motivo de pérdida), actividades, visitas, carga manual | backend | M5-01 | FUN-01..04; SEC-01/02/09–15 con rutas y modelos nuevos |
| M5-03 | Emails por outbox con dominio del tenant y respaldo (L03), handlers `admin_alert` y `superadmin_2fa_locked` (D21.1), fake de Resend a Mailpit | backend | M5-02 | SEC-06 (mensajes); ramas de L03 |
| M6-02 | Ingesta `/api/e` con las 6 capas anti-bots (L05), `MetricRejection`, particiones diarias UTC | backend | M6-01 | MET-01..03 |
| M6-03 | Resumen nocturno por zona horaria e idempotente (L06), búsquedas y demanda insatisfecha, RT-12 (< 3 visitantes), clasificación de canal, gating por plan, endpoints del panel | backend | M6-02 | MET-04..07 |
| M5-04 | Formulario de contacto de S3 con 5 estados y fallback a WhatsApp | site | M5-02 | E2E-01 parte sitio |
| M6-04 | Beacon y proxy `/api/e` sin cookies ni storage | site | M6-02, M5-04 | MET parte sitio |
| M5-05 | Panel P4, P5 y carga manual; columna Leads de P2 | panel | M5-02, M5-03 | E2E-01, E2E-03 parte panel |
| M6-05 | Panel P1, P6 (gating por plan), P7; columna Visitas 30d de P2 | panel | M6-03, M5-05 | E2E-07 parte panel |
| M5-06 | QA: E2E-01 completo (consulta → lead → emails), E2E-03, ramas de L03/L04, matriz, mutaciones | qa | M5-02..05 | E2E-01, E2E-03 |
| M6-06 | QA: E2E-07, ramas de L05/L06, Lighthouse sin regresión, matriz, mutaciones | qa | M6-03..05 | E2E-07; MET-01..07 |

## Decisiones de contrato de M5/M6 (2026-11-14)
- **Contratos M5-01/M6-01 en main** (`fb9408e`): `packages/shared/src/{leads,metrics}`; shared 595 tests, `ci` 0.
- **Del humano:** rate limit del formulario = 429 con estado visible "limitado" (200 simulado solo para honeypot/bots); Turnstile: token inválido → 200 simulado, Cloudflare caído → 503 (el sitio muestra WhatsApp); reenvío idéntico → actividad nueva del mismo lead (201, sin descarte); atribución de canal solo de la página de entrada, unida al lead por el hash diario del visitante (sin storage).
- **Del orquestador (se aprueban con el hito):** mapeos de clasificación de canal como tablas editables (`traffic-classification.ts`); `firstResponseAt` = primer cambio de estado (D3) y la métrica de tiempo de respuesta excluye `new→lost`; la visita NO cambia sola el estado del lead (solo el selector/transición); `PUT /visits/:id` para completar/cancelar; anonimizar a pedido (D6) fuera de M5; dedup de contacto: prioridad al email, teléfono normalizado con libphonenumber (región por defecto AR, móvil `+549` canónico); lead nuevo si el anterior está `won`/`lost` o es otra publicación; email: aviso al tenant en cada consulta, confirmación al visitante solo en el primer contacto del lead (clave de idempotencia por consulta); `Consent.textVersion` entero 1–9999 y carga manual sin consentimiento; el DTO no trae ciudad ni "visto por"; gating P6 por feature `metrics.funnel` (embudo, tiempo de respuesta, días en el mercado, motivos de pérdida en `null` sin la feature); IP del visitante: el sitio la manda en un header incluido en la firma HMAC (`x-sp-client-ip`), la API solo la usa en memoria para rate limit y `visitorDayHash` con sal diaria, nunca la guarda ni la loguea; lote del beacon de 20; `listingId`/`postId`; `contact_click` distinto de `lead_submit`; "interacción" = whatsapp/phone/contact click + property_share; semana desde lunes; RT-12 como lo definió el contrato (cruces país/región con < 3 únicos, sin supresión complementaria).
- **Migraciones reservadas:** M5 = 018–019, M6 = 020–021.

## Decisiones del humano (2026-11-14, 2)
- **M5 y M6 en cierre** (QA en curso). Se avanza con **M7 · Blog**. Del humano además: el rol agente ve una lista mínima de usuarios (id y nombre) para reasignar leads; `POST /utm-links` arma el link en la API con el dominio del tenant.

## Tareas del hito en curso (M7 · Blog)
Contrato primero (shared: un solo escritor a la vez; M7-01 espera a que termine el agente de contratos del cierre de API del panel). Migraciones M7 = 024–025 (M8 = 026–027 reservadas). Fuera de M7: IA, traducción automática (solo traducciones escritas por una persona), blog como dataset, editor de `TenantSite` (M9). Plan: contratos · posts con traducciones y lista blanca de nodos de Tiptap (backend) · editor Tiptap en el panel · S5 con eventos de lectura, interacción y compartido (site). Gating por feature `blog`. Cierra con SEC-06 (contenido) y E2E-10.
| ID | Tarea | Rol | Depende de | Cierra con |
|---|---|---|---|---|
| M7-01 | Contratos de posts: `Post`/`PostTranslation`/`PostListing`, estados draft/published/archived, schema del documento Tiptap y lista blanca de nodos/marcas, DTOs del panel y públicos, metas SEO, eventos de blog | contracts | M6, cierre de contratos del panel | Tests de schemas; contenido hostil rechazado |
| M7-02 | Modelos y migraciones 024–025 (RLS, guard), API del panel (CRUD de posts y traducciones, publicar/archivar, portada Cloudinary, menciones a publicaciones), sanitización server-side del documento, API pública (`/public/posts`, detalle por locale/slug, sitemap), tags de caché y revalidación por outbox, gating `blog` | backend | M7-01 | SEC-06 (XSS en el contenido); SEC-01/02/09–15 con rutas y modelos nuevos |
| M7-03 | Editor Tiptap en el panel (lista de posts, edición por idioma, portada, SEO, menciones, vista previa, publicar/archivar) | panel | M7-02 | E2E-10 parte panel |
| M7-04 | S5 en el sitio: lista y nota del blog, render seguro del documento, schema.org Article, sitemap/hreflang, eventos de lectura/interacción/compartido (sin cookies), sección "Del blog" | site | M7-02 | E2E-10 parte sitio |
| M7-05 | QA: E2E-10, SEC-06, ramas del blog, métricas por post en P6, i18n del blog, Lighthouse/axe, matriz, mutaciones | qa | M7-03, M7-04 | E2E-10 |

## Tareas del hito en curso (M8 · Planes, suscripción y cobro)
Se avanza con M8 en paralelo con M7 (decisión del humano, 2026-11-14). Contratos de M8 después de los de M7 (un solo escritor en shared). Migraciones M8 = 026–027. Mercado Pago detrás de interfaz con fake; **ningún cobro ni recurso real**; webhooks con firma verificada y consulta del pago a la API de MP antes de cambiar estados; conciliación diaria; montos en enteros + moneda, solo ARS (cobro en USD fuera del MVP-A). Reemplaza la fuente de features inyectada: `TenantFeature`/`featuresSnapshot` reales (el sitio, la API de métricas, el blog y los idiomas dejan de fallar cerrado). Fuera de M8: IA, cobro en USD, Ads, portales, gestión inmobiliaria.
| ID | Tarea | Rol | Depende de | Cierra con |
|---|---|---|---|---|
| M8-01 | Contratos de planes, features y suscripción: `Plan`, `Subscription`, `TenantFeature`, estados y transiciones L11, eventos/payloads de Mercado Pago, DTOs de P8 y de exportación | contracts | M7-01 | Tests de schemas |
| M8-02 | Modelos y migraciones 026–027 (RLS, guard, seed de los 4 planes), `requireFeature` real + `featuresSnapshot`, reemplazo de la fuente de features inyectada en API y en el sitio | backend | M8-01 | SEC-01/02/09–15; gating real en métricas, blog e idiomas |
| M8-03 | Integración Mercado Pago con fake: alta de suscripción en ARS, webhook con firma + consulta del pago, idempotencia, conciliación diaria | backend | M8-02 | SEC-03; FUN-10 |
| M8-04 | Job del ciclo L11 con el reloj inyectado (período de gracia, vencimiento, bloqueo `blocked`, reactivación), avisos por outbox, exportación a pedido | backend | M8-03 | Ramas de L11; E2E-06 |
| M8-05 | Panel P8 (plan, suscripción, cambio de plan, estado de pago) y avisos | panel | M8-03 | E2E-06 parte panel |
| M8-06 | QA: E2E-06, SEC-03, ramas de L11, gating en todas las superficies, matriz, mutaciones | qa | M8-04, M8-05 | E2E-06; FUN-10 |

## Decisiones de contrato de M7 (2026-11-14)
- **Contratos M7-01 en main:** `packages/shared/src/blog` (Tiptap con lista blanca, posts, transiciones, públicos, tags, eventos).
- **Del orquestador (se aprueban con el hito):** `PostTranslation.coverAlt` (el alt depende del idioma) y `PostTranslation.status` (`draft`/`approved`; hreflang solo con traducción aprobada) y `tenantId` propio en `PostTranslation` y `PostListing` (RLS): se actualiza `docs/modelo-datos.md` E03 en M7-02; imágenes del documento por `cloudinaryId` (`smartprop/<tenantId>/blog/...`) con `alt` obligatorio, no por URL; nodo `listingCard` se mantiene y `PostListing` se envía aparte (`listingIds`); transiciones `draft→published|archived`, `published→archived`, `archived→draft` (sin `published→draft`), el primer `publishedAt` se conserva al republicar; post archivado responde 404 (no 410); evento `post_interaction` sin dimensión (se amplía el CHECK de `MetricEvent.eventType` y `MetricSummary` en la migración de M7-02); `GET /metrics/posts` (métricas por nota para P6) entra en M7-02; slug generado por la API desde el título; mínimo para publicar título ≥ 10 y cuerpo ≥ 100 caracteres, hasta 10 publicaciones mencionadas, páginas de 24 notas; el autor no se muestra en el sitio.

## Decisiones de contrato de M8 (2026-11-14)
- **Contratos M8-01 en main:** `packages/shared/src/billing`. Decisiones del humano y del orquestador en **D24** (`docs/decisiones.md`): precios como datos del seed, webhook por ampliación de D20, gracia por tiempo, purga a 180 días desde el día 0.

## Autonomía del orquestador (2026-11-15)
- **Instrucción del humano:** cuando un agente termina, el orquestador analiza si puede avanzar otra tarea y lo hace; las decisiones necesarias se toman según su recomendación y quedan documentadas aquí (y en `decisiones.md` si cambian el diseño). Se sigue preguntando solo si toca seguridad/aislamiento, dinero o es irreversible.

## Tareas del hito en curso (M9 · Backoffice, editor del sitio y despliegue)
Contratos M9-01 en curso. Después: M9-02 backend (B1–B3 sobre tablas del backoffice con `app.role='superadmin'`, `TenantSite` con borrador/versiones/rollback, vista previa protegida, `Deployment`), M9-03 platform (script `onboard` idempotente con progreso por paso y fakes; configuración de despliegue: `db:deploy` en el release, Railway/Vercel como archivos sin crear recursos), M9-04 panel (B1–B3, editor del sitio, checklist guiada), M9-05 site (draft mode y vista previa), M9-06 QA (FUN-12, NF-06, E2E-05, ramas de L07, L09, L10). Migraciones M9 = 028+.

## Tareas del hito en curso (M10 · Sitio comercial)
Decisiones del orquestador (se aprueban con el hito), recomendadas: los planes Base y Premium se ofrecen; Pro y Full aparecen como "Próximamente" (D5); los precios de setup se leen de un archivo de configuración con **valores de prueba claramente falsos** (el humano carga los reales antes de publicar, como en D24); el sitio comercial vive en `apps/smartprop` (rutas públicas, indexable) y migra el HTML estático actual solo en estructura y mensajes ya definidos en `docs/` (no se inventa contenido comercial); el formulario de contacto comercial usa Turnstile, honeypot y rate limit, y envía a un endpoint propio que guarda la consulta en una tabla global `CommercialInquiry` (nombre, email, teléfono opcional, mensaje, sin tenant; retención 90 días y luego anonimización) y avisa por outbox a `ADMIN_ALERT_EMAIL`; solo el superadmin ve esa tabla (consultas de SmartProp, no de un tenant).
| ID | Tarea | Rol | Depende de | Cierra con |
|---|---|---|---|---|
| M10-01 | Páginas comerciales (home, planes, cómo funciona, contacto) y formulario con sus estados, SEO, accesibilidad y Lighthouse | panel | M8-01 | E2E-11 parte sitio |
| M10-02 | Contrato + backend de `POST /public/commercial-inquiries` (Turnstile fake, rate limit, tabla global, outbox, retención) | contracts → backend | M8-02 | E2E-11; SEC (sin PII en logs) |
| M10-03 | QA: E2E-11, aislamiento, privacidad, matriz | qa | M10-01, M10-02 | E2E-11 |

## Decisiones de contrato de M9 (2026-11-15, del orquestador; se aprueban con el hito)
- **Contratos M9-01 en main:** `packages/shared/src/admin` (backoffice, editor con borrador/versiones/rollback, vista previa, onboarding, despliegue).
- **B1–B3 siguen el prototipo (fuente de las pantallas):** B1 Inmobiliarias (lista, detalle y alta/edición de tenants), B2 editor de configuración del sitio, B3 revisión de ubicaciones y errores (L13/D9, ErrorLog nativo). Falta el contrato de la parte "errores" de B3 (lista y resolución de `ErrorLog`, sin datos personales): M9-01b.
- **Versiones del sitio:** el borrador vive en `TenantSite.draftConfig`; `rolled_back` es la versión creada por un rollback y lleva `restoredFromVersion`; se quita `draft` del enum de versiones y `isCurrent` indica la vigente; el rollback pisa el borrador solo con `discardDraft=true` (409 si hay cambios sin publicar); `expectedUpdatedAt` opcional evita pisar el guardado de otro superadmin.
- **Vista previa:** token con TTL de 300 s (tope 600 s) y `jti` de un solo uso; el sitio lo canjea en la API (firma HMAC del sitio) y guarda el borrador en la sesión de draft mode.
- **Cambio de estado manual:** columna `Tenant.statusReason` (motivo `admin_action`) y matriz de cambios permitidos del contrato; un pago registrado no desbloquea un tenant bloqueado a mano.
- **Alta de tenants:** el alta no recibe datos del dueño (SEC-15); el email del dueño viaja solo como argumento del comando `onboard`, sin guardarse. Activación exige dominio de email verificado o ítem "no aplica" con nota. Dominio de cliente sin `*.vercel.app`, `smartbusiness.ar` ni TLD reservados; slug de tenants nuevos más estricto.
- **Despliegue:** `wave` solo 0 (piloto, `main`) y 1 (resto, `release`); sin tandas ≥ 2 ni GitHub Actions (fuera del MVP-A); el script de platform escribe `Deployment` y `OnboardingRun` directamente con el rol de migraciones (sin endpoints de CI). Pasos de `onboard` incluyen `upload_assets` e `invite_owner`. Piloto exento: `subscription: null`.
- **Documentación de modelo:** backend M9-02 escribe `TenantSiteVersion`, `Deployment`, `OnboardingRun` y `Tenant.statusReason` en `docs/modelo-datos.md` y los endpoints `/admin/*` nuevos en `docs/arquitectura.md`.

## Avance de M7 (2026-11-15)
- **M7-02 (backend del blog) en main** tras el merge de `worktree-agent-a4f889315a3fb1cee`. Decisiones del backend que se aprueban con el hito (del orquestador, por recomendación): sin `DELETE` de notas ni traducciones (se archivan); se puede editar una nota archivada (revalida solo si está publicada); toda `listingCard` del cuerpo debe estar entre las `listingIds` mencionadas; el slug se congela al publicar; `Post.authorId` admite NULL (si se elimina el usuario); sin evento `post.created`; cuerpo máximo efectivo 100 KB; portada validada solo por carpeta del tenant (sin verificar contra Cloudinary).
- **Pedidos de contrato pendientes (contracts, cuando shared esté libre):** DTO de `GET /metrics/posts` a shared; `PostSchema.authorId` nullable; corregir `CLOUDINARY_ID_REGEX` (segmentos `..`); nota de `TIPTAP_MAX_BYTES`. **Docs pendientes:** `arquitectura.md` (`GET /posts/:id`, `POST /posts/media/sign`, `GET /metrics/posts`).
- **Deuda:** `overview.blog.postInteractions` sin calcular; test flaky preexistente de `public-site` ("ubicación aproximada") por clave aleatoria cuya regex puede coincidir con la latitud real (a estabilizar en QA); `seed-geo` con timeout de 60 s bajo carga.
- **Siguiente:** M7-03 (editor Tiptap en el panel) y M7-04 (S5 en el sitio) en paralelo.

## Demo integral (pedido del humano, 2026-11-15)
- **Pedido:** al terminar todos los módulos, preparar una demo del producto completo.
- **Plan (orquestador):** tarea final **DEMO-01** (platform + qa) después de M9–M11 y el cierre de cada hito: comando `pnpm demo` que levanta todo en local con los fakes (Postgres, API, worker, sitio de 2 inmobiliarias con datos de ejemplo verosímiles pero ficticios, panel, backoffice, Mailpit) y siembra datos demo (propiedades con fotos de ejemplo, leads, métricas de varios días, un blog, un tenant con plan completo y otro Base); guion paso a paso en `docs/desarrollo/demo-final.md` que recorre: alta de inmobiliaria desde el backoffice, sitio público (listado, mapa, detalle, blog, idiomas), consulta → lead → email en Mailpit, panel (propiedades, leads, métricas, blog, suscripción), aislamiento entre tenants, y capturas/clip opcional. Sin servicios reales ni emails reales. Un demo parcial por hito sigue en `docs/desarrollo/demo-mN.md`.

## Decisiones del orquestador (2026-11-15, 3)
- **B3 errores y outbox:** el superadmin recibe política UPDATE acotada a `status` de `ErrorLog` y a la transición `failed→pending` de `OutboxJob` (esta última sobre jobs con y sin tenant, sin leer payloads), siempre con `AuditLog`; el reintento reinicia `attempts` a 0; la nota de resolución/reintento se lee del último `AuditLog`; `idempotencyKey` en el DTO solo porque D15 la limita a ids (el backend verifica que ningún handler arme claves con datos personales).
- **Contratos en main:** errores y outbox de B3, `PostSchema.authorId` nullable, DTO de `GET /metrics/posts`, `CLOUDINARY_ID_REGEX` sin `.`/`..`, códigos 409 de `POST /utm-links`, hosts ASCII en enlaces del blog.
- **M8 (backend de planes y Mercado Pago):** se aprueban sus decisiones: `pendingPlanId`/`pendingProviderSubscriptionId` en `Subscription` (alta/cambio rigen al confirmarse el primer pago); período pagado hasta el día anterior a `nextPaymentDay` (sin fecha: 503 y reintento); `Payment.appliedKey`; `GET /billing/plans`; sin suscripción confirmada: 404; `Tenant.status` lo cambia `system` en una segunda transacción con SQL restringido a `status`; errores 5xx con mensaje genérico. Variables de producción obligatorias: `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`. Formas de respuesta de MP a verificar contra su sandbox antes del cliente real.
- **Migraciones:** blog 024–025, planes 026–027, M8-04 028–029, M9 030+.

## Avance de M9 y M10 (2026-11-15)
- **M9-03 (script `onboard` y despliegue) en main.** Decisiones del orquestador (se aprueban con el hito): el comando de release de Railway es un **servicio `release` aparte** que corre `pnpm db:deploy` con `MIGRATOR_DATABASE_URL` (la credencial con DDL no está en la API ni en el worker, coherente con D23); en el smoke del onboarding el lead y el email de prueba quedan como **confirmación manual `--attest`** (automatizarlos ensuciaría el CRM del cliente y enviaría un email real); el dominio de email es checklist guiada (RT-18) y el smoke un comando aparte (`pnpm onboard:smoke`).
- **Pedidos de M9-03 a M9-02 (backend del backoffice):** tablas `OnboardingRun` (`id`, `tenantId` único con FK, `steps jsonb`, `runs int ≥ 1`, `startedAt`, `finishedAt`, `updatedAt`, sin columna `status`) y `Deployment` (`id`, `tenantId` FK, `version`, `wave` 0|1, `status`, `startedAt`, `finishedAt`, `smoke jsonb`, `rolledBackTo`, `UNIQUE(tenantId, version)`); `Invitation.role` admite `owner` y aceptar la invitación crea al titular; `db:deploy` debe correr compilado (`node dist/...`, no `tsx`). La integración del script crea esas tablas con DDL `IF NOT EXISTS` hasta que existan en main: **verificar al integrar M9-02**.
- **M10-02 contratos en main** (`packages/shared/src/commercial`). Decisiones del contrato (se aprueban con el hito): email obligatorio y teléfono opcional; el honeypot se evalúa antes del schema estricto; estado de la consulta derivado de `readAt`/`archivedAt`; la lista del superadmin no muestra PII (solo el detalle); archivar exige nota; anonimización pone en NULL nombre, email, teléfono y mensaje a los 90 días desde `createdAt`; rate limit recomendado 5 envíos por hora.
- **Cuello de botella:** los E2E de varios agentes se pisan por puertos fijos (4400…). Tarea de platform en curso: `E2E_PORT_BASE` (por defecto, los puertos actuales) para que cada sesión use su propio rango.

## Punto de retoma (2026-11-15, límite de uso alcanzado)
- **En main:** M0–M4 cerrados y aprobados; contratos y backends de M5, M6, M7, M8 (parcial), M9 (contratos y script `onboard`), M10 (contratos); panel de leads y de métricas; cierre de la API del panel.
- **Agentes en curso al cortar (retomar con SendMessage; los killed por el límite se reanudan igual):** QA M5/M6 (`af995752164d6783e`, arregla contaminación entre specs del E2E), backend de planes M8-02/03 → merge de main + correcciones de seguridad + M8-04 (`ad101196e3ed63024`), backend backoffice M9-02 (`ad04aa668b47e4876`), platform puertos E2E dinámicos (`aeb9b764b9113a766`), M10-01 sitio comercial (`a7b21ff1359f8ef72`), M7-03 editor del blog (`a34a31549c3d629bc`), M7-04 blog en el sitio (`ad122d415e27280f9`), backend M10-02 contacto comercial + simplificación del blog (`a4f889315a3fb1cee`).
- **Al llegar cada entrega:** verificar gates (lint, typecheck, test, integración, aislamiento, `ci`, `check:test-fail --release`, E2E) y revisión de seguridad en lo sensible antes de mergear; pendiente de revisión: M7-03/M7-04, M9-02, M10-02, M8-04.
- **Pendiente de lanzar:** P8 del panel (M8-05), panel del backoffice B1–B3 y editor del sitio (M9-04), site draft mode y vista previa (M9-05), QA de M7/M8/M9/M10, M11 (k6, Lighthouse CI, restauración, revisión de seguridad completa), DEMO-01. E2E completo sobre main sin correr desde el último merge de M8/M9/M7: correrlo cuando haya puertos libres.

## Estado de integración (2026-11-15, tras el reset del límite)
- **Docker Desktop caído** (motor Linux no responde; diálogo de error en la máquina): integración, aislamiento y E2E **no se pudieron re-ejecutar** sobre el estado actual de main. Gates sin Docker verdes (lint, typecheck, test, `ci`, `check:test-fail --release`, 409 archivos, 0 `test.fail`).
- **En main sin revisión de seguridad todavía (revisión en curso):** M10-02 backend (contacto comercial), M7-04 (blog del sitio), M7-03 (editor del blog), M10-01 (sitio comercial); más puertos E2E configurables (`E2E_PORT_BASE`) y M9-03.
- **Pendiente de integrar:** M9-02 (backoffice, tras revisión), QA M5-06/M6-06 (rama `worktree-agent-af995752164d6783e`: ojo, duplica `E2E_PORT_BASE`; unificar con la versión de main al mergear), backend de planes M8 (con correcciones de seguridad y M8-04).
- **Defectos reales hallados por QA:** BUG-M5-06-1 (la atribución del lead no se une por el hash diario del visitante: `channel=direct`, `visitorDayHash=null`), BUG-M6-06-1 (tope de 60 eventos/min evadible con lotes concurrentes). A corregir (backend M6/M5).
- **Al volver Docker:** correr `pnpm test:integration`, `pnpm test:isolation` y `pnpm test:e2e` ×3 sobre main tras integrar todo; luego Lighthouse.

## En espera de Docker (2026-11-15)
- **Sin merge a main hasta verificar con Docker** (cambian RLS/migraciones y no se pueden probar): rama `worktree-agent-a4f889315a3fb1cee` (migración 042 de RLS de `CommercialInquiry` + tope global), `worktree-agent-ad04aa668b47e4876` (M9-02 backoffice: depende de M8 en main), `worktree-agent-ad101196e3ed63024` (M8 planes/MP + M8-04), `worktree-agent-a551a178e8f5f68f8` (correcciones BUG-M5-06-1/BUG-M6-06-1), `worktree-agent-af995752164d6783e` (QA, a unificar con los puertos de main).
- **Orden de integración con Docker:** (1) M8, (2) M9-02, (3) 042 comercial, (4) correcciones de leads/métricas, (5) QA; tras cada una `pnpm test:integration` y `pnpm test:isolation`; al final `pnpm test:e2e` ×3 y Lighthouse.

## Ramas listas para integrar al volver Docker (2026-11-15)
Orden: (1) `worktree-agent-ad101196e3ed63024` (M8 planes/MP/ciclo/exportación D25; correr `gates2.sh` del scratchpad); (2) `worktree-agent-ad04aa668b47e4876` (M9-02 backoffice + sesión de vista previa; mergear main de nuevo tras M8 y reconciliar `rls.iso`/adaptador SQL); (3) `worktree-agent-a4f889315a3fb1cee` (042 RLS comercial + tope global); (4) `worktree-agent-a551a178e8f5f68f8` (atribución de leads y tope de eventos); (5) frontends: `worktree-agent-a087af807c84a6ae7` (M9-05 vista previa, usa la sesión de la API), `worktree-agent-a9c262d9e1959b966` (M9-04 backoffice), `worktree-agent-a4314856c8199d01a` (M8-05 P8; trae un merge manual del backend, rehacer tras (1)). Todas con revisión de seguridad aprobada salvo las correcciones posteriores (M8-04 con D25, 042, sesión de vista previa) que requieren re-revisión rápida. Luego: `pnpm test:integration`, `pnpm test:isolation`, `pnpm test:e2e` ×3, Lighthouse, y recién entonces QA de M7–M10 y M11.
- **Deuda menor de revisiones:** host de Mercado Pago en el redirect del checkout; `Secure` de la cookie de vista previa por URL (hecho en M9-05); regla WAF para `/api/preview`; `DELETE` de la sesión de vista previa; anonimización a 180 días; timezone en `PublicSiteDto`; `GET /public/property-types`.

## Pedidos de contrato de P8 (M8-05), decididos por el orquestador (2026-11-15)

Decisión por recomendación, sin tocar seguridad ni dinero; se implementan tras integrar M9-02 (contracts → backend billing → P8):

1. **Zona horaria con el panel bloqueado:** agregar `timezone` a `BillingSubscriptionDto` (no se exenta `/session` de `SUBSCRIPTION_BLOCKED`: menor superficie).
2. **Cambio pendiente:** agregar `pendingPlanSlug` y `pendingStartsAt` (nullable) a `BillingSubscriptionDto`, para mostrar "pasás a Base el dd/mm".
3. **Errores 422 del checkout:** distinguir `PLAN_NOT_FOUND` de `PLAN_NOT_SELLABLE` (mismo status 422, código distinto).

## Integración (2026-11-15)

- En main: billing/MP + L11 + D25 (f32b82b), D24.6 checkout de cualquier plan con suscripción vencida (8266691), D26 aprobada (8556614), P8 frontend (4c2bc98, E2E-06 escrito, sin correr).
- Pendiente: M9-02 backoffice (rama `worktree-agent-ad04aa668b47e4876`, migraciones 042–049; compuertas del orquestador en curso), luego migración 042 de `CommercialInquiry` renumerada a 050, atribución de leads, M9-04 y M9-05 frontends.

## Integración al 2026-11-15 (tarde)

En main (local, sin push): billing/MP + L11 + D25 (+ contratos M9), D24.6, D26 y D27 aprobadas, backend y pantallas del backoffice (M9-02/M9-04), P8 con zona horaria y cambio programado, vista previa del sitio con revocación (M9-05), migración 050 (RLS de `CommercialInquiry`, tope global solo sobre consultas guardadas), atribución de leads por hash diario (revisada: aprueba), DEMO-01 (`pnpm demo`), QA de M7–M10 (E2E-10 flujo, E2E-06 billing, E2E-11 contacto) y matriz actualizada.

Revisiones de seguridad con veredicto APRUEBA: M9-02 (ajustes aplicados, migración 049), migración 050, atribución de leads.

**Deuda menor registrada por las revisiones (no bloquea):**
- Atribución: `lock_timeout` en `lockVisitor`; `saltSequelize` obligatorio en producción o pool dimensionado; test de contrato en `apps/site` de que formulario e ingesta mandan el mismo user-agent; test con métricas apagadas.
- Vista previa: iframe del backoffice sin decidir (hoy pestaña aparte); el 409 de `siteUrl` no https en entornos locales.
- Handlers del worker de recuperación de contraseña e invitación (hoy el job reintenta sin enviar).
- Sin cubrir: L07, L09, L10, parte de L11; anonimización a 180 días; mutaciones M7–M10; correr los E2E de backoffice, P8 y vista previa.
- Pruebas frágiles bajo carga (timeouts de 5 s en `apps/smartprop`, `lookups-lint.test.ts`, `redos.sweep.test.ts`, `seed-geo`): la corrida completa se hace en serie con la máquina libre.

## Corrida completa sobre main (2026-11-15, HEAD 2b170ca)

Con Docker libre y sin otros agentes, en serie y con builds limpios (`rm -rf apps/smartprop/.next` + `turbo build --force`; un `.next` incoherente produjo `failed-to-find-server-action` y fallos falsos): `pnpm run ci` verde · integración 78 archivos / 1666 pruebas · aislamiento 24 archivos / 518 pruebas · `check:test-fail --release` 0 `test.fail` · **E2E 380 de 380** · Lighthouse mobile ok (comercial: perf 99–100, a11y 98–100; sitio de inmobiliaria home perf 99 / a11y 100 / SEO 92, detalle perf 99 / a11y 100 / SEO 100).

Aprendizajes de QA registrados: los specs no deben depender del orden (A llega con el plan de otro spec: fijar el estado en `beforeAll` y restaurarlo); preparación con `TestDb.execAsSuperadmin` por el trigger de columnas protegidas de `Tenant`; tres specs de backoffice encadenados en serie.

**Brecha detectada (orquestador):** `password_reset` y `user_invitation` se encolan en el outbox (`credentials.service.ts`, `user.service.ts`) pero el handler `email` del worker no tiene esas plantillas, y el token en claro no puede viajar en el outbox (SEC-08: solo IDs; la DB guarda solo el hash). Hoy el email de recuperación e invitación no se envía (**RESUELTO por D29**, `8463d16`). Requiere decisión de diseño sobre cómo llega el token al email (propuesta abajo, pendiente de aprobación).
