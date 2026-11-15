# SmartProp — Matriz de trazabilidad

> Requisito → caso de uso → prueba. La mantienen el orquestador y el qa-engineer. Un hito no se cierra con huecos en su alcance.
> Estado: ⬜ sin prueba · 🟨 prueba escrita, no verde · 🟧 parcial (parte verde, parte pendiente: el detalle dice cuál) · ✅ verde. Al iniciar el desarrollo todo está en ⬜.
> Última actualización: M4-05 (2026-11-14, rama `feat/m4-05-qa-close`: E2E-09 con la feature `i18n` activa y apagada, RF-19, RF-21, T15, schema.org, SEC-02 con las rutas `public` reales, aislamiento y privacidad del sitio, axe, Lighthouse, cotejo S1-S4 y mutaciones (§5.3)). Antes: M3-07 (2026-11-13, rama `feat/m3-07-qa-close`: E2E-02/02b, L02 y L08 por rama (§3.3 y §3.4), E2E-08 completo, fotos de punta a punta, FUN-11 (cota), cotejo P2/P3 y mutaciones (§5.2)). Antes: M2-06 (2026-11-12, rama `feat/m2-06-qa-close`: E2E-08 por API y ramas de L13, §3.2 y §5.1). Antes: M1-QA (2026-11-12), sobre `main` `a8a1aa5` + el E2E-04 real contra Postgres real (rama `feat/m1-qa-close`). Solo se marca ✅ lo que corrió verde en esa fecha (salida literal en el reporte de M1-QA). 🟥 = la prueba está escrita según el diseño y **falla por un bug de la app**: se deja como fallo esperado (`test.fail`, no se relaja) y está reportada; ver §3.1 y §5.

## 1. Requisitos funcionales

| RF | Requisito (resumen) | UC | Pruebas | Hito | Estado |
|---|---|---|---|---|---|
| RF-01 | Búsqueda con filtros en la URL | UC-01 | E2E-01, E2E-07 | M4 | 🟧 (el sitio ✅ con la API real y dos tenants: filtros por operación, tipo, precio en unidades enteras, ambientes y dormitorios según el tipo, URL canónica con 301 y `utm` conservado, sin resultados, y el precio oculto fuera de filtros y de orden: `e2e-02-sitio-paginas`, `e2e-02-sitio-privacidad`, humo del sitio; falta el recorrido completo de E2E-01 (consulta → lead → emails: M5), E2E-07 (métricas: M6) y `GET /public/property-types`: el filtro «Tipo» se arma hoy con las primeras 100 publicaciones) |
| RF-02 | Lista y mapa, ubicación aproximada | UC-01 | E2E-01, E2E-Q | M4 | ✅ (lista y mapa Leaflet con carga diferida, círculo de 300 m y nunca el punto real, mismo centro para las unidades de un edificio, sin dirección ni coordenadas en HTML, JSON-LD ni JSON de la API: `e2e-02-sitio-paginas`, `e2e-02-sitio-privacidad`; axe sin errores graves y sin desborde a 375 px y en escritorio: `e2e-02-sitio-axe`. Diferencia con el prototipo: no hay agrupación de marcadores; las teselas del proveedor real: M11) |
| RF-03 | Consulta por formulario, WhatsApp o teléfono | UC-02 | E2E-01, 01b–01e | M5 | ⬜ |
| RF-04 | 404 pausada / 410 cerrada | UC-03 | E2E-02, FUN-05 | M3–M4 | ✅ (API: pausar, cerrar y «cerrada no se reabre» (409 `LISTING_CLOSED`), con historial y revalidación, §3.3; sitio real: pausada 404 y fuera del sitemap, reactivada 200, cerrada 410 con solo el aviso, 404 indistinguible de un slug inexistente o de otro tenant: `e2e-02-sitio-revalidacion`, `e2e-02-sitio-aislamiento`, `e2e-09-i18n`. Observación OBS-M4-05-1: el 410 converge en ≤ 5 s tras cerrar (la compuerta del proxy recuerda «no cerrada» 5 s) y mientras tanto el sitio responde 200 con el aviso) |
| RF-05 | Segundo idioma con traducciones aprobadas | UC-01 | E2E-09, FUN-07 | M4 | 🟧 (✅ de punta a punta con la fuente de features inyectada: `/pt`, `lang`, `hreflang`, selector, textos del tenant con respaldo al principal, listado y sitemap pt solo con traducción aprobada, 404 sin aprobar, 410 solo si la cerrada era pública en pt, aprobar la publica, sin la feature `i18n` no hay `/pt` (`e2e-09-i18n`, `e2e-09-i18n-features`); 🟧 con el plan real: la API real falla cerrado hasta M8 (`Subscription`/`TenantFeature`) y A y B no tienen `/pt`) |
| RF-06 | Blog con métricas por post | UC-03 | E2E-10 | M7 | ⬜ |
| RF-07 | Alta de inmueble y publicación | UC-05 | E2E-02, 02b, FUN-11 | M3 | 🟧 (E2E-02 y 02b ✅ por API y por el panel con navegador, fotos de punta a punta, ramas de L02 y L08, §3.3 y §3.4; FUN-11: la cota por modelo de pulsaciones y el flujo medido por la máquina son ✅, pero el caso de aceptación exige usuarios piloto y sigue 🟧; el tramo "sitio" (listado, mapa, sitemap, precio en < 1 min) ✅ en M4-05) |
| RF-08 | Ubicación nueva en revisión | UC-05, UC-15 | E2E-08, FUN-08 | M2 | 🟧 (alta, uso inmediato, aviso, aprobar, corregir, fusionar con alias, aislamiento y «la publicación queda en el barrio correcto» ✅ (API, worker con reloj de prueba y panel P3, M3-07, §3.2); falta la pantalla B3 de revisión del superadmin: M9) |
| RF-09 | Lead con deduplicación, asignación y emails | UC-02 | E2E-01, 01b, FUN-01..04 | M5 | ⬜ |
| RF-10 | Carga manual de consultas | UC-08 | E2E-03 | M5 | ⬜ |
| RF-11 | Pipeline con motivo de pérdida y visitas | UC-07 | E2E-03 | M5 | ⬜ |
| RF-12 | Métricas generales y segmentadas por plan | UC-09 | E2E-07, E2E-10, MET-01..07 | M6 | 🟧 API ✅ (M6-02 ingesta, M6-03 resumen y panel: `metrics-summary.int`, `metrics-panel.int`, `metrics.iso`, gating `metrics.segmented`/`metrics.funnel`/`search.unmet.full` con un gate falso, RT-12); falta el sitio (beacon, M6-04), el panel (P1/P6) y E2E-07/E2E-10 |
| RF-13 | Links con UTM | UC-10 | E2E-07 (clasificación), unit del generador | M6 | ⬜ |
| RF-14 | Usuarios: invitar y desactivar | UC-11 | E2E-04, SEC-05 | M1 | 🟧 (API ✅: `user.int`, `routes.iso`; E2E-04 ✅: invitar → aceptar con enlace de un uso → login con el rol invitado, desactivar con sesión viva (`recovery-invitation`, `api-l01`); falta la pantalla "Usuarios" del panel (no existe aún): la prueba es por API) |
| RF-15 | Suscripción en ARS y ciclo por falta de pago | UC-12 | E2E-06, SEC-03, FUN-10 | M8 | ⬜ |
| RF-16 | Alta de inmobiliaria y editor del sitio con versiones | UC-13, UC-14 | E2E-05, E2E-12 | M9 | ⬜ |
| RF-17 | Revisión de ubicaciones, errores y envíos fallidos | UC-15 | E2E-08, unit de `ErrorLog` | M2, M9 | 🟧 (revisión de ubicaciones por API ✅ en M2; `ErrorLog` ✅ unit; pantalla del backoffice y envíos fallidos: M9) |
| RF-18 | Planes y precios en el sitio comercial | — | E2E-11 | M10 | ⬜ |
| RF-19 | Secciones configurables dentro del plan | UC-14 | E2E-05 | M4, M9 | 🟧 (✅ la API entrega las secciones según las features: la «Del blog» solo con `blog`, y con `i18n` los idiomas; el sitio dibuja las de su registro: `e2e-09-i18n-features`, humo del sitio; 🟧 el dibujo del blog (M7), el plan real (M8) y el editor con borrador y versiones, E2E-05 (M9)) |
| RF-20 | Exportación de datos tras la baja | — | Integración de exportación | M8 | ⬜ |
| RF-21 | Plantilla de privacidad y consentimiento de cookies | — | E2E-Q (banner solo con GA4/Pixel/GTM activo) | M4 | ✅ (`e2e-rf21-t15-sitio`: con GA4, Pixel y GTM el banner aparece, ningún pedido a terceros ni cookies ni storage antes de elegir, rechazar no carga nada, aceptar carga los tres con sus ids y deja solo la cookie técnica `sp_consent`, «Preferencias» revoca; A y B, sin tracking: ni banner, ni cookies, ni storage, ni terceros, ni `Set-Cookie`; los legales se dibujan como texto escapado) |

## 2. Reglas de negocio críticas

| RN | Regla | Prueba | Estado |
|---|---|---|---|
| RN-03 | Sin dominio propio no hay producción | E2E-12 | ⬜ |
| RN-05 | Una publicación cerrada no se reabre | E2E-02, unit de L02 | ✅ (`e2e-02-l02-api` "closed → * nunca": 409 `LISTING_CLOSED` para los 4 destinos y para eliminar, historial intacto, nueva publicación con otra URL; `e2e-02-panel-propiedades` (UI de solo lectura); unit de `checkTransition`) |
| RN-06 | Precio obligatorio aunque esté oculto | E2E-02b | ✅ (`e2e-02-l02-api` "draft → published valida": `PRICE_REQUIRED` sin precio, también con `priceVisible: false`; con precio y oculto publica) |
| RN-07 | Un usuario pertenece a un solo tenant | SEC-01, E2E-04 | ✅ (email único aun entre tenants: `db-schema.int`; SEC-01 generado ✅ sobre `/users`; E2E-04 ✅: invitar a un email que ya existe en B → 409 al aceptar y la cuenta de B no cambia, `recovery-invitation`) |
| RN-10 | Días cortados en la zona horaria del tenant | MET-05, E2E-07 | 🟧 MET-05 ✅ (`metrics.time.test`, `metrics-summary.int`: 23:30 locales, cambio de zona, horario de verano; `metrics-panel.int`: leads por día local y presets); falta E2E-07 |
| RN-11 | 180 días de conservación y anonimización | Integración con reloj | ⬜ |

## 3. Ramas de los diagramas

| Diagrama | Rama | Prueba | Estado |
|---|---|---|---|
| L01 | Pública: tenant activo / suspendido (503) | Integración (`middlewares.int` "blocked y past_due", `chain.test` validateTenant), E2E-06 | 🟧 integración ✅; E2E-06 pendiente (M8) |
| L01 | 401 sin token · refresh válido · refresh inválido | Integración (`middlewares.int`, `auth-session.int`), E2E-04 (`login`, `api-l01`) | ✅ integración y E2E |
| L01 | 403 rol · 403 `SUBSCRIPTION_BLOCKED` · 403 feature | Integración (`middlewares.int`, `chain.test`, `routes.iso`), E2E-04 (`api-l01`, `superadmin`), E2E-06, E2E-10 | 🟧 403 rol, audiencia y `SUBSCRIPTION_BLOCKED` ✅ en E2E-04; 403 feature solo integración (no hay ruta con `requireFeature`; E2E-10 espera M6/M7) |
| L01 | 422 validación · 404 otro tenant · 409 conflicto · 500 sin detalles | Integración, SEC-01 (generado), `errorHandler.test`, `sec08.int`, E2E-04 (`api-l01`) | 🟧 422 ✅ · 404 ✅ · 409 ✅ (integración y E2E-04) · 500 ✅ solo integración (no se puede provocar por la interfaz sin una ruta de prueba) |
| L02 | draft→published · published↔paused · →closed (sold/rented) · eliminar borrador · cerrada no reabre | E2E-02, unit | ✅ por API y por el panel (§3.3, una fila por rama); 🟧 solo lo que ve el visitante en el sitio (HTTP 200/404/410, sitemap): M4 |
| L03 | Bot (200 simulado) · contacto nuevo · contacto existente · falla el proveedor · API caída | E2E-01, 01b–01e; emails del worker (M5-03): `email-leads.int` (aviso al agente o a owner/admins, confirmación solo al primer contacto, sin email no hay confirmación, dominio verificado vs respaldo, tope por hora, proveedor caído → reintento con backoff sin duplicar, agotados → `failed` + `admin_alert`, anonimizado, idempotencia, aislamiento A/B), `email.test`, `email-content.test`, `admin-alert.int`, `jobs.iso` (job `email`) | 🟧 ramas de **email** ✅ (M5-03, API con proveedor falso); falta el E2E con Mailpit (M5-06) y las ramas de la API/sitio |
| L04 | Todas las transiciones · motivo obligatorio · reabrir · anonimizar a 24 meses | E2E-03, integración con reloj | ⬜ |
| L05 | Preview/no producción descartado · bot · spam · exceso · duplicado · válido | E2E-07, MET-01, MET-02 (API: `metrics-ingest.int.test.ts` y `metrics.ingest.service.test.ts`, M6-02: bot, spam, exceso, duplicado, inválido, válido, MET-03; falta preview/draft del sitio y E2E-07) | ⬜ |
| L06 | Resumen OK → borra crudo vencido · falla → no borra | MET-06, MET-07 | ✅ integración (`metrics-summary.int`: idempotencia y recálculo, cron caído, crudo sin resumen intacto, fallo de un tenant) y aislamiento (`jobs.iso` cron `metrics-summary`); queda fuera `Listing.visualizations/heat` (no existen) y `market.*` (D13) |
| L07 | Borrador · vista previa · publicar · revalidación con reintento · rollback | E2E-05 | ⬜ (M9: el editor con borrador, vista previa y versiones no existe; el tramo «sitio» de la revalidación, `POST /api/revalidate` con tags, secreto y `Idempotency-Key`, está ✅ en L08, §3.4 y §5.3) |
| L08 | Sitio responde · falla y reintenta · alerta tras N fallos | Integración del worker (`outbox.int`, `outbox-global.int`, `outbox-fairness.int`, `jobs.iso`), E2E-02 (`e2e-02-l08-revalidacion`, §3.4) | ✅ cada rama contra el sitio FALSO con el worker real y reloj de prueba (§3.4); ✅ el sitio real (M4-05: `S->>S: revalidateTag` y la próxima visita regenera la página, `e2e-02-sitio-revalidacion`, `e2e-02-sitio-aislamiento` (tags o secreto de otro tenant: 400 y 401)); 🟧 la alerta visible en el backoffice (M9) · detalle previo: reintento con backoff, `failed` al agotar intentos, reserva vencida, `SKIP LOCKED` ✅ (con handlers de prueba); **M3-05**: handler real de `revalidate` (`revalidation.int`: tags `tenant:<id>:*`, secreto del tenant, sin dominio, sin secreto, backoff, `failed` + `admin_alert` al agotar, consolidación, idempotencia; `jobs.iso` con el handler real) ✅ contra el sitio FALSO; el sitio real (`/api/revalidate`) llega en M4; E2E-02 ✅ en M3-07 |
| L09 | Con / sin llamada · pago rechazado · datos incompletos · paso fallido y re-ejecución · cliente no aprueba · smoke test fallido · `active` | E2E-12, FUN-12 | ⬜ |
| L10 | CI falla · qué cambió (api / smartprop / site) · pilotos OK / falla → rollback · release | E2E-13 | ⬜ |
| L11 | Todas las transiciones con reloj, incluida la recontratación antes de los 180 días y el purgado | E2E-06, integración con reloj | ⬜ |
| L12 | Rate limit · credenciales inválidas · 2FA · usuario inactivo · tenant bloqueado / suspendido · OK | E2E-04, `ratelimit.int` | 🟧 todas las ramas ✅ en E2E (ver §3.1, una fila por rama; H2 y B1-UI cerradas); divergencia G1 (401 genérico vs 403 del diagrama) en Dudas |
| L13 | Encontrada · nueva en revisión · aprobar · corregir · fusionar | E2E-08 (`e2e-08-catalogo-l13`, `e2e-08-publicacion-barrio`), `catalog.int`, `catalog-admin.int`, `catalog-admin.iso` | ✅ todas las ramas por API, y la reasignación de publicaciones bajo RLS con el cron y el panel (M3-07, ver §3.2); 🟧 solo la pantalla B3 del backoffice (M9) |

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
| A8 plan sin la feature → 403 | `middlewares.int` ("feature sin plan conectado: falla cerrado con 403 FEATURE_NOT_AVAILABLE"); `metrics-panel.int` (`GET /metrics/traffic` y `/metrics/listings/:id/funnel` sin la feature) | ✅ integración · ⬜ E2E-10: falta el modelo de plan real (M8) |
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
| Fallo y reintento del aviso (L08) | `outbox.int`, `revalidation.int` (handler real de `revalidate`; el aviso `revalidation.failed` lo envía por email el handler real de `admin_alert`, M5-03, `admin-alert.int`) | ✅ revalidación · ✅ email del aviso (M5-03) |
| E2E-08 completo: «…la publicación queda en el barrio correcto» | `e2e-08-publicacion-barrio` (M3-07): A y B proponen el MISMO barrio (cada uno el suyo) y publican un inmueble en él → el superadmin aprueba otro y fusiona el de A → antes del cron el inmueble sigue en el alias → `worker.runCatalogReassign` (reloj de prueba) mueve SOLO el de A al destino, B intacto → revalidación `property.updated` con los tags de A procesada por el worker → idempotente → la búsqueda por el nombre viejo devuelve el destino con `matchedAlias` → P3 de A muestra el barrio nuevo, el de B el suyo, B abriendo el inmueble de A ve 404; `revalidation.int` (fusión real por HTTP, carreras fusionar↔editar) · `jobs.iso` (cron `catalog-reassign`, también sobre todos los tenants) · `explicit-filters.iso` | ✅ (M3-07) · 🟧 la pantalla B3 (M9): la fusión se hace por API |

### 3.3 Ramas de L02: una prueba por rama (M3-07)

"L02-API" = `tests/e2e/specs/e2e-02-l02-api.spec.ts` (API real, Postgres real con RLS, A y B; B con un inmueble publicado propio cuya huella no cambia; corre en el proyecto `catalogo` con el worker en exclusiva). "Panel" = `e2e-02-panel-propiedades.spec.ts` (Chromium contra el panel real). ✅ = corrió verde el 2026-11-13; 🟧 = parte pendiente con su motivo.

| Rama de L02 | Prueba que la recorre | Estado |
|---|---|---|
| `[*] → draft` (alta) | L02-API «[*] → draft» (borrador sin `publishedAt`, historial `[null→draft]`, auditoría `listing.create`, sin trabajo de revalidación, el `tenantId` del body se ignora, segunda publicación viva de la misma operación 409) · Panel «alta completa» | ✅ |
| `draft → published` (publicar con validación) | L02-API «draft → published valida» (publica al completar; historial, `publishedAt`, auditoría) · Panel «alta completa» (UI) | ✅ |
| validación: 422 `PUBLISH_VALIDATION_FAILED` con la lista por campo y sin cambios | L02-API (se parte de un borrador casi vacío y se arregla de a un dato: `LOCALITY_REQUIRED`, `PRICE_REQUIRED` (RN-06, también con `priceVisible: false`), `TITLE_TOO_SHORT`, `DESCRIPTION_TOO_SHORT`, `IMAGE_REQUIRED`, `COVER_ALT_REQUIRED`, `TRANSLATION_INCOMPLETE` aprobada a medias) y «sin matrícula» (`LICENSE_REQUIRED`) · Panel «publicar sin matrícula ni fotos» (la lista y el borrador intacto) | ✅ · ⬜ `PROPERTY_TYPE_REQUIRED`, `ADDRESS_REQUIRED`, `TITLE_REQUIRED`, `DESCRIPTION_REQUIRED` y `PRICE_INVALID`: la API no deja guardar un borrador en ese estado, así que no se llegan a producir por el borde; los cubren `publishable.test` (shared) y `listing-transitions.int` |
| `published → paused` | L02-API «published ↔ paused» (200, estado, historial, auditoría, `listing.paused`) · Panel «el agente pausa» | ✅ |
| `paused → published` (reactivar) | L02-API «published ↔ paused» (dos ciclos; `listing.reactivated`; la fecha de primera publicación se conserva) · Panel | ✅ |
| `published → closed` vendida / alquilada | L02-API «published → closed (sold)» y «(rented)»: motivo, `closedAt`, historial, días en el mercado, `listing.closed`, el inmueble se conserva · Panel «cerrar pide confirmación» | ✅ |
| `paused → closed` vendida / alquilada | L02-API «paused → closed (sold)» y «(rented)» | ✅ |
| `draft → [*]` (eliminar borrador) | L02-API «draft → [*]» (owner y admin; auditoría; el inmueble se conserva; borrar dos veces 404; una publicada o pausada 409) · Panel «duplicar … eliminarlo pide confirmación» | ✅ |
| `closed → *` nunca (cerrada no se reabre) | L02-API «closed → * nunca» (409 `LISTING_CLOSED` a publicar, pausar y cerrar de nuevo, y a eliminar; estado, historial y trabajos intactos; una NUEVA publicación del inmueble se crea con otra URL) · Panel «reabrir responde 409» | ✅ |
| aristas que el diagrama no dibuja | L02-API «aristas que el diagrama no dibuja…» (`draft → paused/closed`, `paused → paused`, `published → published`: 409 `INVALID_TRANSITION`; cerrar sin motivo, motivo sin cerrar y destino inventado: 422; id inexistente: 404) | ✅ |
| roles D10/D22 | L02-API «D10/D22» (el agente carga, publica, pausa y reactiva; cerrar y eliminar 403 sin efecto; el historial guarda quién fue cada uno) · Panel «el agente … no ve cerrar ni eliminar» (la UI no los ofrece y la API los rechaza) · `routes.iso` | ✅ |
| sin sesión / backoffice | L02-API «sin token 401 y token del backoffice 403 en todas las rutas» | ✅ |
| aislamiento entre tenants | L02-API «SEC-01» (B ve 404 idéntico al de un id inexistente en GET, PUT, DELETE y dos transiciones; el listado de B no trae la de A; A sobre la de B igual; ninguno cambia) · Panel «un inmueble de otro tenant … no encontrado» · `routes.iso` · `explicit-filters.iso` | ✅ |
| nota «borrador: no visible, sin URL pública» · «publicada: visible, 200, listado, mapa, sitemap» · «pausada: 404, fuera del sitemap» · «cerrada: 410» | — | ✅ (M4-05, `e2e-02-sitio-paginas`, `e2e-02-sitio-revalidacion`, `e2e-09-i18n`: borrador sin URL (404), publicada 200 con listado, mapa y sitemap, pausada 404 y fuera del sitemap, cerrada 410 con solo el aviso y fuera del sitemap) |

### 3.4 Ramas de L08: una prueba por rama (M3-07)

`tests/e2e/specs/e2e-02-l08-revalidacion.spec.ts`: API real y panel real, el MISMO código del worker (`runOnce` del runner del outbox y handler `revalidate`) corrido a pedido en el proceso de la prueba con el rol `app` (RLS), un reloj inyectado (`TestClock`: sigue a la hora real y se mueve con `worker.advance`, sin `sleep`) y un sitio FALSO en memoria (`ControlledRevalidator`: registra cada llamada y falla a pedido por publicación). Escribe jobs en A y en B: el worker corre limitado por tenant y el archivo toma el candado `exclusiveWorker`.

| Rama de L08 | Prueba | Estado |
|---|---|---|
| `U->>A: PUT /listings/:id (precio, estado, fotos…)` → `A->>DB: … OutboxJob(revalidar tags)` en la misma transacción, solo IDs | «cada cambio … encola SU trabajo (solo IDs)»: publicar, editar precio, editar inmueble, agregar foto, editar texto alternativo, pausar, reactivar y cerrar encolan cada uno su trabajo con la etiqueta de su evento (`listing.published/updated/paused/reactivated/closed`, `property.updated`, `media.changed`); el payload solo tiene `propertyId`, `listingId`, `event`; `tenantId` = A · integración (`listing-transitions.int`, `media.int`) para el orden y el borrado de fotos | ✅ |
| un borrador no revalida | el mismo test (editar y agregar fotos a un borrador: 0 trabajos) | ✅ |
| `A-->>U: 200` (el cambio no espera al sitio) | todos los cambios responden 200 y el trabajo queda `pending` hasta que corre el worker | ✅ |
| `W->>S: POST /api/revalidate {tags}` con el dominio, el secreto y los 4 tags del tenant | el mismo test: por cada cambio UNA llamada con `host` = dominio de A, `secret` = el `REVALIDATE_SECRET` de A (descifrado), tags exactamente `tenant:<A>:listings`, `:sitemap`, `:locations` y `listing:<id>`, y la clave de idempotencia del trabajo; ningún tag, host ni secreto de B; después corre B y recibe los suyos | ✅ |
| `alt Sitio responde` → trabajo `done`, varios cambios seguidos se consolidan, idempotencia | «varios cambios seguidos se consolidan»: 4 trabajos, 1 llamada, todos `done`; otra pasada con el reloj adelantado no llama de nuevo | ✅ |
| `alt Falla` → reintento con espera creciente | «el sitio falla … se reintenta»: `pending` con `attempts` 1, error sin dominio, secreto ni tags; una pasada antes del plazo no llama; tras mover el reloj reintenta (la espera del 2.º fallo es mayor que la del 1.º); al volver el sitio queda `done` en el 3.er intento, sin alerta y sin repetir | ✅ |
| tras N fallos → alerta | «tras N fallos el trabajo queda failed y se avisa»: 5 intentos con el reloj movido, `failed`, UN `admin_alert` del tenant con solo `propertyId` y `event: revalidation.failed` (clave con tenant), que el worker procesa; el fallido no se reintenta solo; la siguiente edición revalida con normalidad | ✅ · 🟧 que la alerta se VEA en el backoffice (M9: B2/B3 y `GET /admin/outbox` no existen) y su email (M5, D21.1) |
| por el panel | «por el panel»: editar el precio en P3 (paso 2) y pausar desde P2 encolan `listing.updated` y `listing.paused`; el worker los procesa con los tags de A y el precio guardado es el cargado | ✅ |
| `S->>S: revalidateTag(...)` → la próxima visita regenera la página | — | ✅ (M4-05: `/api/revalidate` y las páginas del sitio; el cambio de precio se ve en el sitio tras el worker, solo en el tenant que cambió: `e2e-02-sitio-revalidacion`) |

## 4. Seguridad (bloqueantes y recomendados)

Las 🔴 condicionan el lanzamiento; las de aislamiento (SEC-01, 02, 09, 10, 11, 12, 13, 14, 15) además bloquean el despliegue: `pnpm --filter @smartprop/api run test:isolation`. "Mecanismo ✅" = el motor y las comprobaciones existen, se probaron contra rutas sanas y rutas rotas a propósito, y corren solas sobre toda ruta o job que se registre; "real pendiente" = todavía no hay rutas o jobs de negocio que ejercitar.

| ID | Prueba | Estado |
|---|---|---|
| SEC-01 | `routes.iso` (generado desde `listRoutes()`: por ruta, 404 con el mismo cuerpo que un ID inexistente, sin datos de B, B intacto, tenantId inyectado por header/query/body, token con `tid` ajeno, rol no permitido) sobre las rutas REALES `GET/POST /users`, `PUT /users/:id`, `POST /users/:id/deactivate` (casos `panel`) y `POST /tenant/transfer-ownership` (caso `custom`: el `userId` del body es un recurso; dos transferencias simultáneas dejan un solo titular y B intacto) · `engine.iso` (motor sano + 6 rutas rotas a propósito) · `auth.iso` · `user.int` · `middlewares.int` | ✅ (M3: las rutas de `/properties`, `/listings` y `/properties/:id/media*` tienen caso en `inventory-cases` y `media-cases` y las genera `routes.iso`; E2E-02 `l02-api` (404 idéntico entre tenants), `fotos` (firmar y registrar sobre recursos de otro tenant) y `explicit-filters.iso` (el filtro de tenant de los listados, con RLS apagado a propósito) · rutas de catálogo `GET/POST /catalog/*`: E2E-08 y `catalog.int`, B no ve ni recibe pistas de los pendientes de A y su alta no choca; admin: `admin/catalog/*` ✅ con sesión de superadmin real en `catalog-admin.iso` y E2E-08, 403 a todo rol de tenant) |
| SEC-02 | `routes.iso` (generado: las seis rutas `public` REALES de M4-02, cada una con sin firma, firma de A declarando B, firma de B declarando A, clave inventada y firma vencida → 401 sin datos, control firmado de A con SUS datos y B intacto; el detalle por slug con su caso propio) · guarda `aislamiento · SEC-02 · rutas publicas reales` (M4-05: el registro tiene exactamente esas seis, ninguna exenta, y una ruta `/public/` con otra superficie falla) · `engine.iso` · `validateSiteSignature.test` · `middlewares.int` · E2E-02 `e2e-02-sitio-aislamiento` (M4-05: las seis rutas con las seis variantes contra la API real; el tenant no se toma de la query ni de headers; revalidación del sitio con tags o secreto de otro tenant) | ✅ |
| SEC-03 | Webhook de Mercado Pago con firma inválida / pago rechazado | ⬜ (M8) |
| SEC-04 | `chain.test`, `middlewares.int`, `user.int` (agente: 403 al invitar y desactivar); `routes.iso` prueba que todo rol no permitido de cada ruta real recibe 403; E2E-04 `api-l01` (agente: 403 al listar, invitar, editar, desactivar y transferir, sin efecto en datos; admin: 403 al transferir) | ✅ invitar, desactivar y (M3-07) eliminar y cerrar publicaciones: E2E-02 `l02-api` «D10/D22» (el agente recibe 403 sin efecto en datos ni en el historial; owner y admin pueden) y el panel no los ofrece |
| SEC-05 | `auth-session.int` (refresh y login de un desactivado, access token vivo tras revocar, sid ajeno), `user.int` (desactivar revoca sesiones), `auth.iso`; E2E-04 `api-l01` (desactivar con sesión viva: access, refresh y login mueren) y `login` (el cierre de sesión revoca la familia) | ✅ |
| SEC-06 | XSS en posts | ⬜ (M7) · **XSS en emails de leads (M5-03, SEC-06 en mensajes): ✅** `email-content.test`, `email-leads.int` («SEC-06 · seguridad de contenido y privacidad»: HTML, scripts y URLs del nombre y del mensaje no llegan como marcado ni como enlace; el asunto y el remitente no llevan texto del visitante; sin datos personales en outbox, logs, `ErrorLog` ni `AuditLog`) |
| SEC-07 | `auth-login.int` (10 intentos y el 11 da 429 aunque la clave sea correcta; sin consultar al usuario; mensaje idéntico), `auth-ratelimit.int` (X-Forwarded-For), `ratelimit.int`; E2E-04 `login` (bloqueo por la interfaz con botón deshabilitado y la contraseña correcta rechazada por la API; la IP firmada por SmartProp llega a la API) | ✅ (hallazgo BUG-QA-3: ventana fija alineada al reloj, ver reporte) |
| SEC-08 | `sec08.int`, `errorlog.int`, `errorHandler.test`, scrubber/fingerprint (unit) | ✅ para ErrorLog, logs y respuestas; AuditLog/outbox sin datos propios todavía |
| SEC-09 | `jobs.iso` (generado: cada tipo de `OUTBOX_JOB_TYPES` y cada handler/cron que `src/` registre; se corre para A con B presente y se compara B antes/después, incluida su cola; simetría; falla; idempotencia; **M3-07**: cada cron también sobre TODOS los tenants (`verifyAll`) y el barrido de huérfanos con un proveedor que ignora el prefijo) · `outbox.iso` · `explicit-filters.iso` (M3-07) | 🟧 mecanismo ✅ y handlers/crons REALES de M3 cubiertos (`revalidate`, `catalog-reassign`, `media-orphans`); faltan los de M5/M9 (email, resúmenes, retención, conciliación), ver Dudas de M1-09 |
| SEC-10 | `catalog.iso` (por tabla de `MODEL_REGISTRY`: 0 filas sin `app.tenant_id`) · `rls.iso` | ✅ |
| SEC-11 | `catalog.iso` (superadmin sin filas de tenant fuera de las tablas de D20; ninguna política de superadmin/system en tablas de datos personales) · `rls.iso` (receta de políticas) | ✅ (las tablas de datos personales aún no existen: la receta y el catálogo las vigilan cuando se creen) |
| SEC-12 | `catalog.iso` (system solo ve `Tenant` y las filas nulas de `OutboxJob`; cada tenant solo ve lo suyo) · `jobs.iso` · `outbox.iso` · `system-policies.iso` · `context.iso` | ✅ |
| SEC-13 | `catalog.iso` (exactamente las cinco `SECURITY DEFINER`, ninguna ejecutable por PUBLIC) · `lookups.iso` (clave inexistente, `%`, vacía) | ✅ |
| SEC-14 | `routes.iso` (casos `custom` sobre login, refresh, logout, aceptar invitación, olvidé y restablecer contraseña: email inexistente = contraseña incorrecta, tokens de A no tocan a B y la sesión de B sigue viva, refresh reutilizado dentro de la ventana de gracia (401 sin `Set-Cookie`, familia viva) y fuera de ella (401, familia revocada, cookies borradas), desafío 2FA de un solo uso con reintento por `Set-Cookie` y desafíos de usuarios de tenant que no abren sesión, `tenantId`/`role` del body ignorados) · `auth-credentials.int` · `auth-login.int` · `auth-session.int` · `auth.iso` · `lookups.iso` · E2E-04 `api-l01` (credenciales inválidas indistinguibles en estado, cuerpo y cookies) | ✅ |
| SEC-15 | `routes.iso` (caso `custom` de `login/2fa`: tras un login real con 2FA el superadmin solo ve su fila de `User` y sus `RefreshToken` sin tenant, con o sin `auditTenantId`, y no escribe en tenants; su token da 403 en el panel) · `auth.iso` · `rls.iso` · `catalog.iso` · E2E-04 `superadmin` (sesión sin tenant con marca de 2FA, auditoría sin tenant, el token del backoffice da 403 en el panel) | ✅ (a nivel endpoint de admin: sin rutas aún) |

## 5. Otras pruebas de M1 (trazadas a su requisito)

| ID | Qué prueba | Archivos | Estado |
|---|---|---|---|
| FUN-02 | Con el proveedor caído el job queda pendiente y se envía **una sola vez** al volver; si cae tras el efecto, el reintento no duplica | `outbox.int` (idempotencia), `jobs.iso`, `email-leads.int` (handler real de `email` con proveedor falso e `Idempotency-Key` por destinatario), `app.test` de `infra/fakes` (el fake de Resend respeta la clave) | ✅ con proveedor falso (M5-03) · 🟧 con Mailpit en E2E-01 (M5-06) |
| T7 | Fuerza bruta: rate limit por IP y por email, antes de la búsqueda | `auth-login.int`, `auth-ratelimit.int`, `ratelimit.int`, E2E-04 `login` y `superadmin` (bloqueo del login y del 2FA con 429 + `Retry-After`) | ✅ |
| T8 | Recuperación de contraseña: token de un uso, hasheado, 30 min, no revela el email, aviso por email | `auth-credentials.int` (forgot idéntico exista o no la cuenta, tiempo parejo, 30 min, un uso, cierra sesiones, aviso por outbox), `routes.iso` (olvidé y restablecer), E2E-04 `recovery-invitation` (misma respuesta exista o no el email, outbox solo con IDs, token fuera de la URL, un uso, vencido, cierra sesiones, la contraseña vieja deja de servir) | ✅ (el token se emite con un atajo documentado hasta que exista el handler de email, M5) |
| T-orm | Guard del ORM falla cerrado, contexto por request y por job, `SET LOCAL` no se filtra a la conexión siguiente | `context.iso` | ✅ |
| T-roles | Roles `app`/`migrator`/`readonly`, privilegios, `AuditLog` solo INSERT/SELECT, bootstrap SCRAM | `rls.iso`, `bootstrap-roles.int` | ✅ |
| T-esquema | Migraciones, CHECK, UNIQUE, FK, índices compuestos por `tenantId` | `db-schema.int`, `migration-009.int` | ✅ |
| T-reloj | `Clock` inyectado, reintentos y plazos sin esperas fijas | `outbox.int`, `outbox-fairness.int`, `outbox-global.int`, `worker.unit.test`, `clock.test` | ✅ |
| T-cron | Advisory lock: una sola instancia ejecuta el cron; se libera si la sesión muere o la tarea falla | `outbox.int`, `advisory-lock.int`, `worker.unit.test` | ✅ |
| T-compuerta | Las suites con Postgres real **fallan** (no se saltan) sin Docker, con 0 pruebas o con pruebas saltadas | `require-docker.ts` (globalSetup) y `strict-reporter.ts` en `vitest.isolation.config.ts` y `vitest.integration.config.ts` | ✅ (verificado apagando Docker y con un `it.skip`) |
| E2E-04 | Login, ramas de L01 y L12, recuperación e invitación, por la interfaz y la API reales | `e2e-04-login`, `e2e-04-superadmin`, `e2e-04-recovery-invitation`, `e2e-04-api-l01` (`tests/e2e/specs`) | 🟧 todo ✅ (BUG-QA-1 y BUG-QA-2 cerrados) y, desde M3-07, "agente intenta eliminar una publicación → 403" ✅ (E2E-02 `l02-api` «D10/D22», §3.3) |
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
| Aviso al superadmin por email | ✅ API (M5-03, D21.1) · 🟧 E2E con Mailpit (M5-06) | `admin-alert.int` verifica el envío con el proveedor falso (`ADMIN_ALERT_EMAIL`); el E2E verifica que el trabajo existe. El arnés E2E registra los handlers reales con `worker.emails` (envío falso en memoria) |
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

## 5.2 Otras pruebas de M3 (trazadas a su requisito; M3-07, 2026-11-13)

| ID | Qué prueba | Archivos | Estado |
|---|---|---|---|
| E2E-02 / 02b | Alta, publicación con validación por campo, transiciones de L02, roles D10/D22, cerrada no se reabre, aislamiento: por API y por el panel | `e2e-02-l02-api` (14 pruebas), `e2e-02-panel-propiedades` (11) | ✅ hasta donde llega sin el sitio · ✅ tramo «sitio» (404/410, sitemap, precio en < 1 min) en M4-05 |
| L08 | Cada cambio encola su trabajo; el worker revalida con el dominio, el secreto y los tags del tenant; reintento con espera creciente; alerta tras N fallos; por API y por panel | `e2e-02-l08-revalidacion` (5), `revalidation.int`, `jobs.iso` | ✅ contra el sitio falso y (M4-05) contra el sitio REAL · 🟧 la alerta visible (M9) |
| FUN-05 | Pausar y cerrar con historial, 409 al reabrir, la publicación pasa a `closed` con motivo; pausada → 404 y fuera del sitemap, cerrada → 410 y fuera del sitemap, no vuelve a `published` | `e2e-02-l02-api`, `listing-transitions.int`, `e2e-02-sitio-revalidacion`, `e2e-09-i18n` | ✅ API y sitio (M4-05) |
| FUN-06 | Cada cambio de precio o estado encola la revalidación y el worker llama al sitio con los tags correctos; el cambio se ve en el sitio en < 1 minuto | `e2e-02-l08-revalidacion`, `revalidation.int`, `e2e-02-sitio-revalidacion` | ✅ (M4-05: el worker real corre a pedido con el reloj de prueba y llama al sitio REAL; el precio nuevo se ve en la primera visita siguiente, sin espera fija) |
| FUN-08 completo | «La publicación queda en el barrio correcto» con el cron `catalog-reassign`, el panel y el aislamiento | `e2e-08-publicacion-barrio`, `revalidation.int`, `jobs.iso`, `explicit-filters.iso` | ✅ (B3, la pantalla de revisión: M9) |
| Fotos (M3-04/M3-06) | De punta a punta SIN servicios reales: el navegador sube lo firmado al Cloudinary falso por HTTP (`infra/fakes`), la API verifica y registra, P3 las muestra, orden, texto alternativo, publicar, borrar (destruye en Cloudinary); la firma ata carpeta, formatos, clave, marca de tiempo e id público (10 alteraciones rechazadas, nada se sube); el secreto no llega al navegador; registrar solo archivos de la carpeta del inmueble que existan; B intacto | `e2e-02-fotos-cloudinary` (4) · fake: `infra/fakes` (formato deducido de los bytes, `app.test`) | ✅ |
| FUN-11 | Alta de una propiedad completa por un usuario nuevo en < 5 min. Medido: flujo completo por el panel con un `agent` y los datos mínimos (2 s de máquina, 6 clics, 7 campos, 153 teclas, 1 archivo); cota humana por modelo de pulsaciones (KLM): 96 s (1,6 min); el prototipo, para los mismos datos: 86 s (1,4 min) y 12 campos en una pantalla | `e2e-02-fun11-carga` (2) | 🟧 la cota y la medición de máquina son ✅; el caso de aceptación es con usuarios piloto (no automatizable) |
| Q-prototipo P2/P3 | Cotejo con `docs/prototipo/index.html`: P2 (lista, vacío, confirmación de cierre) y P3 (pasos 1 a 3, errores al publicar, ubicación nueva); las diferencias están declaradas en la prueba y la hacen fallar si cambian | `e2e-02-prototipo-p2-p3` (2) | ✅ coincide salvo las diferencias declaradas (columnas «Visitas 30d» y «Leads» (M5/M6), asistente de 3 pasos en vez de una pantalla, lat/lng en vez del mapa, sin autoguardado, redacciones; ver reporte M3-07) |
| Accesibilidad P2/P3 | axe sin errores graves y sin desborde horizontal en 375 px: P2 vacío, P2 con filas, P3 pasos 1, 2 y 3 (con foto), alta nueva | `e2e-02-panel-propiedades` (P2 vacío, P3 nueva), `e2e-02-fotos-cloudinary` (P2 con filas, P3 1/2/3) | ✅ |
| E2E-env (M3-07) | El entorno E2E levanta el servidor de fakes (`infra/fakes`, puerto 4400) y la API usa `CloudinaryStorage` real contra su Cloudinary falso; `worker` de las fixtures implementado (`WorkerHarness`: `runOnce({ tenantIds })`, `runCatalogReassign`, `TestClock`, `ControlledRevalidator`, candado `exclusiveWorker`) | `tests/e2e/support/worker.ts`, `fixtures.ts`, `environment.ts`, `playwright.config.ts` | ✅ · 🟧 el endpoint de reloj de la API sigue pendiente (M1-06): los E2E que mueven el reloj de la API llegan con M6/M8 |

**Huecos explícitos de M3 (ninguno es un `test.fail`):**

| Hueco | Estado | Motivo |
|---|---|---|
| Tramo «sitio» de E2E-02: listado, mapa, sitemap, 404/410, precio en < 1 min (FUN-05/FUN-06 parte sitio) | ✅ M4-05 | `e2e-02-sitio-paginas`, `e2e-02-sitio-revalidacion` |
| FUN-11 con usuarios de las inmobiliarias piloto | 🟧 humano | Es una prueba con personas; la cota KLM y la medición de máquina están hechas |
| Alerta de revalidación fallida visible en el backoffice y su email | 🟧 M9 (el email ✅ M5-03) | B2/B3 no existen; el email del aviso ya sale (M5-03, `admin-alert.int`) |
| Pantalla B3 (revisión de barrios del superadmin) | 🟧 M9 | La fusión se prueba por API |
| Carrera publicar ‖ borrar la última foto (TOCTOU) | ✅ solo integración | `inventory-hardening.int`; no es reproducible de forma determinista por la interfaz |
| Códigos `PROPERTY_TYPE_REQUIRED`, `ADDRESS_REQUIRED`, `TITLE_REQUIRED`, `DESCRIPTION_REQUIRED`, `PRICE_INVALID` por la API | ✅ solo unit/integración | La API no admite guardar un borrador en ese estado |
| Barrido de huérfanos (`media-orphans`) contra el Cloudinary falso por HTTP | ✅ unit/integración/aislamiento | El fake HTTP no implementa el listado por prefijo (`GET /resources/:tipo/upload?prefix=`); no es un flujo de usuario |

**Mutaciones de la suite (M3-07; sobre código de producción, todas revertidas; el diff de `apps/*/src` y `packages` contra `main` está vacío al cerrar):**

| # | Mutación | La suite falla |
|---|---|---|
| M1 | Publicar sin `validatePublishable` (transición `→ published`) | ✅ integración (8: `listing-transitions.int`, `inventory-hardening.int`) y E2E-02 `l02-api` (corta en la 2.ª prueba). El aislamiento NO la ve (no es un defecto de aislamiento) |
| M2 | Quitar el candado del inmueble al publicar (`FOR NO KEY UPDATE`) | ✅ integración (4: las carreras de `inventory-hardening.int`). Ni E2E ni aislamiento la ven: es una carrera |
| M3 | Quitar el `tenantId` del listado de publicaciones (SQL roto) y del de inmuebles | ✅ unit (`inventory-filters`), integración (4) y aislamiento (SEC-01 `GET /listings` y `GET /properties`) |
| M3c | Neutralizar el filtro de tenant del listado dejando el SQL válido (`OR true`) | Sobrevivía a integración y aislamiento (RLS lo tapaba): solo lo veía el unit. Desde M3-07 ✅ también `explicit-filters.iso` (consulta con RLS apagado) |
| M4 | Reasignación de barrios sin el filtro de tenant | Sobrevivía (RLS). Desde M3-07 ✅ `explicit-filters.iso` |
| M4b | La reasignación procesa todos los tenants bajo el contexto del primero | Sobrevivía (los casos corrían un tenant a la vez). Desde M3-07 ✅ `jobs.iso` «SEC-12 · cron … sobre TODOS los tenants» |
| M5 | Barrido de huérfanos sin la comprobación del prefijo del tenant | Antes solo lo veía la integración. Desde M3-07 ✅ también `jobs.iso` (proveedor que ignora el prefijo) |
| M5b | El barrido lista todo el proveedor en vez de la carpeta del tenant | ✅ aislamiento (`jobs.iso` cron `media-orphans`) e integración |
| M6 | El handler de revalidación arma los tags con otro tenant | ✅ unit (`revalidate.handler.test`), integración, aislamiento (`jobs.iso` job `revalidate`, 2) y E2E-02 L08 |

## 5.3 Otras pruebas de M4 (trazadas a su requisito; M4-05, 2026-11-14)

**Entorno nuevo del E2E (`tests/e2e`)**: hasta M8 la API real falla cerrado (sin `Subscription`/`TenantFeature` no hay segundo idioma ni planes) y A y B corren fuera de producción. Para probar de punta a punta lo que eso impide, sin tocar la app: el tenant **F «Omega»** (idioma pt, GA4 + Pixel + GTM, una sección que exige `blog`) con su sitio en **modo producción** (build propio con `VERCEL_ENV=production`, puerto 4203) contra una **segunda API** (`api-features`, puerto 4101: el mismo `dist/server.js` con la fuente de features reemplazada por un archivo que las pruebas escriben, `support/features-loader`; es el punto donde M8 conecta `TenantFeature`). Cada instancia del sitio (A, B y F) corre desde su propia copia del build y su propia caché de ISR; la copia sale sin las páginas que otro `next start` dejó en disco (antes, el sitio de B podía servir la home de A de una corrida anterior: defecto del arnés, ya corregido en `support/clone-build.mjs`).

| ID | Qué prueba | Archivos | Estado |
|---|---|---|---|
| E2E-09 · FUN-07 · RF-05 | Sitio de Omega en pt con la feature `i18n`: home `/pt` (`lang`, `hreflang` es-AR / pt-BR / x-default, selector, textos pt y respaldo al principal), listado y sitemap pt solo con traducción aprobada, detalle pt 200 / sin aprobar o en borrador 404 indistinguible de un slug inexistente, cerrada 410 solo si su pt era público (404 si era borrador), pausada 404, aprobar la publica; `en` no habilitado 404; A y B sin `/pt`; B intacto | `e2e-09-i18n` (10) | ✅ con la fuente de features inyectada · 🟧 plan real (M8) |
| RF-19 · E2E-09 (features) | Con `i18n` y sin `blog`: la API entrega hero, destacadas y quiénes somos (no el blog) y los idiomas es y pt; con `blog` entrega la sección; sin `i18n` solo el idioma principal: `/pt` y `/pt/...` 404 (también una cerrada con pt aprobado), sin selector, sin `hreflang`, sin URLs pt en el sitemap; al volver la feature y revalidar reaparece | `e2e-09-i18n-features` (5) | ✅ · 🟧 plan real (M8) y dibujo del blog (M7) |
| RF-21 | Ver RF-21 en §1 (4 pruebas con Omega, 2 con A y B) | `e2e-rf21-t15-sitio` | ✅ |
| T15 | A y B (no producción): `robots.txt` bloquea todo y sin sitemap, `X-Robots-Tag` y `<meta robots>` noindex en home, listado, detalle y 404, sin 301 a otro host. Omega (build de producción): `robots.txt` con los bots de búsqueda y de acción del usuario permitidos (Googlebot, Bingbot, OAI-SearchBot, ChatGPT-User, Claude-SearchBot, Claude-User, PerplexityBot, Perplexity-User) y los que solo entrenan bloqueados (GPTBot, ClaudeBot, Google-Extended, CCBot), sin `X-Robots-Tag`, 301 desde `*.vercel.app` y cualquier otro host con ruta y query (el `Host` no se refleja; `/api/revalidate` y los métodos que no son GET no se redirigen), listado filtrado, mapa, 404 y 410 con noindex | `e2e-rf21-t15-sitio` (4) | ✅ salvo el valor ABSOLUTO del `Location` del 301: Next lo entrega como ruta relativa cuando el origen canónico coincide con el del proceso (aquí 127.0.0.1:4203); contra un dominio distinto lo verifica el humo del sitio (`site.smoke.test.ts`) |
| schema.org · sitemap | `RealEstateListing` con `Offer` (precio entero + moneda), con ubicación exacta dirección y coordenadas, un título con `</script>` no rompe la etiqueta ni inyecta HTML, `Organization` de la inmobiliaria sin datos de agentes; sitemap con paginas fijas y `alternates` por idioma, sin cerradas, pausadas ni URLs con query | `e2e-rf21-t15-sitio` (3), `e2e-09-i18n` | ✅ |
| SEC-02 (rutas `public` reales) | Ver SEC-02 en §4: `routes.iso` recorre cada ruta `public` real; la guarda nueva fija que son exactamente seis y ninguna exenta; E2E contra la API real | `routes.iso.test.ts` (50), `e2e-02-sitio-aislamiento` (4) | ✅ |
| Aislamiento visible A / B | A no ve nada de B (home, listado, mapa, sitemap, detalle por slug, JSON de la API) y viceversa; el 404 de un slug de B en A es indistinguible de uno inexistente; pausar en A no mueve a B | `e2e-02-sitio-aislamiento` | ✅ |
| Privacidad | Ubicación aproximada: las unidades del mismo edificio comparten centro, que no es el punto real (a menos de 200 m), estable entre pedidos, sin dirección ni coordenadas reales en HTML, JSON-LD ni JSON; precio oculto: sin monto ni moneda en HTML, JSON-LD, metadata, sitemap ni JSON y fuera de filtros por precio (también un rango que solo contiene al oculto) y de orden por precio; una publicación asignada a un agente no muestra su nombre, email ni id | `e2e-02-sitio-privacidad` (3) | ✅ |
| E2E-Q · axe | Home, listado (con y sin resultados), mapa, detalle con mapa, términos, privacidad, 404 y 410 de A; home de B (otro tema); Omega con el banner de cookies y en pt: sin errores graves y sin desborde horizontal a 375 px y en escritorio | `e2e-02-sitio-axe` (4) | ✅ |
| NF-03 · Lighthouse | Lighthouse 12.8.2 (instalado aparte, fuera del workspace: ver tests/README.md; mobile, 4G lenta simulada y CPU 4x) sobre el sitio de producción de Omega, mediana de 3 corridas: **home** Performance 95 · Accesibilidad 100 · SEO 92 · Best practices 96; **detalle** 96 · 100 · 100 · 96. `pnpm test:lighthouse` (fuera del gate E2E) | `tests/e2e/lighthouse` | ✅ (≥ 90 en las cuatro categorías) |
| NF-02 · Core Web Vitals | CLS 0,000 y TBT 62–74 ms (sustituto de INP: no se mide en laboratorio) ✅. LCP 1,8–2,4 s (< 2,5 s) en home y detalle tras M4-06 (corridas altas de 2,4 s: margen ≈ 90 ms) ✅ | `tests/e2e/lighthouse` | ✅ BUG-M4-05-1 corregido en M4-06 (abajo) |
| Q-prototipo S1–S4 | Cotejo con `docs/prototipo/index.html`: los textos clave se leen del prototipo y deben estar en el sitio; las diferencias están declaradas en la prueba y la hacen fallar si cambian: sin «Blog», «Servicios», «Nosotros» ni «Contacto» en el menú (M7 y pie), «Matrícula» en vez de «Corredor matriculado», sin «Acceso inmobiliarias», paginación con enlaces en vez de «Cargar más», sin «Avisame cuando haya algo así» (fase 2), el formulario del detalle es de M5 (queda `data-slot="inquiry-form"`), el aviso 410 dice «Esta propiedad ya no está disponible» (el prototipo «Propiedad no disponible»); sin agrupación de marcadores en el mapa (no se prueba: no existe) | `e2e-02-sitio-prototipo` (4) | ✅ coincide salvo las diferencias declaradas |
| Estabilidad | `pnpm test:integration` y `pnpm test:e2e` 3 veces seguidas | `pnpm test:integration` 3 de 3 verdes (43 archivos, 872 pruebas); `pnpm test` (unitarias, incluida `refresh-concurrency`) 3 de 3 verdes tras corregir la intermitencia 2; `pnpm test:e2e` 3 de 3 verdes seguidas, 175 pruebas cada una (131 de la línea base + 44 de M4-05), desde un árbol limpio y con los builds forzados | ✅ (las corridas previas a las correcciones de las intermitencias de abajo fallaron: 1 de 3 el E2E y 2 de 3 las unitarias) |

**Intermitencias encontradas y su causa raíz (las seis corregidas en las pruebas o el arnés; ninguna era un defecto de la app):**

1. `apps/smartprop/src/lib/api/server/refresh-concurrency.test.ts` (falló bajo carga; volvió a fallar en `pnpm run ci` con el primer arreglo): dos causas. (a) **Tope de tiempo**: la primera importación dinámica de `proxy` y `authed` transforma todo su grafo de módulos y, con `pnpm test` corriendo todos los workspaces a la vez, supera el tope de 5 s por defecto («Test timed out in 5000ms»); con 12 corridas en paralelo la prueba tarda 3,5 s de reloj. Ahora los topes de tiempo se amplían (30 s por prueba, 60 s de gancho; no son aserciones) y el grafo se calienta una vez en `beforeAll`. (b) **Orden de llegada**: quién gana la renovación dependía de lo que tarde en cargar cada «instancia» (`vi.resetModules` + import dinámico); ahora ambas copias se importan antes de la carrera y el orden de llegada a la API se fija por condiciones (`vi.waitFor`) reteniendo la respuesta del ganador hasta que el perdedor llega. Las aserciones no cambiaron.
2. `scrubber.hardening.test.ts` y `fingerprint.redos.test.ts` (apps/api, `pnpm test`: fallaron 2 de 3 corridas con 84 y 121 ms contra el tope de 50 ms): una sola medición de reloj con todos los workspaces corriendo a la vez. El tope no cambió: se mide el mejor de 5 corridas. Queda sin tocar `outbox.unit.test.ts` (una sola medición contra 50 ms, mismo patrón; no falló).
3. `e2e-02-fun11-carga` (falló 1 de 3 corridas del E2E): compara la huella GLOBAL de B (usuarios, invitaciones, auditoría, outbox) y las pruebas del sitio, que siembran publicaciones en B, corrían en paralelo. Ahora corre sola, al final (proyecto `aislado`).
4. `e2e-02-fotos-cloudinary` «la firma ata…» (falló 1 de 3): contaba todas las subidas del Cloudinary falso, que es compartido con otras pruebas en paralelo. Ahora cuenta solo las de su carpeta y el id público que el cliente quiso elegir.
5. `e2e-02-sitio-revalidacion` FUN-06 (falló 1 de 3): comprobaba que B no recibió ninguna llamada de revalidación, pero el registro de llamadas del arnés vive lo que el proceso de Playwright y un archivo anterior en el mismo proceso dejaba las suyas. Ahora filtra por la publicación de B de esa prueba.
6. Arnés del sitio: las instancias de A, B y F salen de copias del build; `next start` escribe las páginas de ISR en `server/route-cache` y su caché de datos en `cache/`, y una copia tomada de un `.next` ya usado (otra corrida, o la prueba de humo del sitio con otro tenant) servía la home de OTRO tenant. `support/clone-build.mjs` borra ambas al copiar y `.next` ya no lo corre ninguna instancia.

**Defecto reportado y CORREGIDO en M4-06 (banner de cookies server-rendered, Zod y `next-intl` fuera del navegador, Radix y Leaflet diferidos; revisión de seguridad aprobada; `pnpm test:lighthouse` en verde: home 1.839 ms, detalle 1.832 ms, mediana de 3). Texto original del defecto:**

- **BUG-M4-05-1 (NF-02, D8): el LCP en laboratorio mobile supera 2,5 s.** Pasos: `pnpm test:lighthouse` (levanta Postgres, las dos APIs y el sitio de producción de Omega, publica una propiedad y mide home y detalle 3 veces cada una). Esperado (`seguridad-validacion.md` §6 NF-02 y `CLAUDE.md`: Core Web Vitals «bueno» en mobile en home y detalle): LCP < 2,5 s. Obtenido: home 2.844 ms y detalle 2.731 ms (medianas; Performance 96). Causa: en la home el elemento LCP es el párrafo del **banner de cookies**, que se dibuja en el cliente tras hidratar (`ConsentManager`); en el detalle es el `h1`. Con la red y la CPU simuladas el retraso de render es ≈ 84 % del LCP (≈ 2,4 s): 270 KiB de JavaScript (Lighthouse estima 54 KiB sin usar) y 1 CSS que bloquea el render (≈ 160 ms). Descartado: las fuentes web (bloquearlas deja el LCP en 2,6–2,7 s). Medido sin simulación el LCP es ≈ 0,3 s: el defecto es del peso de JavaScript bajo la red lenta simulada, no de un recurso lento. Para atribuirlo: `LIGHTHOUSE_DIAG=1 pnpm test:lighthouse` imprime el desglose.

**Observaciones (no son defectos de la app o son de diseño ya documentado):**

- **OBS-M4-05-1 (410 con retraso de hasta 5 s):** la compuerta del proxy (`gone-gate.ts`) recuerda «no cerrada» 5 s por URL. Si se pide el detalle justo antes de cerrar la publicación, o justo antes de habilitar el idioma, durante ≤ 5 s el sitio responde **200 con el aviso de propiedad no disponible** (un rastreador que llegue en esa ventana no ve un 410). Está documentado en `apps/site/README.md` («la compuerta olvida lo "vivo" en segundos»); las pruebas esperan por condición. Decisión del humano si se acepta o se acorta.
- **OBS-M4-05-2 (`next-env.d.ts`):** el build propio de Omega (`NEXT_DIST_DIR=.next-f`) hace que `next build` reescriba `apps/site/next-env.d.ts` apuntando a `.next-f/types`; el arnés lo restaura al terminar el build (`support/restore-next-env.mjs`).

**Mutaciones de la suite (M4-05; sobre código de producción, todas revertidas; el diff de `apps/*/src` y `packages` contra `main` está vacío al cerrar). La suite debe fallar en cada una:**

| # | Mutación | La suite falla |
|---|---|---|
| 1 | La firma HMAC del sitio acepta una firma de otro tenant (`validateSiteSignature` deja de comparar la firma) | ✅ unit (4), aislamiento (`routes.iso`: SEC-02 en las seis rutas `public`) y E2E (`e2e-02-sitio-aislamiento`) |
| 2 | Servir una publicación pausada con 200 (`resolvePublicListingAccess`) | ✅ unit de shared (1), integración (`public-site.int`, 2) y E2E (`e2e-02-sitio-revalidacion`, `e2e-09-i18n`) |
| 3 | Omitir el 410 de una cerrada (el proxy ignora la decisión de la compuerta) | ✅ E2E (4: `e2e-02-sitio-revalidacion`, `e2e-09-i18n`, `e2e-02-sitio-axe`) y humo del sitio (5). Las unitarias NO lo ven (el proxy no tiene prueba unitaria) |
| 4 | Mostrar el precio con `priceVisible = false` (la consulta deja de ocultar monto y moneda) | ✅ integración (3) y E2E (`e2e-02-sitio-privacidad`, `e2e-02-sitio-paginas`). Las unitarias NO lo ven (el SQL está en el repositorio) |
| 5 | Ubicación exacta cuando no corresponde (mapa y detalle) | ✅ unit del mapper (3), integración (3) y E2E (`e2e-02-sitio-privacidad`, `e2e-02-sitio-paginas`) |
| 6 | `/api/revalidate` acepta tags de otro tenant | ✅ unit (2) y E2E (`e2e-02-sitio-aislamiento`) |
| 7 | Omitir `noindex` fuera de producción (header, `<meta robots>` y `robots.txt`) | ✅ unit (5) y E2E (`e2e-rf21-t15-sitio`, `e2e-02-sitio-paginas`). Un intento de hacerlo con `isProductionEnv` siempre verdadero rompe el build (`NEXT_PUBLIC_SITE_URL` obligatoria en producción): no mide la suite |
| 8 | Cargar los scripts de terceros antes del consentimiento (`trackersToLoad`) | ✅ unit (2) y E2E (`e2e-rf21-t15-sitio`, 4) |

**Huecos explícitos de M4-05 (ninguno es un `test.fail`):**

| Hueco | Estado | Motivo |
|---|---|---|
| Segundo idioma y secciones con el plan REAL | 🟧 M8 | La API real falla cerrado hasta `Subscription`/`TenantFeature`; se prueba con la fuente inyectada y A y B no tienen `/pt` |
| E2E-01 completo (consulta → lead → emails < 1 min), E2E-01b–01e | 🟧 M5 | El formulario funcional y los leads no existen; el sitio deja el contenedor del formulario y el WhatsApp |
| E2E-07 (UTM, referrers, métricas) y beacon `/api/e` | 🟧 M6 | Sin analítica propia todavía |
| Blog S5 (E2E-10, SEC-06) y dibujo de la sección «Del blog» | 🟧 M7 | La sección existe en el registro pero no dibuja nada |
| Editor de `TenantSite`, vista previa y versiones (E2E-05, L07) | 🟧 M9 | En M4 el `TenantSite` se carga por seed |
| NF-02: LCP < 2,5 s en laboratorio mobile; INP en campo | ✅ / 🟧 | BUG-M4-05-1 corregido (M4-06); el INP no se mide en laboratorio (TBT como sustituto) y los números de un despliegue real (Vercel + dominio) se confirman en M11 |
| Valor absoluto del `Location` del 301 al dominio canónico | 🟧 humo | Next lo entrega relativo cuando el origen canónico es el del proceso; lo cubre `site.smoke.test.ts` |
| `GET /public/property-types` (el filtro «Tipo» usa las primeras 100 publicaciones) | 🟧 tarea aparte | Falta en shared + API; no hay prueba que lo ejercite |
| Teselas del proveedor real, agrupación de marcadores del prototipo | 🟧 M11 / diseño | El E2E usa un proveedor de prueba; la agrupación no existe |
| Rate limit por IP en el borde sobre el detalle y el listado | 🟧 M11 | Es de despliegue (WAF), no del código |

## 6. Cómo se mantiene la compuerta de aislamiento

- **Rutas:** `routes.iso.test.ts` arma la app real, enumera `listRoutes()` y genera una prueba por ruta. Toda ruta registrada necesita una entrada en `apps/api/test/isolation/cases/route-cases.ts` (caso) o en `route-exemptions.ts` (exención con motivo, revisada por un humano; una ruta con `resource`/`lists` no puede eximirse). Sin entrada, la suite falla con un mensaje que dice qué agregar. Las rutas de `auth` y `POST /tenant/transfer-ownership` se cubren con casos `custom` (`cases/auth-cases.ts`).
- **Jobs:** `jobs.iso.test.ts` exige un caso en `cases/job-cases.ts` por cada tipo de `OUTBOX_JOB_TYPES` (el `Record` exhaustivo rompe la compilación) y por cada `registry.register("tipo", …)` o `cronTask("nombre", …)` que encuentre en `src/`. Un registro sin literal también falla.
- **Catálogo:** `catalog.iso.test.ts` falla si una tabla con `tenantId` no está en `MODEL_REGISTRY` (o al revés), si le falta RLS, `FORCE` o `tenant_isolation`, si una política de superadmin/system aparece fuera de D20, o si hay una función `SECURITY DEFINER` más.
- **El motor se prueba a sí mismo:** `engine.iso.test.ts` ejecuta rutas canario sanas y seis rutas deliberadamente rotas (403 en vez de 404, fuga, 404 distinguible, escritura en B, admin que devuelve emails, pública que ignora el tenant) y exige que cada una sea detectada.
- **Crons (M3-07):** cada caso de `CRON_CASES` declara también `verifyAll`: `jobs.iso` corre el cron sobre TODOS los tenants y comprueba que cada uno se procesó en SU transacción (un cron que usa el contexto de uno solo, o se salta a otro, falla). El caso de `media-orphans` usa un proveedor que ignora el prefijo pedido.
- **Filtro explícito sin RLS (M3-07):** `explicit-filters.iso.test.ts` ejecuta las consultas SQL de los repositorios de M3 (listados, reasignación de barrios, barrido de huérfanos, revalidación) con el rol `migrator` (BYPASSRLS) y el mismo contexto de tenant, para que quitar el `tenantId` de una consulta no quede tapado por RLS. Todo repositorio nuevo con SQL propio debería sumar su caso ahí.
- **Sin Docker no hay verde:** ver T-compuerta. En CI, `REQUIRE_TESTS=1` hace fallar la compuerta si ningún workspace define el script (`.github/**` es de platform).
