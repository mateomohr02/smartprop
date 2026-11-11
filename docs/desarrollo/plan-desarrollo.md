# SmartProp — Plan de desarrollo multiagente (MVP-A)

> Cómo se construye el MVP-A con un agente orquestador y subagentes especializados.
> Complementa: [`estrategia-pruebas.md`](estrategia-pruebas.md) · [`matriz-trazabilidad.md`](matriz-trazabilidad.md) · [`PROMPT-ORQUESTADOR.md`](PROMPT-ORQUESTADOR.md) · skills `smartprop-orquestacion`, `smartprop-pruebas`, `smartprop-aislamiento`.
> Fuente de verdad del diseño: `docs/decisiones.md` (D1–D20). Este plan no cambia decisiones; si encuentra un problema, lo reporta.

---

## 1. Objetivo y criterio de terminado del MVP-A

**Objetivo:** dejar en producción las tres apps (`api`, `site`, `smartprop`) con el alcance de D5, listas para el onboarding de 3 inmobiliarias.

**El MVP-A está terminado cuando:**
1. Todos los requisitos RF-01 a RF-21 y los casos de uso UC-01 a UC-16 tienen al menos una prueba E2E verde (`matriz-trazabilidad.md` sin huecos).
2. Todas las ramas de los diagramas L01–L13 tienen una prueba que las recorre.
3. Los casos bloqueantes de `seguridad-validacion.md` §6 están verdes, incluida la suite de aislamiento completa.
4. Pasan los criterios no funcionales: k6 (NF-01), Core Web Vitals y Lighthouse (NF-02, NF-03), restauración de backup (NF-04), accesibilidad (NF-05).
5. Un tenant piloto completa el onboarding (L09) en staging con su dominio, y el humano lo aprueba.

---

## 2. Roles

| Rol | Tipo | Responsabilidad | Puede modificar | No puede |
|---|---|---|---|---|
| **Orquestador** | Sesión principal | Planifica, escribe los briefs, asigna tareas, integra ramas, corre las compuertas, mantiene `docs/desarrollo/estado.md` y la matriz, escala dudas al humano | `docs/desarrollo/**`, archivos raíz de coordinación, merges | Escribir funcionalidades él mismo (salvo pegamento mínimo); cambiar `docs/decisiones.md` sin aprobación humana |
| **platform-engineer** | Subagente | Monorepo, `packages/config`, CI, Docker Compose local, entorno E2E, script `onboard`, configuración de despliegue | Raíz del repo (`package.json`, `turbo.json`, `pnpm-workspace.yaml`), `.github/**`, `packages/config/**`, `infra/**`, `scripts/**`, `docker-compose*.yml` | Lógica de negocio de las apps |
| **contracts-engineer** | Subagente (o el backend-engineer en modo contrato) | Schemas Zod, DTOs, enums, claves de features, schema de `TenantSite` | `packages/shared/**` | Nada fuera de `packages/shared` |
| **backend-engineer** | Subagente (una instancia por módulo en paralelo) | Módulos de la API, migraciones, workers, integraciones con su fake | `apps/api/src/modules/<módulo asignado>/**`, `apps/api/src/db/migrations/**` (solo la migración de su tarea), `apps/api/src/integrations/<asignada>/**`, tests de la API | `packages/shared` (pide cambios al contracts-engineer), otros módulos |
| **site-engineer** | Subagente | Plantilla `apps/site`: secciones, tema, páginas públicas, i18n, SEO, tracking, proxy firmado | `apps/site/**` | API y panel |
| **panel-engineer** | Subagente | `apps/smartprop`: comercial, login, panel, backoffice | `apps/smartprop/**` | API y sitio |
| **qa-engineer** | Subagente | E2E, suite de aislamiento, carga, Lighthouse, accesibilidad, matriz de trazabilidad (en conjunto con el orquestador) | `tests/**`, `apps/*/test-utils/**` (solo helpers de prueba) | Código de las apps: si encuentra un bug, lo reporta |
| **security-reviewer** | Subagente (solo lectura) | Revisión bloqueante de todo cambio que toque autenticación, tenants, RLS, pagos, webhooks, datos personales o secretos | Nada (solo informa) | Aprobar su propio trabajo; modificar código |
| **Humano** (Mateo) | — | Aprueba cada hito, cualquier cambio de diseño, credenciales y cuentas externas, despliegues a producción | Todo | — |

**Reglas de propiedad**
- Cada tarea declara los directorios que toca. Dos agentes que escriben nunca tocan los mismos archivos a la vez.
- **Contrato primero:** cuando una funcionalidad atraviesa varias apps, primero se integra el cambio en `packages/shared` (contracts-engineer), y recién después backend, sitio y panel trabajan en paralelo contra ese contrato.
- **Migraciones en serie:** una migración por tarea; el orquestador integra las ramas con migraciones de a una y en orden.
- Cada subagente que escribe trabaja en su propio **git worktree y rama** (`feat/<hito>-<tarea>`). El orquestador integra a `main` solo con las compuertas verdes.

---

## 3. Hitos

Cada hito termina con una **demo guiada** para el humano (sección 7) y su aprobación.

| Hito | Contenido | Depende de | Puede ir en paralelo con |
|---|---|---|---|
| **M0 · Fundaciones** | Repo git, monorepo, config compartida, CI, Docker Compose (Postgres 16, Mailpit, fakes), esqueleto de las 3 apps, `packages/shared` vacío, env validado con Zod | — | — |
| **M1 · Núcleo multi-tenant y seguridad** | Tenant, User, roles, login con cookies httpOnly + refresh, 2FA superadmin, guard del ORM, RLS + `SET LOCAL` por request y por job (D18, D20), `AuditLog`, `ErrorLog`, rate limit, outbox + worker, `Clock`, arnés de la suite de aislamiento con 2 tenants | M0 | — (es la base de todo) |
| **M2 · Catálogos y ubicaciones** | Seed Georef, catálogos globales, búsqueda `unaccent` + `pg_trgm`, barrios en revisión, fusión con alias (L13) | M1 | M3-contratos, M4-base |
| **M3 · Inventario** | `Property`, `Listing`, traducciones, medios (firma Cloudinary), transiciones e historial (L02), revalidación por outbox (L08); pantallas P2, P3 | M1, M2 (ubicaciones) | M4 |
| **M4 · Sitio público** | `TenantSite` + registro de secciones, tema por variables, home, listado con filtros, mapa Leaflet, detalle, legales, 404/410, i18n, sitemap, robots, schema.org, proxy firmado, consentimiento de cookies (RT-07); pantallas S1–S4 | M1, contrato de M3 | M3, M5 |
| **M5 · CRM de leads** | Endpoint público con honeypot, Turnstile y rate limit; deduplicación; pipeline (L04); actividades; visitas; carga manual; emails por outbox con dominio del tenant y respaldo (L03); pantallas P4, P5 | M1, M3 | M4, M6 |
| **M6 · Métricas** | Beacon, proxy `/api/e`, ingesta con las 6 capas anti-bots (L05), particiones, resumen nocturno por zona horaria (L06), búsquedas y demanda insatisfecha, clasificación de canal, gating por plan; pantallas P1, P6, P7 | M3, M4 | M5, M7 |
| **M7 · Blog** | Posts, Tiptap con lista blanca, traducciones, métricas por post; pantalla S5 | M4 | M6 |
| **M8 · Suscripción y ciclo de vida** | Planes y features (`requireFeature`, `featuresSnapshot`), Mercado Pago (suscripción, webhook verificado, conciliación diaria), ciclo L11 con el reloj inyectado, pantalla P8, exportación de datos | M1 | M2–M7 |
| **M9 · Backoffice y onboarding** | B1–B3, editor de `TenantSite` con borrador, vista previa, publicación y versiones (L07); script `onboard` idempotente (DB, Vercel, variables) + checklist guiada de DNS, email y Search Console (RT-18); `Deployment`; liberación con dos ramas (L10) | M4, M8 | — |
| **M10 · Sitio comercial** | `smartbusiness.ar/smartprop`: producto, planes con precio con y sin llamada (D14), formulario de contacto, login (P0, M1) | M1 | M2–M9 |
| **M11 · Endurecimiento y lanzamiento** | k6, Lighthouse CI, axe, prueba de restauración, revisión de seguridad completa, onboarding de un piloto en staging | Todos | — |

---

## 4. Desglose de tareas

Formato: **ID** · tarea · rol · depende de · pruebas que la cierran (IDs de `seguridad-validacion.md` §6 y de `estrategia-pruebas.md`).

### M0 · Fundaciones
| ID | Tarea | Rol | Dep. | Cierra con |
|---|---|---|---|---|
| M0-01 | `git init`, pnpm workspaces, Turborepo, `packages/config` (tsconfig strict, ESLint, Prettier), Husky + lint-staged, commits convencionales | platform | — | CI verde en un commit vacío |
| M0-02 | Docker Compose local: Postgres 16 con `unaccent` y `pg_trgm`, Mailpit, servidor de fakes (Mercado Pago, Vercel, Cloudinary, Resend, Georef) | platform | M0-01 | `docker compose up` sano |
| M0-03 | Esqueleto de `apps/api` según la skill de backend (`env.ts` con Zod, `AppError`, `catchAsync`, `sendResponse`, `/health`) | backend | M0-01 | Unit + integración de `/health` |
| M0-04 | Esqueleto de `apps/site` y `apps/smartprop` según la skill de frontend (cliente de API centralizado, `env.ts`, layout, `noindex` en panel) | site / panel | M0-01 | Build verde |
| M0-05 | CI: lint, typecheck, unit, integración con Testcontainers, escaneo de secretos, `npm audit`; caché de Turborepo; `turbo-ignore` | platform | M0-01 | Pipeline verde |
| M0-06 | Arnés de pruebas: Vitest, Supertest, Testcontainers, Playwright con 2 sitios (tenant A y B) + smartprop + api + worker, seed de prueba | qa + platform | M0-02..04 | Un E2E "hola mundo" por app |

### M1 · Núcleo multi-tenant y seguridad
| ID | Tarea | Rol | Dep. | Cierra con |
|---|---|---|---|---|
| M1-01 | Contratos: enums de roles, estados de tenant, errores; schemas de login y usuario | contracts | M0 | Tests de schemas |
| M1-02 | Modelos y migraciones `Tenant` (con `timezone`), `User`, `RefreshToken`, `AuditLog`, `ErrorLog`, `OutboxJob` | backend | M1-01 | Integración |
| M1-03 | **Aislamiento** según la skill `smartprop-aislamiento`: guard del ORM, roles de DB (`app`, `migrator`, `readonly`), políticas RLS con `FORCE`, middleware de transacción por request, contexto por job, `app.role` superadmin y system, **cinco funciones `SECURITY DEFINER` de búsqueda puntual** (D20 ampliada) | backend | M1-02 | SEC-01, 09, 10, 11, 12, 13 (arnés) |
| M1-04 | Auth: login, refresh rotativo, logout, invitaciones, recuperación de contraseña, bloqueo temporal, 2FA TOTP para superadmin, revocación al desactivar — usando **solo** las funciones de búsqueda puntual antes de conocer el tenant (D20 ampliada); `Invitation`, `PasswordResetToken`, `LoginRateLimit` | backend | M1-03 | SEC-05, 07, 14, T8; L12 |
| M1-05 | Middlewares en el orden de L01 (`validateSiteSignature`, `validateTenant`, `authenticate`, `restrictTo`, `validateSubscription`, `requireFeature`, `validateBody`) | backend | M1-03 | Integración de cada rama de L01; SEC-02, 04 |
| M1-06 | Outbox + worker (`SKIP LOCKED`, reintentos con espera creciente, idempotencia) + advisory lock para el cron + `Clock` inyectable | backend | M1-02 | Unit + integración; FUN-02 |
| M1-07 | Registro de errores nativo (filtro de datos personales en mensaje y stack, RT-11) + rate limit sobre Postgres | backend | M1-02 | SEC-08 |
| M1-08 | Login y layout del panel y del backoffice con guard de rutas por prefijo y rol | panel | M1-04 | E2E-04 |
| M1-09 | Suite de aislamiento automática: enumera todas las rutas registradas y prueba acceso cruzado | qa | M1-05 | SEC-01, 02, 09, 10, 11, 12, 13, 14 en CI, bloqueante |

### M2 a M10 (resumen por hito; el orquestador detalla cada tarea con el formato de arriba antes de iniciar el hito)
| Hito | Tareas principales (rol) | Cierra con |
|---|---|---|
| M2 | Contratos de catálogo (contracts) · seed Georef de las provincias de lanzamiento desde un snapshot versionado (backend) · búsqueda tolerante + barrios `pending_review` + fusión con alias y reasignación (backend) · aviso al superadmin por outbox (backend) | FUN-08; E2E-08; ramas de L13 |
| M3 | Contratos de `Property`, `Listing`, traducciones y medios (contracts) · modelos con RLS y migraciones (backend) · transiciones de L02 con historial y regla "cerrada no se reabre" (backend) · firma de subida a Cloudinary con carpeta por tenant (backend) · revalidación por outbox (backend) · P2 y P3 con borrador, duplicar, fotos ordenables, ubicación nueva (panel) | FUN-05, 06, 11; E2E-02; ramas de L02 y L08 |
| M4 | Schema de `TenantSite` y registro de secciones (contracts) · tema por variables CSS con validación de contraste AA (site) · páginas S1–S4 con ISR y tags (site) · Leaflet con carga diferida y ubicación aproximada (site) · i18n con rutas `[locale]` y "sin traducción aprobada no se publica" (site) · sitemap, robots con política de bots de IA, schema.org, 301 a dominio canónico, `noindex` fuera de producción (site) · proxy firmado HMAC (site + backend) · consentimiento de cookies (site) | FUN-05, 07; NF-02, NF-03; E2E-09; T15 |
| M5 | Contratos de leads (contracts) · endpoint público con honeypot, Turnstile, rate limit y 200 simulado (backend) · deduplicación de contacto (backend) · pipeline L04 con `firstResponseAt` y motivo de pérdida (backend) · emails por outbox desde el dominio del tenant con respaldo (backend) · P4, P5 y carga manual (panel) · formulario de S3 con sus 5 estados y fallback a WhatsApp (site) | FUN-01, 02, 03, 04; SEC-06 (en mensajes); E2E-01, E2E-03; ramas de L03 y L04 |
| M6 | Contratos de eventos y canales (contracts) · beacon y proxy `/api/e` sin cookies (site) · ingesta con las 6 capas y `MetricRejection` (backend) · particiones diarias UTC (backend) · resumen nocturno por zona horaria e idempotente, sin borrar crudo sin resumen (backend) · búsquedas en rangos y demanda insatisfecha (backend) · ocultar celdas con < 3 visitantes (RT-12) (backend) · P1, P6 con gating por plan, P7 (panel) | MET-01..07; E2E-07; ramas de L05 y L06 |
| M7 | Contratos de posts (contracts) · posts con traducciones y lista blanca de nodos de Tiptap (backend) · editor Tiptap en el panel (panel) · S5 con eventos de lectura, interacción y compartido (site) | SEC-06; E2E-10 |
| M8 | Contratos de planes, features y suscripción (contracts) · `requireFeature` + `featuresSnapshot` (backend) · integración Mercado Pago con fake: suscripción, webhook con firma y consulta, idempotencia, conciliación diaria (backend) · job del ciclo L11 con el reloj (backend) · P8 y avisos (panel) · exportación a pedido (backend) | SEC-03; FUN-10; E2E-06; ramas de L11 |
| M9 | B1–B3 (panel) · editor de `TenantSite` con borrador, vista previa con draft mode, publicación con versión y rollback (panel + backend + site) · script `onboard` idempotente con progreso por paso (platform) · checklist guiada de DNS/email/Search Console (panel) · `Deployment` y liberación con dos ramas (platform) | FUN-12; NF-06; E2E-05; ramas de L07, L09, L10 |
| M10 | Sitio comercial con planes Base/Premium y Pro/Full "Próximamente", ambos precios de setup publicados, formulario de contacto (panel) | E2E-11 |
| M11 | k6 (qa) · Lighthouse CI y axe (qa) · prueba de restauración (platform) · revisión de seguridad completa (security) · onboarding de un piloto en staging (orquestador + humano) | NF-01..06; todos los bloqueantes |

---

## 5. Definición de terminado de una tarea

Una tarea está terminada cuando **todo** esto es cierto:
1. El código cumple la skill correspondiente (`backend-standards` / `frontend-standards`) y las reglas de `CLAUDE.md`.
2. Tiene pruebas unitarias de su lógica y de sus schemas.
3. Si agrega o modifica un endpoint: prueba de integración (feliz + 401/403/404/422 según corresponda) y prueba de contrato contra `packages/shared`.
4. Si agrega una tabla o un endpoint de tenant: queda cubierto por la suite de aislamiento (lo verifica el qa-engineer).
5. Si cambia un flujo visible para el usuario: prueba E2E del caso de uso y de las ramas del diagrama L correspondiente.
6. Lint, typecheck y todas las pruebas en verde; cobertura mínima respetada (ver `estrategia-pruebas.md` §3).
7. Si toca autenticación, tenants, RLS, pagos, webhooks, datos personales o secretos: **aprobación del security-reviewer**.
8. `matriz-trazabilidad.md` actualizada con las pruebas que cubren cada requisito y rama.
9. El reporte de la tarea (plantilla en la skill `smartprop-orquestacion`) lista desvíos, supuestos y dudas abiertas.

---

## 6. Compuertas de integración (CI)

| Momento | Corre | Bloquea si falla |
|---|---|---|
| Cada push a una rama | lint, typecheck, unit, escaneo de secretos | Sí |
| Antes de integrar a `main` | + integración con Postgres real y RLS, contrato, **suite de aislamiento**, E2E del hito en curso | Sí |
| Nocturno | E2E completo, k6 de humo, `npm audit` | Abre una tarea |
| Cierre de hito | E2E completo, Lighthouse, axe, matriz sin huecos para el hito, revisión de seguridad | Sí (no se aprueba el hito) |
| Antes de producción (M11) | k6 completo (NF-01), restauración (NF-04), checklist de lanzamiento | Sí |

---

## 7. Demo de cierre de hito (para el humano)

El orquestador prepara, por hito, un guion corto que el humano puede seguir en el entorno local o de staging:
1. Qué casos de uso quedaron cubiertos y cómo probarlos a mano (pasos y usuarios de prueba).
2. Capturas de las pantallas del prototipo implementadas, comparadas con `docs/prototipo/`.
3. Resultado de las compuertas y de la matriz.
4. Desvíos del diseño, supuestos tomados y decisiones que necesita el humano.

El hito no se considera cerrado sin el "aprobado" explícito del humano.

---

## 8. Qué necesita el humano (no lo hacen los agentes)

- Crear cuentas y entregar **claves de prueba** de Vercel, Railway, Cloudinary, Resend, Mercado Pago (credenciales de prueba), Cloudflare y el proveedor de teselas. Los agentes trabajan con fakes hasta tenerlas; nunca piden ni guardan claves de producción.
- Aprobar cualquier cambio en `docs/decisiones.md`.
- Aprobar cada hito y todo despliegue a staging o producción.
- Consultas legales y contables pendientes (TyC, política de privacidad, aviso de incidentes).
