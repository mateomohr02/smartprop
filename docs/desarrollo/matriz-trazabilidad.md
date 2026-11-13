# SmartProp — Matriz de trazabilidad

> Requisito → caso de uso → prueba. La mantienen el orquestador y el qa-engineer. Un hito no se cierra con huecos en su alcance.
> Estado: ⬜ sin prueba · 🟨 prueba escrita, no verde · 🟧 parcial (parte verde, parte pendiente: el detalle dice cuál) · ✅ verde. Al iniciar el desarrollo todo está en ⬜.
> Última actualización: M2-06 (2026-11-12, rama `feat/m2-06-qa-close`: E2E-08 por API y ramas de L13, §3.2 y §5.1). Antes: M1-QA (2026-11-12), sobre `main` `a8a1aa5` + el E2E-04 real contra Postgres real (rama `feat/m1-qa-close`). Solo se marca ✅ lo que corrió verde en esa fecha (salida literal en el reporte de M1-QA). 🟥 = la prueba está escrita según el diseño y **falla por un bug de la app**: se deja como fallo esperado (`test.fail`, no se relaja) y está reportada; ver §3.1 y §5.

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
| RF-08 | Ubicación nueva en revisión | UC-05, UC-15 | E2E-08, FUN-08 | M2 | 🟧 (alta, uso inmediato, aviso, aprobar, corregir, fusionar con alias y aislamiento ✅ por API; falta «la publicación queda en el barrio correcto» y las pantallas P3/B3: M3/M9, ver §3.2) |
| RF-09 | Lead con deduplicación, asignación y emails | UC-02 | E2E-01, 01b, FUN-01..04 | M5 | ⬜ |
| RF-10 | Carga manual de consultas | UC-08 | E2E-03 | M5 | ⬜ |
| RF-11 | Pipeline con motivo de pérdida y visitas | UC-07 | E2E-03 | M5 | ⬜ |
| RF-12 | Métricas generales y segmentadas por plan | UC-09 | E2E-07, E2E-10, MET-01..07 | M6 | ⬜ |
| RF-13 | Links con UTM | UC-10 | E2E-07 (clasificación), unit del generador | M6 | ⬜ |
| RF-14 | Usuarios: invitar y desactivar | UC-11 | E2E-04, SEC-05 | M1 | 🟧 (API ✅: `user.int`, `routes.iso`; E2E-04 ✅: invitar → aceptar con enlace de un uso → login con el rol invitado, desactivar con sesión viva (`recovery-invitation`, `api-l01`); falta la pantalla "Usuarios" del panel (no existe aún): la prueba es por API) |
| RF-15 | Suscripción en ARS y ciclo por falta de pago | UC-12 | E2E-06, SEC-03, FUN-10 | M8 | ⬜ |
| RF-16 | Alta de inmobiliaria y editor del sitio con versiones | UC-13, UC-14 | E2E-05, E2E-12 | M9 | ⬜ |
| RF-17 | Revisión de ubicaciones, errores y envíos fallidos | UC-15 | E2E-08, unit de `ErrorLog` | M2, M9 | 🟧 (revisión de ubicaciones por API ✅ en M2; `ErrorLog` ✅ unit; pantalla del backoffice y envíos fallidos: M9) |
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
| RN-07 | Un usuario pertenece a un solo tenant | SEC-01, E2E-04 | ✅ (email único aun entre tenants: `db-schema.int`; SEC-01 generado ✅ sobre `/users`; E2E-04 ✅: invitar a un email que ya existe en B → 409 al aceptar y la cuenta de B no cambia, `recovery-invitation`) |
| RN-10 | Días cortados en la zona horaria del tenant | MET-05, E2E-07 | ⬜ |
| RN-11 | 180 días de conservación y anonimización | Integración con reloj | ⬜ |

## 3. Ramas de los diagramas

| Diagrama | Rama | Prueba | Estado |
|---|---|---|---|
| L01 | Pública: tenant activo / suspendido (503) | Integración (`middlewares.int` "blocked y past_due", `chain.test` validateTenant), E2E-06 | 🟧 integración ✅; E2E-06 pendiente (M8) |
| L01 | 401 sin token · refresh válido · refresh inválido | Integración (`middlewares.int`, `auth-session.int`), E2E-04 (`login`, `api-l01`) | ✅ integración y E2E |
| L01 | 403 rol · 403 `SUBSCRIPTION_BLOCKED` · 403 feature | Integración (`middlewares.int`, `chain.test`, `routes.iso`), E2E-04 (`api-l01`, `superadmin`), E2E-06, E2E-10 | 🟧 403 rol, audiencia y `SUBSCRIPTION_BLOCKED` ✅ en E2E-04; 403 feature solo integración (no hay ruta con `requireFeature`; E2E-10 espera M6/M7) |
| L01 | 422 validación · 404 otro tenant · 409 conflicto · 500 sin detalles | Integración, SEC-01 (generado), `errorHandler.test`, `sec08.int`, E2E-04 (`api-l01`) | 🟧 422 ✅ · 404 ✅ · 409 ✅ (integración y E2E-04) · 500 ✅ solo integración (no se puede provocar por la interfaz sin una ruta de prueba) |
| L02 | draft→published · published↔paused · →closed (sold/rented) · eliminar borrador · cerrada no reabre | E2E-02, unit | ⬜ |
| L03 | Bot (200 simulado) · contacto nuevo · contacto existente · falla el proveedor · API caída | E2E-01, 01b–01e | ⬜ |
| L04 | Todas las transiciones · motivo obligatorio · reabrir · anonimizar a 24 meses | E2E-03, integración con reloj | ⬜ |
| L05 | Preview/no producción descartado · bot · spam · exceso · duplicado · válido | E2E-07, MET-01, MET-02 | ⬜ |
| L06 | Resumen OK → borra crudo vencido · falla → no borra | MET-06, MET-07 | ⬜ |
| L07 | Borrador · vista previa · publicar · revalidación con reintento · rollback | E2E-05 | ⬜ |
| L08 | Sitio responde · falla y reintenta · alerta tras N fallos | Integración del worker (`outbox.int`, `outbox-global.int`, `outbox-fairness.int`, `jobs.iso`), E2E-02 | 🟧 reintento con backoff, `failed` al agotar intentos, reserva vencida, `SKIP LOCKED` ✅ (con handlers de prueba); **M3-05**: handler real de `revalidate` (`revalidation.int`: tags `tenant:<id>:*`, secreto del tenant, sin dominio, sin secreto, backoff, `failed` + `admin_alert` al agotar, consolidación, idempotencia; `jobs.iso` con el handler real) ✅ contra el sitio FALSO; el sitio real (`/api/revalidate`) llega en M4; E2E-02 pendiente (M3-07) |
| L09 | Con / sin llamada · pago rechazado · datos incompletos · paso fallido y re-ejecución · cliente no aprueba · smoke test fallido · `active` | E2E-12, FUN-12 | ⬜ |
| L10 | CI falla · qué cambió (api / smartprop / site) · pilotos OK / falla → rollback · release | E2E-13 | ⬜ |
| L11 | Todas las transiciones con reloj, incluida la recontratación antes de los 180 días y el purgado | E2E-06, integración con reloj | ⬜ |
| L12 | Rate limit · credenciales inválidas · 2FA · usuario inactivo · tenant bloqueado / suspendido · OK | E2E-04, `ratelimit.int` | 🟧 todas las ramas ✅ en E2E (ver §3.1, una fila por rama; H2 y B1-UI cerradas); divergencia G1 (401 genérico vs 403 del diagrama) en Dudas |
| L13 | Encontrada · nueva en revisión · aprobar · corregir · fusionar | E2E-08 (`e2e-08-catalogo-l13`), `catalog.int`, `catalog-admin.int`, `catalog-admin.iso` | 🟧 todas las ramas ✅ por API (ver §3.2, una fila por rama); falta la reasignación de publicaciones bajo RLS (M3) |

### 3.1 Ramas de L01 y L12: una prueba por rama (M1-QA)

Cada fila es una flecha con condición, un nodo de decisión o un desenlace de los diagramas. "E2E" = `tests/e2e/specs/e2e-04-*.spec.ts` contra Postgres real (rol `app`, RLS activo), con A y B sembrados y B comprobado. ✅ = corrió verde el 2026-11-12; 🟥 = escrita según el diseño y falla por un bug (`test.fail`); ⬜ = sin prueba, con el motivo.

**L01 · Recorrido de una request**

| Rama | Prueba que la recorre | Estado |
|---|---|---|
| B → Pública del sitio → P2 tenant activo → V | `middlewares.int` ("firma válida", "blocked y past_due: el sitio sigue online"), `chain.test` | ✅ integración · ⬜ E2E: la API no tiene aún ninguna ruta pública (M4/M5) |
| P2 tenant `suspended`/`canceled` → 503 | `middlewares.int` ("tenant site_suspended/canceled: 503 con Retry-After"), `chain.test`, `validateSiteSignature.test` | ✅ integración · ⬜ E2E-06 (M8) |
| A1 authenticate → A2 token válido → A3 | E2E `login` (panel con token vigente), `api-l01` (200 en `/users`) | ✅ |
| A2 sin token / vencido / manipulado → R1 refresh inválido → 401 | E2E `api-l01` "401 sin token" (sin cabecera, inventado, firma alterada, sin firma, esquema Basic); E2E `login` "token vencido con refresh inválido" (cookies borradas, vuelta al login) | ✅ |
| R1 refresh válido → A1b renueva → A3 | E2E `login` "token vencido con refresh válido" (rota el refresh, misma familia, el anterior queda revocado); `auth-session.int` (rotación, reutilización, carrera) | ✅ |
| A4 rol no permitido → 403 | E2E `api-l01` "403 de rol" (agente: 5 rutas; admin: transferir) | ✅ |
| A4 audiencia equivocada → 403 | E2E `superadmin` "rol equivocado" (token del backoffice en `/users`) | ✅ |
| A6 `blocked` → 403 `SUBSCRIPTION_BLOCKED` | E2E `api-l01` (`blocked`, `siteSuspended`, `canceled`) | ✅ |
| A6 `active` / `past_due` → A7 | E2E `api-l01` (`pastDue` → 200), `login` (aviso de pago) | ✅ |
| El superadmin no pasa por `validateSubscription` | `middlewares.int` ("past_due sigue operando; el superadmin no pasa por la suscripción") | ✅ integración · ⬜ E2E: no hay ruta de admin |
| A8 plan sin la feature → 403 | `middlewares.int` ("feature sin plan conectado: falla cerrado con 403 FEATURE_NOT_AVAILABLE") | ✅ integración · ⬜ E2E-10: no hay ruta con `requireFeature` ni modelo de plan (M6/M7/M8) |
| A8 plan con la feature → V | — | ⬜ misma razón |
| V2 datos inválidos → 422 con detalle por campo | E2E `api-l01` (campos `email`, `name`, `role`; sin cuerpo; nada se crea) | ✅ |
| V2 datos válidos → S, `tenantId` siempre de la sesión | E2E `api-l01` (un `tenantId` de B en el body no mueve la invitación), `routes.iso` | ✅ |
| S2 OK 200 / 201 | E2E `api-l01` (login 200 conforme a `LoginResponseSchema`, listado conforme a `UserDtoSchema`), `recovery-invitation` (201 al invitar) | ✅ |
| S2 no existe o es de otro tenant → 404 | E2E `api-l01` (404 de B idéntico al de un ID inexistente, sin datos de B, B no cambia, y a la inversa) | ✅ |
| S2 conflicto → 409 | E2E `api-l01` (email repetido, desactivar al titular, desactivarse, editar al titular), `recovery-invitation` (409 al aceptar) | ✅ |
| S2 error inesperado → 500 + log sin detalles | `errorHandler.test`, `sec08.int`, `errorlog.int` | ✅ integración · ⬜ E2E: no hay manera de provocarlo sin una ruta de prueba |

**L12 · Login y redirección por rol**

| Rama | Prueba que la recorre | Estado |
|---|---|---|
| B bloqueado → 429 "Demasiados intentos" | E2E `login` "bloqueo temporal" (llega el 429, mensaje de espera, botón deshabilitado; la contraseña correcta por la API da 429 con `Retry-After`; B y las demás cuentas de A entran) | ✅ |
| B OK → C | E2E `login` (todas las que entran) | ✅ |
| C credenciales inválidas → 401 genérico | E2E `login` "credenciales inválidas" (email inexistente = contraseña errónea, sin cookies, sin sesión en la base, IP firmada en el contador), `api-l01` (estado, cuerpo y cookies idénticos) | ✅ |
| D superadmin → E 2FA obligatorio | E2E `superadmin` "contraseña → pantalla 2FA (todavía sin sesión)" (solo `sp_2fa`; `/admin` no abre) | ✅ |
| E1 código inválido → C1 (401 genérico, desafío nuevo para reintentar) | E2E `superadmin` "código incorrecto" (mensaje genérico, desafío nuevo, luego entra) y "un código ya usado no sirve de nuevo" | ✅ |
| E1 sin desafío / vencido | E2E `superadmin` "sin desafío pendiente" (vuelve al primer paso con aviso) | ✅ |
| 2FA: intentos agotados → 429 | E2E `superadmin` "rate limit del 2FA (API)" (429, `Retry-After`, ni el código correcto entra, sin sesión) | ✅ |
| 2FA: 429 en la interfaz (B1-UI, prototipo P0 "Bloqueo temporal") | E2E `superadmin` "rate limit del 2FA (UI)" (se queda en `/ingresar/2fa` con "Demasiados intentos…", la espera, botón deshabilitado, sin "venció", y se conserva al recargar); unitarias `two-factor.action`, `two-factor-form`, `cookies` | ✅ (BUG-QA-2 cerrado con la marca `sp_2fa_lock`, sin cambios en la API) |
| 2FA: 10 fallos en 24 h bloquean 1 h | `auth-hardening-2fa.int` | ✅ integración · ⬜ E2E: exige mover el reloj (endpoint de reloj de M1-06 pendiente) |
| E1 válido → F cookie httpOnly + redirect `/admin` | E2E `superadmin` "contraseña → … → /admin" (cookies httpOnly/Secure/Lax, storage vacío, sesión sin tenant con `mfaVerifiedAt`, auditoría) | ✅ |
| Contraseña incorrecta de la cuenta de superadmin | E2E `superadmin` (mismo 401 genérico, sin desafío, auditoría `auth.superadmin_login_failed`) | ✅ |
| D owner / admin / agent → G | E2E `login` (una prueba por rol) | ✅ |
| G usuario inactivo → G1 | E2E `login` "usuario desactivado" y `api-l01` (SEC-05): sin acceso con contraseña correcta, mismo mensaje genérico, ninguna sesión | ✅ comportamiento · ⚠ divergencia con el diagrama: G1 dice "403 Cuenta desactivada" y la app responde 401 genérico (ver Dudas del reporte) |
| H `blocked` → H1 pantalla de pago | E2E `login` "tenant blocked" (el login entra, el panel muestra solo la pantalla de pago, el resto del menú deshabilitado) | ✅ contenido · ⚠ el diagrama dice "Redirect": la app muestra la pantalla en `/panel` sin cambiar de URL |
| H `site_suspended` / `canceled` → H2 pantalla de pago / reactivación | E2E `login` "tenant siteSuspended" y "tenant canceled" (solo la pantalla de pago y "Suscripción" activa); unitarias `app-shell` y `sesion/bloqueada` (un 403 `SUBSCRIPTION_BLOCKED` lleva a esa pantalla aunque `sp_profile` esté desactualizado) | ✅ (BUG-QA-1 cerrado) |
| H `active` / `past_due` → I cookie + `/panel` | E2E `login` (A, B y `pastDue` con su aviso) | ✅ |
| H `purged` → sin sesión | `auth-login.int` ("tenant en purged: no hay sesión") | ✅ integración · ⬜ E2E (el diagrama no dibuja esta rama) |
| Guard de rutas por rol ("redirección por rol") | E2E `login` "rol equivocado en la URL" (sin sesión, agente → `/admin` → `/panel`; `next` interno, externo y de otra área), `superadmin` "superadmin → /panel redirige a /admin" | ✅ |
| Cierre de sesión | E2E `login` "cierre de sesión" (cookies borradas, familia revocada, access y refresh mueren) y `superadmin` (logout + nuevo login) | ✅ |

### 3.2 Ramas de L13: una prueba por rama (M2-06)

"E2E" = `tests/e2e/specs/e2e-08-catalogo-l13.spec.ts` contra Postgres real (API con el rol `app`, RLS activo, geo de Argentina sembrado con `seedGeo`), tenants A, B y C y un superadmin con 2FA real por prueba. Es por **API**: las pantallas P3 (formulario de propiedad) y B3 (revisión del backoffice) no existen todavía. Corre en un proyecto de Playwright propio (`catalogo`, después del resto) porque B escribe y varias pruebas de E2E-04 comparan la huella de B. ✅ = corrió verde el 2026-11-12.

| Rama de L13 | Prueba que la recorre | Estado |
|---|---|---|
| A → B búsqueda `unaccent` + `pg_trgm` (tildes, mayúsculas, tipeos, camino de cada resultado; el catálogo global es igual para B) | E2E «buscar existente»; `catalog.int` y `catalog.test` (unit de `buildLocationSearchSql`) | ✅ |
| C «Sí» → D selecciona la existente (alta de un nombre existente: 200 con el mismo id, aprobado o propio, sin crear ni avisar) | E2E «crear nueva…idempotente» (otras mayúsculas) y «aprobar» (C propone un aprobado: 200, `isOwn: false`, un solo aviso); `catalog.int` | ✅ |
| C «No» → E crear nueva en su localidad padre (201; localidad inexistente 422; nombre inválido 422; sin token 401; el `tenantId` del body se ignora) | E2E «crear nueva…»; `catalog.int` | ✅ |
| E → F `pending_review` usable de inmediato por el tenant (lo ven su creador y otro usuario de su inmobiliaria) | E2E «crear nueva…» | ✅ |
| F: invisible para los demás tenants (FUN-08, SEC-01): B y C no lo ven ni en la búsqueda ni en `similar`; B propone el mismo nombre (201, su propio pendiente, sin pista de A) | E2E «el pendiente de A es invisible…»; `catalog.int`, `catalog-locations.iso`, `catalog-admin.iso` | ✅ |
| F → G `OutboxJob admin_alert` por alta (solo IDs; repetir el alta no duplica el aviso) | E2E «el aviso al superadmin…» (verificado en la base); `catalog.int`, `admin-alert.int` | ✅ el trabajo existe · ⬜ el envío real (§5.1: handler de email, M5/D21.1) |
| G → H el superadmin ve el pendiente con el creador **solo como slug** (sin ids, emails ni `createdByTenantId`) | E2E «el aviso al superadmin…»; `catalog-admin.int` (bandeja) | ✅ |
| H «Correcta» → I aprobar (aprobado y `createdByTenantId = NULL`; otro tenant lo ve sin pista del creador; el creador lo sigue viendo; aprobar de nuevo 409 `ALREADY_REVIEWED`; auditoría sin tenant) | E2E «aprobar…»; `catalog-admin.int`, `catalog-admin.iso` | ✅ |
| H «Con errores» → J corregir nombre (sigue pendiente; conflicto con un aprobado 409 `MERGE_CONFLICT`; nombre inválido 422; un aprobado ya no se corrige 409; luego se aprueba) | E2E «corregir…»; `catalog-admin.int` | ✅ |
| H «Duplicada» → K fusionar: alias y reasignación de referencias (A, B y C proponen «Centro»: se aprueba uno y se fusionan los otros sin 409; «centro» devuelve UN resultado; la búsqueda por el nombre viejo apunta al destino con `matchedAlias`) | E2E «caso Centro»; `catalog-admin.int` (incluida la reasignación en tablas globales de prueba y su rollback atómico) | ✅ alias y búsqueda · 🟧 reasignación de **publicaciones**: no hay `Property`/`Listing` hasta M3 (el registro de producción está vacío) |
| K: destino pendiente, de otra localidad, alias o inexistente; origen inexistente; consigo mismo; reintento | E2E «fusionar…»; `catalog-admin.int` | ✅ |
| K: carrera `approve(P1)` ‖ `merge(P2 → T)` con el mismo nombre (exactamente un 200 y un 409 `MERGE_CONFLICT`; un solo destino aprobado) | `catalog-admin.int` «carrera approve…» (6 repeticiones alternando el orden); la mutación (d) la detecta 3 de 3 | ✅ |
| Roles: owner/admin/agent de A, B y C → 403 en `admin/catalog/*`; sin token o inventado → 401; el token del superadmin no sirve en el panel; nada cambia | E2E «SEC-04…»; `catalog-admin.int`, `catalog-admin.iso` | ✅ |
| Fallo y reintento del aviso (L08) | `outbox.int`, `revalidation.int` (handler real de `revalidate`; el aviso `revalidation.failed` lo procesa el handler provisional de `admin_alert`) | ✅ revalidación · 🟧 email del aviso (M5) |
| E2E-08 completo: «…la publicación queda en el barrio correcto» | `revalidation.int` (fusión real por HTTP → cron `catalog-reassign` por tenant → `Property.neighborhoodId` en el destino, B intacto, revalidación encolada, idempotencia, carreras fusionar↔editar) · `jobs.iso` (cron `catalog-reassign`) | ✅ por API (M3-05) · 🟧 el E2E de navegador con panel/sitio queda para M3-07 |

## 4. Seguridad (bloqueantes y recomendados)

Las 🔴 condicionan el lanzamiento; las de aislamiento (SEC-01, 02, 09, 10, 11, 12, 13, 14, 15) además bloquean el despliegue: `pnpm --filter @smartprop/api run test:isolation`. "Mecanismo ✅" = el motor y las comprobaciones existen, se probaron contra rutas sanas y rutas rotas a propósito, y corren solas sobre toda ruta o job que se registre; "real pendiente" = todavía no hay rutas o jobs de negocio que ejercitar.

| ID | Prueba | Estado |
|---|---|---|
| SEC-01 | `routes.iso` (generado desde `listRoutes()`: por ruta, 404 con el mismo cuerpo que un ID inexistente, sin datos de B, B intacto, tenantId inyectado por header/query/body, token con `tid` ajeno, rol no permitido) sobre las rutas REALES `GET/POST /users`, `PUT /users/:id`, `POST /users/:id/deactivate` (casos `panel`) y `POST /tenant/transfer-ownership` (caso `custom`: el `userId` del body es un recurso; dos transferencias simultáneas dejan un solo titular y B intacto) · `engine.iso` (motor sano + 6 rutas rotas a propósito) · `auth.iso` · `user.int` · `middlewares.int` | ✅ (rutas de catálogo `GET/POST /catalog/*`: E2E-08 y `catalog.int`, B no ve ni recibe pistas de los pendientes de A y su alta no choca; admin: `admin/catalog/*` ✅ con sesión de superadmin real en `catalog-admin.iso` y E2E-08, 403 a todo rol de tenant) |
| SEC-02 | `engine.iso` (por ruta `public`: sin firma, firma de A declarando B, firma de B declarando A, clave inventada, firma vencida, recurso de B con firma de A) · `validateSiteSignature.test` · `middlewares.int` | 🟧 motor ✅ y verificado con rutas públicas canario; la API aún no tiene rutas `public` reales (M4/M5): cuando se registren, `routes.iso` las exige y las recorre sola |
| SEC-03 | Webhook de Mercado Pago con firma inválida / pago rechazado | ⬜ (M8) |
| SEC-04 | `chain.test`, `middlewares.int`, `user.int` (agente: 403 al invitar y desactivar); `routes.iso` prueba que todo rol no permitido de cada ruta real recibe 403; E2E-04 `api-l01` (agente: 403 al listar, invitar, editar, desactivar y transferir, sin efecto en datos; admin: 403 al transferir) | ✅ para invitar y desactivar; eliminar publicación espera M3 |
| SEC-05 | `auth-session.int` (refresh y login de un desactivado, access token vivo tras revocar, sid ajeno), `user.int` (desactivar revoca sesiones), `auth.iso`; E2E-04 `api-l01` (desactivar con sesión viva: access, refresh y login mueren) y `login` (el cierre de sesión revoca la familia) | ✅ |
| SEC-06 | XSS en posts | ⬜ (M7) |
| SEC-07 | `auth-login.int` (10 intentos y el 11 da 429 aunque la clave sea correcta; sin consultar al usuario; mensaje idéntico), `auth-ratelimit.int` (X-Forwarded-For), `ratelimit.int`; E2E-04 `login` (bloqueo por la interfaz con botón deshabilitado y la contraseña correcta rechazada por la API; la IP firmada por SmartProp llega a la API) | ✅ (hallazgo BUG-QA-3: ventana fija alineada al reloj, ver reporte) |
| SEC-08 | `sec08.int`, `errorlog.int`, `errorHandler.test`, scrubber/fingerprint (unit) | ✅ para ErrorLog, logs y respuestas; AuditLog/outbox sin datos propios todavía |
| SEC-09 | `jobs.iso` (generado: cada tipo de `OUTBOX_JOB_TYPES` y cada handler/cron que `src/` registre; se corre para A con B presente y se compara B antes/después, incluida su cola; simetría; falla; idempotencia) · `outbox.iso` | 🟧 mecanismo ✅ con handlers de referencia; no existe ningún handler ni cron real (los registra M3/M5/M9), ver Dudas de M1-09 |
| SEC-10 | `catalog.iso` (por tabla de `MODEL_REGISTRY`: 0 filas sin `app.tenant_id`) · `rls.iso` | ✅ |
| SEC-11 | `catalog.iso` (superadmin sin filas de tenant fuera de las tablas de D20; ninguna política de superadmin/system en tablas de datos personales) · `rls.iso` (receta de políticas) | ✅ (las tablas de datos personales aún no existen: la receta y el catálogo las vigilan cuando se creen) |
| SEC-12 | `catalog.iso` (system solo ve `Tenant` y las filas nulas de `OutboxJob`; cada tenant solo ve lo suyo) · `jobs.iso` · `outbox.iso` · `system-policies.iso` · `context.iso` | ✅ |
| SEC-13 | `catalog.iso` (exactamente las cinco `SECURITY DEFINER`, ninguna ejecutable por PUBLIC) · `lookups.iso` (clave inexistente, `%`, vacía) | ✅ |
| SEC-14 | `routes.iso` (casos `custom` sobre login, refresh, logout, aceptar invitación, olvidé y restablecer contraseña: email inexistente = contraseña incorrecta, tokens de A no tocan a B y la sesión de B sigue viva, refresh reutilizado dentro de la ventana de gracia (401 sin `Set-Cookie`, familia viva) y fuera de ella (401, familia revocada, cookies borradas), desafío 2FA de un solo uso con reintento por `Set-Cookie` y desafíos de usuarios de tenant que no abren sesión, `tenantId`/`role` del body ignorados) · `auth-credentials.int` · `auth-login.int` · `auth-session.int` · `auth.iso` · `lookups.iso` · E2E-04 `api-l01` (credenciales inválidas indistinguibles en estado, cuerpo y cookies) | ✅ |
| SEC-15 | `routes.iso` (caso `custom` de `login/2fa`: tras un login real con 2FA el superadmin solo ve su fila de `User` y sus `RefreshToken` sin tenant, con o sin `auditTenantId`, y no escribe en tenants; su token da 403 en el panel) · `auth.iso` · `rls.iso` · `catalog.iso` · E2E-04 `superadmin` (sesión sin tenant con marca de 2FA, auditoría sin tenant, el token del backoffice da 403 en el panel) | ✅ (a nivel endpoint de admin: sin rutas aún) |

## 5. Otras pruebas de M1 (trazadas a su requisito)

| ID | Qué prueba | Archivos | Estado |
|---|---|---|---|
| FUN-02 | Con el proveedor caído el job queda pendiente y se envía **una sola vez** al volver; si cae tras el efecto, el reintento no duplica | `outbox.int` (idempotencia), `jobs.iso` | 🟧 mecanismo del outbox ✅ con proveedor falso; el flujo del lead y el handler de email real esperan M5 |
| T7 | Fuerza bruta: rate limit por IP y por email, antes de la búsqueda | `auth-login.int`, `auth-ratelimit.int`, `ratelimit.int`, E2E-04 `login` y `superadmin` (bloqueo del login y del 2FA con 429 + `Retry-After`) | ✅ |
| T8 | Recuperación de contraseña: token de un uso, hasheado, 30 min, no revela el email, aviso por email | `auth-credentials.int` (forgot idéntico exista o no la cuenta, tiempo parejo, 30 min, un uso, cierra sesiones, aviso por outbox), `routes.iso` (olvidé y restablecer), E2E-04 `recovery-invitation` (misma respuesta exista o no el email, outbox solo con IDs, token fuera de la URL, un uso, vencido, cierra sesiones, la contraseña vieja deja de servir) | ✅ (el token se emite con un atajo documentado hasta que exista el handler de email, M5) |
| T-orm | Guard del ORM falla cerrado, contexto por request y por job, `SET LOCAL` no se filtra a la conexión siguiente | `context.iso` | ✅ |
| T-roles | Roles `app`/`migrator`/`readonly`, privilegios, `AuditLog` solo INSERT/SELECT, bootstrap SCRAM | `rls.iso`, `bootstrap-roles.int` | ✅ |
| T-esquema | Migraciones, CHECK, UNIQUE, FK, índices compuestos por `tenantId` | `db-schema.int`, `migration-009.int` | ✅ |
| T-reloj | `Clock` inyectado, reintentos y plazos sin esperas fijas | `outbox.int`, `outbox-fairness.int`, `outbox-global.int`, `worker.unit.test`, `clock.test` | ✅ |
| T-cron | Advisory lock: una sola instancia ejecuta el cron; se libera si la sesión muere o la tarea falla | `outbox.int`, `advisory-lock.int`, `worker.unit.test` | ✅ |
| T-compuerta | Las suites con Postgres real **fallan** (no se saltan) sin Docker, con 0 pruebas o con pruebas saltadas | `require-docker.ts` (globalSetup) y `strict-reporter.ts` en `vitest.isolation.config.ts` y `vitest.integration.config.ts` | ✅ (verificado apagando Docker y con un `it.skip`) |
| E2E-04 | Login, ramas de L01 y L12, recuperación e invitación, por la interfaz y la API reales | `e2e-04-login`, `e2e-04-superadmin`, `e2e-04-recovery-invitation`, `e2e-04-api-l01` (`tests/e2e/specs`) | 🟧 todo ✅ (BUG-QA-1 y BUG-QA-2 cerrados) salvo "agente intenta eliminar una publicación → 403" (espera M3: no hay publicaciones) |
| SEG-cab | Cabeceras de seguridad de `/ingresar`, `/recuperar`, `/restablecer`, `/invitacion` (CSP, HSTS, X-Frame-Options, nosniff, Permissions-Policy, `no-store`, `Referrer-Policy`, `noindex`) y de la API; sin tokens en `localStorage`, `sessionStorage` ni `document.cookie`; cookies httpOnly + Secure + Lax | `e2e-04-login`, `e2e-04-superadmin`, `e2e-04-api-l01` | ✅ |
| E2E-env | El entorno E2E usa Postgres real (Testcontainers: roles, migraciones, siembra de A, B y un superadmin con TOTP cifrado con AAD = userId), la API con el rol `app` y secretos aleatorios, y el mismo `SMARTPROP_SERVER_SECRET` en la API y en smartprop; sin Docker la compuerta **falla** con un mensaje claro | `tests/e2e/run-e2e.ts`, `support/provision.ts` | ✅ (verificado con `DOCKER_HOST` inválido: exit 1) |
| Q-prototipo | P0 contra `docs/prototipo/index.html`: título, campos, `autocomplete`, textos de error y de bloqueo | `e2e-04-login` ("pantalla P0 contra el prototipo"), `e2e-04-superadmin` | ✅ (diferencias menores en el reporte) |

## 5.1 Otras pruebas de M2 (trazadas a su requisito)

| ID | Qué prueba | Archivos | Estado |
|---|---|---|---|
| FUN-08 (parte tenant) | Una ubicación nueva se usa de inmediato; es invisible para otros tenants (búsqueda, `similar`, alta del mismo nombre sin choque ni pista) | `catalog.int`, `catalog-locations.iso`, E2E-08 | ✅ |
| FUN-08 (parte backoffice) | Llega a la bandeja con el creador solo como slug; aprobar deja `createdByTenantId = NULL`; fusionar deja alias y la búsqueda por el nombre viejo funciona; las referencias registradas se reasignan en la misma transacción | `catalog-admin.int`, `catalog-admin.iso`, E2E-08 | 🟧 ✅ salvo «las publicaciones pasan a la ubicación correcta» (M3) |
| E2E-08 | Barrio nuevo → uso inmediato → aviso → aprobar / corregir / fusionar («Centro») → búsqueda por el nombre viejo, con A, B y C | `e2e-08-catalogo-l13` (9 pruebas) | 🟧 parcial hasta M3: falta la publicación en el barrio correcto y las pantallas P3/B3 |
| SEC-01 (rutas de catálogo) | Ver la fila SEC-01 de §4: panel y admin | E2E-08, `catalog.int`, `catalog-admin.int`, `*.iso` | ✅ |
| M2-02 · RLS de barrios | `approved_read`, `creator_read_pending`, `creator_insert_pending`, `superadmin_all`; el tenant no hace UPDATE ni DELETE; `system` no ve pendientes; sin contexto solo aprobados | `catalog-locations.iso`, `catalog.iso`, `rls.iso` | ✅ (la mutación (a) lo rompe: ver abajo) |
| M2-02 · migración 013 | 8 tablas con RLS `FORCE`, `catalog_norm`, índices GIN trigram, CHECK, UNIQUE parciales, alias, sin `SECURITY DEFINER` nuevas, `down`/`up` | `catalog-migration.int`, `db-schema.int` | ✅ |
| M2-05 · migración 014 | Un alias puede llamarse como su destino; ambigüedad de nombres rechazada (trigger); `down` restaura el único original | `catalog-migration.int` (014) | ✅ |
| M2-03 · snapshot y seed | Conteos, jerarquía, slugs, homónimos, ñ/tildes e idempotencia del seed; el E2E siembra Argentina completa con `seedGeo` | `seed-geo.int`, `geo-snapshot.test`, E2E-08 (provisión) | ✅ Argentina |

**Huecos explícitos de M2 (ninguno es un `test.fail`):**

| Hueco | Estado | Motivo |
|---|---|---|
| Brasil (Santa Catarina, Rio Grande do Sul, Paraná; IBGE) | ⬜ diferido a un hito posterior por decisión del humano (2026-11-12, D9 ampliada, punto 6) | No bloquea M2: el modelo, el seed y la prueba del snapshot ya lo soportan; se regenera con `build-geo-snapshot.mjs` desde una red con acceso a IBGE |
| «La publicación queda en el barrio correcto» (E2E-08) y la reasignación de referencias bajo RLS | ✅ API (M3-05) · 🟧 E2E de navegador en M3-07 | Cron `catalog-reassign` por tenant (`reassign-neighborhoods.ts`); la fusión no toca tablas de tenant |
| Aviso al superadmin por email | ⬜ M5 (D21.1) | El handler real de `admin_alert` es provisional (solo log); el E2E verifica que el trabajo existe, no el envío. `worker.runOnce()` de las fixtures sigue sin implementar (M1-06) |
| Pantallas P3 (barrio nuevo en el formulario) y B3 (revisión) | ⬜ M3 / M9 | La prueba es por API; el cotejo con el prototipo queda para cuando existan |
| Cuota de pendientes por tenant (50) y límites de la ruta de alta | ✅ solo integración | El E2E eleva los límites de la API de prueba para hacer decenas de altas; los límites reales se prueban en `catalog.int` |

**Mutaciones de la suite (M2-06; sobre código de producción, todas revertidas):**

| # | Mutación | La suite falla |
|---|---|---|
| a | Quitar la condición de creador de `creator_read_pending` (013) | ✅ integración (7 pruebas, `catalog` y `catalog-admin`) y E2E-08 (4). `catalog-migration.int` NO la detecta (no mira políticas): la cubren `catalog-locations.iso`, los `.int` y el E2E |
| b | Quitar `"createdByTenantId" = NULL` de `markApproved` | ✅ integración (4) y E2E-08 (3) |
| c | La bandeja devuelve el `createdByTenantId` en vez del slug | ✅ integración (2) y E2E-08 (3) |
| d | Quitar el candado de localidad de `loadPendingForReview` | ✅ solo la carrera nueva (3 de 3 corridas): ninguna prueba secuencial lo detecta, es su única guardia |
| e | `buildLocationSearchSql` deja de resolver el alias al destino | ✅ unit (1), integración (5) y E2E-08 (2). Mostrar pendientes ajenos no se puede mutar en esa consulta: la visibilidad la decide RLS (mutación a) |

## 6. Cómo se mantiene la compuerta de aislamiento

- **Rutas:** `routes.iso.test.ts` arma la app real, enumera `listRoutes()` y genera una prueba por ruta. Toda ruta registrada necesita una entrada en `apps/api/test/isolation/cases/route-cases.ts` (caso) o en `route-exemptions.ts` (exención con motivo, revisada por un humano; una ruta con `resource`/`lists` no puede eximirse). Sin entrada, la suite falla con un mensaje que dice qué agregar. Las rutas de `auth` y `POST /tenant/transfer-ownership` se cubren con casos `custom` (`cases/auth-cases.ts`).
- **Jobs:** `jobs.iso.test.ts` exige un caso en `cases/job-cases.ts` por cada tipo de `OUTBOX_JOB_TYPES` (el `Record` exhaustivo rompe la compilación) y por cada `registry.register("tipo", …)` o `cronTask("nombre", …)` que encuentre en `src/`. Un registro sin literal también falla.
- **Catálogo:** `catalog.iso.test.ts` falla si una tabla con `tenantId` no está en `MODEL_REGISTRY` (o al revés), si le falta RLS, `FORCE` o `tenant_isolation`, si una política de superadmin/system aparece fuera de D20, o si hay una función `SECURITY DEFINER` más.
- **El motor se prueba a sí mismo:** `engine.iso.test.ts` ejecuta rutas canario sanas y seis rutas deliberadamente rotas (403 en vez de 404, fuga, 404 distinguible, escritura en B, admin que devuelve emails, pública que ignora el tenant) y exige que cada una sea detectada.
- **Sin Docker no hay verde:** ver T-compuerta. En CI, `REQUIRE_TESTS=1` hace fallar la compuerta si ningún workspace define el script (`.github/**` es de platform).
