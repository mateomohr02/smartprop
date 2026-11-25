# SmartProp — Modelo de datos (v0.1)

> Día 5 de la guía: entidades, relaciones, diccionario, movimiento de datos y decisión de persistencia.
> Alcance: **MVP-A**. La etapa de gestión agrega su propio modelo (ver [`gestion-inmobiliaria.md`](gestion-inmobiliaria.md)).
> Base: el modelo del v2 (`smartprop/api/src/db/models`), revisado contra las decisiones de [`decisiones.md`](decisiones.md).

---

## Índice de diagramas

| Código | Diagrama | Imagen |
|---|---|---|
| E01 | Tenencia, planes y usuarios | [`E01-tenencia-planes-usuarios.png`](img/v0.1/E01-tenencia-planes-usuarios.png) |
| E02 | Inventario: inmuebles, publicaciones y catálogos | [`E02-inventario-inmuebles-publicaciones.png`](img/v0.1/E02-inventario-inmuebles-publicaciones.png) |
| E03 | Contenido: blog | [`E03-contenido-blog.png`](img/v0.1/E03-contenido-blog.png) |
| E04 | CRM: contactos, leads y visitas | [`E04-crm-contactos-leads.png`](img/v0.1/E04-crm-contactos-leads.png) |
| E05 | Métricas, búsquedas y dataset de mercado | [`E05-metricas-busquedas-mercado.png`](img/v0.1/E05-metricas-busquedas-mercado.png) |
| E06 | Infraestructura transversal | [`E06-infraestructura-transversal.png`](img/v0.1/E06-infraestructura-transversal.png) |
| F00 | Mapa general de movimiento de datos | [`F00-mapa-movimiento-datos.png`](img/v0.1/F00-mapa-movimiento-datos.png) |

> **Actualización D28–D34 (2026-11-23).** Los diagramas Mermaid de E01, E02 y E05 de este documento ya incluyen `User.googleSub`, `Listing.financingAvailable`/`financingDetail`, `MetricEvent.entry`, `MetricSummary.visits` y la tabla `ListingImpressionDay`. Las imágenes PNG de `img/v0.1/` son la versión original y **no se regeneraron**: manda el Mermaid y el diccionario de la sección 4. Migraciones: 051 (`Invitation.tokenExpiresAt`, D29), 052 (`User.googleSub`, D28) y 053 (financiación, visitas y apariciones, D32–D34).

---

## 1. Decisión de persistencia

### 1.1 Qué consultas y garantías se necesitan

| Necesidad | Origen | Exige |
|---|---|---|
| Un lead no se pierde ni se duplica; el aviso por email se envía sí o sí | D6, D15 (outbox) | **Transacciones ACID** que abarquen varias tablas |
| Ningún tenant ve datos de otro | D2 | Restricciones e índices por `tenantId`; opcionalmente Row-Level Security |
| Relaciones fuertes: inmueble → publicaciones → leads → actividades; ubicaciones jerárquicas | D6, D9, D12 | **Claves foráneas** e integridad referencial |
| Configuración flexible del sitio, snapshots de planes | D1, D5 | Documentos dentro de una fila (**JSONB**) |
| Búsqueda de ubicaciones tolerante a acentos y errores | D9 | `unaccent` + `pg_trgm` |
| Métricas: insertar mucho, agregar por día, borrar a los 30 días | D3 | Inserciones rápidas, `GROUP BY`, **particiones** para borrar barato |
| Ledger inmutable (etapa de gestión) | gestión | Transacciones + restricciones + permisos por tabla |

### 1.2 Alternativas evaluadas

| Opción | ¿Sirve? | Motivo |
|---|---|---|
| **PostgreSQL** | ✅ **Elegida** | Cubre todo lo anterior en un solo motor: ACID, FK, JSONB, extensiones de búsqueda, particiones. Ya es la base del v2 y de Railway. Un solo motor = una sola cosa que operar, respaldar y monitorear (importante para una persona sola) |
| NoSQL documental (MongoDB) | ❌ | Los datos son muy relacionales (leads ↔ publicaciones ↔ inmuebles ↔ ubicaciones). Perderíamos integridad referencial y transacciones simples. JSONB ya cubre la parte documental |
| Base de series temporales (TimescaleDB, ClickHouse) | ❌ por ahora | El volumen estimado (~750.000 eventos/mes con 50 tenants, D3) entra holgado en Postgres con particiones. Se reevalúa si se superan ~decenas de millones de filas/mes |
| Base vectorial | ❌ por ahora | Sin IA en el MVP (D5). Si la IA del plan Full necesita embeddings, **`pgvector`** dentro del mismo Postgres antes que otro motor |
| Base de grafos | ❌ | No hay consultas de recorrido de relaciones profundas |
| Archivos | Complemento | Imágenes en **Cloudinary** (públicas). Documentos privados de la etapa de gestión en almacenamiento privado con URLs firmadas |

### 1.3 Convenciones

- Claves primarias **UUID**. Fechas `TIMESTAMPTZ` en UTC; el panel y los resúmenes diarios usan la **zona horaria de cada tenant** (`Tenant.timezone`).
- Montos como **enteros** en la unidad mínima (centavos) + moneda.
- Toda tabla de un tenant tiene `tenantId NOT NULL` + índice compuesto que empieza por `tenantId` + **política de Row-Level Security** (ver `seguridad-validacion.md` §2.1). El `tenantId` **siempre** sale de la sesión o del `TENANT_ID` del sitio, nunca del cuerpo del request.
- Enums de dominio (tipos de evento, canales, estados) definidos **una sola vez** en `packages/shared` y guardados como `TEXT` + restricción `CHECK` (agregar un valor = migración chica, sin tablas de catálogo que sumen joins).
- Soft delete (`deletedAt`) solo donde la regla lo pide (D11); el resto se borra o se anonimiza.
- Nombres de tablas y columnas en inglés (skill de backend).

---

## 2. Cambios respecto del modelo v2

| v2 | v0.1 | Motivo |
|---|---|---|
| `Property` con precio, operación, estado, slug, título, destacada, métricas | **`Property`** (el inmueble) + **`Listing`** (la publicación) | D12 |
| `Property.status` = draft/active/rented/sold/archived | `Listing.status` = draft/published/paused/closed + `closedReason` sold/rented | D12, L02 |
| `Characteristic`, `Comodity`, `Room`, `PropertyType` **por tenant** | **Catálogos globales** con propuestas de los tenants en revisión (mismo mecanismo que D9) | Filtros coherentes entre sitios y dataset de mercado comparable (D13): "Casa" tiene que significar lo mismo en todas las inmobiliarias |
| `Property.multimedia` (JSONB) | Tabla **`PropertyMedia`** | Orden, foto de portada y texto alternativo **por idioma** (SEO, accesibilidad, D1.4) |
| `Metric_Type`, `Metric_Source` (tablas) | Enums en `packages/shared` (`eventType`, `channel`, `platform`) | Taxonomía definida en código (D3); evita joins en la tabla más grande |
| `Campaign` (tabla) | `campaign` como texto (de `utm_campaign`) | No hay gestión de campañas en el MVP; se vuelve tabla si llega la integración con Ads |
| `Search` + `Search_Summary` por filtro individual | `SearchEvent` (crudo, 30 días) + `SearchSummary` por **combinación en rangos** | D3: demanda insatisfecha por combinación |
| `User.role` = admin/user/viewer | `owner / admin / agent` + `superadmin` sin tenant | D10 |
| `Post.status` = active/drafted/archived | `draft / published / archived` + `PostTranslation` + campos SEO | D1.4, D5 |
| `Payment.method` = mercado-pago/stripe | `provider` = `mercadopago` (extensible) | D7 |
| `Modification` (antes/después de property/post) | **`AuditLog`** genérico + `ListingStatusHistory` | Auditoría de cualquier entidad (D2, D15) y días en el mercado (D3) |
| `Tenant` mínimo | `Tenant` (identidad, estado, dominio) + **`TenantSite`** (configuración) + **`TenantFeature`** | D1, D1.1, D11 |
| `Province/City/Neighborhood` creadas libremente | Seed desde Georef + `reviewStatus` + `aliasOfId` | D9 |
| — | **Nuevas:** `Contact`, `Lead`, `LeadActivity`, `Visit`, `Consent`, `OutboxJob`, `MetricRejection`, `Deployment`, `OnboardingRun`, `RefreshToken`, `market.*` | D3, D4, D6, D13, D15 |

---

## 3. Diagramas entidad-relación

Divididos por dominio para que se lean. Los atributos muestran solo lo esencial; el detalle está en el diccionario (§4).

### E01 · Tenencia, planes y usuarios

```mermaid
---
title: E01 · Tenencia, planes y usuarios
---
erDiagram
    PLAN ||--o{ SUBSCRIPTION : "se contrata en"
    TENANT ||--o{ SUBSCRIPTION : tiene
    SUBSCRIPTION ||--o{ PAYMENT : registra
    TENANT ||--|| TENANT_SITE : "configura su sitio"
    TENANT_SITE ||--o{ TENANT_SITE_VERSION : versiona
    TENANT ||--o{ TENANT_FEATURE : "add-ons y a medida"
    TENANT ||--o{ USER : "emplea"
    USER ||--o{ REFRESH_TOKEN : "sesiones"
    TENANT ||--o{ DEPLOYMENT : "despliegues"
    TENANT ||--o{ ONBOARDING_RUN : "alta"
    USER ||--o{ AUDIT_LOG : "acciones"

    TENANT {
        uuid id PK
        text slug UK
        text timezone "IANA, ej. America/Argentina/Cordoba"
        text status "provisioning|active|past_due|blocked|site_suspended|canceled|purged"
        text domain
        text siteUrl
        text revalidateSecretEnc "cifrado"
        text vercelProjectId
        text wave
        text emailFromAddress "remitente en el dominio del tenant (D17); solo el superadmin lo edita"
        text emailFromName "nombre visible"
        text emailReplyTo "direccion de respuesta"
        text emailDomainStatus "unverified|verified; verified habilita enviar desde el dominio (L03)"
        text complimentaryReason "D45: marca de bonificada (3-200 caracteres); solo el superadmin"
        timestamptz complimentarySince "D45: cuando se puso la marca; nula si no hay marca"
    }
    TENANT_SITE {
        uuid tenantId PK
        jsonb draftConfig
        jsonb publishedConfig
        int publishedVersion
    }
    PLAN {
        uuid id PK
        text slug UK "base|premium|pro|full"
        jsonb features
        int priceAmount
        bool isSellable
    }
    SUBSCRIPTION {
        uuid id PK
        uuid tenantId FK
        uuid planId FK
        text status "active|past_due|canceled"
        jsonb featuresSnapshot
        int priceSnapshot
        date currentPeriodEnd
        text providerSubscriptionId
    }
    USER {
        uuid id PK
        uuid tenantId FK "null si superadmin"
        text role "superadmin|owner|admin|agent"
        text email UK
        text passwordHash
        text totpSecretEnc "solo superadmin"
        text googleSub UK "D28: sub de la cuenta de Google vinculada; nulo = sin vinculo"
        bool isActive
    }
```

### E02 · Inventario: inmuebles, publicaciones y catálogos

```mermaid
---
title: E02 · Inventario - inmuebles, publicaciones y catálogos
---
erDiagram
    TENANT ||--o{ PROPERTY : "tiene en cartera"
    PROPERTY_TYPE ||--o{ PROPERTY : clasifica
    LOCALITY ||--o{ PROPERTY : ubica
    NEIGHBORHOOD |o--o{ PROPERTY : ubica
    PROPERTY ||--o{ PROPERTY_MEDIA : "fotos y videos"
    PROPERTY ||--o{ PROPERTY_ROOM : ambientes
    ROOM_TYPE ||--o{ PROPERTY_ROOM : tipifica
    PROPERTY ||--o{ PROPERTY_AMENITY : "tiene"
    AMENITY ||--o{ PROPERTY_AMENITY : "es"
    PROPERTY ||--o{ LISTING : "se publica como"
    LISTING ||--o{ LISTING_TRANSLATION : "por idioma"
    LISTING ||--o{ LISTING_STATUS_HISTORY : "historial"
    USER |o--o{ LISTING : "agente responsable"
    COUNTRY ||--o{ PROVINCE : contiene
    PROVINCE ||--o{ DEPARTMENT : contiene
    DEPARTMENT ||--o{ LOCALITY : contiene
    LOCALITY ||--o{ NEIGHBORHOOD : contiene

    PROPERTY {
        uuid id PK
        uuid tenantId FK
        uuid propertyTypeId FK
        uuid localityId FK
        uuid neighborhoodId FK
        text address
        point geo
        bool showExactLocation
        int coveredM2
        int totalM2
        int rooms
        int bedrooms
        int bathrooms
        text condition
        int ageYears
    }
    LISTING {
        uuid id PK
        uuid tenantId FK
        uuid propertyId FK
        text operation "sale|rent|temporary"
        text status "draft|published|paused|closed"
        text closedReason "sold|rented"
        int priceAmount
        text priceCurrency "ARS|USD|EUR|BRL"
        bool priceVisible
        int expensesAmountArs
        bool financingAvailable "D32; falso por defecto"
        text financingDetail "D32; texto plano <= 500; solo con financingAvailable"
        bool isFeatured
        uuid agentId FK
        timestamptz publishedAt
    }
    LISTING_TRANSLATION {
        uuid listingId FK
        text locale
        text slug
        text title
        text description
        text status "draft|approved"
    }
    PROPERTY_MEDIA {
        uuid id PK
        uuid propertyId FK
        text type "image|video|floorplan|tour"
        text cloudinaryId
        int position
        jsonb altByLocale
    }
    NEIGHBORHOOD {
        uuid id PK
        uuid localityId FK
        text name
        text reviewStatus "approved|pending_review"
        uuid aliasOfId FK
        uuid createdByTenantId
    }
```

### E03 · Contenido: blog

```mermaid
---
title: E03 · Contenido - blog
---
erDiagram
    TENANT ||--o{ POST : publica
    USER ||--o{ POST : escribe
    POST ||--o{ POST_TRANSLATION : "por idioma"
    POST ||--o{ POST_LISTING : "menciona"
    LISTING ||--o{ POST_LISTING : "es mencionada"

    POST {
        uuid id PK
        uuid tenantId FK
        uuid authorId FK "nulo si el usuario se elimina"
        text status "draft|published|archived"
        text coverCloudinaryId "smartprop/tenantId/blog/..."
        timestamptz publishedAt "primera publicación; no cambia"
    }
    POST_TRANSLATION {
        uuid postId FK "PK (postId, locale)"
        uuid tenantId FK
        text locale
        text slug "único por tenant + idioma"
        text title
        text excerpt
        jsonb contentJson "documento del editor, ya normalizado"
        text metaTitle
        text metaDescription
        text coverAlt "texto alternativo de la portada, por idioma"
        text status "draft|approved"
    }
    POST_LISTING {
        uuid postId FK "PK (postId, listingId)"
        uuid listingId FK
        uuid tenantId FK
    }
```

Cambios de M7-02 respecto del diagrama original (decisiones de contrato de M7): `PostTranslation.coverAlt` (el texto alternativo depende del idioma) y `PostTranslation.status` (`draft`/`approved`: solo se publica el idioma con traducción aprobada, D1.4; el idioma principal no pasa por aprobación); `tenantId` propio en `PostTranslation` y `PostListing` (RLS por tabla y claves foráneas compuestas por tenant); `contentJson` es `jsonb` y guarda únicamente la salida normalizada de `parseTiptapDocument`; `PostTranslation` y `PostListing` tienen clave primaria compuesta (sin `id`).

### E04 · CRM: contactos, leads y visitas

```mermaid
---
title: E04 · CRM - contactos, leads y visitas
---
erDiagram
    TENANT ||--o{ CONTACT : "conoce a"
    CONTACT ||--o{ LEAD : "abre"
    LISTING |o--o{ LEAD : "origina"
    USER |o--o{ LEAD : "asignado a"
    LEAD ||--o{ LEAD_ACTIVITY : "línea de tiempo"
    LEAD ||--o{ VISIT : agenda
    CONTACT ||--o{ CONSENT : otorga
    USER |o--o{ LEAD_ACTIVITY : "registra"

    CONTACT {
        uuid id PK
        uuid tenantId FK
        text name "PII"
        text emailNorm "PII"
        text phoneE164 "PII"
        timestamptz anonymizedAt
    }
    LEAD {
        uuid id PK
        uuid tenantId FK
        uuid contactId FK
        uuid listingId FK
        uuid assignedUserId FK
        text status "new|contacted|visit_scheduled|visited|negotiating|won|lost"
        text lostReason
        text source "form|manual_whatsapp|manual_phone|manual_office"
        text channel
        text platform
        text campaign
        text landingPageType
        text locale
        text visitorDayHash
        timestamptz seenAt
        timestamptz firstResponseAt
    }
    LEAD_ACTIVITY {
        uuid id PK
        uuid leadId FK
        text type "inquiry|note|call|status_change|visit|email"
        text body "PII posible"
        jsonb data
        uuid userId FK
        timestamptz createdAt
    }
    CONSENT {
        uuid id PK
        uuid contactId FK
        text textVersion
        timestamptz acceptedAt
    }
```

### E05 · Métricas, búsquedas y dataset de mercado

```mermaid
---
title: E05 · Métricas, búsquedas y dataset de mercado
---
erDiagram
    TENANT ||--o{ METRIC_EVENT : "genera (crudo, 30 días)"
    TENANT ||--o{ METRIC_SUMMARY : "resume (permanente)"
    TENANT ||--o{ METRIC_REJECTION : "descarta"
    TENANT ||--o{ LISTING_IMPRESSION_DAY : "cuenta apariciones (permanente, D34)"
    TENANT ||--o{ SEARCH_EVENT : "registra (crudo, 30 días)"
    TENANT ||--o{ SEARCH_SUMMARY : "resume"
    METRIC_SUMMARY }o--|| MARKET_CELL : "alimenta (anónimo)"
    SEARCH_SUMMARY }o--|| MARKET_CELL : "alimenta (anónimo)"

    METRIC_EVENT {
        uuid id PK
        uuid tenantId
        date day "partición: fecha UTC de occurredAt"
        text eventType
        text pageType
        text section
        uuid listingId
        uuid postId
        text channel
        text platform
        text campaign
        text device
        text locale
        text country
        text region
        text visitorDayHash
        bool entry "D33: solo page_view; nulo = entrada"
        timestamptz occurredAt
    }
    METRIC_SUMMARY {
        uuid tenantId
        date day
        text eventType
        text pageType
        text section
        uuid entityId
        text channel
        text platform
        text campaign
        text device
        text locale
        text country
        text region
        int count
        int uniqueVisitors
        int entries
        int visits "D33: entradas del grupo (count son los page_view)"
    }
    LISTING_IMPRESSION_DAY {
        uuid tenantId PK
        uuid listingId PK
        date day PK "dia de Tenant.timezone"
        int count "D34: apariciones en resultados; >= 1"
    }
    SEARCH_SUMMARY {
        uuid tenantId
        date day
        text operation
        uuid propertyTypeId
        uuid localityId
        uuid neighborhoodId
        text bedroomsBucket
        text priceBucket
        text currency
        int searches
        int zeroResults
    }
    MARKET_CELL {
        date month
        uuid localityId
        uuid neighborhoodId
        uuid propertyTypeId
        text operation
        text bedroomsBucket
        int tenantsCount "debe ser >= 3"
        int listingsCount "debe ser >= 10"
        int medianPricePerM2
        int medianDaysOnMarket
        int searches
        int zeroResults
    }
```

### E06 · Infraestructura transversal

```mermaid
---
title: E06 · Infraestructura transversal
---
erDiagram
    TENANT |o--o{ OUTBOX_JOB : "efectos pendientes"
    TENANT |o--o{ NOTIFICATION : "avisos en el panel"
    USER |o--o{ NOTIFICATION : "destinatario"

    OUTBOX_JOB {
        uuid id PK
        uuid tenantId
        text type "email|revalidate|admin_alert"
        jsonb payload
        text idempotencyKey UK
        text status "pending|done|failed"
        int attempts
        timestamptz nextRunAt
    }
    AUDIT_LOG {
        uuid id PK
        uuid tenantId
        uuid userId
        text entity
        uuid entityId
        text action
        jsonb before
        jsonb after
        timestamptz createdAt
    }
    NOTIFICATION {
        uuid id PK
        uuid tenantId
        uuid userId
        text type
        jsonb data
        timestamptz readAt
    }
```

---

## 4. Diccionario de datos

Columnas: **Sensib.** = 🔴 dato personal (PII) · 🟠 secreto/credencial · 🟡 dato comercial del tenant · ⚪ público o técnico. **Retención** según D6, D11, D3.

### 4.1 Tenencia y usuarios

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `Tenant.slug` | text | `^[a-z0-9-]{3,40}$`, único | ⚪ | Permanente |
| `Tenant.timezone` | text | zona IANA válida, obligatoria, definida en el onboarding. Corta los días de métricas, programa el cron y formatea fechas del panel | ⚪ | Mientras exista el tenant |
| `Tenant.status` | text | ciclo de L11; lo cambia solo el job de suscripciones o el superadmin | ⚪ | — |
| `Tenant.statusReason` | text | por qué el panel está bloqueado: `payment_overdue`, `subscription_canceled` o `admin_action` (cambio manual del superadmin, B1). Nulo en `active`. El job de suscripciones la escribe junto con `status`; un pago registrado **no** desbloquea un tenant con `admin_action` (M9-02) | ⚪ | — |
| `Tenant.complimentaryReason` / `Tenant.complimentarySince` | text / timestamptz | D45: marca explícita de inmobiliaria bonificada. Las dos nulas o las dos cargadas (`CHECK`), el motivo de 3 a 200 caracteres. Solo el superadmin la pone o la quita (`PUT`/`DELETE /admin/tenants/:id/complimentary`, con `AuditLog` sin el texto del motivo); el trigger `tenant_protect_columns` la protege del tenant y de `system`. Sin la marca, una inmobiliaria nunca es bonificada | ⚪ | — |
| `Tenant.wave` | text | tanda de liberación: `0` piloto (rama `main`) o `1` resto (rama `release`); nulo = `1`. Lo valida el contrato (`WaveSchema`), no la base | ⚪ | — |
| `Tenant.domain` | text | dominio propio del cliente (D1.5), único sin distinguir mayúsculas ni `www.` inicial (índice `Tenant_domain_key`); sin `*.vercel.app`, `smartbusiness.ar` ni TLD reservados | ⚪ | Mientras exista el tenant |
| `Tenant.legalName`, `cuit`, `brokerLicense` | text | CUIT con dígito verificador; matrícula obligatoria para publicar | 🟡 | Mientras exista el tenant |
| `Tenant.revalidateSecretEnc` | text | cifrado con clave de la API (AES-GCM); nunca se devuelve en respuestas | 🟠 | Rotable |
| `TenantSite.draftConfig/publishedConfig` | jsonb | `TenantSiteSchema` (Zod, `packages/shared`); secciones solo si el plan las habilita | 🟡 | Versiones: permanentes |
| `TenantSite.draftUpdatedAt/draftUpdatedBy/draftBasedOnVersion` | timestamptz, uuid, int | cuándo y quién (id del superadmin) guardó el borrador y sobre qué versión publicada se editó; `draftUpdatedAt` es la guarda de `expectedUpdatedAt` (M9-02) | ⚪ | — |
| `TenantSiteVersion` | — | historial **inmutable** de lo publicado (PK `tenantId, version`; solo `INSERT`/`SELECT`): `version` ≥ 1, `status` `published` o `rolled_back`, `restoredFromVersion` (< `version`, solo en `rolled_back`), `authorId` (superadmin, sin email), `note` ≤ 200, `config` (`TenantSiteSchema`), `publishedAt`. La vigente es `TenantSite.publishedVersion`. Rollback = versión nueva que copia el contenido de una anterior; el borrador vive en `TenantSite`, no acá (M9-02, L07) | 🟡 | Permanente |
| `SitePreviewUse` | — | `jti` ya canjeados de la vista previa (PK `tenantId, jti`, `expiresAt`): un token de vista previa (300 s, firmado por la API) se canjea una sola vez; las filas vencidas se borran en el siguiente canje | ⚪ | Hasta vencer el token |
| `User.email` | text | email válido, único global, normalizado a minúsculas | 🔴 | Hasta baja + 180 días (D11) |
| `User.name` | text | obligatorio, 1 a 120 caracteres; también en `Invitation.name` (segunda ampliación de D20) | 🔴 | Hasta baja + 180 días (D11) |
| `User.passwordHash` | text | bcrypt costo ≥ 12; contraseña ≥ 10 caracteres | 🟠 | — |
| `User.totpSecretEnc` | text | cifrado; obligatorio si `role = superadmin` | 🟠 | — |
| `User.googleSub` | text | D28: `sub` de la cuenta de Google vinculada; nulo = sin vínculo; entre 1 y 255 caracteres; índice único parcial (una cuenta de Google no pertenece a dos usuarios). Se vincula la primera vez por email verificado y desde entonces se exige que coincida. Es lo único del perfil de Google que se guarda (migración 052) | 🔴 (identificador de la cuenta) | Con el usuario (hasta baja + 180 días, D11) |
| `Invitation` | — | `tenantId`, email normalizado, rol, `tokenHash`, `expiresAt` (de la invitación, días), `tokenExpiresAt` (del **enlace**, 30 min, D29; nulo = enlace nunca emitido), `acceptedAt`; uso único; cada envío o reenvío emite un enlace nuevo que invalida el anterior; aceptar exige las dos vigencias; RLS (D20 ampliada). El worker genera el token al enviar y guarda solo su hash (D29; migración 051) | 🔴 (email) | Hasta aceptarse o vencer + 30 días |
| `PasswordResetToken` | — | `tenantId`, `userId`, `tokenHash`, `expiresAt` (30 min), `usedAt`; uso único; reenviar invalida el anterior (D29); RLS | 🟠 | 30 días |
| `LoginRateLimit` | — | Tabla **global de infraestructura** (sin RLS): `keyHash` (hash de email o IP), ventana, contador. Sin datos personales en claro | ⚪ | 24 h |
| `RefreshToken.tokenHash` | text | se guarda solo el hash; rotación en cada uso; revocable | 🟠 | Vence a los 30 días |
| `Subscription.featuresSnapshot` | jsonb | copia de `Plan.features` al contratar | ⚪ | Permanente |
| `Payment.providerPaymentId` | text | único (idempotencia de webhooks de Mercado Pago) | 🟡 | Permanente (registro contable) |

### 4.2 Inventario

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `Property.address` | text | obligatorio; normalizado con Georef cuando es posible | 🟡 (🔴 si identifica al propietario) | Mientras exista |
| `Property.geo` | point | lat/lng dentro de Argentina | 🟡 | — |
| `Property.showExactLocation` | bool | si es `false`, el sitio muestra un círculo de ~300 m y oculta la dirección | ⚪ | — |
| `Property.coveredM2` ≤ `totalM2` | int | > 0 | ⚪ | — |
| `Listing.priceAmount` | int | > 0 en unidad mínima; obligatorio aunque `priceVisible = false` (lo usan métricas y mercado) | 🟡 | — |
| `Listing.expensesAmountArs` | int | ≥ 0 en unidad mínima, siempre ARS; nulo = sin expensas cargadas (no cumple el filtro «expensas máximas»). Se muestra en tarjetas y detalle aunque el precio esté oculto (D32) | 🟡 | — |
| `Listing.financingAvailable` | bool | D32: `NOT NULL DEFAULT false`. Al editar, ausente = sin cambios (un panel anterior no apaga una financiación cargada); filtrable en el sitio (`financiacion=si`) | ⚪ | — |
| `Listing.financingDetail` | text | D32: texto plano, sin espacios en los bordes ni caracteres de control (salvo saltos de línea y tabulaciones), ≤ 500 (`FINANCING_DETAIL_MAX`); vacío equivale a nulo; solo en español en el MVP-A. Sin financiación no hay detalle: `CHECK` y la API lo guarda como nulo. El sitio lo escapa; la auditoría registra el cambio sin copiar el texto (migración 053) | ⚪ | — |
| `Listing.status` | text | transiciones de L02; `closed` no vuelve a abrirse (D15) | ⚪ | — |
| `ListingTranslation.slug` | text | único por tenant + idioma; se genera del título | ⚪ | — |
| `ListingStatusHistory` | — | una fila por transición (de, a, usuario, fecha) | ⚪ | Permanente (días en el mercado) |
| `PropertyMedia.altByLocale` | jsonb | texto alternativo por idioma; obligatorio en la portada | ⚪ | — |
| `Neighborhood.reviewStatus` | text | `pending_review` al crearla un tenant; `approved` por superadmin | ⚪ | — |

### 4.3 CRM

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `Contact.name/emailNorm/phoneE164` | text | al menos email o teléfono; email en minúsculas; teléfono E.164 (`libphonenumber`) | 🔴 | Anonimizado a los 24 meses sin actividad (D6) o a pedido; borrado/anonimizado a los 180 días de la baja del tenant (D11) |
| Unicidad de contacto | — | índice único `(tenantId, emailNorm)` y `(tenantId, phoneE164)` parciales | — | — |
| `Lead.status` | text | transiciones de L04; `lost` exige `lostReason` | ⚪ | Con el contacto |
| `Lead.firstResponseAt` | timestamptz | se fija en la primera salida de `new` | ⚪ | — |
| `Lead.visitorDayHash` | text | hash diario (D3); no permite identificar a la persona | ⚪ | Con el lead |
| `LeadActivity.body` | text | ≤ 5.000 caracteres; puede contener PII escrita por el visitante | 🔴 | Con el contacto |
| `Consent.textVersion` | text | versión del texto de consentimiento aceptado | 🔴 | Con el contacto |

### 4.4 Métricas

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `MetricEvent.*` | — | `MetricEventSchema` (Zod); enums de D3; **sin IP** | ⚪ | **30 días** (partición diaria; se borra la partición) |
| `MetricEvent.visitorDayHash` | text | `sha256(ip + ua + tenantId + salDiaria)`; la sal se descarta a las 24 h | ⚪ | 30 días |
| `MetricEvent.eventType` | text | `MetricEventType` de `packages/shared` + `CHECK`; D34 suma `search_impression`: la API **no guarda** ese evento crudo con su contenido, solo una fila liviana de frecuencia (tipo, dispositivo, idioma y hash diario; sin `listingId`) para los topes por visitante | ⚪ | 30 días |
| `MetricEvent.entry` | bool | D33: solo en `page_view` (`CHECK`); `true` = entrada al sitio (primer `page_view` de una carga de documento con `referrer` ajeno o vacío, que no es recarga ni atrás/adelante). Nulo = entrada: los eventos anteriores a D33 no se pueden distinguir | ⚪ | 30 días |
| `MetricSummary` | — | clave única = todas las dimensiones + día; `UPSERT` idempotente | 🟡 | Permanente |
| `MetricSummary.visits` | int | D33: entradas del grupo, `0 ≤ visits ≤ count` y `0` salvo en `page_view` (`CHECK`); `count` son los `page_view` («Páginas vistas»). Los resúmenes anteriores a D33 quedaron con `visits = count` en los `page_view`. `entries` (visitas con atribución) no cambia | 🟡 | Permanente |
| `ListingImpressionDay` | — | D34: apariciones de cada publicación en páginas de resultados, por día de `Tenant.timezone`. PK `(tenantId, listingId, day)`, `count ≥ 1`, FK compuesta `(listingId, tenantId)` a `Listing` con `ON DELETE CASCADE`. Tabla de tenant: RLS `ENABLE` + `FORCE`, solo la política de tenant (ni `superadmin` ni `system`, D20) y guard del ORM; el rol `app` tiene `SELECT`, `INSERT` y `UPDATE` (suma incremental), nunca `DELETE`. La API solo cuenta ids de publicaciones `published` del tenant de la firma; el resto se descarta en silencio. Sin hash, IP ni dispositivo del visitante | 🟡 | Permanente (agregado, como `MetricSummary`; no entra en la retención de 30 días) |
| `SearchEvent` | — | filtros normalizados + cantidad de resultados | ⚪ | 30 días |
| `SearchSummary` | — | combinación en rangos (precio, dormitorios) | 🟡 | Permanente |
| `market.MarketCell` | — | solo celdas con `tenantsCount ≥ 3` y `listingsCount ≥ 10`; sin `tenantId` | ⚪ | Permanente (licencia D13) |

### 4.5 Infraestructura

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `OutboxJob.idempotencyKey` | text | único (ej. `lead:<id>:notify-tenant`) | ⚪ | Jobs `done`: 30 días |
| `OutboxJob.payload` | jsonb | **sin PII completa**: guarda IDs y el worker lee los datos al ejecutar | ⚪ | 30 días |
| `AuditLog.before/after` | jsonb | se excluyen campos 🟠 | 🟡 | 2 años |
| `Deployment` | — | tabla de tenant (RLS): `version` (commit, 7-40 hex; único por tenant), `wave` (0 piloto → rama `main`; 1 resto → rama `release`: la rama no se guarda, sale de la tanda), `status` (`pending → deploying → verifying → succeeded`, `failed`, `rolled_back`), `startedAt`/`finishedAt` (fin solo en estados finales), `smoke` (`SmokeResult` de liberación), `rolledBackTo`. **Lo escribe el script de platform con el rol `migrator`**; la API solo lo lee para el backoffice (lista y último por tenant) | ⚪ | Permanente |
| `OnboardingRun` | — | una por tenant (`UNIQUE tenantId`), **sin columna de estado** (se deduce de `steps` con `summarizeOnboarding`): `steps` (jsonb: progreso por paso del script, idempotencia, D15, FUN-12), `smoke` (resultado del smoke test de onboarding), `runs` (veces que se lanzó), `startedAt`/`finishedAt`. La escribe el script (`migrator`); el superadmin la lee y solo reinicia pasos fallidos (`POST /admin/tenants/:id/onboarding/retry`). Sin datos del dueño (SEC-15: su email viaja solo como argumento del comando `onboard`) | ⚪ | Permanente |
| `OnboardingChecklistItem` | — | checklist guiada de DNS, email y Search Console (RT-18): PK `tenantId, item`; `status` `pending`/`done`/`not_applicable` (con nota ≥ 5), `note`, `completedAt`, `completedBy` (superadmin). Sin fila = pendiente. Solo el superadmin la escribe | ⚪ | Permanente |

---

## 5. Movimiento de los datos

### F00 · Mapa general

```mermaid
---
title: F00 · Mapa general de movimiento de datos
---
flowchart LR
    subgraph Fuentes
        VIS[Visitante del sitio]
        AG[Usuarios de la inmobiliaria]
        SA[Superadmin]
        MP[Mercado Pago]
        GEO[API Georef]
    end
    subgraph Sitio["Sitio del tenant x N"]
        FORM[Formulario de consulta]
        BEACON[Beacon de métricas]
        PAGES[Páginas ISR]
    end
    subgraph SmartProp["App SmartProp"]
        PANEL[Panel]
        ADMIN[Backoffice]
    end
    subgraph API["API"]
        VAL[Validación Zod + auth + tenant]
        SRV[Servicios]
        WRK[Worker outbox]
        CRON[Cron nocturno]
    end
    subgraph Datos
        PG[(PostgreSQL)]
        CLD[(Cloudinary)]
    end
    EMAIL[Proveedor de email]

    VIS --> FORM --> VAL
    VIS --> BEACON --> VAL
    AG --> PANEL --> VAL
    SA --> ADMIN --> VAL
    MP -- webhook --> VAL
    GEO -- seed --> SRV
    VAL --> SRV --> PG
    PANEL -- fotos --> CLD
    PG --> WRK --> EMAIL
    WRK -- revalidar --> PAGES
    PG --> CRON --> PG
    PG --> PAGES --> VIS
    CLD --> PAGES
    PG --> PANEL
```

### 5.1 Ficha de cada flujo (formato de la guía, sección 03)

| Flujo | Origen y dueño | Entrada y validación | Transformaciones | Destino y consumo | Protección y ciclo de vida | Fallos y reintentos |
|---|---|---|---|---|---|---|
| **F01 · Consulta (lead)** — L03 | Visitante; dueño del dato: la inmobiliaria (SmartProp lo trata por cuenta de ella) | `LeadSchema` en sitio y API; honeypot, rate limit, Turnstile; consentimiento obligatorio | Normalización de email/teléfono; deduplicación de contacto; asignación al agente; atribución del día | `Contact`, `Lead`, `LeadActivity`, `Consent` → panel, emails | Solo usuarios del tenant; PII anonimizada a los 24 meses o al purgar el tenant; sin PII en el outbox | Transacción única con el outbox; email con reintentos; si la API no responde, el sitio muestra WhatsApp/teléfono |
| **F02 · Eventos de métricas** — L05, L06 | Navegador del visitante; dueño: la inmobiliaria (agregados con licencia D13) | `BeaconEventSchema` (estricto) y `IngestRequestSchema`; 6 capas anti-bots; firma sitio→API | Hash diario de visitante; clasificación de canal/plataforma/campaña (también de los eventos posteriores a la entrada, con las señales que el sitio guarda en memoria, D34); `entry` de D33; las apariciones de `search_impression` suman a `ListingImpressionDay` | `MetricEvent` → `MetricSummary` (con `visits`), `ListingImpressionDay`, contadores de `Listing`, `market.*` | Sin IP ni cookies; crudo 30 días (drop de partición); resúmenes permanentes | Mejor esfuerzo, sin reintentos; el cron es idempotente y no borra crudo sin resumen |
| **F03 · Inmuebles y publicaciones** — L08 | Usuarios del tenant | `PropertySchema`, `ListingSchema`; ubicación del catálogo; matrícula cargada para publicar | Slugs por idioma; historial de estados; `AuditLog` | `Property`, `Listing`, `PropertyMedia` → sitio (ISR), mapa, sitemap | Escritura solo de usuarios del tenant; borrado/archivado solo owner/admin | Revalidación por outbox con reintentos; la publicación queda guardada aunque el sitio tarde en reflejarla |
| **F04 · Fotos** | Usuarios del tenant | Tipo (jpg/png/webp/mp4), tamaño máx., firma de subida de Cloudinary generada por la API (el navegador sube directo) | Cloudinary genera formatos y tamaños | `PropertyMedia` + Cloudinary → sitio | Carpeta por tenant; públicas por diseño (son de avisos) | Si falla la subida no se crea `PropertyMedia`; huérfanas en Cloudinary se limpian con un job |
| **F05 · Configuración del sitio** — L07 | Superadmin | `TenantSiteSchema`; plan del tenant | Borrador → publicación → versión | `TenantSite` → sitio | Solo superadmin; versiones permanentes; auditoría | Revalidación por outbox; rollback = publicar versión anterior |
| **F06 · Pagos** | Mercado Pago | Webhook con **verificación de firma**; se consulta el pago a la API de MP antes de creerle al webhook | Actualiza `Subscription`/`Payment`; recalcula `Tenant.status` | Backoffice, pantalla de pago, ciclo L11 | Sin datos de tarjeta en SmartProp (los tiene MP) | Idempotente por `providerPaymentId`; un job diario reconcilia contra MP por si se perdió un webhook |
| **F07 · Ubicaciones** — L13 | Georef (seed) y tenants (propuestas) | Búsqueda `unaccent` + `pg_trgm`; ubicación padre obligatoria | Fusión con alias | Catálogo global → formularios, filtros, mercado | Escritura de tenants solo como `pending_review` | Aviso al superadmin por outbox |
| **F08 · Dataset de mercado** — L06 | Derivado de F02, F03 | Umbrales ≥3 tenants y ≥10 publicaciones por celda | Agregación mensual, medianas | `market.*` → informes y consultoría (D13) | Sin `tenantId` ni PII; licencia en TyC | Se recalcula completo cada noche (idempotente) |
| **F09 · Autenticación** — L12 | Usuarios | `LoginSchema`; rate limit; 2FA superadmin | Hash bcrypt; tokens firmados | Cookie httpOnly; `RefreshToken` (hash) | Tokens en cookie `httpOnly`, `Secure`, `SameSite=Lax`; nunca en `localStorage` | Bloqueo temporal tras intentos fallidos; error genérico |

---

## 6. Índices y rendimiento (primeros)

| Tabla | Índice | Para qué |
|---|---|---|
| `Listing` | `(tenantId, status, operation)` | Listado del sitio |
| `Listing` | `(tenantId, status) INCLUDE (priceAmount, priceCurrency)` + GiST en `Property.geo` | Filtros y mapa |
| `ListingTranslation` | único `(tenantId, locale, slug)` | Resolver URL → publicación |
| `Lead` | `(tenantId, status, createdAt DESC)` | Bandeja de leads |
| `Contact` | únicos parciales `(tenantId, emailNorm)`, `(tenantId, phoneE164)` | Deduplicación |
| `MetricEvent` | particionada por `day`; índice `(tenantId, eventType)` por partición | Ingesta y "hoy en vivo" |
| `MetricSummary` | único compuesto por todas las dimensiones | `UPSERT` del cron |
| `ListingImpressionDay` | PK `(tenantId, listingId, day)` e índice `(tenantId, day)` | `UPSERT` incremental de la ingesta y lectura por rango (D34) |
| `Neighborhood`, `Locality` | GIN `pg_trgm` sobre `unaccent(name)` | Sugerencias |
| `OutboxJob` | `(status, nextRunAt)` | Worker |

---

## 7. Supuestos y a validar al implementar

- **Row-Level Security** en todas las tablas de tenant: decidida en el Día 8 (D18). Requiere fijar `app.tenant_id` por transacción desde Sequelize.
- Particionado diario de `MetricEvent`: nativo de Postgres + job que crea particiones futuras y elimina las vencidas (o `pg_partman` si Railway lo permite).
- Volumen: estimación de D3 a validar con los pilotos.
- Editor del blog: el formato de `contentJson` depende del editor que se elija (Día 6/7).
- Catálogos globales de tipos de inmueble, ambientes y amenities: lista inicial a definir con el seed del v2 como base.
