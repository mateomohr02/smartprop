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
