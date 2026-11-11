# SmartProp — Matriz de trazabilidad

> Requisito → caso de uso → prueba. La mantienen el orquestador y el qa-engineer. Un hito no se cierra con huecos en su alcance.
> Estado: ⬜ sin prueba · 🟨 prueba escrita, no verde · 🟧 parcial (parte verde, parte pendiente: el detalle dice cuál) · ✅ verde. Al iniciar el desarrollo todo está en ⬜.
> Última actualización: M1-09 (2026-11-11), sobre `main` con M1-04 (auth y users) + la suite de aislamiento generada. Solo se marca ✅ lo que corrió verde en esa fecha (salida literal en el reporte de M1-09).

## 1. Requisitos funcionales

| RF | Requisito (resumen) | UC | Pruebas | Hito | Estado |
|---|---|---|---|---|---|
| RF-01 | Búsqueda con filtros en la URL | UC-01 | E2E-01, E2E-07 | M4 | ⬜ |
| RF-02 | Lista y mapa, ubicación aproximada | UC-01 | E2E-01, E2E-Q | M4 | ⬜ |
| RF-03 | Consulta por formulario, WhatsApp o teléfono | UC-02 | E2E-01, 01b–01e | M5 | ⬜ |
| RF-04 | 404 pausada / 410 cerrada | UC-03 | E2E-02, FUN-05 | M3–M4 | ⬜ |
| RF-05 | Segundo idioma con traducciones aprobadas | UC-01 | E2E-09, FUN-07 | M4 | ⬜ |
| RF-06 | Blog con métricas por post | UC-03 | E2E-10 | M7 | ⬜ |
| RF-07 | Alta de inmueble y publicación | UC-05 | E2E-02, 02b, FUN-11 | M3 | ⬜ |
| RF-08 | Ubicación nueva en revisión | UC-05, UC-15 | E2E-08, FUN-08 | M2 | ⬜ |
| RF-09 | Lead con deduplicación, asignación y emails | UC-02 | E2E-01, 01b, FUN-01..04 | M5 | ⬜ |
| RF-10 | Carga manual de consultas | UC-08 | E2E-03 | M5 | ⬜ |
| RF-11 | Pipeline con motivo de pérdida y visitas | UC-07 | E2E-03 | M5 | ⬜ |
| RF-12 | Métricas generales y segmentadas por plan | UC-09 | E2E-07, E2E-10, MET-01..07 | M6 | ⬜ |
| RF-13 | Links con UTM | UC-10 | E2E-07 (clasificación), unit del generador | M6 | ⬜ |
| RF-14 | Usuarios: invitar y desactivar | UC-11 | E2E-04, SEC-05 | M1 | 🟧 (API ✅: `user.int`, `routes.iso`; E2E-04 espera M1-08) |
| RF-15 | Suscripción en ARS y ciclo por falta de pago | UC-12 | E2E-06, SEC-03, FUN-10 | M8 | ⬜ |
| RF-16 | Alta de inmobiliaria y editor del sitio con versiones | UC-13, UC-14 | E2E-05, E2E-12 | M9 | ⬜ |
| RF-17 | Revisión de ubicaciones, errores y envíos fallidos | UC-15 | E2E-08, unit de `ErrorLog` | M2, M9 | ⬜ |
| RF-18 | Planes y precios en el sitio comercial | — | E2E-11 | M10 | ⬜ |
| RF-19 | Secciones configurables dentro del plan | UC-14 | E2E-05 | M4, M9 | ⬜ |
| RF-20 | Exportación de datos tras la baja | — | Integración de exportación | M8 | ⬜ |
| RF-21 | Plantilla de privacidad y consentimiento de cookies | — | E2E-Q (banner solo con GA4/Pixel/GTM activo) | M4 | ⬜ |

## 2. Reglas de negocio críticas

| RN | Regla | Prueba | Estado |
|---|---|---|---|
| RN-03 | Sin dominio propio no hay producción | E2E-12 | ⬜ |
| RN-05 | Una publicación cerrada no se reabre | E2E-02, unit de L02 | ⬜ |
| RN-06 | Precio obligatorio aunque esté oculto | E2E-02b | ⬜ |
| RN-07 | Un usuario pertenece a un solo tenant | SEC-01, E2E-04 | 🟧 (email único aun entre tenants: `db-schema.int`; SEC-01 generado ✅ sobre `/users`; E2E-04 pendiente) |
| RN-10 | Días cortados en la zona horaria del tenant | MET-05, E2E-07 | ⬜ |
| RN-11 | 180 días de conservación y anonimización | Integración con reloj | ⬜ |

## 3. Ramas de los diagramas

| Diagrama | Rama | Prueba | Estado |
|---|---|---|---|
| L01 | Pública: tenant activo / suspendido (503) | Integración (`middlewares.int` "blocked y past_due", `chain.test` validateTenant), E2E-06 | 🟧 integración ✅; E2E-06 pendiente (M8) |
| L01 | 401 sin token · refresh válido · refresh inválido | Integración (`middlewares.int` authenticate: sin token, vencido, desactivado, tenant ajeno ✅), E2E-04 | 🟧 integración ✅ (`auth-session.int`: rotación, reutilización, inválido); E2E-04 pendiente |
| L01 | 403 rol · 403 `SUBSCRIPTION_BLOCKED` · 403 feature | Integración (`middlewares.int`, `chain.test`; además 403 de rol, de audiencia y de rol no permitido generados por ruta en `routes.iso`), E2E-04, E2E-06, E2E-10 | 🟧 integración ✅; E2E pendientes |
| L01 | 422 validación · 404 otro tenant · 409 conflicto · 500 sin detalles | Integración, SEC-01 (generado), `errorHandler.test`, `sec08.int` | 🟧 422 ✅ · 404 ✅ · 500 ✅ · 409 ✅ (`user.int`, `auth-credentials.int`); E2E pendiente |
| L02 | draft→published · published↔paused · →closed (sold/rented) · eliminar borrador · cerrada no reabre | E2E-02, unit | ⬜ |
| L03 | Bot (200 simulado) · contacto nuevo · contacto existente · falla el proveedor · API caída | E2E-01, 01b–01e | ⬜ |
| L04 | Todas las transiciones · motivo obligatorio · reabrir · anonimizar a 24 meses | E2E-03, integración con reloj | ⬜ |
| L05 | Preview/no producción descartado · bot · spam · exceso · duplicado · válido | E2E-07, MET-01, MET-02 | ⬜ |
| L06 | Resumen OK → borra crudo vencido · falla → no borra | MET-06, MET-07 | ⬜ |
| L07 | Borrador · vista previa · publicar · revalidación con reintento · rollback | E2E-05 | ⬜ |
| L08 | Sitio responde · falla y reintenta · alerta tras N fallos | Integración del worker (`outbox.int`, `outbox-global.int`, `outbox-fairness.int`, `jobs.iso`), E2E-02 | 🟧 reintento con backoff, `failed` al agotar intentos, reserva vencida, `SKIP LOCKED` ✅ (con handlers de prueba); revalidación real y alerta al superadmin pendientes (M3/M9); E2E-02 pendiente |
| L09 | Con / sin llamada · pago rechazado · datos incompletos · paso fallido y re-ejecución · cliente no aprueba · smoke test fallido · `active` | E2E-12, FUN-12 | ⬜ |
| L10 | CI falla · qué cambió (api / smartprop / site) · pilotos OK / falla → rollback · release | E2E-13 | ⬜ |
| L11 | Todas las transiciones con reloj, incluida la recontratación antes de los 180 días y el purgado | E2E-06, integración con reloj | ⬜ |
| L12 | Rate limit · credenciales inválidas · 2FA · usuario inactivo · tenant bloqueado / suspendido · OK | E2E-04, `ratelimit.int` | 🟧 API ✅ (`auth-login.int`: rate limit, credenciales inválidas, 2FA, usuario inactivo, tenant bloqueado, OK); E2E-04 espera M1-08 |
| L13 | Encontrada · nueva en revisión · aprobar · corregir · fusionar | E2E-08 | ⬜ |

## 4. Seguridad (bloqueantes y recomendados)

Las 🔴 condicionan el lanzamiento; las de aislamiento (SEC-01, 02, 09, 10, 11, 12, 13, 14, 15) además bloquean el despliegue: `pnpm --filter @smartprop/api run test:isolation`. "Mecanismo ✅" = el motor y las comprobaciones existen, se probaron contra rutas sanas y rutas rotas a propósito, y corren solas sobre toda ruta o job que se registre; "real pendiente" = todavía no hay rutas o jobs de negocio que ejercitar.

| ID | Prueba | Estado |
|---|---|---|
| SEC-01 | `routes.iso` (generado desde `listRoutes()`: por ruta, 404 con el mismo cuerpo que un ID inexistente, sin datos de B, B intacto, tenantId inyectado por header/query/body, token con `tid` ajeno, rol no permitido) sobre las rutas REALES `GET/POST /users`, `PUT /users/:id`, `POST /users/:id/deactivate` (casos `panel`) y `POST /tenant/transfer-ownership` (caso `custom`: el `userId` del body es un recurso; dos transferencias simultáneas dejan un solo titular y B intacto) · `engine.iso` (motor sano + 6 rutas rotas a propósito) · `auth.iso` · `user.int` · `middlewares.int` | ✅ (admin: sin rutas reales aún; el motor `kind: "admin"` está listo) |
| SEC-02 | `engine.iso` (por ruta `public`: sin firma, firma de A declarando B, firma de B declarando A, clave inventada, firma vencida, recurso de B con firma de A) · `validateSiteSignature.test` · `middlewares.int` | 🟧 motor ✅ y verificado con rutas públicas canario; la API aún no tiene rutas `public` reales (M4/M5): cuando se registren, `routes.iso` las exige y las recorre sola |
| SEC-03 | Webhook de Mercado Pago con firma inválida / pago rechazado | ⬜ (M8) |
| SEC-04 | `chain.test`, `middlewares.int`, `user.int` (agente: 403 al invitar y desactivar); `routes.iso` prueba que todo rol no permitido de cada ruta real recibe 403 (p. ej. `agent` en `/users`, `admin` en `transfer-ownership`) | ✅ para invitar y desactivar; eliminar publicación espera M3 |
| SEC-05 | `auth-session.int` (refresh y login de un desactivado, access token vivo tras revocar, sid ajeno), `user.int` (desactivar revoca sesiones), `auth.iso` | ✅ |
| SEC-06 | XSS en posts | ⬜ (M7) |
| SEC-07 | `auth-login.int` (10 intentos y el 11 da 429 aunque la clave sea correcta; sin consultar al usuario; mensaje idéntico), `auth-ratelimit.int` (X-Forwarded-For), `ratelimit.int` | ✅ |
| SEC-08 | `sec08.int`, `errorlog.int`, `errorHandler.test`, scrubber/fingerprint (unit) | ✅ para ErrorLog, logs y respuestas; AuditLog/outbox sin datos propios todavía |
| SEC-09 | `jobs.iso` (generado: cada tipo de `OUTBOX_JOB_TYPES` y cada handler/cron que `src/` registre; se corre para A con B presente y se compara B antes/después, incluida su cola; simetría; falla; idempotencia) · `outbox.iso` | 🟧 mecanismo ✅ con handlers de referencia; no existe ningún handler ni cron real (los registra M3/M5/M9), ver Dudas de M1-09 |
| SEC-10 | `catalog.iso` (por tabla de `MODEL_REGISTRY`: 0 filas sin `app.tenant_id`) · `rls.iso` | ✅ |
| SEC-11 | `catalog.iso` (superadmin sin filas de tenant fuera de las tablas de D20; ninguna política de superadmin/system en tablas de datos personales) · `rls.iso` (receta de políticas) | ✅ (las tablas de datos personales aún no existen: la receta y el catálogo las vigilan cuando se creen) |
| SEC-12 | `catalog.iso` (system solo ve `Tenant` y las filas nulas de `OutboxJob`; cada tenant solo ve lo suyo) · `jobs.iso` · `outbox.iso` · `system-policies.iso` · `context.iso` | ✅ |
| SEC-13 | `catalog.iso` (exactamente las cinco `SECURITY DEFINER`, ninguna ejecutable por PUBLIC) · `lookups.iso` (clave inexistente, `%`, vacía) | ✅ |
| SEC-14 | `routes.iso` (casos `custom` sobre login, refresh, logout, aceptar invitación, olvidé y restablecer contraseña: email inexistente = contraseña incorrecta, tokens de A no tocan a B y la sesión de B sigue viva, refresh reutilizado dentro de la ventana de gracia (401 sin `Set-Cookie`, familia viva) y fuera de ella (401, familia revocada, cookies borradas), desafío 2FA de un solo uso con reintento por `Set-Cookie` y desafíos de usuarios de tenant que no abren sesión, `tenantId`/`role` del body ignorados) · `auth-credentials.int` · `auth-login.int` · `auth-session.int` · `auth.iso` · `lookups.iso` | ✅ |
| SEC-15 | `routes.iso` (caso `custom` de `login/2fa`: tras un login real con 2FA el superadmin solo ve su fila de `User` y sus `RefreshToken` sin tenant, con o sin `auditTenantId`, y no escribe en tenants; su token da 403 en el panel) · `auth.iso` · `rls.iso` · `catalog.iso` | ✅ (a nivel endpoint de admin: sin rutas aún) |

## 5. Otras pruebas de M1 (trazadas a su requisito)

| ID | Qué prueba | Archivos | Estado |
|---|---|---|---|
| FUN-02 | Con el proveedor caído el job queda pendiente y se envía **una sola vez** al volver; si cae tras el efecto, el reintento no duplica | `outbox.int` (idempotencia), `jobs.iso` | 🟧 mecanismo del outbox ✅ con proveedor falso; el flujo del lead y el handler de email real esperan M5 |
| T7 | Fuerza bruta: rate limit por IP y por email, antes de la búsqueda | `auth-login.int`, `auth-ratelimit.int`, `ratelimit.int` | ✅ |
| T8 | Recuperación de contraseña: token de un uso, hasheado, 30 min, no revela el email, aviso por email | `auth-credentials.int` (forgot idéntico exista o no la cuenta, tiempo parejo, 30 min, un uso, cierra sesiones, aviso por outbox), `routes.iso` (olvidé y restablecer) | ✅ |
| T-orm | Guard del ORM falla cerrado, contexto por request y por job, `SET LOCAL` no se filtra a la conexión siguiente | `context.iso` | ✅ |
| T-roles | Roles `app`/`migrator`/`readonly`, privilegios, `AuditLog` solo INSERT/SELECT, bootstrap SCRAM | `rls.iso`, `bootstrap-roles.int` | ✅ |
| T-esquema | Migraciones, CHECK, UNIQUE, FK, índices compuestos por `tenantId` | `db-schema.int`, `migration-009.int` | ✅ |
| T-reloj | `Clock` inyectado, reintentos y plazos sin esperas fijas | `outbox.int`, `outbox-fairness.int`, `outbox-global.int`, `worker.unit.test`, `clock.test` | ✅ |
| T-cron | Advisory lock: una sola instancia ejecuta el cron; se libera si la sesión muere o la tarea falla | `outbox.int`, `advisory-lock.int`, `worker.unit.test` | ✅ |
| T-compuerta | Las suites con Postgres real **fallan** (no se saltan) sin Docker, con 0 pruebas o con pruebas saltadas | `require-docker.ts` (globalSetup) y `strict-reporter.ts` en `vitest.isolation.config.ts` y `vitest.integration.config.ts` | ✅ (verificado apagando Docker y con un `it.skip`) |

## 6. Cómo se mantiene la compuerta de aislamiento

- **Rutas:** `routes.iso.test.ts` arma la app real, enumera `listRoutes()` y genera una prueba por ruta. Toda ruta registrada necesita una entrada en `apps/api/test/isolation/cases/route-cases.ts` (caso) o en `route-exemptions.ts` (exención con motivo, revisada por un humano; una ruta con `resource`/`lists` no puede eximirse). Sin entrada, la suite falla con un mensaje que dice qué agregar. Las rutas de `auth` y `POST /tenant/transfer-ownership` se cubren con casos `custom` (`cases/auth-cases.ts`).
- **Jobs:** `jobs.iso.test.ts` exige un caso en `cases/job-cases.ts` por cada tipo de `OUTBOX_JOB_TYPES` (el `Record` exhaustivo rompe la compilación) y por cada `registry.register("tipo", …)` o `cronTask("nombre", …)` que encuentre en `src/`. Un registro sin literal también falla.
- **Catálogo:** `catalog.iso.test.ts` falla si una tabla con `tenantId` no está en `MODEL_REGISTRY` (o al revés), si le falta RLS, `FORCE` o `tenant_isolation`, si una política de superadmin/system aparece fuera de D20, o si hay una función `SECURITY DEFINER` más.
- **El motor se prueba a sí mismo:** `engine.iso.test.ts` ejecuta rutas canario sanas y seis rutas deliberadamente rotas (403 en vez de 404, fuga, 404 distinguible, escritura en B, admin que devuelve emails, pública que ignora el tenant) y exige que cada una sea detectada.
- **Sin Docker no hay verde:** ver T-compuerta. En CI, `REQUIRE_TESTS=1` hace fallar la compuerta si ningún workspace define el script (`.github/**` es de platform).
