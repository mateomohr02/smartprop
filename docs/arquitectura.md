# SmartProp — Arquitectura e integraciones (v0.1)

> Día 6 de la guía: componentes, responsabilidades, contratos, integraciones, límites de confianza y tecnologías candidatas.
> Las decisiones tecnológicas nuevas de este documento se registran como **D17** en [`decisiones.md`](decisiones.md) (a confirmar).

## Índice de diagramas

| Código | Diagrama | Imagen |
|---|---|---|
| A01 | Contexto del sistema | [`A01-contexto-sistema.png`](img/v0.1/A01-contexto-sistema.png) |
| A02 | Contenedores y despliegue | [`A02-contenedores-despliegue.png`](img/v0.1/A02-contenedores-despliegue.png) |
| A03 | Componentes de la API | [`A03-componentes-api.png`](img/v0.1/A03-componentes-api.png) |
| A04 | Límites de confianza | [`A04-limites-confianza.png`](img/v0.1/A04-limites-confianza.png) |
| A05 | Gestión (D47): módulos, jobs e integraciones | Solo Mermaid, sección «Gestión inmobiliaria v1» |

---

## A01 · Contexto del sistema

Quién usa SmartProp y con qué sistemas externos se comunica.

```mermaid
---
title: A01 · Contexto del sistema
---
flowchart TB
    VIS(["Visitante<br/>busca propiedades"])
    AGT(["Usuarios de la inmobiliaria<br/>dueño, admin, agente"])
    SA(["Superadmin<br/>Smart Business"])
    PROS(["Prospecto<br/>inmobiliaria interesada"])

    SP["SmartProp<br/>sitios de inmobiliarias + panel + backoffice + API"]

    MP["Mercado Pago<br/>suscripciones en ARS"]
    CLD["Cloudinary<br/>imágenes y videos"]
    VER["Vercel<br/>hosting, dominios, SSL"]
    GEO["API Georef<br/>ubicaciones oficiales"]
    MAIL["Proveedor de email<br/>transaccional"]
    TS["Cloudflare Turnstile<br/>anti-bots"]
    MAP["Proveedor de mapas<br/>teselas"]
    GSC["Google Search Console<br/>verificación y sitemaps"]
    BOTS["Buscadores y bots de IA<br/>Google, Bing, ChatGPT…"]

    VIS -->|navega, consulta| SP
    AGT -->|gestiona propiedades, leads, métricas| SP
    SA -->|configura tenants y sitios| SP
    PROS -->|pide demo, contrata| SP
    BOTS -->|indexan según robots.txt| SP

    SP -->|cobros y webhooks| MP
    SP -->|sube y sirve medios| CLD
    SP -->|crea proyectos, dominios, despliegues| VER
    SP -->|seed y normalización| GEO
    SP -->|avisos de leads, invitaciones| MAIL
    SP -->|valida tokens del formulario| TS
    SP -->|mapas del listado y detalle| MAP
    SP -->|verificación y envío de sitemap| GSC
```

---

## A02 · Contenedores y despliegue

```mermaid
---
title: A02 · Contenedores y despliegue
---
flowchart LR
    subgraph VERCEL["Vercel"]
        SITE1["apps/site<br/>Sitio inmobiliaria A"]
        SITE2["apps/site<br/>Sitio inmobiliaria B"]
        SITEN["apps/site<br/>… x N"]
        SPA["apps/smartprop<br/>marketing + panel + admin"]
    end
    subgraph RAILWAY["Railway (red privada)"]
        API["apps/api<br/>Express + Sequelize<br/>servicio web x2 réplicas"]
        WRK["apps/api<br/>worker + cron<br/>mismo código, otro proceso"]
        PG[("PostgreSQL<br/>+ unaccent, pg_trgm,<br/>particiones")]
    end
    BK[("Backups cifrados<br/>almacenamiento externo")]
    SHARED["packages/shared<br/>schemas Zod, enums, features"]

    CF["Cloudflare<br/>proxy, WAF, DDoS"]
    SITE1 -- HTTPS + firma del sitio --> CF
    SITE2 --> CF
    SITEN --> CF
    SPA -- HTTPS + JWT --> CF
    CF --> API
    API --> PG
    WRK --> PG
    WRK -- revalidación --> SITE1
    WRK -- revalidación --> SITE2
    PG -. pg_dump nocturno .-> BK
    SHARED -. compilado en .-> SITE1
    SHARED -. compilado en .-> SPA
    SHARED -. compilado en .-> API
```

| Contenedor | Responsabilidad | Escala |
|---|---|---|
| `apps/site` | Renderizar el sitio público con ISR; proxy de eventos (`/api/e`) y de leads; recibir revalidaciones | 1 proyecto de Vercel por tenant (D1) |
| `apps/smartprop` | Sitio comercial, panel de inmobiliarias, backoffice; server actions con cookie httpOnly | 1 proyecto |
| `apps/api` (web) | API REST: validación, autorización, reglas de negocio, webhooks | 1 servicio en Railway |
| `apps/api` (worker) | Procesar el outbox (emails, revalidaciones, avisos), cron nocturno (resúmenes, retención, mercado, suscripciones, conciliación con Mercado Pago) | 1 servicio en Railway, mismo repo, otro comando de arranque |
| PostgreSQL | Única base de datos | 1 instancia en Railway |

**Por qué el worker es un proceso aparte:** si un envío de email masivo o el cron nocturno se demoran, no deben frenar las respuestas de la API. Al ser el mismo código, no se mantiene un segundo proyecto.

---

## A03 · Componentes de la API

Estructura de la skill de backend: un módulo por dominio; controllers → services → modelos; nada de lógica en controllers.

```mermaid
---
title: A03 · Componentes de la API
---
flowchart TB
    subgraph MW["Middlewares (orden de L01)"]
        direction LR
        M1[validateSiteSignature] --> M2[validateTenant]
        M3[authenticate] --> M4[restrictTo] --> M5[validateSubscription] --> M6[requireFeature] --> M7[validateBody]
    end

    subgraph MODS["modules/"]
        AUTH[auth<br/>login, refresh, 2FA, invitaciones]
        TEN[tenant<br/>estado, onboarding, deploy-targets]
        SITE[tenant-site<br/>borrador, publicación, versiones]
        PROP[property<br/>inmuebles, medios, ambientes]
        LIST[listing<br/>publicaciones, estados, traducciones]
        CAT[catalog<br/>ubicaciones, tipos, amenities, revisión]
        POST[post<br/>blog]
        CRM[crm<br/>contactos, leads, actividades, visitas]
        MET[metrics<br/>ingesta, consultas del panel]
        SRCH[search<br/>búsqueda pública, demanda]
        BILL[billing<br/>planes, suscripciones, webhooks MP]
        USR[user<br/>usuarios y roles]
        MKT[market<br/>dataset agregado D13]
    end

    subgraph INFRA["shared infra"]
        OUT[outbox<br/>encolar jobs]
        AUD[audit<br/>AuditLog]
        INT[integrations<br/>vercel, cloudinary, mercadopago,<br/>georef, email, turnstile]
        UT[utils<br/>AppError, sendResponse, catchAsync, crypto]
    end

    MW --> MODS
    MODS --> OUT
    MODS --> AUD
    MODS --> INT
    MODS --> UT
```

---

## A04 · Límites de confianza

Dónde termina lo que se controla y qué se verifica al cruzar cada límite.

```mermaid
---
title: A04 · Límites de confianza
---
flowchart LR
    subgraph Z0["Zona 0 · Internet (no confiable)"]
        BR["Navegador del visitante"]
        BOT["Bots"]
        WH["Webhooks entrantes"]
    end
    subgraph Z1["Zona 1 · Servidores de Next en Vercel"]
        SS["Servidor del sitio<br/>agrega TENANT_ID y firma"]
        SPS["Servidor de SmartProp<br/>lee cookie httpOnly"]
    end
    subgraph Z2["Zona 2 · API (Railway)"]
        API["API<br/>autoriza todo de nuevo"]
    end
    subgraph Z3["Zona 3 · Datos (red privada)"]
        DB[("PostgreSQL")]
    end

    BR -- "1 · datos sin confianza:<br/>Zod, Turnstile, rate limit" --> SS
    BOT -- "robots, isbot, rate limit" --> SS
    BR -- "cookie httpOnly, Secure, SameSite" --> SPS
    SS -- "2 · HMAC por tenant + timestamp" --> API
    SPS -- "2 · JWT en header desde el servidor" --> API
    WH -- "3 · firma de MP + consulta a la API de MP" --> API
    API -- "4 · usuario de DB con permisos mínimos,<br/>tenantId en toda consulta" --> DB
```

| Límite | Riesgo | Control |
|---|---|---|
| 1 · Navegador → servidor del sitio | Datos manipulados, bots, spam | Zod, honeypot, Turnstile, rate limit, `isbot`. El navegador **nunca** decide el `tenantId` |
| 2 · Sitio → API | Que alguien se haga pasar por el sitio de una inmobiliaria y cargue leads o eventos falsos | **Firma HMAC por tenant** (`SITE_API_KEY`, distinta de `REVALIDATE_SECRET`) + timestamp para evitar repeticiones. La API valida que la firma corresponda al `TENANT_ID` enviado |
| 2 · SmartProp → API | Robo de sesión | JWT de vida corta en cookie httpOnly; la API revalida rol, tenant, suscripción y feature en cada request |
| 3 · Webhooks → API | Avisos de pago falsos o perdidos | Firma de Mercado Pago + consulta del pago a su API + idempotencia + conciliación diaria (D16) |
| 4 · API → DB | Fuga entre tenants por un bug | `tenantId` obligatorio en servicios; usuario de DB sin permisos de `DROP`/`TRUNCATE`; tablas del ledger y de auditoría solo con `INSERT`/`SELECT`. RLS a evaluar (Día 8) |

> **Nuevo respecto de D1:** cada tenant tiene **dos secretos** — `REVALIDATE_SECRET` (API → sitio) y `SITE_API_KEY` (sitio → API). Ambos los genera el script `onboard` y se guardan cifrados.

---

## Contratos de la API (v1)

Prefijo `/api/v1`. Formato de respuesta único (skill de backend): `{ status, data, message? }` y errores `{ status: 'fail'|'error', message, errors? }`. Los schemas de entrada/salida viven en `packages/shared`.

### Públicos — llamados por el servidor del sitio (firma HMAC)

| Método y ruta | Uso | Notas |
|---|---|---|
| `GET /public/site` | Configuración publicada del sitio | Cache tag `tenant:<id>:site` |
| `GET /public/listings?filtros&page&locale` | Listado con filtros. D32 suma `amenities` (slugs del catálogo; se exigen todas; tope 10), `bathrooms` y `totalM2Min` (mínimos), `expensesMax` (máximo en ARS, unidad mínima) y `financing=true`; **no hay filtro de cocheras** (es una comodidad del catálogo). Las tarjetas traen `expensesAmountArs` (aunque el precio esté oculto) y `financingAvailable`, sin el texto del detalle. Una publicación sin expensas cargadas no cumple el filtro de expensas, y ese filtro no usa ni revela un precio oculto | Cache tag `tenant:<id>:listings` |
| `GET /public/listings/map?filtros` | Puntos del mapa (respeta `showExactLocation`); mismos filtros que el listado | |
| `GET /public/listings/:locale/:slug` | Detalle (con `financingAvailable` y `financingDetail`, texto plano); 404 si `paused`, 410 si `closed` | Tag `listing:<id>` |
| `GET /public/amenities?locale` | Comodidades del catálogo global que usan publicaciones **publicadas** del tenant de la firma con traducción pública en ese idioma, ordenadas por nombre; alimenta el filtro «Comodidades» del sitio (D32). Nunca lista las de otro tenant ni las de borradores, pausadas o cerradas; sin comodidades, lista vacía (no 404); idioma no habilitado, lista vacía | Tag `tenant:<id>:listings` |
| `GET /public/locations` | Ubicaciones con publicaciones activas (D9) | |
| `GET /public/posts`, `GET /public/posts/:locale/:slug` | Blog | |
| `GET /public/sitemap` | Datos para `sitemap.ts` | |
| `POST /public/leads` | Envío del formulario | Turnstile, honeypot, rate limit (L03) |
| `POST /public/commercial-inquiries` | Contacto comercial de SmartProp (sitio comercial; sin tenant) | IP del visitante firmada con `SMARTPROP_SERVER_SECRET` (401 si falta), rate limit 5/h por IP y tope por email, honeypot y Turnstile (200 simulado), tabla global `CommercialInquiry`, aviso por outbox (M10-02) |
| `POST /public/events` | Lote de eventos de métricas (hasta 20). `page_view` lleva `entry` (D33; ausente = entrada); los eventos posteriores de la misma carga pueden llevar las `signals` de la entrada (D34); `search_impression` lleva `listingIds` (hasta el tamaño máximo de página, sin repetidos). Responde 204 | L05 |
| `POST /public/searches` | Búsqueda realizada + cantidad de resultados | D3 |

### Panel — usuarios del tenant (cookie de sesión)

| Recurso | Endpoints | Roles |
|---|---|---|
| Auth | `POST /auth/login`, `/auth/login/2fa`, `/auth/refresh`, `/auth/logout`, `/auth/invitations/accept`, `/auth/password/forgot`, `/auth/password/reset`. **Google (D28, solo usuarios de inmobiliarias):** `GET /auth/providers` (`{ google: boolean }`), `GET /auth/google/start`, `GET /auth/google/callback` (OIDC con código + PKCE; `state` y `nonce` en cookie `httpOnly`) y `POST /auth/google/exchange` (solo lo llama el servidor de SmartProp con un `Origin` de confianza: canjea un ticket de un solo uso, atado al navegador, por la sesión). Sin las variables de entorno de Google, `start`, `callback` y `exchange` responden 404 | — |
| Propiedades | `GET/POST /properties`, `GET/PUT /properties/:id`, `POST /properties/:id/duplicate`, `POST /properties/:id/media/sign` (firma de subida a Cloudinary), `POST /properties/:id/media` (registrar el archivo subido), `PUT /properties/:id/media/:mediaId` (texto alternativo), `DELETE /properties/:id/media/:mediaId`, `PUT /properties/:id/media/order` | todos; `DELETE` owner/admin |
| Publicaciones | `GET/POST /listings`, `PUT /listings/:id`, `POST /listings/:id/transition` `{to, reason?}`. D32: el alta y la edición aceptan `financingAvailable` y `financingDetail` (≤ 500; en la edición, ausente = sin cambios); `GET /listings` trae `leadCount` y `visits30d` | todos; cerrar/eliminar owner/admin |
| Blog | `GET/POST /posts`, `GET/PUT /posts/:id`, `POST /posts/:id/transition`, `POST /posts/media/sign` (firma de subida de imágenes a `smartprop/<tenantId>/blog/`) | todos; feature `blog` |
| CRM | `GET/POST /leads`, `GET/PUT /leads/:id`, `POST /leads/:id/activities`, `POST /leads/:id/transition`, `GET/POST /visits` | todos |
| Métricas | `GET /metrics/overview` (D33: `totals.visits` = entradas, `totals.pageViews` = todos los `page_view`, `pageViewsByPage` por tipo de página), `/metrics/traffic`, `/metrics/listings/:id/funnel`, **`/metrics/listings/:id`** (D34, ficha de la propiedad: apariciones en resultados, vistas del detalle, visitantes únicos, consultas y desglose por canal y por campaña, hasta 20; todos los roles y sin feature de plan; una publicación de otro tenant o inexistente da el mismo 404; mismo límite de lectura que el resto), `/metrics/searches/unmet`, `/metrics/leads`, `GET /metrics/posts` (vistas, interacciones y compartidos por nota; todos los planes). Todos menos `/metrics/posts` incluyen el día en curso en vivo (tiempo real, D3) | según plan (`requireFeature`) |
| UTM | `POST /utm-links` | todos |
| Catálogos | `GET /catalog/locations?q=`, `POST /catalog/neighborhoods` (queda en revisión), `GET /catalog/property-types`, `/catalog/amenities` | todos |
| Usuarios | `GET/POST /users` (invitar), `GET /users/invitations`, `POST /users/invitations/:id/resend` (reenviar; 200 `InvitationDto`, 404 otra inmobiliaria o inexistente, 409 `INVITATION_ALREADY_ACCEPTED` / `INVITATION_EXPIRED`, 429 con el límite de invitar), `PUT /users/:id`, `POST /users/:id/deactivate`, `POST /tenant/transfer-ownership` | owner/admin; transferir solo owner |
| Facturación | `GET /billing/subscription`, `GET /billing/payments`, `POST /billing/checkout`. **D45:** `GET /billing/overview` (siempre 200; `{ complimentary, plan: {slug, name} \| null }`, sin montos ni ids del proveedor): `complimentary` = tenant con la marca de bonificada del superadmin (D45.1), `active`, sin suscripción confirmada (sin fila `Subscription` o con `providerSubscriptionId` nulo), sin contratación en curso (`pendingProviderSubscriptionId` y `pendingPlanId` nulos) y sin un `Charge` pendiente; sin la marca nunca es bonificada; P8 muestra «Sin cargo». `GET /billing/subscription` conserva su 404 y las rutas de cobro sus reglas | owner/admin |

### Pantallas y rutas de las apps (D28, D32–D36)

| App | Ruta | Qué muestra |
|---|---|---|
| `apps/site` | `/propiedades` (en otros idiomas, `/pt/imoveis` y `/en/properties`), con `vista=mapa` para el mapa | Listado y mapa con los filtros en la URL, en español y estables. D32: `comodidades` (slugs separados por coma), `banos`, `sup`, `expensas` (ARS, unidades enteras en la URL) y `financiacion=si`, además de `operacion`, `tipo`, `localidad`, `barrio`, `moneda`, `min`, `max`, `amb`, `dorm`, `orden` y `pagina`. Los parámetros desconocidos (`utm_*`, `fbclid`) se ignoran y no entran a la URL canónica. D36: un solo toque en «Mapa» muestra el mapa |
| `apps/site` | `POST /api/e` | Proxy del beacon: agrega `tenantId`, user-agent y país/región, firma y reenvía a `POST /public/events`. D33 y D34: el beacon lleva `entry`; las señales de la entrada viajan solo en la memoria de esa carga (nunca cookies ni storage) y se adjuntan a los eventos posteriores, salvo `search_impression`, que manda los ids de la página de resultados |
| `apps/smartprop` | `/smartprop/panel` (Inicio) | D35: KPIs y «Últimas consultas» (las 5 más recientes que el rol puede ver, con enlace a Consultas); la demanda insatisfecha se ve en Métricas |
| `apps/smartprop` | `/smartprop/panel/propiedades/[id]` | D34: **ficha** de la propiedad (datos completos, fotos, publicación y estado, y métricas con rango elegible y actualización en tiempo real) con el botón «Editar» hacia `/smartprop/panel/propiedades/[id]/editar`; el listado abre la ficha |
| `apps/smartprop` | `/smartprop/panel/metricas` | D33: «Visitas» (entradas), «Páginas vistas» (con desglose por tipo de página) y «Visitantes únicos» |
| `apps/smartprop` | `/smartprop/sesion/google/inicio` y `/smartprop/sesion/google` | D28: el botón «Continuar con Google» (fija el vínculo con el navegador en la cookie `sp_google_bind` y redirige a la API) y el canje del ticket |

**Tema del sitio (D36).** El tema de `TenantSite` suma `tertiary` y `contrast`, cada uno con su texto encima (`onTertiary`, `onContrast`): once colores en total (`THEME_COLOR_KEYS`), todos `#RRGGBB` y con pares de contraste AA. Al leer son opcionales y se derivan del primario y el secundario (expand/contract); al guardar son obligatorios. `THEME_FONTS` suma `plus-jakarta-sans` y `manrope` (autoalojadas con `next/font`, sin pedidos a terceros). El sitio sigue siendo una sola plantilla.

### Backoffice — superadmin (cookie + 2FA)

`GET/POST /admin/tenants` · `GET/PUT /admin/tenants/:id` · `GET/PATCH /admin/tenants/:id/site/draft` · `POST /admin/tenants/:id/site/brand/sign` · `POST /admin/tenants/:id/site/publish` · `POST /admin/tenants/:id/site/rollback/:version` · `PUT /admin/tenants/:id/features` · `GET /admin/catalog/reviews` · `POST /admin/catalog/:id/approve|correct|merge` (409 `ALREADY_REVIEWED` si ya fue resuelto; 409 `MERGE_CONFLICT` si el destino no es válido o el nombre es ambiguo) · `GET /admin/outbox?status=failed` · `POST /admin/outbox/:id/retry` · `GET /admin/deploy-targets` · `GET /admin/audit` · `POST /admin/tenants/:id/export`

**Inmobiliarias y editor del sitio (B1, B2; M9-02).** Todas con `aud=admin`, 2FA y `app.role = 'superadmin'`; `:id` inexistente o inválido → 404; cada acción deja `AuditLog` sin datos personales.

| Ruta | Uso | Notas |
|---|---|---|
| `GET /admin/tenants` | Lista con filtros (`status`, `planSlug`, `wave`, `emailDomainStatus`), búsqueda y orden | paginada |
| `POST /admin/tenants` | Alta en `provisioning`; devuelve `onboardCommand` (`pnpm onboard <slug>`) | no recibe ni guarda al dueño (SEC-15); 409 por slug o dominio repetido |
| `GET/PUT /admin/tenants/:id` | Detalle (salud, suscripción, features, sitio, último despliegue, onboarding) y edición de zona horaria, dominio, datos legales, tanda y remitente | el slug no cambia |
| `PUT /admin/tenants/:id/complimentary` `{reason}` (3 a 200) / `DELETE /admin/tenants/:id/complimentary` | D45: pone (o cambia el motivo de) y quita la marca de bonificada. Responde `AdminTenantDetailDto` con `complimentary: {reason, since} \| null`. Idempotentes (repetir no cambia ni audita). `AuditLog`: `admin.tenant.complimentary_set` / `admin.tenant.complimentary_cleared`, sin el texto del motivo | 404 tenant inexistente; 409 `INVALID_TRANSITION` si está `canceled`/`purged` (solo al poner); 409 `SUBSCRIPTION_ACTIVE` si ya paga una suscripción con `providerSubscriptionId` (solo al poner; el `DELETE` siempre se permite); 422 motivo inválido |
| `POST /admin/tenants/:id/status` | Cambio de estado manual `{to, reason, note}` (matriz de `ADMIN_STATUS_CHANGES`) | 409 `INVALID_TRANSITION`; `provisioning → active` exige dominio, onboarding, checklist, dominio de email verificado (o ítem «no aplica» con nota) y smoke de onboarding: 409 `ACTIVATION_BLOCKED` con un error por bloqueo |
| `GET /admin/tenants/:id/health` | Señales de salud técnica (`computeTenantHealth`) | |
| `GET/PUT /admin/tenants/:id/features` | Add-ons y features a medida (lista completa); devuelve plan + overrides + efectivas | encola `revalidate` del sitio; 409 si la clave ya la otorga el plan (las filas `source = 'plan'` nunca se pisan ni se borran) |
| `PUT /admin/tenants/:id/email-sender`, `PUT /admin/tenants/:id/email-domain-status` | Remitente (debe ser del dominio del tenant, 422 `EMAIL_OUTSIDE_DOMAIN`) y estado del dominio de email | solo superadmin (RT-09) |
| `GET /admin/tenants/:id/onboarding`, `POST /admin/tenants/:id/onboarding/retry` | Corrida de `onboard` con su progreso por paso (200 con `data: null` si todavía no corrió; 404 solo si el tenant no existe); deja los pasos fallidos listos para reintentar. El ítem `email_domain_verified` de la checklist se **deriva** de `Tenant.emailDomainStatus` (verificado → hecho; no se tilda a mano, 409) | la ejecución es del script |
| `GET /admin/tenants/:id/checklist`, `PUT /admin/tenants/:id/checklist/:item` | Checklist guiada de DNS, email y Search Console | `not_applicable` exige nota |
| `GET /admin/errors`, `GET /admin/errors/:id`, `POST /admin/errors/:id/resolve`, `POST /admin/errors/:id/reopen` | Errores agrupados del `ErrorLog` (B3, D17): lista con filtros, detalle con stack redactado, resolver y reabrir con nota | sin `userId` ni datos personales; la nota queda en el `AuditLog` (se limpia de emails y teléfonos) y el detalle la lee de ahí; 409 `INVALID_TRANSITION` si repite la acción; el superadmin solo puede cambiar `status` (trigger) |
| `GET /admin/outbox?status=failed`, `POST /admin/outbox/:id/retry` | Envíos fallidos del outbox (B3, D15, L08) y reintento `failed → pending` con intentos en cero | la lista no trae `payload` ni destinatarios; 409 si el job no está `failed`; el superadmin solo cambia `status`, `attempts` y `nextRunAt` (trigger) |
| `GET /admin/deployments`, `GET /admin/tenants/:id/deployment` | Despliegues (lista con filtros; último por tenant o `null`) | solo lectura: los escribe el script de platform |
| `GET/PATCH /admin/tenants/:id/site/draft` | Borrador (o lo publicado si nunca se editó) y guardado con `expectedUpdatedAt` (obligatorio si ya hay borrador: 422) | 422 por campo (`TenantSiteSchema` y secciones/idiomas que el plan no habilita, código `FEATURE_NOT_AVAILABLE`); 409 si el borrador cambió |
| `POST /admin/tenants/:id/site/publish` | `publishedConfig = draftConfig`, versión N+1, `AuditLog` y `OutboxJob(revalidate)` en una transacción | 409 sin borrador o sin cambios |
| `POST /admin/tenants/:id/site/rollback/:version` | Publica una versión anterior como N+1 (`rolled_back`) | 409 `INVALID_TRANSITION` si no es anterior; 409 con cambios sin publicar salvo `discardDraft: true` |
| `GET /admin/tenants/:id/site/versions[/:version]` | Historial (la vigente lleva `isCurrent`) y detalle con la configuración | |
| `POST /admin/tenants/:id/site/brand/sign` | Firma de subida directa a Cloudinary de un logo (claro/oscuro) o el favicon (D46.3). Body `{kind, mimeType, bytes}`; la carpeta `smartprop/<tenantId>/brand` y `allowed_formats` los arma la API. El `cloudinaryId` resultante se guarda en el borrador (`PATCH …/site/draft`: `brand.logo.light\|dark`, `brand.favicon`); uno nuevo o cambiado debe ser de la carpeta de marca de ese tenant. Sin `AuditLog` (no cambia datos); tope por superadmin y hora | 401/403 sin superadmin; 404 tenant inexistente; 422 formato o tamaño no admitido (SVG solo en logos y favicon); 422 por campo al guardar un id ajeno |
| `POST /admin/tenants/:id/site/preview` | Token de vista previa (300 s, `jti` de un solo uso) y URL `https://<siteUrl>/api/preview?token=…` | 409 sin `siteUrl` https o sin configuración |

**Vista previa protegida (L07).** El sitio canjea el token con `POST /public/site/preview` `{token}` (firma HMAC del sitio: el tenant sale de la firma, nunca del token ni del body). Respuesta: `PublicSiteDto` del **borrador** más `preview: true`, con `Cache-Control: private, no-store` y `X-Robots-Tag: noindex, nofollow`. Cualquier fallo (firma, otro tenant, vencido, ya usado) es 401 sin distinguir el motivo. El token se firma con `SITE_PREVIEW_SECRET` (variable propia, obligatoria fuera de `NODE_ENV=test`; sin clave derivada de otro secreto) y la firma cubre el tipo y la audiencia (`site-preview` / `smartprop-site`). El borrador solo viaja al sitio por este canje. El canje además crea una **sesión** guardada por la API (`SitePreviewSession`, 900 s, solo el hash del id) y devuelve `sessionId` y `sessionExpiresAt`; el sitio la lee con `GET /public/site/preview/:sessionId` (firma HMAC del sitio, 404 idéntico si no existe, venció o es de otro tenant; no consume el `jti` ni la renueva; tope de 20 por tenant). `DELETE /public/site/preview/:sessionId` ("Salir") la revoca: 204; inexistente, ya revocada o de otro tenant, el mismo 404.

**Invalidación al publicar o revertir.** El superadmin encola, en la misma transacción, un `revalidate` del tenant con la etiqueta `site.published` o `site.rolled_back` (también `site.features_changed`); el worker llama a `<sitio>/api/revalidate` con los tags de `buildSiteRevalidationTags` (`tenant:<id>:site|sitemap|locations|listings`), con reintentos y aviso al superadmin al agotarlos.
Contacto comercial: `GET /admin/commercial-inquiries` · `GET /admin/commercial-inquiries/:id` (detalle con datos personales; deja `AuditLog`) · `POST /admin/commercial-inquiries/:id/read|archive|unarchive` (M10-02).


### Webhooks e internos

| Ruta | Origen | Seguridad |
|---|---|---|
| `POST /webhooks/mercadopago` | Mercado Pago | Firma + consulta a la API de MP + idempotencia |
| `POST <sitio>/api/revalidate` | Worker → sitio | `REVALIDATE_SECRET` |

### Versionado

La URL lleva `/v1`. Cambios compatibles (agregar campos opcionales) no cambian la versión; cambios incompatibles siguen *expand/contract* (D4) y, si hiciera falta, `/v2` conviviendo durante el canary.

---

## Tecnologías candidatas (D17)

Para cada necesidad sin decidir, al menos dos alternativas y una recomendación.

| Necesidad | Alternativas | Recomendación | Motivo | A verificar |
|---|---|---|---|---|
| **Cola y tareas programadas** | (a) Tabla `OutboxJob` propia + worker con `SELECT … FOR UPDATE SKIP LOCKED` + `node-cron` · (b) `pg-boss` (cola sobre Postgres) · (c) BullMQ + Redis | **(a)** | Sin infraestructura extra; ya está modelada (E06); el volumen es bajo. (c) agrega Redis solo para esto | — |
| **Email transaccional** | Resend · Postmark · Amazon SES | **Resend** (plan Pro + paquete de dominios; SES si el costo por dominio pesa) | API simple, plantillas en React, verificación de dominios por API. Como **cada inmobiliaria envía desde su dominio**, el límite de dominios del plan es el factor clave: según fuentes secundarias, Pro incluye 10 dominios y se pueden sumar 100 más por USD 20/mes; Scale incluye 1.000. SES no limita dominios y es más barato por email, con más configuración | Límites y precios en resend.com/pricing; salida del sandbox de SES si se elige |
| **Remitente de los emails** | Dominio de SmartProp · **dominio de cada inmobiliaria** | **Dominio de cada inmobiliaria (decisión del alumno)**, configurado en el onboarding | Ver "Emails desde el dominio de la inmobiliaria" abajo | — |
| **Mapas** | **Leaflet** (ya usado en el v2) + teselas de un proveedor comercial · MapLibre + MapTiler · Leaflet + teselas públicas de OpenStreetMap | **Leaflet + proveedor de teselas comercial** (MapTiler, Stadia o Carto) | Leaflet es liviano (~40 KB), ya conocido y suficiente para listado con agrupación de marcadores (`Leaflet.markercluster`) y detalle. El problema no es la librería sino **de dónde salen las teselas**: la política de OpenStreetMap no permite uso intensivo de sus servidores y la comunidad recomienda un proveedor comercial para uso en producción. La URL de teselas va en configuración (no hardcodeada) para poder cambiar de proveedor. Se carga solo en el cliente (sin SSR) y bajo demanda | Plan gratuito del proveedor elegido; atribución obligatoria de OSM |
| **Editor del blog** | Tiptap · Lexical · Markdown/MDX | **Tiptap** (confirmado; núcleo gratuito y de código abierto, corre dentro del panel) | Editor visual para usuarios no técnicos, guarda JSON (`contentJson`), extensible para insertar imágenes de Cloudinary y "tarjetas" de propiedades. MDX no es apto para inmobiliarias | — |
| **Autenticación** | Implementación propia (skill) · Auth.js · Better Auth | **Propia, según la skill** (JWT corto + refresh rotativo en cookie httpOnly) + TOTP (`otplib`) para superadmin | Ya está definida en la skill y en parte en el v2. **D28:** además, inicio de sesión con Google (OIDC, solo usuarios de inmobiliarias, sin alta propia) detrás de la interfaz `integrations/google-oauth` con implementación real y falsa | — |
| **Rate limiting** | `rate-limiter-flexible` sobre Postgres · Redis/Upstash | **Postgres** | Un solo motor (D16). Si el volumen lo exige, Redis después | Rendimiento bajo carga |
| **DNS de los dominios de clientes** | DNS de Vercel · Cloudflare DNS (sin proxy) · DNS del registrador | **Cloudflare DNS** gestionado por API | Gratuito, API completa, permite conservar los registros de email (MX) del cliente; sin proxy para no interferir con Vercel | Flujo de delegación desde NIC.ar |
| **Errores y monitoreo** | Sentry · **registro nativo** · logs de Railway | **Registro nativo (decisión del alumno)** + monitor de disponibilidad externo + logs estructurados (`pino`) | Ver "Registro de errores nativo". El monitor de disponibilidad sigue siendo externo porque la API no puede avisar de su propia caída | Plan gratuito del monitor (ej. UptimeRobot) |
| **Backups** | Backups de Railway · `pg_dump` propio a almacenamiento externo | **Ambos**: los de Railway + `pg_dump` nocturno cifrado a un bucket externo (ej. Cloudflare R2), 30 días; **prueba de restauración mensual** | No depender de un solo proveedor | Funcionalidades de backup del plan de Railway |
| **Medios** | Cloudinary · Cloudflare Images · S3/R2 + transformaciones propias | **Cloudinary** (ya en el v2) | Transformaciones automáticas y loader de `next/image` | Consumo de créditos con N sitios |

### Emails desde el dominio de la inmobiliaria

Los avisos de leads, la confirmación al visitante y las invitaciones salen desde el dominio de cada inmobiliaria (ej. `consultas@inmobiliariamohr.com.ar`). Como Smart Business gestiona el DNS de los clientes (Cloudflare, punto 9 de D17), la configuración se automatiza en el onboarding:

1. El cliente define en el formulario: dirección remitente, nombre visible y dirección de respuesta.
2. El script `onboard` registra el dominio en el proveedor de email por API y recibe los registros DNS necesarios (**DKIM**, **SPF**, **DMARC**, MX de retorno).
3. El script los crea en Cloudflare. **Cuidado con SPF:** un dominio solo puede tener un registro SPF; si el cliente ya tiene uno (por ejemplo, de Google Workspace), se **fusiona** con el nuevo `include`, no se agrega otro.
4. Se espera la verificación del proveedor y se envía un email de prueba (parte del smoke test).
5. **Mientras el dominio no esté verificado**, los emails salen desde un dominio de SmartProp con el nombre de la inmobiliaria, para no perder avisos de leads.

**Contenido de los emails (D29, D30, D31).** Cada email lleva HTML (tablas y estilos en línea, sin CSS externo, fuentes remotas ni JS) y su versión en texto plano. El tema (colores, logo, nombre) sale del `TenantSite` publicado, leído al enviar dentro de la transacción del tenant; sin tenant o sin tema válido, azul SmartProp. En los emails de invitación y de recuperación de contraseña, el **worker** genera el token al enviar y guarda solo su hash (30 minutos, un solo uso; reenviar invalida el anterior): el outbox guarda solo IDs. Fuera de producción, con Resend real, solo se envía a las direcciones de `EMAIL_ALLOWED_RECIPIENTS`; el resto va al envío local.

### Registro de errores nativo

**API.**
- El `errorController` (skill de backend) registra todo error 5xx en la tabla `ErrorLog` con: `fingerprint` (hash de tipo de error + ruta + primera línea del stack), mensaje, stack, ruta, método, `tenantId` y `userId` si existen, versión desplegada (commit), contador, `firstSeenAt`, `lastSeenAt`, estado (`open`/`resolved`).
- Errores iguales se **agrupan** por `fingerprint` (se incrementa el contador en lugar de crear filas nuevas).
- **Alerta por email** (vía outbox) cuando aparece un `fingerprint` nuevo o cuando uno resuelto vuelve a aparecer. Como máximo un email por `fingerprint` por hora para no saturar.
- Los datos sensibles se filtran antes de guardar (contraseñas, tokens, emails y teléfonos del cuerpo del request).

**Sitios y panel (navegador).**
- `error.tsx` / `global-error.tsx` de Next y los eventos `window.onerror` y `unhandledrejection` envían el error a `POST /public/client-errors` (sitio, a través de su proxy firmado) o `/client-errors` (panel).
- Se guarda mensaje, URL, navegador, versión desplegada y stack tal como llega. **Limitación aceptada:** el stack del navegador llega minificado; traducirlo a las líneas originales (source maps) queda como mejora posterior.
- Rate limit y muestreo para que un error en un sitio muy visitado no inunde la tabla.

**Backoffice.** Vista "Errores" para el superadmin: lista agrupada, filtros por tenant y app, marcar como resuelto. Retención: 90 días.

---

## Escalabilidad y balanceo de carga

### Carga esperada (supuesto a validar)

| Supuesto | Valor |
|---|---|
| Tenants al año 1 | 50 |
| Visitas por tenant | ~3.000/mes |
| Visitas totales | ~150.000/mes ≈ 5.000/día |
| Eventos de métricas | ~750.000/mes ≈ 0,3/s promedio; picos de ×20 (≈ 6/s) |
| Usuarios del panel concurrentes | decenas |

La carga es **baja**. "Atacarlo desde el momento 0" no significa sobredimensionar, sino que **ninguna pieza impida escalar** cuando haga falta y que se mida antes de lanzar.

### Capa por capa

| Capa | Cómo se balancea | Qué hace falta desde el día 0 |
|---|---|---|
| **Sitios (`apps/site`)** | Vercel distribuye automáticamente en su red global; las páginas ISR se sirven desde caché sin tocar la API | Nada adicional: es la capa que más tráfico recibe y la que mejor escala por diseño. Clave: que las páginas sean ISR y no dinámicas |
| **SmartProp (`apps/smartprop`)** | Igual que los sitios (funciones serverless) | Nada adicional |
| **API (`apps/api` web)** | **Réplicas en Railway**: copias idénticas del servicio entre las que Railway reparte las requests (su documentación dice round-robin en una página y aleatorio en otra). Sin sesiones pegajosas | **API sin estado**: sesión en JWT, rate limiting en Postgres, archivos en Cloudinary, nada en memoria. Endpoint `/health`. **Arrancar con 2 réplicas**: permite desplegar sin cortes y sobrevivir a la caída de una |
| **Worker** | No se balancea por requests | **1 réplica**. Si se suman más, el outbox es seguro (`SKIP LOCKED` evita que dos procesen el mismo job) y el cron usa un **advisory lock** de Postgres para no correr dos veces |
| **PostgreSQL** | Es el verdadero cuello de botella: no se escala sumando copias como la API | **Pool de conexiones acotado** por réplica (réplicas × pool < `max_connections`); **PgBouncer** cuando se sumen réplicas; ingesta de eventos **en lotes**; índices de §6 del modelo de datos; consultas del panel sobre **resúmenes**, y **en tiempo real** (D3) solo para los días sin resumir (el día en curso y, hasta las 03:00 locales, el de ayer), que se agregan en vivo del crudo con la misma regla del resumen nocturno y tocan solo 1 o 2 particiones diarias (índice `tenantId, occurredAt`). Réplica de solo lectura para métricas: solo si se mide la necesidad |
| **Borde (Cloudflare)** | El dominio de la API pasa por el proxy de Cloudflare (es dominio de SmartProp, no de Vercel) | Protección DDoS, WAF y rate limit de borde **antes** de que el tráfico llegue a Railway |

### Validación antes del lanzamiento

- **Prueba de carga con k6** sobre los endpoints públicos (listado, detalle, eventos, leads) con datos de prueba de 50 tenants.
- **Criterio de aceptación:** 50 requests/s sostenidas durante 10 minutos con p95 < 300 ms y 0% de errores; ingesta de 20 eventos/s sin pérdida.
- Alarmas: CPU y memoria por réplica, conexiones de Postgres, latencia p95, tamaño de la cola del outbox.

### Escalado futuro (cuando las métricas lo pidan)

Autoescalado horizontal de la API · PgBouncer · réplica de lectura · particiones más agresivas · cola dedicada (Redis) si el outbox crece · revisar si los eventos justifican una base de series temporales (D16).

---

## Supuestos y pendientes

- Objetivos de recuperación propuestos: **RPO 24 h** (pérdida máxima de datos) y **RTO 4 h** (tiempo máximo de recuperación). Se validan en el Día 8.
- La firma HMAC sitio → API es nueva (no estaba en D1): a confirmar en D17.
- Todos los proveedores tienen planes gratuitos o baratos para arrancar; el costo mensual total con 3 pilotos se estima en el Día 8/10.

---

## Gestión inmobiliaria v1 (D47)

> **Estado:** diseño de la Fase 1; no hay código. Alcance I1–I16 de D47. Modelo de datos: [`modelo-datos.md`](modelo-datos.md) §8. Flujos y ramas: [`diagramas.md`](diagramas.md) L14 a L22. Casos de prueba: [`seguridad-validacion.md`](seguridad-validacion.md) §6.5 y §6.6. Cálculos con números: [`gestion-casos-de-oro.md`](gestion-casos-de-oro.md). Tareas: [`desarrollo/plan-gestion.md`](desarrollo/plan-gestion.md).
> **Integración:** todo el desarrollo vive en la rama `feat/gestion` y no llega a `main` ni a staging hasta que el humano lo valida (D47.2). Todo el módulo cuelga de `requireFeature('management')` (planes Pro y Full), **apagada para todos los tenants** hasta que el superadmin la habilita (`PUT /admin/tenants/:id/features`, D26).

### A05 · Módulos, jobs e integraciones de gestión

```mermaid
---
title: A05 · Gestión - módulos de la API, jobs e integraciones
---
flowchart TB
    subgraph PANEL["apps/smartprop · /smartprop/panel/gestion"]
        UI["Pantallas G1 a G15<br/>solo con la feature management"]
    end

    subgraph API["apps/api · /api/v1/management/* · requireFeature management"]
        LED["ledger<br/>postTransaction, reversas, saldos"]
        CASH["cash<br/>cajas, traspasos, cobertura"]
        PPL["people<br/>personas y propietarios del inmueble"]
        LSE["leases<br/>contratos, propietarios al firmar, depósito"]
        ADJ["rent-adjustments<br/>vista previa, aplicar, omitir"]
        INS["installments<br/>cuotas y líneas"]
        COL["collections<br/>cobros, imputación, recibos"]
        EXP["expenses<br/>gastos y proveedores"]
        SET["settlements<br/>liquidaciones a propietarios"]
        DOC["documents<br/>archivos privados"]
        ALR["management-alerts"]
        RPT["management-reports<br/>morosidad, vigentes, CSV del libro"]
        IMP["management-imports"]
        CFG["management-settings"]
    end

    subgraph WORKER["Worker · mismo código · rol system lista tenants, una transacción por tenant"]
        J1["installments-generate"]
        J2["adjustments-prepare"]
        J3["management-alerts"]
        J4["management-stats"]
        J5["management-sweep"]
        J6["index-sync · global"]
        H1["handler email: management"]
        H2["handler management_import"]
    end

    subgraph INFRA["shared infra"]
        PDF["shared/pdf<br/>pdfmake, sin navegador"]
        OUT["outbox<br/>solo IDs"]
        AUD["audit"]
    end

    subgraph EXT["integrations · real y falsa"]
        DS["document-storage<br/>Cloudflare R2, API S3"]
        IP["index-provider<br/>BCRA ICL, INDEC IPC"]
        EM["email<br/>con adjuntos"]
    end

    UI --> API
    COL --> LED
    INS --> LED
    SET --> LED
    EXP --> LED
    CASH --> LED
    LSE --> LED
    COL --> PDF
    SET --> PDF
    DOC --> DS
    PDF --> DS
    SET --> OUT
    ADJ --> OUT
    J1 --> INS
    J2 --> ADJ
    J3 --> ALR
    J6 --> IP
    H1 --> EM
    H1 --> DS
    H2 --> IMP
    API --> AUD
```

### Principios

1. **Un solo camino hacia el libro.** Ningún módulo toca saldos ni inserta `LedgerEntry`: todos llaman a `postTransaction()` del módulo `ledger`. Es la única función que inserta en `LedgerTransaction` y `LedgerEntry`.
2. **Una transacción por operación.** La operación de negocio, su asiento, el `AuditLog` y el `OutboxJob` (si lo hay) se confirman juntos o ninguno. Una operación que falla a la mitad no deja nada.
3. **Tenant solo de la sesión** (D18, capa 1). Ningún endpoint de gestión recibe `tenantId`. Los recursos de otro tenant dan **404**. Los jobs abren una transacción por tenant con `SET LOCAL app.tenant_id`.
4. **Idempotencia.** Los endpoints que escriben dinero exigen la cabecera `Idempotency-Key` (8 a 100 caracteres, única por tenant y por operación); los jobs usan claves derivadas de IDs (`installment:<id>:issue`).
5. **Sin datos personales** en logs, `ErrorLog`, `AuditLog`, outbox ni en `Alert.data`. Los textos que ve una persona se arman al leer.
6. **El `Clock` se inyecta** en todo servicio y job que necesite «hoy» (`localDay(clock, tenant.timezone)`).
7. **Contratos primero** (`packages/shared`): los schemas y DTOs de abajo viven en `packages/shared/src/management/`. Los cambios de contrato siguen *expand/contract*.

### `postTransaction()`: el contrato del libro

```ts
// apps/api/src/modules/ledger/ledger.service.ts (firma ilustrativa)
postTransaction(ctx: TenantTx, input: {
  kind: LedgerTransactionKind;
  occurredOn: LocalDay;                 // día de negocio; no futuro
  source: { type: LedgerSourceType; id: string };
  idempotencyKey: string;               // 1 a 200 caracteres
  entries: { accountId: string; direction: 'debit' | 'credit'; amount: bigint; currency: Currency }[];
  reversesTransactionId?: string;
  reasonCode?: ReversalReasonCode;
  createdBy: string | null;
}): Promise<{ transactionId: string; replayed: boolean }>;
```

- Valida **antes** de insertar: dos o más movimientos; monto > 0; la moneda de cada movimiento igual a la de su cuenta; Σ débitos = Σ créditos **por moneda**; fecha no futura ni anterior a 62 días (salvo `owner`).
- Con una clave ya usada devuelve la transacción existente (`replayed: true`) **si el contenido coincide**; si no, lanza `IdempotencyConflictError` (409).
- La base lo vuelve a verificar al confirmar (§8.6 de `modelo-datos.md`): servicio y base nunca discrepan.
- `ensureAccount(ctx, {code, currency, personId?, contractId?, cashAccountId?})` crea o devuelve la sub-cuenta (idempotente por el índice único).
- `reverseTransaction(ctx, {transactionId, reasonCode, createdBy})` arma la reversa invirtiendo cada movimiento.
- Las funciones puras de cálculo (`computeLateFee`, `computeAdjustment`, `allocatePayment`, `splitByShares`, `computeFee`) viven en `packages/shared` y no importan nada de la API.

### Módulos de la API (`apps/api/src/modules/<x>`)

| Módulo | Responsabilidad | Tablas que escribe |
|---|---|---|
| `ledger` | `postTransaction`, `ensureAccount`, `reverseTransaction`, saldos, cuenta corriente, balance de comprobación | `LedgerAccount`, `LedgerTransaction`, `LedgerEntry` |
| `cash` | Cajas y bancos, traspasos, retiro de fondos propios, cobertura de terceros | `CashAccount`, `CashTransfer` |
| `people` | Personas, roles, propietarios del inmueble, «convertir contacto» | `Person`, `PropertyOwner` |
| `leases` | Contratos, propietarios al firmar, garantes, cargos programados, activar, rescindir, depósito | `LeaseContract`, `LeaseContractOwner`, `LeaseContractGuarantor`, `ContractLineTemplate` |
| `rent-adjustments` | Propuesta, vista previa, aplicar, omitir, revertir | `RentAdjustment` (y `LeaseContract.currentRentAmount`) |
| `installments` | Generación, líneas, emitir borradores, anular | `Installment`, `InstallmentLine` |
| `collections` | Cobros, imputación, punitorios, honorarios, recibos, reversa | `LeasePayment`, `PaymentAllocation`, `PaymentOwnerShare`, `Receipt` |
| `expenses` | Gastos, partes por propietario, pago, anulación | `Expense`, `ExpenseOwnerShare` |
| `settlements` | Borrador, emisión, PDF, email, pago, arrastre | `OwnerSettlement`, `SettlementLine` |
| `documents` | Subida, verificación, enlaces firmados, borrado | `Document` |
| `management-alerts` | Cálculo y resolución de alertas | `Alert` |
| `management-reports` | Morosidad, contratos vigentes, CSV del libro | (solo lectura) |
| `management-imports` | Plantilla, validación, vista previa, confirmación | `ImportJob`, `ImportRow` (y las entidades que crea) |
| `management-settings` | Ajustes del módulo, resumen del panel, conteos | `ManagementSettings`, `ManagementSequence`, `ManagementStats` |

Cada módulo sigue la skill de backend: `*.routes.ts` → `*.controller.ts` → `*.service.ts` → repositorio, con `catchAsync`, `sendResponse` y schemas de `packages/shared`. Las rutas se registran en el **registro de rutas** (`route-registry`) para que la suite de aislamiento (SEC-01, SEC-19, SEC-20) las enumere sin intervención.

### Contratos de la API de gestión

Prefijo `/api/v1/management`. Se monta un solo router: `authenticate → restrictTo(owner, admin, agent) → validateSubscription → requireFeature('management')`; después, el `restrictTo` más fino de cada ruta y `validateBody`. Roles: **O** dueño, **A** administrador, **G** agente. Una ruta sin `Idempotency-Key` donde se exige da 422 `VALIDATION_ERROR`. Errores comunes a todas: 401, 403 (rol, `SUBSCRIPTION_BLOCKED` o feature), 404 (recurso de otro tenant o inexistente), 422 (validación por campo). Abajo, solo los errores propios.

Respuestas: `{ status, data, message? }`; listas con `PaginatedDto<T>`. Los montos viajan como **enteros en la unidad mínima** (`amount: number`) con su `currency`; ningún valor viaja como decimal.

#### Personas y propietarios

| Método y ruta | Rol | Request → Response (`packages/shared`) | Errores propios |
|---|---|---|---|
| `GET /people?q&role&archived&page` | O A G | `PersonListQuerySchema` → `PaginatedDto<PersonSummaryDto>` (el CBU enmascarado) | — |
| `POST /people` | O A G | `PersonCreateSchema` → 201 `PersonDto` | 409 `PERSON_DUPLICATE` (con `existingId`); 403 si un `agent` envía `cbu` |
| `GET /people/:id` | O A G | → `PersonDto` (`cbu` solo para O y A) | — |
| `PUT /people/:id` | O A G | `PersonUpdateSchema` → `PersonDto` | 409 `PERSON_DUPLICATE` |
| `POST /people/:id/archive`, `/unarchive` | O A | → `PersonDto` | 409 `INVALID_TRANSITION` si tiene relaciones vivas |
| `POST /people/from-contact/:contactId` | O A | `PersonFromContactSchema` → 201 `PersonDto` | 409 `PERSON_DUPLICATE`; 404 contacto de otro tenant |
| `GET /properties/managed?q&page` | O A G | → `PaginatedDto<ManagedPropertyDto>` (inmueble, titulares, contrato vigente) | — |
| `GET /properties/:propertyId/owners` | O A G | → `PropertyOwnersDto` | — |
| `PUT /properties/:propertyId/owners` | O A | `PropertyOwnersReplaceSchema` (`[{personId, shareBp}]`) → `PropertyOwnersDto` | 422 `OWNER_SHARES_INVALID` |

#### Contratos

| Método y ruta | Rol | Request → Response | Errores propios |
|---|---|---|---|
| `GET /contracts?status&q&propertyId&lesseeId&endingBefore&page` | O A G | `LeaseContractListQuerySchema` → `PaginatedDto<LeaseContractSummaryDto>` | — |
| `POST /contracts` | O A G | `LeaseContractCreateSchema` → 201 `LeaseContractDetailDto` (`draft`) | 422 `OWNERS_REQUIRED`, `OWNER_SHARES_INVALID`, `LEASE_REGIME_MISMATCH` |
| `GET /contracts/:id` | O A G | → `LeaseContractDetailDto` | — |
| `PUT /contracts/:id` | O A G (borrador); O A (activo: solo avisos al inquilino) | `LeaseContractUpdateSchema` → `LeaseContractDetailDto` | 409 `INVALID_TRANSITION` |
| `DELETE /contracts/:id` | O A | → 204 (solo `draft`) | 409 `INVALID_TRANSITION` |
| `PUT /contracts/:id/owners`, `/guarantors`, `/line-templates` | O A G (borrador); O A (activo: garantes y cargos) | `ContractOwnersReplaceSchema`, `ContractGuarantorsReplaceSchema`, `ContractLineTemplatesReplaceSchema` | 422 `OWNER_SHARES_INVALID`; 409 propietarios inmutables si está activo |
| `POST /contracts/:id/activate` | O A | `ContractActivateSchema` (`firstInstallmentPeriod?`, `deposit?: {cashAccountId, receivedOn}`) → `LeaseContractDetailDto` | 409 `CONTRACT_OVERLAP`, `INVALID_TRANSITION` |
| `POST /contracts/:id/terminate` | O A | `ContractTerminateSchema` (`terminatedOn`, `reason`) → `LeaseContractDetailDto` | 409 `INVALID_TRANSITION` |
| `POST /contracts/:id/deposit/receive` | O A | `DepositReceiveSchema` (`cashAccountId`, `receivedOn`) + `Idempotency-Key` → `LeaseContractDetailDto` | 422 `CURRENCY_MISMATCH`; 409 `INVALID_TRANSITION` |
| `POST /contracts/:id/deposit/return` | O A | `DepositReturnSchema` (`cashAccountId`, `returnedOn`, `toLesseeAmount`, `toOwnersAmount`; suma = depósito) + `Idempotency-Key` | 422 si la suma no coincide; 409 `INSUFFICIENT_THIRD_PARTY_FUNDS` |

#### Índices y ajustes

| Método y ruta | Rol | Request → Response | Errores propios |
|---|---|---|---|
| `GET /indexes/:series?from&to` | O A G | → `IndexValueDto[]` (lectura de valores globales) | 422 serie inválida |
| `GET /adjustments?status&contractId&page` | O A | → `PaginatedDto<RentAdjustmentSummaryDto>` | — |
| `GET /adjustments/:id` | O A | → `RentAdjustmentDetailDto` (vista previa: valores usados, factor, monto anterior y nuevo, aviso si el factor < 1) | — |
| `POST /adjustments/:id/apply` | O A | `AdjustmentApplySchema` (`expectedEndIndexE6`, `expectedStartIndexE6`; o `manualAmount` + `note`) → `RentAdjustmentDetailDto` | 409 `INDEX_MISSING`, `INDEX_CHANGED`, `ADJUSTMENT_ORDER`, `ADJUSTMENT_PERIOD_ISSUED` |
| `POST /adjustments/:id/skip` | O A | `AdjustmentSkipSchema` (`reason`, `note?`) | 409 `ADJUSTMENT_ORDER` |
| `POST /adjustments/:id/revert` | O A | → `RentAdjustmentDetailDto` | 409 `ADJUSTMENT_PERIOD_ISSUED` |

#### Cuotas

| Método y ruta | Rol | Request → Response | Errores propios |
|---|---|---|---|
| `GET /installments?contractId&status&period&overdue&page` | O A G | `InstallmentListQuerySchema` → `PaginatedDto<InstallmentSummaryDto>` (el estado «vencida» se deduce con `Tenant.timezone`) | — |
| `GET /installments/:id` | O A G | → `InstallmentDetailWithCollectionDto` (líneas, imputaciones, punitorios estimados); el agente sin `agentsCanCollect` ve el estado sin imputaciones ni fechas de cobro (D48 O-54) | — |
| `PUT /installments/:id/lines` | O A G | `InstallmentLinesReplaceSchema` (solo `draft`) → `InstallmentDetailDto` | 409 `INVALID_TRANSITION` si no es borrador |
| `POST /installments/:id/issue` | O A | → `InstallmentDetailDto` (asiento A) | 409 `INVALID_TRANSITION`; 422 si el total es 0 |
| `POST /installments/:id/void` | O A | `ReversalSchema` (`reasonCode`) → `InstallmentDetailWithCollectionDto`; borrador: se descarta sin asiento; emitida sin cobros: reversa del asiento A (D48 O-54) | 409 `INSTALLMENT_HAS_PAYMENTS`, `ALREADY_REVERSED` |
| `GET /contracts/:id/debt?asOf` | O A (G con `agentsCanCollect`, D48 O-54) | → `ContractDebtDto` (por cuota: capital, punitorios devengados e impagos, total a la fecha) | 422 fecha futura |

#### Cobros y recibos

| Método y ruta | Rol | Request → Response | Errores propios |
|---|---|---|---|
| `POST /payments` | O A (G con `agentsCanCollect`) | `LeasePaymentCreateSchema` + `Idempotency-Key` → 201 `LeasePaymentDto` (imputaciones, recibo); **200** si es un reintento idéntico | 409 `IDEMPOTENCY_CONFLICT`, `NOTHING_TO_ALLOCATE`; 422 `CURRENCY_MISMATCH`, `CASH_ACCOUNT_CUSTODY_INVALID`, `PAYMENT_EXCEEDS_DEBT`, `BACKDATE_NOT_ALLOWED` |
| `GET /payments?contractId&from&to&status&page` | O A (G con `agentsCanCollect`) | → `PaginatedDto<LeasePaymentSummaryDto>` | — |
| `GET /payments/:id` | ídem | → `LeasePaymentDto` | — |
| `POST /payments/:id/reverse` | O A | `ReversalSchema` (+ `note?` ≤ 140) → `LeasePaymentDto` | 409 `ALREADY_REVERSED`, `IN_ISSUED_SETTLEMENT` |
| `GET /payments/:id/receipt` | O A (G con `agentsCanCollect`) | → `ReceiptDto` | — |
| `GET /receipts/:id/pdf` | O A (G con `agentsCanCollect`) | → `SignedLinkDto` (`{url, expiresAt}`); renderiza el PDF y lo guarda en R2 la primera vez | — |

#### Gastos

| Método y ruta | Rol | Request → Response | Errores propios |
|---|---|---|---|
| `GET /expenses?propertyId&contractId&supplierId&status&page` | O A | → `PaginatedDto<ExpenseSummaryDto>` | — |
| `POST /expenses` | O A | `ExpenseCreateSchema` (con `payNow?: {cashAccountId, paidOn}`) + `Idempotency-Key` → 201 `ExpenseDto` | 422 `CURRENCY_MISMATCH`, `EXPENSE_CUSTODY_MISMATCH`; 409 `INSUFFICIENT_THIRD_PARTY_FUNDS` |
| `GET /expenses/:id` | O A | → `ExpenseDto` | — |
| `POST /expenses/:id/pay` | O A | `ExpensePaySchema` + `Idempotency-Key` → `ExpenseDto` | ídem |
| `POST /expenses/:id/void` | O A | `ReversalSchema` → `ExpenseDto` | 409 `IN_ISSUED_SETTLEMENT`, `ALREADY_REVERSED` |

#### Liquidaciones

| Método y ruta | Rol | Request → Response | Errores propios |
|---|---|---|---|
| `GET /owners/:personId/pending?currency&cutoffDate` | O A | → `OwnerPendingDto` (cobros y gastos sin liquidar, saldo `2.1`, honorarios por retirar) | — |
| `GET /settlements?ownerPersonId&status&page` | O A | → `PaginatedDto<SettlementSummaryDto>` | — |
| `POST /settlements` | O A | `SettlementCreateSchema` (`ownerPersonId`, `currency`, `cutoffDate`) → 201 `SettlementDetailDto` (o 200 con el borrador existente) | 422 `NOTHING_TO_LIQUIDATE` |
| `GET /settlements/:id` | O A | → `SettlementDetailDto` (líneas, totales, advertencias: sin email, sin CBU) | — |
| `PUT /settlements/:id/exclusions` | O A | `SettlementExclusionsSchema` → `SettlementDetailDto` (recalculado; solo `draft`) | 409 `INVALID_TRANSITION` |
| `POST /settlements/:id/issue` | O A | → `SettlementDetailDto`; asigna número, genera el PDF y encola el email | 409 `SETTLEMENT_ITEMS_TAKEN`, `INVALID_TRANSITION` |
| `POST /settlements/:id/pay` | O A | `SettlementPaySchema` (`cashAccountId`, `paidOn`, `reference?`) + `Idempotency-Key` → `SettlementDetailDto` | 409 `INSUFFICIENT_THIRD_PARTY_FUNDS`, `SETTLEMENT_NOT_PAYABLE`; 422 `CURRENCY_MISMATCH`, `CASH_ACCOUNT_CUSTODY_INVALID` |
| `POST /settlements/:id/void` | O A | → `SettlementDetailDto` | 409 `INVALID_TRANSITION` |
| `POST /settlements/:id/reverse-payment` | O | `ReversalSchema` → `SettlementDetailDto` | 409 `ALREADY_REVERSED` |
| `POST /settlements/:id/resend-email` | O A | → 202 | 409 si no está emitida; 422 sin email del propietario |
| `GET /settlements/:id/pdf` | O A | → `SignedLinkDto` | 409 si es borrador |

#### Caja y bancos, y libro

| Método y ruta | Rol | Request → Response | Errores propios |
|---|---|---|---|
| `GET /cash-accounts` | O A (G con `agentsCanCollect`: solo las activas, D48 O-47) | → `CashAccountDto[]` (con saldo) | — |
| `POST /cash-accounts` | O A | `CashAccountCreateSchema` → 201 `CashAccountDto` | 409 nombre repetido |
| `PUT /cash-accounts/:id` | O A | `CashAccountUpdateSchema` (`name`, `isActive`) | 409 si se desactiva con saldo |
| `GET /cash-accounts/:id/movements?from&to&page` | O A | → `PaginatedDto<LedgerLineDto>` | — |
| `POST /cash/transfers` | O A (`own_funds_withdrawal`: solo O) | `CashTransferCreateSchema` + `Idempotency-Key` → 201 `CashTransferDto` | 409 `INSUFFICIENT_THIRD_PARTY_FUNDS`; 422 `CURRENCY_MISMATCH`, `CASH_ACCOUNT_CUSTODY_INVALID` |
| `GET /cash/transfers?from&to&page` | O A | → `PaginatedDto<CashTransferDto>` | — |
| `POST /cash/transfers/:id/reverse` | O | `ReversalSchema` | 409 `ALREADY_REVERSED`, `INSUFFICIENT_THIRD_PARTY_FUNDS` |
| `GET /cash/coverage` | O A | → `CoverageDto` por moneda: cajas de terceros, pasivos por cuenta, honorarios por retirar, fondos propios retirables | — |
| `GET /ledger/transactions?from&to&kind&page` | O A | → `PaginatedDto<LedgerTransactionDto>` (con movimientos y el origen) | — |
| `GET /ledger/transactions/:id` | O A | → `LedgerTransactionDto` | — |
| `GET /ledger/statements/lessee/:contractId?from&to` | O A (el libro nunca es del agente, D48 O-53) | → `LesseeStatementDto` (cuenta `1.4` del contrato, una etiqueta por fila) | — |
| `GET /ledger/statements/owner/:personId?currency&from&to` | O A | → `OwnerStatementDto` (cuentas `2.1` y `2.2`) | — |
| `GET /ledger/trial-balance?asOf` | O A | → `TrialBalanceDto` (saldo por cuenta y moneda; la suma cuadra) | — |
| `POST /ledger/*` | — | **No existe** ningún endpoint que cree o modifique asientos: solo las operaciones de negocio, que llaman a `postTransaction()` | — |

#### Documentos

| Método y ruta | Rol | Request → Response | Errores propios |
|---|---|---|---|
| `POST /documents` | O A (G: solo `kind = contract` de un contrato) | `multipart/form-data`: `file`, `kind`, `ownerType`, `ownerId` → 201 `DocumentDto` | 413 `DOCUMENT_TOO_LARGE`; 422 `DOCUMENT_TYPE_NOT_ALLOWED`; 404 objeto de otro tenant |
| `GET /documents?ownerType&ownerId` | O A (G: sin `identity`) | → `DocumentDto[]` | — |
| `GET /documents/:id/link` | ídem | → `SignedLinkDto` (URL firmada de **5 minutos**, `Content-Disposition: attachment`); `AuditLog` `management.document.link_issued` con el id; tope por usuario y hora | 409 `DOCUMENT_NOT_AVAILABLE` |
| `DELETE /documents/:id` | O A | → 204 (borrado lógico; el objeto se borra a los 7 días) | — |

#### Alertas, reportes, importación y ajustes del módulo

| Método y ruta | Rol | Request → Response | Errores propios |
|---|---|---|---|
| `GET /alerts?status&type&severity&page`, `GET /alerts/summary` | O A | → `PaginatedDto<AlertDto>`, `AlertSummaryDto` | — |
| `POST /alerts/:id/dismiss` | O A | → `AlertDto` | — |
| `GET /reports/delinquency?asOf&minDays&currency&page&format=json\|csv` | O A | → `DelinquencyReportDto` o CSV | — |
| `GET /reports/active-contracts?currency&format=json\|csv` | O A | → `ActiveContractsReportDto` o CSV | — |
| `GET /reports/ledger.csv?from&to` | O A | → `text/csv` (libro diario para el contador). Tope de 5 por hora y tenant; `AuditLog` `management.ledger.exported` (rango y filas) | 422 rango mayor a 366 días |
| `GET /imports/template?format=csv\|xlsx` | O A | → archivo de la plantilla | — |
| `POST /imports` | O A | `multipart/form-data`: `file` → 201 `ImportPreviewDto` | 413 `IMPORT_FILE_TOO_LARGE`; 422 `IMPORT_FILE_INVALID`; 409 `IMPORT_DUPLICATE_FILE` |
| `GET /imports/:id`, `GET /imports/:id/rows?status&page` | O A | → `ImportJobDto`, `PaginatedDto<ImportRowDto>` | — |
| `POST /imports/:id/confirm` | O A | `ImportConfirmSchema` (`skipInvalidRows`) → **202** `ImportJobDto` (encola el job `management_import`; el avance se consulta con `GET /imports/:id`) | 409 `IMPORT_HAS_ERRORS`, `IMPORT_EXPIRED`, `INVALID_TRANSITION` |
| `POST /imports/:id/cancel` | O A | → `ImportJobDto` | 409 `INVALID_TRANSITION` |
| `GET /settings`, `PUT /settings` | O A (lee), O (escribe) | `ManagementSettingsUpdateSchema` → `ManagementSettingsDto` | — |
| `GET /overview` | O A | → `ManagementOverviewDto` (contratos activos, cuotas del mes, deuda vencida por moneda, a liquidar, alertas críticas) | — |

**Lector de planillas (SEC-31, O-78).** Archivo de hasta 5 MB y 5.000 filas. El `.xlsx` es un zip que se valida antes de descomprimir: hasta 200 entradas, 4 MB descomprimidos por parte y 10 MB en total; se cuentan celdas `<c>`, strings, estilos (`<xf>`) y etiquetas antes de parsear y se rechazan fórmulas, macros y vínculos externos. La lectura corre en un hilo aparte (`worker_threads`) con plazo de 15 s y tope de memoria de 384 MB, para que un archivo hostil no bloquee el event loop de la API.

#### Backoffice (superadmin, 2FA)

| Método y ruta | Uso | Notas |
|---|---|---|
| `GET /admin/indexes/:series?from&to` | Valores de un índice y la fecha del último valor del proveedor | Solo datos públicos |
| `PUT /admin/indexes/:series/:valueDate` | Alta o corrección manual `{valueE6}` | 422 `INDEX_VALUE_INVALID`; `AuditLog` sin tenant con el valor anterior y el nuevo |
| `GET /admin/tenants/:id/management` | `ManagementStatsDto`: si la feature está activa y los **conteos** (personas, contratos activos, documentos, asientos, última actividad) | **Solo conteos** (D47.5). No hay ninguna otra ruta de gestión para el superadmin |
| `PUT /admin/tenants/:id/features` | Habilita `management` (add-on o plan) | Ya existe (D26) |

#### Códigos de error nuevos (se agregan a `ERROR_CODES`, *expand*)

| Código | HTTP | Cuándo |
|---|---|---|
| `OWNERS_REQUIRED` | 422 | el inmueble no tiene propietarios cargados |
| `OWNER_SHARES_INVALID` | 422 | los porcentajes no suman 10000 bp |
| `PERSON_DUPLICATE` | 409 | ya existe una persona con ese documento (lleva `existingId`) |
| `LEASE_REGIME_MISMATCH` | 422 | el régimen no admite ese índice o esa periodicidad |
| `CONTRACT_OVERLAP` | 409 | otro contrato activo ocupa el inmueble en esas fechas |
| `IDEMPOTENCY_CONFLICT` | 409 | misma `Idempotency-Key` con otro cuerpo |
| `CURRENCY_MISMATCH` | 422 | moneda de la caja o del gasto distinta de la del contrato |
| `CASH_ACCOUNT_CUSTODY_INVALID` | 422 | el cobro o el pago de una liquidación usa una caja de custodia equivocada |
| `EXPENSE_CUSTODY_MISMATCH` | 422 | el gasto se paga desde una caja de custodia que no le corresponde |
| `PAYMENT_EXCEEDS_DEBT` | 422 | el cobro supera la deuda más los punitorios |
| `NOTHING_TO_ALLOCATE` | 409 | el contrato no tiene deuda |
| `BACKDATE_NOT_ALLOWED` | 422 | fecha futura, muy antigua o anterior al último cobro de la cuota |
| `INSTALLMENT_HAS_PAYMENTS` | 409 | no se anula una cuota con cobros imputados |
| `INDEX_MISSING`, `INDEX_CHANGED`, `INDEX_VALUE_INVALID` | 409, 409, 422 | ajuste sin índice; el índice cambió entre la vista previa y la confirmación; valor inválido |
| `ADJUSTMENT_ORDER`, `ADJUSTMENT_PERIOD_ISSUED` | 409 | ajuste previo sin resolver; la cuota del período ya se emitió |
| `NOTHING_TO_LIQUIDATE`, `SETTLEMENT_ITEMS_TAKEN`, `SETTLEMENT_NOT_PAYABLE` | 422, 409, 409 | liquidación |
| `INSUFFICIENT_THIRD_PARTY_FUNDS` | 409 | la caja o la cobertura de terceros no alcanza |
| `ACCOUNT_INACTIVE` | 422 | la cuenta o la caja está inactiva; solo una reversa puede moverla |
| `AMOUNT_LIMIT_EXCEEDED` | 422 | el asiento haría pasar el volumen acumulado de la moneda (sin reversas) de la mitad del tope de la gestión (`LEDGER_VOLUME_LIMIT`) |
| `IN_ISSUED_SETTLEMENT` | 409 | el ítem está en una liquidación emitida o pagada |
| `ALREADY_REVERSED`, `REVERSAL_NOT_ALLOWED` | 409 | ya revertida; una reversa no se revierte |
| `DOCUMENT_TYPE_NOT_ALLOWED`, `DOCUMENT_TOO_LARGE`, `DOCUMENT_NOT_AVAILABLE` | 422, 413, 409 | documentos |
| `IMPORT_FILE_INVALID`, `IMPORT_FILE_TOO_LARGE`, `IMPORT_DUPLICATE_FILE`, `IMPORT_HAS_ERRORS`, `IMPORT_EXPIRED` | 422, 413, 409, 409, 409 | importación |
| `STORAGE_NOT_CONFIGURED` | 503 | no hay credenciales de R2 (solo fuera de test) |

Los códigos ya existentes que se reutilizan: `VALIDATION_ERROR`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `INVALID_TRANSITION`, `SUBSCRIPTION_BLOCKED` y `FEATURE_NOT_AVAILABLE`. El error interno de un asiento desbalanceado (`LEDGER_UNBALANCED`) **nunca llega al cliente**: es un 500 genérico que queda en `ErrorLog` con su fingerprint.

### Jobs del worker

Todos corren en el proceso del worker (mismo código, una réplica con candado de asesoramiento `cron:<nombre>`). Los que recorren tenants listan con `app.role = 'system'` y trabajan **una transacción por tenant** con su `app.tenant_id` (D20, SEC-12); un tenant que falla se registra en `ErrorLog` (solo IDs) y no frena a los demás. Todos son idempotentes y no confían en el candado para serlo.

| Job | Programación | Qué hace | Idempotencia |
|---|---|---|---|
| `installments-generate` | cada 15 min | L15: genera las cuotas de cada contrato activo cuando empieza el mes **local**, y marca `ended` los contratos vencidos | `UNIQUE (contractId, periodMonth)` y clave del asiento |
| `adjustments-prepare` | cada 30 min; actúa una vez por día local (`adjustmentsLastRunOn`) | L16: crea `pending_index` y `proposed`; pasa a `proposed` los que ya tienen índice | `UNIQUE (contractId, effectivePeriod)` |
| `management-alerts` | cada 30 min; actúa a partir de las 07:00 locales, una vez por día local | L21: alertas y resumen por email | `UNIQUE (tenantId, dedupeKey)` y clave del email por día local |
| `management-stats` | diario | Conteos de `ManagementStats` para el backoffice | `UPSERT` |
| `management-sweep` | cada hora | Borra los objetos de R2 de documentos `deleted` (a los 7 días), limpia `pending` de más de 1 hora, vacía `ImportRow.data` a los 7 días y borra las filas a los 30, vence importaciones sin confirmar | borrados por condición |
| `index-sync` | cada 6 h, **global**, rol `system`, sin tenant | L16: trae ICL e IPC con `IndexProvider` y hace `UPSERT` (no pisa un valor `manual`); alerta al superadmin (`admin_alert`) si falta un valor esperado | `UNIQUE (series, valueDate)` |
| Handler `email` (plantillas de gestión) | outbox | `settlement_issued`, `rent_adjustment_notice`, `alerts_digest` | clave del `OutboxJob` |
| Handler `management_import` | outbox | Aplica una importación confirmada en una transacción (L20). Es de trabajo largo: declara `maxRuntimeMs` (15 min) y el runner renueva la reserva del job (`nextRunAt`) en una transacción corta aparte, sin consumir intentos; si ve que la fila ya no es de ese intento, aborta `job.signal` y la aplicación hace rollback (O-78) | estado del `ImportJob`; la exclusión mutua la da el `FOR UPDATE` de su fila, con `lock_timeout` de 10 s |

**Zonas horarias.** Cada job decide «hoy» por tenant con `localDay(clock, tenant.timezone)`. Las pruebas usan `FakeClock` y dos tenants con zonas distintas (Córdoba y São Paulo) para verificar el corte de día (FUN-16, NF-07).

### Integraciones nuevas (cada una detrás de una interfaz, con implementación real y falsa)

#### `DocumentStorage` · Cloudflare R2 (`apps/api/src/integrations/document-storage`)

Mismo patrón que `export-storage` (M8-04). Las pruebas **nunca** llaman a R2.

```ts
interface DocumentStorage {
  put(input: { key: string; body: Buffer; contentType: string }): Promise<void>;
  get(key: string): Promise<Buffer>;                       // para adjuntar PDFs a un email y verificar
  signedDownloadUrl(key: string, expiresAt: Date, opts: { fileName: string; contentType: string }): Promise<string>;
  delete(key: string): Promise<void>;                      // borrar uno inexistente no es un error
}
// Errores: DocumentStorageError { code: 'unavailable' | 'rejected' | 'not_found' | 'not_configured' }
```

- **Real:** `R2DocumentStorage`, con la API S3 de R2 (`@aws-sdk/client-s3` y `@aws-sdk/s3-request-presigner`; endpoint `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com`, región `auto`). **A verificar al implementar:** versiones vigentes y compatibilidad de la firma de R2 con el SDK.
- **Falsa:** `FakeDocumentStorage` en memoria (en el servidor de fakes de Docker Compose y en las pruebas), con URLs `https://fake-r2.test/...` firmadas con una clave de prueba y vencimiento verificable.
- **Variables de entorno** (solo en `env.ts` con Zod, nunca en el repo): `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_DOCUMENTS_BUCKET`. Sin ellas, fuera de `NODE_ENV=test`, el servicio queda `not_configured` y las rutas de documentos responden 503 `STORAGE_NOT_CONFIGURED` (el resto de la API arranca igual). **La cuenta y las claves las crea el humano** (D47.3); el token de R2 se limita al bucket de documentos, con permisos de objeto lectura y escritura.
- **Bucket sin acceso público**: sin dominio personalizado ni `r2.dev` habilitado. Se descarga **solo** por URL firmada de **5 minutos**, emitida por la API **después** de verificar tenant, rol y que el `Document` esté `available`. La firma fija `response-content-disposition: attachment` y el tipo guardado, para que el navegador nunca interprete el archivo.
- **Clave:** `tenants/<tenantId>/documents/<id>`, construida solo por la API a partir del tenant de la sesión (nunca de lo que envía el cliente) y con un `CHECK` en la base. Los PDF de recibos y liquidaciones se guardan igual (`Document.kind = receipt | settlement`).
- **Subida:** el archivo pasa por la API (`multipart`, tope de 10 MB en memoria con límite de streaming): se verifica tipo por los primeros bytes, se calcula el SHA-256, se guarda en R2 y recién entonces el `Document` pasa a `available`. Se descartó la subida directa del navegador a R2 (URL firmada de `PUT`): R2 no admite políticas de `POST` con tope de tamaño y el tipo no se puede verificar antes de aceptar el archivo. Contrapartida aceptada: el tráfico de un archivo pasa por la API. **Sin antivirus en la v1** (decisión abierta O-13); por eso solo se admiten PDF, JPEG y PNG y se sirven siempre como descarga.

#### `IndexProvider` · BCRA e INDEC (`apps/api/src/integrations/index-provider`)

```ts
interface IndexProvider {
  fetch(series: IndexSeries, range: { from: LocalDay; to: LocalDay }): Promise<IndexObservation[]>;
}
type IndexObservation = { series: IndexSeries; valueDate: LocalDay; valueE6: bigint };
// Errores: IndexProviderError { code: 'unavailable' | 'invalid_response' }
```

- **Real:** `BcraIndexProvider` (ICL, valores diarios) e `IndecIndexProvider` (IPC, nivel general mensual). **A verificar en la Fase 0** (`gestion-informe-plan.md` §2.3): el informe no confirmó un endpoint estable del BCRA para el ICL (publica archivos `.xls` y comunicaciones «B»; hay que consultar a `api@bcra.gob.ar`) ni la serie exacta del INDEC. Por eso la URL de cada fuente es **configuración** (`INDEX_ICL_SOURCE_URL`, `INDEX_IPC_SOURCE_URL`, https obligatorio, host fijo: sin redirecciones a otros hosts, límite de tamaño y de tiempo) y el parseo está aislado en un solo archivo por fuente con pruebas contra muestras reales guardadas como fixtures.
- **Falsa:** `FakeIndexProvider` con series de prueba y fallas programables.
- **Siempre hay carga manual de respaldo** (`PUT /admin/indexes/...`). El job **nunca inventa** un valor: si no llega, el ajuste queda `pending_index`.
- Los valores son públicos y globales (`IndexValue` sin `tenantId`); no se envía ningún dato de un tenant al proveedor.

#### Generación de PDF (`apps/api/src/shared/pdf`)

**Librería elegida: `pdfmake`** (MIT), del lado del servidor, sin navegador. Funciones puras `renderReceipt(data)` y `renderSettlement(data)` que reciben un objeto con **todos** los datos ya resueltos (nombres incluidos) y devuelven un `Buffer`; no leen la base ni la red.

| Opción | Por qué se descartó |
|---|---|
| Chromium headless (Puppeteer, Playwright) | ~300 MB de imagen, memoria alta y arranque lento en una réplica de Railway; superficie de ataque (render de HTML con datos de usuarios) |
| `@react-pdf/renderer` | Trae React al servidor de la API y es más pesado de lo que hace falta para dos documentos tabulares |
| `pdfkit` (el motor de `pdfmake`) | Dibujo de bajo nivel: habría que reescribir tablas, saltos de página y pies de página |
| `pdf-lib` | Crea y edita, pero no tiene diseño de tablas |

Razones a favor: tablas declarativas con ancho automático y saltos de página (una liquidación con 40 líneas ocupa dos páginas), fuentes embebidas (Roboto, para tildes y «ñ»), sin HTML (nada de los datos se interpreta como marcado), generación en memoria en milisegundos. Detalles: fecha de creación tomada de los datos (no del reloj del sistema) para que el mismo dato dé el mismo contenido; el pie dice «Comprobante interno no válido como factura» (recibo) y «Liquidación de uso interno, no es un comprobante fiscal» (liquidación). **A verificar al implementar:** la versión estable vigente de `pdfmake` (la API cambió entre 0.2 y 0.3) y la licencia de la fuente elegida. Las pruebas extraen el texto del PDF con una librería de lectura (`pdfjs-dist`) y comparan los importes al centavo.

#### Emails por outbox (`management-email.handler.ts`)

Se registra junto con los demás handlers de `email` (se distinguen por la forma del payload, como el de facturación). Payloads con `z.strictObject`, **solo IDs y una etiqueta**:

| `template` | Payload | Destinatario y contenido |
|---|---|---|
| `settlement_issued` | `{ template, settlementId }` | Email del propietario; el worker lee su dirección y el PDF (`DocumentStorage.get`) al enviar y lo **adjunta**. Remitente: el del tenant, con el respaldo de SmartProp (RT-09, D17) |
| `rent_adjustment_notice` | `{ template, adjustmentId }` | Email del inquilino: alquiler anterior, nuevo y desde cuándo |
| `alerts_digest` | `{ template }` | Usuarios `owner` y `admin` activos: conteos por tipo de alerta y un enlace al panel; **sin nombres** |

- **Clave de idempotencia:** `settlement:<id>:issued-email[:resend-<n>]`, `adjustment:<id>:notice` y `alerts-digest:<tenantId>:<día local>`.
- **Cambio de contrato (expand):** `EmailMessage` suma `attachments?: { filename: string; content: Buffer; contentType: string }[]` (Resend los admite en base64; tope total 10 MB), y `FakeEmailSender` los registra. Un `EmailMessage` sin adjuntos no cambia.
- Si el propietario no tiene email, el handler termina el job sin error (la liquidación avisa «sin email» en pantalla). Si el proveedor falla, hay reintentos con espera creciente (FUN-02).
- Ningún email incluye CBU, documentos ni datos de otras personas.

### Permisos por rol (I16, D10)

| Acción | Dueño | Admin | Agente |
|---|---|---|---|
| Ver personas, inmuebles administrados, contratos, cuotas y cuenta corriente del inquilino | ✅ | ✅ | ✅ (sin CBU ni documentos de identidad) |
| Crear y editar personas y contratos en borrador | ✅ | ✅ | ✅ (el agente no carga CBU) |
| Activar, rescindir o borrar un contrato; editar cargos y garantes de uno activo | ✅ | ✅ | ❌ |
| Registrar un cobro | ✅ | ✅ | Solo si el dueño activa `agentsCanCollect` |
| Revertir un cobro, una cuota o un gasto | ✅ | ✅ | ❌ |
| Aplicar, omitir o revertir un ajuste de alquiler | ✅ | ✅ | ❌ |
| Registrar y pagar gastos | ✅ | ✅ | ❌ |
| Crear, emitir, pagar o anular una liquidación | ✅ | ✅ | ❌ |
| Revertir el pago de una liquidación | ✅ | ❌ | ❌ |
| Cajas y bancos: alta, saldos, traspasos entre cajas | ✅ | ✅ | ❌ |
| **Retirar honorarios o fondos propios; revertir un traspaso** | ✅ | ❌ | ❌ |
| Ver el libro, balance, cuenta corriente del propietario y cobertura | ✅ | ✅ | ❌ |
| Documentos de un contrato | ✅ | ✅ | Ver y subir (no los de identidad) |
| Documentos de identidad (DNI, CUIT) | ✅ | ✅ | ❌ |
| Reportes y exportación del libro en CSV | ✅ | ✅ | ❌ |
| Importación desde planilla | ✅ | ✅ | ❌ |
| Configuración del módulo (`agentsCanCollect`, alertas) | ✅ | ❌ | ❌ |
| Cargar un índice a mano | Solo superadmin | | |

La API decide siempre (L01); ocultar un botón no es un control. **Nadie** (ni el dueño) puede editar o borrar un asiento: solo revertir.

### Pantallas del panel de gestión (`apps/smartprop`, bajo `/smartprop/panel/gestion`)

Se agrega al menú un grupo **«Gestión»** visible solo si las features del tenant incluyen `management` (campo `feature?` en `NavItem`, *expand*); la API responde 403 `FEATURE_NOT_AVAILABLE` igual. El prototipo (`docs/prototipo/`) debe sumar estas pantallas antes de GM2 (tarea GM0-04 de `plan-gestion.md`).

| Código | Ruta (bajo `/panel/gestion`) | Qué muestra | Roles |
|---|---|---|---|
| G1 | `/` | Resumen: contratos activos, cuotas del mes, deuda vencida por moneda, a liquidar, cobertura de terceros, alertas críticas | O A |
| G2 | `/personas`, `/personas/[id]` | Personas con roles; ficha con contratos y documentos; «convertir contacto» | O A G |
| G3 | `/inmuebles`, `/inmuebles/[id]` | Inmuebles administrados y sus titulares con porcentaje (suma 100 %) | O A G |
| G4 | `/contratos`, `/contratos/nuevo` | Lista con filtros y alta guiada en pasos (inmueble, partes, condiciones, cargos, documentos) | O A G |
| G5 | `/contratos/[id]` | Ficha con pestañas: Resumen, Cuotas, Cobros, Ajustes, Documentos, Cuenta corriente; activar, rescindir, depósito | O A G (el agente en lectura y borrador) |
| G6 | `/cobranzas`, `/cobranzas/nuevo` | Deuda por contrato y registro de cobro con vista previa de imputación, punitorios y recibo | O A (G con `agentsCanCollect`) |
| G7 | `/ajustes` | Ajustes pendientes y propuestos con vista previa; aplicar, omitir, monto manual | O A |
| G8 | `/liquidaciones`, `/liquidaciones/[id]` | Borradores, emitidas y pagadas; detalle con líneas, emitir, pagar, reenviar email, PDF | O A |
| G9 | `/gastos` | Gastos por inmueble y proveedor; registrar y pagar | O A |
| G10 | `/caja` | Cajas y bancos con saldo, movimientos, traspasos, retiro de honorarios, cobertura de terceros | O A (retiro: O) |
| G11 | `/cuenta-corriente/inquilino/[contractId]` y `/propietario/[personId]` | Cuenta corriente: movimientos y saldo del libro | O A (inquilino: G) |
| G12 | `/alertas` | Bandeja con filtros; descartar | O A |
| G13 | `/reportes` | Morosidad, contratos vigentes, libro diario en CSV | O A |
| G14 | `/importar` | Plantilla, subida, vista previa con errores por fila, confirmación y resultado | O A |
| G15 | `/configuracion` | Punto de recibo, quién cobra, plazos de alertas, resumen por email | O |
| B4 | `/admin/inmobiliarias/[id]` (tarjeta «Gestión») | Feature activa y **solo conteos** | superadmin |
| B5 | `/admin/indices` | Valores de ICL e IPC, último valor del proveedor y carga o corrección manual | superadmin |

Cumplen `frontend-standards`: módulos `apps/smartprop/src/modules/management/<área>`, formularios con React Hook Form + Zod de `packages/shared`, cliente de API centralizado, sin tokens en el navegador, accesibles con teclado (NF-05, NF-08).

### Límites y protecciones

| Tema | Regla |
|---|---|
| Tamaños | Documento 10 MB (el panel acepta hasta 11 MB en el navegador por el sobre del `multipart`; el límite real lo impone la API y responde 413); importación 5 MB y 5.000 filas; cuerpo JSON habitual del resto de la API |
| Límites de frecuencia (sobre Postgres, D17.8) | Cobros y gastos: 60/min por usuario; enlaces de documentos: 30/h por usuario; subidas de documentos: 20/h por usuario y 2 simultáneas por usuario (4 por proceso, nunca más de la mitad del pool: lo que sobra da 429); altas de personas del `agent`: 30/h por usuario (O-25); exportación del libro: 5/h por tenant; importaciones: 10/h por tenant |
| Cabecera `Idempotency-Key` | Obligatoria en cobros, pagos de liquidación, gastos, traspasos y depósitos |
| Exportaciones CSV | Toda celda de texto que empiece con `=`, `+`, `-`, `@`, tabulación o retorno de carro se escribe con una comilla simple delante (`'`), y los campos con comas, comillas o saltos se entrecomillan (SEC-32) |
| Datos personales | Nunca en logs, `ErrorLog`, `AuditLog`, outbox ni `Alert.data` (SEC-30) |
| CSP y descargas | Los archivos de R2 se sirven solo como descarga; el panel no los incrusta |

### Supuestos y pendientes de gestión

- Los supuestos contables (D47.6) y la regla de ventana de los índices son **provisionales**; el contador y el abogado los validan antes de liberar (D47.8). Todos están aislados en `packages/shared` (`rounding.ts`, `computeLateFee`, `computeAdjustment`, `allocatePayment`, `LEASE_REGIME_RULES`) para cambiarlos en un solo lugar.
- La fuente programática del ICL y la serie del IPC están **por verificar** (Fase 0).
- Sin cierre de período, sin conciliación bancaria, sin factura electrónica, sin portal, sin WhatsApp, sin link de pago: todo eso queda fuera hasta una decisión nueva.
- Las decisiones abiertas (con su recomendación) están al final de [`desarrollo/plan-gestion.md`](desarrollo/plan-gestion.md).
