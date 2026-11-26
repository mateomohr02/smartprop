# SmartProp — Guía de desarrollo

SaaS multi-tenant para inmobiliarias chicas y regionales (Smart Business, `smartbusiness.ar/smartprop`): sitio web propio por inmobiliaria + panel (propiedades, CRM de leads, métricas, blog) + backoffice de superadmin. Desarrollado por una sola persona, con agentes.

**Estado:** diseño cerrado (MVP-A, decisiones D1–D20). El código todavía no existe. El v2 previo (referencia, no se migra código) está en `C:\Users\mohrm\Desktop\smartprop`.

## Antes de escribir código

- **Backend:** usar la skill `backend-standards`. **Frontend:** usar la skill `frontend-standards`. Esta guía no repite lo que dicen.
- **Desarrollo con agentes:** el proceso, los roles y las pruebas están en `docs/desarrollo/` y en las skills del proyecto `smartprop-orquestacion`, `smartprop-pruebas` y `smartprop-aislamiento`.
- La fuente de verdad del diseño está en `docs/`. Si algo de esta guía contradice a `docs/decisiones.md`, manda `decisiones.md`; avisar la contradicción.
- Toda decisión nueva o cambio de una existente se registra en `docs/decisiones.md` y la aprueba el humano. Ningún agente cambia el diseño por su cuenta.

| Necesito…                                                   | Leer                                                                        |
| ----------------------------------------------------------- | --------------------------------------------------------------------------- |
| Por qué se decidió algo                                     | `docs/decisiones.md` (D1–D20)                                               |
| Entidades, campos, validaciones, retención                  | `docs/modelo-datos.md`                                                      |
| Flujos, estados, secuencias                                 | `docs/diagramas.md` (L01–L13)                                               |
| Apps, contratos de la API, integraciones, escalado          | `docs/arquitectura.md`                                                      |
| Seguridad, aislamiento, casos de prueba                     | `docs/seguridad-validacion.md`                                              |
| Requisitos, casos de uso, reglas de negocio                 | `docs/entrega/A1-A2-definicion.md`                                          |
| Pantallas y estados de la UI                                | `docs/prototipo/index.html` (servidor `prototipo` en `.claude/launch.json`) |
| Plan, roles, hitos, pruebas                                 | `docs/desarrollo/`                                                          |
| Etapa de gestión (alquileres, ledger) — **fuera del MVP-A** | `docs/gestion-inmobiliaria.md`                                              |

## Estructura (monorepo pnpm + Turborepo)

```
apps/api         Express + TS + Sequelize + PostgreSQL (Railway; 2 réplicas web + 1 worker, mismo código)
apps/site        Plantilla del sitio de cada inmobiliaria (Next.js; 1 proyecto de Vercel por tenant)
apps/smartprop   smartbusiness.ar: comercial + /smartprop/panel + /smartprop/admin (Next.js)
packages/shared  Schemas Zod, DTOs de respuesta, enums, claves de features, schema de TenantSite/secciones
packages/config  tsconfig, ESLint, Prettier
tests/e2e        Playwright (flujos completos, varios tenants)
tests/load       k6
```

`packages/shared` no importa ningún framework (ni Sequelize, ni React, ni Express): solo Zod y TypeScript.

## Stack elegido (no cambiar sin decisión nueva)

PostgreSQL (`unaccent`, `pg_trgm`, particiones) · Cloudinary (fotos) · Mercado Pago (suscripciones en ARS) · Resend (emails desde el dominio de cada inmobiliaria) · Cloudflare (DNS de clientes y proxy delante de la API) · Cloudflare Turnstile · Leaflet + proveedor de teselas comercial (URL configurable) · Tiptap (blog) · next-intl · API Georef (seed de ubicaciones) · registro de errores **nativo** (sin Sentry) · cola propia (`OutboxJob` + `SKIP LOCKED`, sin Redis). En `apps/site`: Server Components, Tailwind + variables CSS del tema, shadcn solo para primitivos interactivos, sin Redux ni framer-motion, filtros en la URL.

**Toda integración externa vive detrás de una interfaz** (`apps/api/src/integrations/<servicio>`) con una implementación real y una falsa. Los tests nunca llaman servicios reales.

## Reglas no negociables

**Aislamiento entre tenants (requisito crítico)**

- El `tenantId` sale **solo** de la sesión (panel) o de la firma HMAC del sitio (`SITE_API_KEY`). Nunca del body, la URL ni headers del navegador.
- Todo modelo de tenant usa el guard del ORM que **lanza error si la consulta no lleva `tenantId`**.
- Row-Level Security en **todas** las tablas de tenant (`FORCE`); cada request y cada job abre transacción con `SET LOCAL app.tenant_id`.
- Recurso de otro tenant → **404**, nunca 403.
- **Acceso fuera de un tenant (D20):** el superadmin opera con `app.role = 'superadmin'` y solo sobre las tablas que el backoffice necesita; **nunca** lee contactos, leads, actividades ni consentimientos. Los jobs que recorren tenants usan `app.role = 'system'` para listarlos y una transacción por tenant con su `app.tenant_id` para trabajar. El rol `aggregator` (dataset de mercado, D13) no existe en el MVP-A.
- **Consultas antes de conocer el tenant (D20 ampliada):** login, refresh, aceptar invitación, recuperar contraseña y clave del sitio usan **solo** las cinco funciones `SECURITY DEFINER` de búsqueda puntual (`auth_lookup_*`, `site_lookup_key`), exclusivas del módulo `auth` y de `validateSiteSignature`. Apenas se conoce el tenant, todo sigue con `SET LOCAL app.tenant_id` y RLS. No se crean otras funciones `SECURITY DEFINER` sin decisión nueva.
- La suite de aislamiento (SEC-01, 02, 09, 10, 11, 12, 13, 14) es **bloqueante**: si falla, no se despliega.

**Plantilla y configuración**

- **Sin forks por cliente.** Lo que cambia entre inmobiliarias es dato (`TenantSite`, `TenantFeature`), no código. Lo exclusivo va detrás de un feature flag o en `custom/<slug>/`.
- Builds independientes de los datos: no prerenderizar propiedades en el build; ISR bajo demanda con tags `tenant:<id>:*`.
- Ningún sitio se publica en producción sin el dominio propio de la inmobiliaria. La revisión previa se hace en una vista previa protegida.

**API y datos**

- Cambios de contrato con _expand/contract_: durante un canary conviven dos versiones del sitio con una sola API.
- Efectos secundarios (emails, revalidaciones, avisos) **solo por outbox**, en la misma transacción que el dato. El outbox no guarda datos personales: guarda IDs.
- Montos como enteros en la unidad mínima + moneda. Nunca `float`.
- Fechas en UTC; los días de métricas, el cron y el panel usan `Tenant.timezone`. El reloj se inyecta (`Clock`) para poder probar cortes de día y plazos.
- Enums de dominio definidos una vez en `packages/shared` (texto + `CHECK` en la DB).
- `Property` (inmueble) ≠ `Listing` (publicación). Una publicación cerrada no se reabre.
- Webhooks de Mercado Pago: verificar firma y consultar el pago a su API antes de cambiar estados; conciliación diaria.

**Privacidad**

- Sin cookies ni storage para analítica; sin guardar IPs. El banner de cookies solo aparece si el tenant activa GA4/Pixel/GTM, y esos scripts no cargan hasta que el visitante acepta.
- Nunca datos personales ni secretos en logs, `ErrorLog`, `AuditLog` u outbox.
- Tokens en cookies `httpOnly`; nunca en `localStorage`.
- Secretos solo en variables de entorno; nunca en el repo. `.env.example` sin valores reales.

## Fuera del MVP-A (no implementar sin decisión nueva)

Gestión inmobiliaria y ledger · toda IA (incluida la traducción automática) · cobro en USD · dataset de mercado e informes (D13) · Search Console por API · portales · Ads · alertas para visitantes · liberación por tandas con GitHub Actions · impersonación de tenants · automatización de DNS, email y Search Console en el onboarding (en el MVP-A es una checklist guiada; RT-18).

## Calidad

- **Pirámide de pruebas** (detalle en `docs/desarrollo/estrategia-pruebas.md`): unitarias (Vitest) · integración con Postgres real y RLS activo (Vitest + Supertest + Testcontainers) · contrato (respuestas validadas contra los schemas de `packages/shared`) · **suite de aislamiento** · E2E (Playwright) por caso de uso y por rama de cada diagrama L01–L13 · carga (k6: 50 req/s, p95 < 300 ms) · Lighthouse y accesibilidad (axe).
- Casos y criterios de aceptación en `docs/seguridad-validacion.md` §6; los bloqueantes condicionan el lanzamiento. Trazabilidad requisito → prueba en `docs/desarrollo/matriz-trazabilidad.md`.
- Sitios: Core Web Vitals "bueno" en mobile y Lighthouse ≥ 90 en home y detalle.
- No se debilita ni se saltea una prueba para que pase. Una prueba que falla se arregla o se reporta.
- **Todo cambio entra a `main` por pull request** en `github.com/mateomohr02/smartprop`, con el CI completo en verde (integración, contrato, aislamiento, build y E2E solo corren en PR). Nunca push directo a `main`: un push a `main` despliega staging (Vercel y Railway). Railway además espera al CI del commit (Wait for CI).
- Commits convencionales (`feat:`, `fix:`, `refactor:`, `chore:`, `test:`). `strict: true`, sin `any` nuevos.
- Código en inglés; contenido y textos de interfaz en español.

## Comandos

_A definir al crear el monorepo (hito M0)._ Por ahora: `python -m http.server 4321 --directory docs/prototipo` para ver el prototipo.
