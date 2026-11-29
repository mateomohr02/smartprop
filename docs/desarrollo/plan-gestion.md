# SmartProp — Plan de desarrollo de la gestión inmobiliaria v1 (D47)

> Cómo se construye el módulo de gestión (D47) con el orquestador y los subagentes, hito por hito (GM1 a GM6, más la preparación GM0 y la validación GM7).
> Complementa [`plan-desarrollo.md`](plan-desarrollo.md) (roles, compuertas y definición de terminado del MVP-A, que **siguen valiendo**), [`estrategia-pruebas.md`](estrategia-pruebas.md), [`matriz-trazabilidad.md`](matriz-trazabilidad.md) §7 y las skills `smartprop-orquestacion`, `smartprop-pruebas` y `smartprop-aislamiento`.
> Diseño: [`../decisiones.md`](../decisiones.md) D47 · [`../modelo-datos.md`](../modelo-datos.md) §8 · [`../diagramas.md`](../diagramas.md) L14 a L22 · [`../arquitectura.md`](../arquitectura.md) «Gestión» · [`../seguridad-validacion.md`](../seguridad-validacion.md) §6.5 y §6.6 · [`../gestion-casos-de-oro.md`](../gestion-casos-de-oro.md).
> Este plan **no cambia decisiones**: lo que encuentra y requiere una decisión nueva está en «Decisiones abiertas» al final.

---

## 1. Reglas propias del módulo

1. **Todo cuelga de `requireFeature('management')`.** Un solo router (`/api/v1/management`) con la cadena `authenticate → restrictTo → validateSubscription → requireFeature('management')`. Ninguna ruta de gestión se monta fuera de él. Los jobs de gestión solo actúan sobre tenants con la feature activa. La suite enumera las rutas del registro y falla si alguna no pasa por la feature (SEC-35). La feature está **apagada para todos los tenants** hasta que el superadmin la habilita (D47.2).
2. **Integración sin staging (D47.2).** Cada tarea trabaja en su rama `feat/gm<hito>-<tarea>` y abre su PR **contra `feat/gestion`**, con el CI completo en verde (`ci.yml` ya corre en los PR a `feat/gestion`). `feat/gestion` **no se mergea a `main`** hasta GM7; un push a `main` despliega staging, y staging capta clientes. El orquestador integra, no los agentes.
3. **Dinero de terceros = circuito estricto de pagos.** Cada hito que escribe en el libro (GM1, GM4, GM5, GM6) pasa por el `security-reviewer` con el mismo circuito que `billing` (auditoría estricta antes de integrar) y por la suite de aislamiento. Un hallazgo bloqueante frena el hito.
4. **Contrato primero.** Dentro de cada hito, la tarea de `packages/shared` va antes que backend y panel, y es **la única** que toca `packages/shared` en ese hito (así no hay dos escritores en los *barrels*).
5. **Una migración por hito, en serie.** `063` (GM1) a `068` (GM6). La tarea de esquema de cada hito es la dueña de `db/models/index.ts`, `db/tenant-models.ts` y de su migración; las tareas de módulo no los tocan.
6. **Cada tarea declara lo que toca** (columna «Toca»). Dos tareas que escriben **nunca** comparten archivos dentro de un mismo hito; la columna «Paralelo» dice con cuáles puede ir al mismo tiempo. El pegamento mínimo (registrar un router en `management.routes.ts`, un job en `worker/scheduler.ts`, un handler en `worker/handlers/index.ts`, el montaje en `app.ts`) lo hace el **orquestador** al integrar, de a una rama por vez.
7. **Sin pruebas debilitadas.** Los casos de oro no se ajustan para que pasen: si un valor no coincide, se reporta (ver FUN-30).
8. **Sin datos personales reales**: las pruebas usan los datos marcados de `SEC-30`.
9. **Cada hito termina con las dos tareas obligatorias de calidad**: una **suite de aislamiento** del hito (qa) y un **E2E** del hito (qa), más la revisión del `security-reviewer`, la actualización de la matriz y la demo con aprobación del humano (plan-desarrollo §7).

## 2. Roles y propiedad de archivos

Los roles y sus límites son los de [`plan-desarrollo.md`](plan-desarrollo.md) §2. Cómo se reparten los archivos de gestión (cada rol escribe **solo** lo suyo):

| Rol | Archivos de gestión que puede tocar |
|---|---|
| **contracts** | `packages/shared/src/management/**`, `packages/shared/src/enums/management/**` y los *barrels* y enums existentes que se amplían por *expand*: `packages/shared/src/index.ts`, `enums/index.ts`, `enums/error-code.enum.ts`, `enums/outbox-job-type.enum.ts`, `enums/enums.test.ts` |
| **backend** | `apps/api/src/modules/<módulo asignado>/**`; su migración `apps/api/src/db/migrations/06x-*.ts` y `migrations/index.ts`; modelos `apps/api/src/db/models/*.model.ts`; `db/models/index.ts`, `db/tenant-models.ts` (solo la tarea de esquema); repositorios `db/repositories/management/**`; `integrations/<asignada>/**`; `worker/jobs/management-*.ts`, `worker/jobs/index-sync.ts`, `worker/jobs/installments-generate.ts`, `worker/jobs/adjustments-prepare.ts`; `worker/handlers/management-email/**`, `worker/handlers/management-import.handler.ts`; `shared/pdf/**`; tests colocados y `apps/api/test/integration/management-*.int.test.ts` |
| **panel** | `apps/smartprop/src/app/(panel)/panel/gestion/**`, `apps/smartprop/src/app/(admin)/admin/indices/**`, `apps/smartprop/src/modules/management/**`, `apps/smartprop/src/modules/shell/nav.ts` (solo la tarea que lo indica), y el prototipo `docs/prototipo/**` en GM0-04 |
| **qa** | `apps/api/test/isolation/management-*.iso.test.ts`, `apps/api/test/property/**`, `apps/api/test/golden/**`, `tests/e2e/specs/e2e-14-gestion-*.spec.ts`, `tests/e2e/helpers/management/**`, `tests/load/management*.js`, `docs/desarrollo/matriz-trazabilidad.md` §7 (junto con el orquestador) |
| **platform** | `apps/api/src/db/bootstrap.ts` (solo la extensión), `scripts/**`, `infra/**`, `docker-compose*.yml`, `.env.example`, `.github/**` |
| **security-reviewer** | Nada (solo informa) |
| **orquestador** | Pegamento mínimo (`management.routes.ts`, `scheduler.ts`, `handlers/index.ts`, `app.ts`), `docs/desarrollo/**`, merges a `feat/gestion` |

## 3. Hitos

| Hito | Contenido | Imprescindibles | Depende de | Puede ir en paralelo con |
|---|---|---|---|---|
| **GM0 · Preparación** | Cuenta de R2 (humano), verificación de las fuentes de índices y de la planilla de un piloto, revisión del contador de D47.6 y de los casos de oro, `btree_gist` y variables de entorno, pantallas nuevas en el prototipo | — | D47 aprobada | GM1 (salvo GM0-03) |
| **GM1 · Núcleo del libro** | Tablas del libro, triggers append-only y de balance, `postTransaction()`, reversas, idempotencia, saldos, numeración, ajustes del módulo y router con la feature | I1, I16 (parcial) | GM0-03 | — |
| **GM2 · Personas y contratos** | `Person`, propietarios del inmueble, contratos con propietarios al firmar, garantes y cargos programados, depósito, documentos privados en R2 | I2, I3, I4, I13 | GM1, GM0-01 | — |
| **GM3 · Cuotas e índices** | Generación mensual de cuotas, `IndexProvider` real y falso, carga manual, ajustes encadenados con vista previa, avisos por outbox, alertas de cuotas y ajustes | I5, I6, I12 (parcial) | GM2 | — |
| **GM4 · Cobranzas** | Cajas, cobro total y parcial, imputación, punitorios, honorarios, recibo PDF, cuenta corriente, reversas | I7, I8, I12 | GM3 | — |
| **GM5 · Liquidaciones y caja** | Gastos, liquidación (borrador, emitida, pagada) con PDF y email, traspasos y retiro de honorarios, cobertura de terceros, reportes y CSV del libro | I9, I10, I11, I14 | GM4 | — |
| **GM6 · Importación y piloto** | Importador con vista previa y saldos iniciales, alertas completas, conteos del backoffice, I16 completo, preparación del piloto | I15, I12, I16 | GM5 | — |
| **GM7 · Validación y entrada a `main`** | Entorno de validación separado de staging, casos de oro validados por el contador, revisión de seguridad final, prueba del humano y PR único `feat/gestion` → `main` | D47.8 | GM6 | — |

## 4. Desglose de tareas

Formato: **ID** · tarea · rol · depende de · **toca** (archivos y directorios) · pruebas que la cierran (IDs de [`seguridad-validacion.md`](../seguridad-validacion.md) §6.5 y §6.6 y ramas de [`diagramas.md`](../diagramas.md)) · **paralelo** con. «Humano» = tarea que no hacen los agentes.

### GM0 · Preparación

| ID | Tarea | Rol | Dep. | Toca | Cierra con | Paralelo |
|---|---|---|---|---|---|---|
| GM0-01 | Crear la cuenta de Cloudflare R2, un bucket **privado** de documentos (sin dominio público ni `r2.dev`) y un token limitado a ese bucket; entregar las claves de **prueba** | Humano | — | — | Variables `R2_*` entregadas por canal seguro (nunca en el repo) | todas |
| GM0-02 | Fase 0 del informe: confirmar la fuente programática del ICL (BCRA) y la serie del IPC (INDEC); pedir una planilla real anonimizada de un piloto; el contador revisa D47.6 y los casos de oro CO-01 a CO-06; el abogado revisa las ventanas de índice y los regímenes | Humano + orquestador | — | `docs/desarrollo/estado.md` (registro) | Respuestas registradas; decisiones abiertas O-1, O-2, O-9, O-17 resueltas o confirmadas | todas |
| GM0-03 | `db:bootstrap` crea la extensión `btree_gist`; variables `R2_*`, `INDEX_ICL_SOURCE_URL`, `INDEX_IPC_SOURCE_URL` en `.env.example`; Compose sin servicios nuevos (los fakes son en memoria) | platform | — | `apps/api/src/db/bootstrap.ts` (extensión), `.env.example`, `docker-compose*.yml` | CI verde; `db:bootstrap` idempotente | GM0-04 |
| GM0-04 | Pantallas G1 a G15 y B4 y B5 en el prototipo (estados vacío, cargando, error, sin permiso, sin feature) | panel | — | `docs/prototipo/**` | Revisión del humano de las pantallas | GM0-03, GM1 |

### GM1 · Núcleo del libro (I1, I16 parcial)

| ID | Tarea | Rol | Dep. | Toca | Cierra con | Paralelo |
|---|---|---|---|---|---|---|
| GM1-01 | Contratos: dinero (`MAX_AMOUNT`, `roundHalfUp`, `splitByShares`), enums del libro (`LEDGER_*`, `REVERSAL_REASON_CODES`, `MANAGEMENT_CURRENCIES`), schemas y DTOs de libro, saldos, cuenta corriente y balance de comprobación, errores nuevos, `Idempotency-Key` | contracts | GM0 | `packages/shared/src/management/{money,ledger}/**`, `packages/shared/src/enums/management/ledger-*.ts`, barrels y `error-code.enum.ts` | Tests de schemas y de redondeo (incluidos los de CO-04b) | — |
| GM1-02 | Migración `063`: `LedgerAccount`, `LedgerTransaction`, `LedgerEntry`, vista `LedgerBalance`, triggers de inmutabilidad, de sellado y de balance diferido, `CashAccount`, `ManagementSequence`, `ManagementSettings`; modelos; `MODEL_REGISTRY` | backend | GM1-01, GM0-03 | `apps/api/src/db/migrations/063-*.ts`, `migrations/index.ts`, `db/models/{ledger-*,cash-account,management-*}.model.ts`, `db/models/index.ts`, `db/tenant-models.ts` | SEC-20 (ledger), SEC-22, SEC-23; `up` y `down` | — |
| GM1-03 | Módulo `ledger`: `postTransaction`, `ensureAccount`, `reverseTransaction`, saldos, cuenta corriente, balance de comprobación; `Clock` inyectado; idempotencia | backend | GM1-02 | `apps/api/src/modules/ledger/**`, `db/repositories/management/ledger.repository.ts` | SEC-23, SEC-37 (parcial); L22-14, L22-16; unit e integración | GM1-04 |
| GM1-04 | Módulo `management-settings` (ajustes, numeración con `ManagementSequence`) y el router raíz `modules/management` con la cadena de middlewares y `requireFeature('management')`; acciones de `AuditLog` de gestión | backend | GM1-02 | `apps/api/src/modules/management-settings/**`, `apps/api/src/modules/management/**` | SEC-35 (esqueleto); integración (403 sin feature, 200 con feature) | GM1-03 |
| GM1-05 | Qa: pruebas basadas en propiedades del libro (INV-01 a INV-04 y INV-08) con muchas semillas; **suite de aislamiento del hito** (tablas del libro y de caja, `ManagementSettings`, `ManagementSequence`) y la prueba de que las cadenas de middlewares incluyen la feature | qa | GM1-03, GM1-04 | `apps/api/test/property/ledger-*.test.ts`, `apps/api/test/isolation/management-ledger.iso.test.ts` | SEC-19 (parcial), SEC-20, SEC-22, SEC-23, SEC-35; INV-01..04 | — |
| GM1-06 | **E2E del hito** (por API, con dos tenants): feature apagada → 403 `FEATURE_NOT_AVAILABLE`; habilitada por el superadmin → 200; el tenant B sigue sin la feature; una transacción desbalanceada no se puede confirmar; ningún endpoint modifica asientos | qa | GM1-05 | `tests/e2e/specs/e2e-14-gestion-libro.spec.ts`, `tests/e2e/helpers/management/**` | E2E-14a; ramas L22-16 | — |
| GM1-07 | Revisión de seguridad del hito (circuito estricto: libro, inmutabilidad, RLS, privilegios, triggers, idempotencia) | security-reviewer | GM1-05, GM1-06 | — (solo informa) | Aprobación sin bloqueantes | — |
| GM1-08 | Integración, matriz (I1, I16 parcial), demo y aprobación del humano | orquestador | GM1-07 | `docs/desarrollo/**` | Hito cerrado | — |

### GM2 · Personas y contratos (I2, I3, I4, I13)

| ID | Tarea | Rol | Dep. | Toca | Cierra con | Paralelo |
|---|---|---|---|---|---|---|
| GM2-01 | Contratos: personas y roles, propietarios del inmueble, contratos (`LEASE_*`, `LEASE_REGIME_RULES`), cargos programados, depósito, documentos (`DOCUMENT_*`, `MAX_DOCUMENT_BYTES`), validadores de CUIT, DNI y CBU, errores nuevos | contracts | GM1 | `packages/shared/src/management/{people,leases,documents}/**`, enums, barrels | Tests de schemas, de las reglas por régimen y de los validadores | — |
| GM2-02 | Migración `064`: `Person`, `PropertyOwner`, `LeaseContract`, `LeaseContractOwner`, `LeaseContractGuarantor`, `ContractLineTemplate`, `Document`; modelos; registro; trigger de suma de porcentajes; `EXCLUDE` de solapamiento | backend | GM2-01 | `apps/api/src/db/migrations/064-*.ts`, `migrations/index.ts`, `db/models/{person,property-owner,lease-*,contract-line-template,document}.model.ts`, `db/models/index.ts`, `db/tenant-models.ts` | SEC-20 (personas, contratos, documentos), SEC-21; `up` y `down` | GM2-03 |
| GM2-03 | Integración `DocumentStorage`: interfaz, `R2DocumentStorage`, `FakeDocumentStorage`, caso «no configurado» y variables en `env.ts` | backend | GM1 (GM0-01 para la clave real) | `apps/api/src/integrations/document-storage/**`, `apps/api/src/config/env.ts` | SEC-24 (con el fake y `FakeClock`), SEC-39; pruebas de contrato del fake | GM2-02 |
| GM2-04 | Módulo `people`: personas, roles, «convertir contacto», CBU enmascarado, propietarios del inmueble (reemplazo atómico, suma 10000), inmuebles administrados | backend | GM2-02 | `apps/api/src/modules/people/**`, `db/repositories/management/people.repository.ts` | L14-01..05, L14-18; SEC-29 (parcial), SEC-38; FUN-33 (propietarios) | GM2-06 |
| GM2-05 | Módulo `leases`: contratos (alta, edición, borrado en borrador, activar, rescindir), propietarios al firmar, garantes, cargos programados, depósito (asiento F), solapamiento | backend | GM2-04, GM1-03, GM1-04 | `apps/api/src/modules/leases/**`, `db/repositories/management/leases.repository.ts` | L14-06..08, L14-12..17; FUN-26 (depósito), FUN-33; SEC-29 (parcial) | GM2-06 |
| GM2-06 | Módulo `documents`: subida `multipart` con verificación por primeros bytes y SHA-256, listado, enlace firmado de 5 minutos con `AuditLog`, borrado lógico, barrido (job `management-sweep`, parte de documentos) | backend | GM2-02, GM2-03 | `apps/api/src/modules/documents/**`, `apps/api/src/worker/jobs/management-sweep.ts` | L14-09..11; SEC-24, SEC-25, SEC-26, SEC-39 | GM2-04, GM2-05 |
| GM2-07 | Panel: grupo «Gestión» en el menú, G2 personas, G3 inmuebles y titulares, formateo de importes y fechas del módulo | panel | GM2-01 (contra el contrato; integra con GM2-04) | `apps/smartprop/src/modules/shell/nav.ts`, `apps/smartprop/src/app/(panel)/panel/gestion/{personas,inmuebles}/**`, `apps/smartprop/src/modules/management/{shared,people}/**` | E2E de personas; NF-08 | GM2-08 |
| GM2-08 | Panel: G4 y G5 (alta guiada de contrato en pasos, ficha, activar, rescindir, depósito) y documentos del contrato | panel | GM2-01 (integra con GM2-05, GM2-06) | `apps/smartprop/src/app/(panel)/panel/gestion/contratos/**`, `apps/smartprop/src/modules/management/{leases,documents}/**` | L14 de punta a punta; NF-08 | GM2-07 |
| GM2-09 | Qa: **suite de aislamiento del hito** (personas, propietarios, contratos y sus hijos, documentos) + permisos por rol de las rutas del hito (matriz generada) | qa | GM2-04, GM2-05, GM2-06 | `apps/api/test/isolation/management-people-leases.iso.test.ts`, `apps/api/test/isolation/management-documents.iso.test.ts` | SEC-19, SEC-20, SEC-21, SEC-24, SEC-25, SEC-26, SEC-29 (parcial), SEC-30 (parcial), SEC-38, SEC-39 | GM2-10 |
| GM2-10 | **E2E del hito**: L14 con dos tenants (alta de contrato con propietarios, garantes, documentos y activación; todas las ramas L14-01..18); el superadmin no ve datos de gestión | qa | GM2-07, GM2-08 | `tests/e2e/specs/e2e-14-gestion-contratos.spec.ts` | E2E-14b; FUN-33 | GM2-09 |
| GM2-11 | Revisión de seguridad (datos personales y CBU, documentos privados y URL firmadas, aislamiento) | security-reviewer | GM2-09, GM2-10 | — | Aprobación | — |
| GM2-12 | Integración, matriz (I2, I3, I4, I13), demo y aprobación | orquestador | GM2-11 | `docs/desarrollo/**` | Hito cerrado | — |

### GM3 · Cuotas e índices (I5, I6, I12 parcial)

| ID | Tarea | Rol | Dep. | Toca | Cierra con | Paralelo |
|---|---|---|---|---|---|---|
| GM3-01 | Contratos: cuotas y líneas, ajustes, índices, alertas, `computeAdjustment` y las funciones de ventana (IPC e ICL), plantillas de email (`rent_adjustment_notice`, `alerts_digest`), `IndexProvider` (tipos) | contracts | GM2 | `packages/shared/src/management/{installments,adjustments,indexes,alerts}/**`, enums, barrels | Tests unitarios de **CO-01 y CO-02** (ajustes al centavo) | — |
| GM3-02 | Migración `065`: `IndexValue` (política `index`), `RentAdjustment`, `Installment`, `InstallmentLine`, `Alert`; modelos; registro y `globalRls: "index"` | backend | GM3-01 | `apps/api/src/db/migrations/065-*.ts`, `migrations/index.ts`, `db/models/{index-value,rent-adjustment,installment*,alert}.model.ts`, `db/models/index.ts`, `db/tenant-models.ts`, `db/rls.ts` (solo la receta `index`) | SEC-20, SEC-33; `up` y `down` | — |
| GM3-03 | Integración `IndexProvider`: interfaz, `BcraIndexProvider`, `IndecIndexProvider`, `FakeIndexProvider`; job `index-sync` | backend | GM3-02, GM0-02 | `apps/api/src/integrations/index-provider/**`, `apps/api/src/worker/jobs/index-sync.ts`, `apps/api/src/config/env.ts` | L16-01..03; SEC-33; parsers contra muestras reales como *fixtures* | GM3-05, GM3-07 |
| GM3-04 | Módulo `installments` y job `installments-generate` (L15: líneas, borradores, asiento A, catch-up, zona horaria, fin de contrato) | backend | GM3-02, GM2-05, GM1-03 | `apps/api/src/modules/installments/**`, `apps/api/src/worker/jobs/installments-generate.ts` | L15-01..16; FUN-16; SEC-28 | GM3-05 |
| GM3-05 | Módulo `rent-adjustments` y job `adjustments-prepare` (L16: propuesta, vista previa, aplicar, omitir, manual, revertir, aviso) | backend | GM3-02, GM2-05 | `apps/api/src/modules/rent-adjustments/**`, `apps/api/src/worker/jobs/adjustments-prepare.ts` | L16-07..23; FUN-17, FUN-18 | GM3-04, GM3-03 |
| GM3-06 | Módulo `management-alerts` (reglas de ajuste, fin de contrato y cuota en borrador) y job `management-alerts` | backend | GM3-02 | `apps/api/src/modules/management-alerts/**`, `apps/api/src/worker/jobs/management-alerts.ts` | L21-01..06, L21-08, L21-10..11, L21-14..16; FUN-28 (parcial) | GM3-04, GM3-05 |
| GM3-07 | Handler de email de gestión (`rent_adjustment_notice`, `alerts_digest`) y adjuntos en `EmailMessage` (*expand*, con `FakeEmailSender` y Resend) | backend | GM3-01 | `apps/api/src/worker/handlers/management-email/**`, `apps/api/src/integrations/email/{email-sender,fake-email-sender,resend-email-sender}.ts` | L16-18, L16-19, L21-12, L21-13; SEC-30 (parcial) | GM3-03 |
| GM3-08 | Endpoints de backoffice de índices (`GET` y `PUT /admin/indexes/...`) con `AuditLog` sin tenant | backend | GM3-02 | `apps/api/src/modules/admin/admin.indexes.*` (archivos nuevos) | L16-04..06; SEC-33 | GM3-03 |
| GM3-09 | Panel: pestaña Cuotas en la ficha del contrato (G5), G7 ajustes con vista previa y confirmación, G12 alertas | panel | GM3-01 (integra con GM3-04..06) | `apps/smartprop/src/app/(panel)/panel/gestion/{ajustes,alertas}/**`, `apps/smartprop/src/app/(panel)/panel/gestion/contratos/[id]/cuotas/**`, `apps/smartprop/src/modules/management/{installments,adjustments,alerts}/**` | L16 por la interfaz; NF-08 | GM3-10 |
| GM3-10 | Panel (backoffice): B5 índices y carga manual | panel | GM3-01 (integra con GM3-08) | `apps/smartprop/src/app/(admin)/admin/indices/**`, `apps/smartprop/src/modules/management/indexes/**` | L16-04, L16-05 por la interfaz | GM3-09 |
| GM3-11 | Qa: **suite de aislamiento del hito** (cuotas, ajustes, alertas, `IndexValue`, jobs del hito con dos tenants y dos zonas horarias); idempotencia y corte de día con `FakeClock`; **golden CO-01 y CO-02** de punta a punta; propiedades INV-06 e INV-09 | qa | GM3-04, GM3-05, GM3-06, GM3-08 | `apps/api/test/isolation/management-installments.iso.test.ts`, `apps/api/test/isolation/management-indexes.iso.test.ts`, `apps/api/test/golden/co-01*.test.ts`, `apps/api/test/golden/co-02*.test.ts`, `apps/api/test/property/installments-*.test.ts` | SEC-20, SEC-21, SEC-28, SEC-33, SEC-34; FUN-16, FUN-17, FUN-18; CO-01, CO-02 | GM3-12 |
| GM3-12 | **E2E del hito**: L15 y L16 completos con reloj de prueba, dos zonas horarias, índice faltante y cargado a mano, confirmación y aviso por Mailpit | qa | GM3-09, GM3-10 | `tests/e2e/specs/e2e-14-gestion-cuotas-ajustes.spec.ts` | E2E-14c; ramas L15-01..16, L16-01..23 | GM3-11 |
| GM3-13 | Revisión de seguridad (índices globales, jobs por tenant, outbox sin datos personales, adjuntos) | security-reviewer | GM3-11, GM3-12 | — | Aprobación | — |
| GM3-14 | Integración, matriz (I5, I6, I12 parcial), demo y aprobación | orquestador | GM3-13 | `docs/desarrollo/**` | Hito cerrado | — |

### GM4 · Cobranzas (I7, I8, I12)

| ID | Tarea | Rol | Dep. | Toca | Cierra con | Paralelo |
|---|---|---|---|---|---|---|
| GM4-01 | Contratos: cobros, imputaciones, recibos, cajas, cuenta corriente, deuda del contrato, `allocatePayment`, `computeLateFee`, `computeFee`, errores | contracts | GM3 | `packages/shared/src/management/{payments,cash}/**`, enums, barrels | Tests unitarios de **CO-03, CO-05 y CO-06** (cálculos) | — |
| GM4-02 | Migración `066`: `LeasePayment`, `PaymentAllocation`, `PaymentOwnerShare`, `Receipt`; modelos; registro | backend | GM4-01 | `apps/api/src/db/migrations/066-*.ts`, `migrations/index.ts`, `db/models/{lease-payment,payment-*,receipt}.model.ts`, `db/models/index.ts`, `db/tenant-models.ts` | SEC-20, SEC-22 (`PaymentAllocation`); `up` y `down` | — |
| GM4-03 | Módulo `cash` (parte 1): alta, edición y saldo de cajas y bancos; movimientos de una caja | backend | GM4-02 | `apps/api/src/modules/cash/**` | SEC-29 (parcial); FUN-23 (cajas) | GM4-04, GM4-05 |
| GM4-04 | Módulo `collections`: cobro con imputación, punitorios, honorarios acumulados y reparto; idempotencia; bloqueo de cuotas; reversa del cobro (L22) | backend | GM4-02, GM3-04, GM1-03 | `apps/api/src/modules/collections/**` | L17-01..22, L17-25, L17-26, L22-01..08, L22-14, L22-15, L22-17; FUN-19, FUN-20, FUN-29; SEC-27, SEC-37, SEC-41 | GM4-03, GM4-05 |
| GM4-05 | `shared/pdf` con `renderReceipt`, módulo `receipts` (número sin saltos, PDF guardado en R2, «ANULADO») | backend | GM4-02, GM2-06, GM1-04 | `apps/api/src/shared/pdf/**`, `apps/api/src/modules/receipts/**` | L17-23, L17-24; FUN-21 | GM4-03, GM4-04 |
| GM4-06 | Anulación de cuotas (`POST /installments/:id/void`) y deuda del contrato (`GET /contracts/:id/debt`) | backend | GM4-04 | `apps/api/src/modules/installments/installments.void.*`, `apps/api/src/modules/installments/installments.debt.*` (archivos nuevos) | L22-09, L22-10; FUN-19 | GM4-07 |
| GM4-07 | Reglas de alerta de mora (`overdue`) y cuentas corrientes (lectura del libro por inquilino y propietario) | backend | GM4-04, GM3-06 | `apps/api/src/modules/management-alerts/overdue.*` (archivos nuevos), `apps/api/src/modules/ledger/statements.*` (archivos nuevos) | L21-02, L21-03; FUN-32 | GM4-06 |
| GM4-08 | Panel: G6 cobranzas (deuda, registro de cobro con vista previa de imputación y punitorios, recibo, reversa) y pestaña Cobros | panel | GM4-01 (integra con GM4-04, GM4-05) | `apps/smartprop/src/app/(panel)/panel/gestion/cobranzas/**`, `apps/smartprop/src/app/(panel)/panel/gestion/contratos/[id]/cobros/**`, `apps/smartprop/src/modules/management/collections/**` | L17 y L22 por la interfaz; NF-08 | GM4-09 |
| GM4-09 | Panel: G11 cuenta corriente, G10 caja y bancos (parte 1: cuentas y movimientos) | panel | GM4-01 (integra con GM4-03, GM4-07) | `apps/smartprop/src/app/(panel)/panel/gestion/{cuenta-corriente,caja}/**`, `apps/smartprop/src/modules/management/{cash,statements}/**` | FUN-32 por la interfaz | GM4-08 |
| GM4-10 | Qa: **suite de aislamiento del hito** (cobros, imputaciones, partes, recibos, cajas; concurrencia); idempotencia en paralelo; **golden CO-03, CO-05 (cobro y depósito) y CO-06**; propiedades INV-05, INV-10, INV-11 e INV-13 | qa | GM4-04, GM4-05, GM4-06, GM4-07 | `apps/api/test/isolation/management-payments.iso.test.ts`, `apps/api/test/golden/co-03*.test.ts`, `apps/api/test/golden/co-05*.test.ts`, `apps/api/test/golden/co-06*.test.ts`, `apps/api/test/property/payments-*.test.ts` | SEC-20, SEC-21, SEC-27, SEC-29, SEC-37, SEC-41; FUN-19, FUN-20, FUN-21, FUN-29; CO-03, CO-05, CO-06 | GM4-11 |
| GM4-11 | **E2E del hito**: L17 y L22 con navegador (cobro total, parcial, con punitorios a la inmobiliaria y al propietario, varias cuotas, USD, reintento idéntico, reversa, recibo y PDF con el texto verificado) | qa | GM4-08, GM4-09 | `tests/e2e/specs/e2e-14-gestion-cobros.spec.ts` | E2E-14d; ramas L17-01..26, L22-01..17 | GM4-10 |
| GM4-12 | Revisión de seguridad con el **circuito estricto de pagos** (cobros, idempotencia, concurrencia, recibos, reversas, custodia de cajas) | security-reviewer | GM4-10, GM4-11 | — | Aprobación sin bloqueantes | — |
| GM4-13 | Integración, matriz (I7, I8, I12), demo y aprobación | orquestador | GM4-12 | `docs/desarrollo/**` | Hito cerrado | — |

### GM5 · Liquidaciones y caja (I9, I10, I11, I14)

| ID | Tarea | Rol | Dep. | Toca | Cierra con | Paralelo |
|---|---|---|---|---|---|---|
| GM5-01 | Contratos: gastos, liquidaciones, traspasos, cobertura, reportes, plantilla `settlement_issued`, `csvSafeCell` y escritura de CSV, errores | contracts | GM4 | `packages/shared/src/management/{expenses,settlements,reports}/**`, enums, barrels | Tests de schemas y de `csvSafeCell` (SEC-32) | — |
| GM5-02 | Migración `067`: `Expense`, `ExpenseOwnerShare`, `OwnerSettlement`, `SettlementLine`, `CashTransfer`; modelos; registro; triggers de estado | backend | GM5-01 | `apps/api/src/db/migrations/067-*.ts`, `migrations/index.ts`, `db/models/{expense*,owner-settlement,settlement-line,cash-transfer}.model.ts`, `db/models/index.ts`, `db/tenant-models.ts` | SEC-20, SEC-21, SEC-22 (`SettlementLine`); `up` y `down` | — |
| GM5-03 | Módulo `expenses`: alta, partes por propietario, reintegro al inquilino, pago con custodia, anulación | backend | GM5-02, GM3-04 | `apps/api/src/modules/expenses/**` | L19-01..18; FUN-25; SEC-40 (parcial) | GM5-04, GM5-05, GM5-06 |
| GM5-04 | Módulo `settlements`: borrador, exclusiones, emisión (número, PDF, outbox), pago, anulación, reversa del pago, arrastre; `renderSettlement` en `shared/pdf` | backend | GM5-02, GM4-05 | `apps/api/src/modules/settlements/**`, `apps/api/src/shared/pdf/settlement.*` (archivos nuevos) | L18-01..21, L18-25..27; FUN-22, FUN-23; SEC-37 | GM5-03, GM5-05 |
| GM5-05 | Módulo `cash` (parte 2): traspasos, retiro de fondos propios (asiento E), cobertura de terceros, reversa de traspasos | backend | GM5-02, GM4-03 | `apps/api/src/modules/cash/cash.transfers.*`, `apps/api/src/modules/cash/cash.coverage.*` (archivos nuevos) | L18-22..24, L22-13; FUN-24; SEC-40 | GM5-03, GM5-04 |
| GM5-06 | Módulo `management-reports`: morosidad, contratos vigentes, libro diario en CSV (*streaming*, límites, `AuditLog`) | backend | GM5-01 | `apps/api/src/modules/management-reports/**` | FUN-31; SEC-32 | GM5-03, GM5-04 |
| GM5-07 | Handler de email `settlement_issued` (PDF adjunto desde R2) | backend | GM5-04, GM3-07 | `apps/api/src/worker/handlers/management-email/settlement-issued.ts` (archivo nuevo) | L18-10..13; FUN-23. Criterio de seguridad (H7, revisión de GM3): al adjuntar un archivo desde `DocumentStorage`, verificar los bytes mágicos del contenido (el PDF empieza con `%PDF-`) y no confiar en el nombre ni en el tipo declarado | GM5-06 |
| GM5-08 | Panel: G8 liquidaciones (borrador, vista previa, emisión, pago, reenvío, PDF) | panel | GM5-01 (integra con GM5-04) | `apps/smartprop/src/app/(panel)/panel/gestion/liquidaciones/**`, `apps/smartprop/src/modules/management/settlements/**` | L18 por la interfaz | GM5-09, GM5-10 |
| GM5-09 | Panel: G9 gastos y G10 caja completa (traspasos, retiro de honorarios, cobertura) | panel | GM5-01 (integra con GM5-03, GM5-05) | `apps/smartprop/src/app/(panel)/panel/gestion/{gastos,caja}/**`, `apps/smartprop/src/modules/management/expenses/**`, `apps/smartprop/src/modules/management/cash/transfers/**` | L19 y L18-22 por la interfaz | GM5-08, GM5-10 |
| GM5-10 | Panel: G13 reportes y descarga del CSV | panel | GM5-01 (integra con GM5-06) | `apps/smartprop/src/app/(panel)/panel/gestion/reportes/**`, `apps/smartprop/src/modules/management/reports/**` | FUN-31 por la interfaz | GM5-08, GM5-09 |
| GM5-11 | Qa: **suite de aislamiento del hito** (gastos, partes, liquidaciones, traspasos; ítems en una sola liquidación); **golden CO-04 y CO-03 (retiro)**; propiedades INV-07 e INV-12; CSV con inyección | qa | GM5-03, GM5-04, GM5-05, GM5-06, GM5-07 | `apps/api/test/isolation/management-settlements.iso.test.ts`, `apps/api/test/golden/co-04*.test.ts`, `apps/api/test/property/settlements-*.test.ts` | SEC-20, SEC-21, SEC-29, SEC-30, SEC-32, SEC-37, SEC-40; FUN-22..25, FUN-31; CO-03, CO-04 | GM5-12 |
| GM5-12 | **E2E del hito**: L18 y L19 (liquidación con copropietarios, gasto, emisión con email en Mailpit y PDF, pago, retiro de honorarios, reintento del email, reversa del pago) | qa | GM5-08, GM5-09, GM5-10 | `tests/e2e/specs/e2e-14-gestion-liquidaciones.spec.ts` | E2E-14e; ramas L18-01..27, L19-01..18 | GM5-11 |
| GM5-13 | Revisión de seguridad con el **circuito estricto de pagos** (liquidaciones, retiro, cobertura de terceros, PDF y email, CSV) | security-reviewer | GM5-11, GM5-12 | — | Aprobación sin bloqueantes | — |
| GM5-14 | Integración, matriz (I9, I10, I11, I14), demo y aprobación | orquestador | GM5-13 | `docs/desarrollo/**` | Hito cerrado | — |

### GM6 · Importación y piloto (I15, I12 completo, I16 completo)

| ID | Tarea | Rol | Dep. | Toca | Cierra con | Paralelo |
|---|---|---|---|---|---|---|
| GM6-01 | Contratos: plantilla de importación (columnas por hoja), schemas de fila, vista previa, códigos de error de fila, `management_import` en `OUTBOX_JOB_TYPES`, DTOs de conteos y resumen | contracts | GM5 | `packages/shared/src/management/{imports,stats}/**`, enums, `outbox-job-type.enum.ts`, `enums.test.ts`, barrels | Tests de schemas; la prueba de enums actualizada | — |
| GM6-02 | Migración `069` (la `068` la tomó GM5-13, O-67): `ImportJob`, `ImportRow`, `ManagementStats` (con `superadminRead`); modelos; registro | backend | GM6-01 | `apps/api/src/db/migrations/069-*.ts`, `migrations/index.ts`, `db/models/{import-*,management-stats}.model.ts`, `db/models/index.ts`, `db/tenant-models.ts` | SEC-19, SEC-20; `up` y `down` | — |
| GM6-03 | Módulo `management-imports` (parte 1): plantilla, lectura de CSV y XLSX sin fórmulas, validación, vista previa, cancelar y vencer | backend | GM6-02 | `apps/api/src/modules/management-imports/{template,parse,validate,preview,routes}*` | L20-01..09, L20-16..19; SEC-31 | GM6-05, GM6-06 |
| GM6-04 | Módulo `management-imports` (parte 2): confirmar y aplicar en el worker (personas, inmuebles mínimos, contratos y saldos iniciales como asientos de apertura contra `3.1`) | backend | GM6-03, GM3-04, GM4-04 | `apps/api/src/modules/management-imports/{confirm,apply}*`, `apps/api/src/worker/handlers/management-import.handler.ts` | L20-10..15; FUN-27 | — |
| GM6-05 | Jobs `management-stats` y `management-sweep` (importaciones) y `GET /admin/tenants/:id/management` (solo conteos) | backend | GM6-02 | `apps/api/src/worker/jobs/management-stats.ts`, `apps/api/src/worker/jobs/management-sweep.ts` (parte de importaciones), `apps/api/src/modules/admin/admin.management.*` (archivos nuevos) | SEC-19 (`ManagementStats`), SEC-34 | GM6-03, GM6-06 |
| GM6-06 | Alertas completas (`owner_unsettled`, `coverage_deficit`), resumen `GET /overview` y configuración completa del módulo | backend | GM5-05, GM4-07 | `apps/api/src/modules/management-alerts/{unsettled,coverage}*` (archivos nuevos), `apps/api/src/modules/management-settings/overview.*` (archivos nuevos) | L21-07, L21-09; FUN-28 | GM6-03, GM6-05 |
| GM6-07 | Panel: G14 importar (plantilla, subida, vista previa con errores por fila, confirmación y resultado) | panel | GM6-01 (integra con GM6-03, GM6-04) | `apps/smartprop/src/app/(panel)/panel/gestion/importar/**`, `apps/smartprop/src/modules/management/imports/**` | L20 por la interfaz; NF-08 | GM6-08 |
| GM6-08 | Panel: G1 resumen, G12 alertas completas, G15 configuración, B4 tarjeta «Gestión» del backoffice (solo conteos) | panel | GM6-01 (integra con GM6-05, GM6-06) | `apps/smartprop/src/app/(panel)/panel/gestion/{page.tsx,configuracion}/**`, `apps/smartprop/src/app/(admin)/admin/inmobiliarias/[id]/**` (solo la tarjeta, archivo nuevo), `apps/smartprop/src/modules/management/{overview,settings}/**` | SEC-19 por la interfaz | GM6-07 |
| GM6-09 | Qa: **suite de aislamiento completa del módulo** (todas las tablas y rutas del registro, matriz de roles completa, ninguna ruta sin la feature, todos los jobs, `ManagementStats`, **barrido de datos personales** en outbox, logs, `AuditLog`, `ErrorLog` y alertas); **todos los golden** (CO-01..06); propiedades INV-01..14; carga k6 de gestión | qa | GM6-03..GM6-06 | `apps/api/test/isolation/management-all.iso.test.ts`, `apps/api/test/isolation/management-pii.iso.test.ts`, `apps/api/test/golden/**`, `apps/api/test/property/**`, `tests/load/management.js` | SEC-19..SEC-41; FUN-16..FUN-33; NF-07 | GM6-10 |
| GM6-10 | **E2E del hito**: L20 (importación completa de una planilla de ejemplo con errores y saldos iniciales) y L21 (alertas y resumen por email); recorrido completo de la gestión con los dos tenants; accesibilidad con axe de G1 a G15 | qa | GM6-07, GM6-08 | `tests/e2e/specs/e2e-14-gestion-importacion-alertas.spec.ts`, `tests/e2e/specs/e2e-14-gestion-recorrido.spec.ts` | E2E-14f; ramas L20-01..19, L21-01..16; NF-08 | GM6-09 |
| GM6-11 | Revisión de seguridad **completa del módulo** con el circuito estricto de pagos | security-reviewer | GM6-09, GM6-10 | — | Aprobación sin bloqueantes | — |
| GM6-12 | Preparación del piloto: migración asistida de la planilla de un piloto en el entorno de validación y guion de la demo | orquestador + humano | GM6-11, GM7-01 | `docs/desarrollo/**` | Planilla del piloto importada sin diferencias contra su liquidación manual | — |
| GM6-13 | Integración, matriz (I15, I12, I16), demo y aprobación del hito | orquestador | GM6-11 | `docs/desarrollo/**` | Hito cerrado | — |

### GM7 · Validación y entrada a `main` (D47.8)

| ID | Tarea | Rol | Dep. | Toca | Cierra con | Paralelo |
|---|---|---|---|---|---|---|
| GM7-01 | Entorno de validación **separado de staging**: base, API, worker, panel y bucket propios; la feature `management` habilitada solo para el tenant de prueba; sin dominios de clientes | platform | GM6-02 (puede empezar antes) | `infra/validacion/**`, `scripts/**`, `docs/desarrollo/despliegue.md` (sección nueva) | Entorno sano; smoke test verde; staging sin cambios | GM6 |
| GM7-02 | **Humano + contador:** los casos de oro CO-01 a CO-06 coinciden con el cálculo del contador; se resuelven los pendientes del resumen de D47.6 | Humano | GM6-09 | `docs/gestion-casos-de-oro.md` (si el contador corrige un supuesto, primero el documento) | FUN-30 con la firma del contador | GM7-01 |
| GM7-03 | Compuerta completa: todas las suites bloqueantes de aislamiento, integración, contrato y E2E; k6 (NF-01 y NF-07), Lighthouse y axe (NF-02, NF-03, NF-08); la matriz §7 sin huecos | qa | GM6, GM7-01 | `docs/desarrollo/matriz-trazabilidad.md` | Todo verde | GM7-02 |
| GM7-04 | Revisión de seguridad final (circuito estricto de pagos) sobre `feat/gestion` completa | security-reviewer | GM7-03 | — | Aprobación sin bloqueantes | — |
| GM7-05 | **Humano:** prueba en el entorno de validación y aprobación explícita | Humano | GM7-02, GM7-04 | — | «Aprobado» registrado en `estado.md` | — |
| GM7-06 | PR único `feat/gestion` → `main` con el CI completo en verde; actualizar `CLAUDE.md` (suite de aislamiento y módulo de gestión) y `estado.md` **con aprobación del humano**; la feature sigue apagada para todos los tenants | orquestador | GM7-05 | `docs/desarrollo/**`, `CLAUDE.md` (aprobado) | PR mergeado; staging sin cambios visibles | — |

## 5. Qué puede ir en paralelo

- **GM0:** GM0-01, GM0-02 y GM0-04 con todo; GM0-03 antes de GM1-02.
- **Dentro de cada hito, a partir del contrato:** esquema y módulos independientes en paralelo con el panel contra el contrato (el panel usa los DTOs de `packages/shared` y un fake de la API hasta integrar).
  - GM1: GM1-03 ‖ GM1-04.
  - GM2: GM2-02 ‖ GM2-03; luego GM2-04 ‖ GM2-06; GM2-05 después de GM2-04; GM2-07 ‖ GM2-08.
  - GM3: GM3-03 ‖ GM3-04 ‖ GM3-05 ‖ GM3-06 ‖ GM3-07 ‖ GM3-08; GM3-09 ‖ GM3-10.
  - GM4: GM4-03 ‖ GM4-04 ‖ GM4-05; GM4-06 ‖ GM4-07; GM4-08 ‖ GM4-09.
  - GM5: GM5-03 ‖ GM5-04 ‖ GM5-05 ‖ GM5-06; GM5-07 después de GM5-04; GM5-08 ‖ GM5-09 ‖ GM5-10.
  - GM6: GM6-03 ‖ GM6-05 ‖ GM6-06; GM6-04 después de GM6-03; GM6-07 ‖ GM6-08.
- **Qa:** la suite de aislamiento y los golden de un hito se escriben mientras corre el E2E del mismo hito (GMx-aislamiento ‖ GMx-E2E).
- **No se paralelizan** (comparten archivos o dependen del resultado): las migraciones entre hitos, el contrato de un hito con sus consumidores (primero el contrato) y la revisión de seguridad (después de qa).
- **Orden entre hitos:** estricto (GM1 → GM2 → … → GM6), porque cada hito escribe sobre el libro y sobre las tablas del anterior; GM0, GM7-01 y el prototipo corren en paralelo a los hitos.

## 6. Definición de terminado de una tarea de gestión

Se aplica la de [`plan-desarrollo.md`](plan-desarrollo.md) §5, más:

1. Todo endpoint nuevo está bajo `requireFeature('management')` y figura en el registro de rutas.
2. Toda tabla nueva está en el `MODEL_REGISTRY` con sus `appPrivileges`, RLS `FORCE`, FK compuestas y cubierta por la suite de aislamiento del hito.
3. Todo cálculo de dinero usa las funciones de `packages/shared` (nunca aritmética decimal ni `float`) y tiene su prueba contra un caso de oro o una propiedad.
4. Todo asiento se emite por `postTransaction()` con clave idempotente, y la operación, el asiento, el `AuditLog` y el `OutboxJob` van en una sola transacción.
5. Sin datos personales en logs, `ErrorLog`, `AuditLog`, outbox ni `Alert.data` (SEC-30).
6. El `Clock` se inyecta; ninguna prueba depende del reloj real.
7. La tarea actualiza la fila correspondiente de la matriz §7.

## 7. Decisiones abiertas

Huecos y contradicciones que el diseño encontró y **requieren una decisión nueva** (no se resolvieron en silencio). Para cada una, las opciones y la recomendación del diseñador. Mientras no se decida, el diseño de esta fase aplica la **recomendación** y la deja aislada para cambiarla sin migrar datos.

| ID | Tema | Opciones | Recomendación |
|---|---|---|---|
| **O-1** | **Ventana de los índices.** Qué meses o días usa un ajuste y con qué desfase (el IPC de un mes se publica a mediados del siguiente). | (a) Configurable por contrato (`indexLagMonths`, `indexLagDays`) con valores por defecto; (b) fija por régimen | **(a)** con defecto 2 meses para IPC y 0 días para ICL; **a validar con un abogado y con los pilotos** (GM0-02) |
| **O-2** | **Aplicación del ajuste.** Confirmación manual o automática al tener el índice. | (a) Manual con vista previa; (b) automática con aviso; (c) automática por tenant configurable | **(a)** en la v1: es dinero de terceros y D47 pide vista previa. Si falta confirmar, la cuota no se emite y hay alerta crítica |
| **O-3** | **Pagos adelantados / saldo a favor del inquilino.** Hoy un cobro mayor que la deuda se rechaza (`PAYMENT_EXCEEDS_DEBT`). | (a) Rechazar; (b) cuenta de saldos a favor (código nuevo del plan); (c) imputar a cuotas futuras | **(a)** y relevar si los pilotos lo necesitan; (b) requeriría una cuenta nueva y la validación del contador |
| **O-4** | **Cobros en otra moneda** (un contrato en USD que paga en pesos). El diseño de `gestion-inmobiliaria.md` §8 deja abierto el tipo de cambio. | (a) Rechazar (`CURRENCY_MISMATCH`); (b) cuenta de conversión con tipo de cambio registrado | **(a)** hasta que el contador defina el tipo de cambio y las cuentas de diferencia |
| **O-5** | **Líneas de cuota que no son del propietario** (expensas que paga la inmobiliaria, cargos administrativos). El asiento A del diseño solo cubre el alquiler. | (a) Todo se acredita al propietario; el gasto se paga desde su cuenta y el inquilino lo reintegra; (b) cada línea con su destino (`2.4` o `4.x`) | **(a)**: usa solo las cuentas y los asientos del plan; (b) es el candidato de v1.1 si los pilotos lo piden |
| **O-6** | **Honorarios de colocación** (cuenta `4.3`, contrato nuevo) y quién los paga. `gestion-inmobiliaria.md` G4 los menciona; I1–I16 no los asientan. | (a) Fuera de la v1; el contrato guarda solo los honorarios de administración; (b) línea manual hacia la inmobiliaria; (c) entidad propia | **(a)**; revisar con los pilotos |
| **O-7** | **Efectivo propio.** El plan tiene una sola cuenta `1.1` de caja. | (a) `1.1` para efectivo de cualquier custodia (la custodia está en `CashAccount`); (b) cuenta nueva `1.6` | **(a)**; evita tocar el plan; validar con el contador |
| **O-8** | **Cambio de titularidad durante un contrato.** Los propietarios al firmar son inmutables. | (a) Rescindir y firmar uno nuevo; (b) versionar `LeaseContractOwner` con vigencia | **(a)** en la v1 |
| **O-9** | **Orden de imputación dentro de una cuota** y reconocimiento de los punitorios al cobrarlos (D47.6 solo fija «las cuotas más viejas primero» y la mora sobre el saldo vencido). | (a) Punitorio → alquiler → expensas → servicios → cargos (por posición), punitorios reconocidos al cobrar; (b) proporcional; (c) capital primero | **(a)**, que el contador confirma (art. 900 del CCyC: imputación a intereses primero, **a validar**) |
| **O-10** | **Retención de los datos de gestión tras la baja del tenant.** D11 solo cubre el MVP-A. | (a) A los 180 días: anonimizar `Person`, borrar los objetos de R2 y `ImportRow`, conservar el libro sin personas; exportación previa con gestión; (b) borrar todo | **(a)**, extendiendo D11 y D24/D25 (la exportación debe incluir libro, cuotas, cobros y liquidaciones) |
| **O-11** | **`BalanceSnapshot`.** El informe lo menciona; el diseño no lo incluye en la v1. | (a) Sin snapshots, saldo por suma indexada; (b) foto diaria recalculable | **(a)**; agregar (b) si el p95 de un saldo supera 100 ms en la prueba de carga |
| **O-12** | **Deshacer una importación completa.** | (a) No: se corrige con reversas individuales; (b) «deshacer» con una ventana de 24 horas que revierte los asientos de apertura | **(a)** en la v1 |
| **O-13** | **Antivirus de documentos.** | (a) Sin escaneo; solo PDF, JPEG y PNG por contenido y descarga forzada; (b) ClamAV en el worker; (c) servicio externo | **(a)** en la v1 y reevaluar antes de abrir a más de los pilotos |
| **O-14** | **`CLAUDE.md` y la suite de aislamiento.** La lista bloqueante de `CLAUDE.md` (SEC-01, 02, 09..14) no incluye los casos de gestión. | Agregar SEC-19, 20, 21, 25, 33, 34 y 35 y la frase del superadmin sin lectura de gestión | Aprobar al integrar (GM7-06); ningún agente edita `CLAUDE.md` sin aprobación |
| **O-15** | **Cierre de período (U6) fuera de la v1.** Sin períodos cerrados, un asiento puede fecharse hacia atrás. | (a) Hasta 62 días hacia atrás (solo `owner` más antiguo, con `AuditLog`); (b) sin límite | **(a)**; el contador puede pedir adelantar U6 |
| **O-16** | **Crear inmuebles desde la planilla.** La importación necesita los inmuebles para enlazar contratos; hoy se cargan uno a uno. | (a) La planilla crea inmuebles mínimos (dirección y tipo) sin publicación; (b) solo enlaza a inmuebles existentes | **(a)** (si no, la barrera de adopción sigue en pie); D12 ya prevé inmuebles administrados que no se publican |
| **O-17** | **Regímenes `law27737` y reglas por régimen.** El informe cita fuentes no oficiales (ICL cuatrimestral, a validar). | (a) Regla rígida en `shared` (ICL cada 4 meses); (b) sin regla para `law27737` | **(a)**, a validar por un abogado antes de liberar; está en un solo lugar de `packages/shared` |
| **O-18** | **Cobros sin identificar (`2.6`) y conciliación de tres vías.** El diseño original los plantea como controles; D47 los deja fuera (U5). | (a) Fuera; el control propio de la v1 es la **cobertura de terceros** (INV-07); (b) incluirlos | **(a)** |

## 8. Contradicciones y huecos encontrados con el diseño y el código existentes

No requieren decisión, pero conviene que el orquestador las conozca:

1. **`Payment` y `Charge` ya existen** (facturación de SmartProp, M8 y D43): el cobro de un alquiler se llama **`LeasePayment`** (y el estado `LEASE_PAYMENT_STATUSES`) para no colisionar. `gestion-informe-plan.md` §5 los nombra `Payment`, `Settlement` y `Adjustment`; el diseño usa `LeasePayment`, `OwnerSettlement` y `RentAdjustment`.
2. **`Contact` no evoluciona a `Person`** (como proponían D6 y el informe): es de solo `SELECT` e `INSERT` y se anonimiza a los 24 meses (RN-08); `Person` es una tabla nueva con `contactId` opcional (`modelo-datos.md` §8.8).
3. **`gestion-inmobiliaria.md` §6 incluye `AccountingPeriod` y `periodId`**: el cierre de período es U6 (fuera de la v1), así que el modelo no los tiene. Tampoco hay `BalanceSnapshot` (O-11).
4. **`feature-key.enum.ts`** declara `management` como «FUERA del MVP-A: ninguna API ni pantalla la verifica todavía»: con D47 la verifican todas las rutas de gestión; el comentario se actualiza en GM1-01.
5. **`OUTBOX_JOB_TYPES`** está fijado por una prueba (`enums.test.ts`): agregar `management_import` obliga a actualizarla (GM6-01).
6. **`EmailMessage` no admite adjuntos**: se agrega `attachments` por *expand* (GM3-07); un mensaje sin adjuntos no cambia.
7. **`NavItem` no tiene gating por feature**: se agrega un campo opcional (GM2-07).
8. **`tenant-models.ts` y `rls.ts`** no tienen el tipo de tabla global con escritura de `system` y `superadmin` que necesita `IndexValue`: se agrega `globalRls: "index"` (GM3-02) sin nuevas funciones `SECURITY DEFINER`.
9. **R2 no admite políticas `POST`** con tope de tamaño: la subida pasa por la API (`arquitectura.md` «Gestión»).
10. **El asiento A del diseño solo cubre el alquiler** y el G (punitorios) acredita `4.4` en el momento del devengamiento: se resolvió con O-5 y con el reconocimiento al cobrar (O-9).
11. **El superadmin necesita conteos** pero D47.5 le niega toda lectura: se resolvió con una tabla de solo conteos (`ManagementStats`), que es la única de gestión que el superadmin lee.
