# SmartProp — Modelo de datos (v0.1)

> Día 5 de la guía: entidades, relaciones, diccionario, movimiento de datos y decisión de persistencia.
> Alcance: **MVP-A** (§1 a §7) y **gestión inmobiliaria v1, D47** (§8, detrás de la feature `management`). Diseño contable en [`gestion-inmobiliaria.md`](gestion-inmobiliaria.md).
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
| E07 | Gestión (D47): libro de partida doble y caja | Solo Mermaid, §8.2 |
| E08 | Gestión (D47): personas, propietarios y contratos | Solo Mermaid, §8.2 |
| E09 | Gestión (D47): cuotas, cobros, liquidaciones y gastos | Solo Mermaid, §8.2 |
| E10 | Gestión (D47): documentos, índices, alertas e importación | Solo Mermaid, §8.2 |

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

---

## 8. Gestión inmobiliaria v1 (D47)

> **Estado:** diseño detallado de la Fase 1 de [`gestion-informe-plan.md`](../gestion-informe-plan.md) §5. **No hay código ni migraciones todavía.** Sigue el libro y el plan de cuentas de [`gestion-inmobiliaria.md`](../gestion-inmobiliaria.md) y el alcance I1–I16 de D47. Todo lo que no es I1–I16 queda fuera. Los supuestos contables son **provisionales, a validar por un contador** (D47.6); las dudas que requieren una decisión nueva están en «Decisiones abiertas» de [`desarrollo/plan-gestion.md`](desarrollo/plan-gestion.md).
> Diagramas: **E07** (libro y caja), **E08** (personas y contratos), **E09** (cuotas, cobros, liquidaciones y gastos) y **E10** (documentos, índices, alertas e importación). Solo Mermaid, sin imagen exportada.

### 8.1 Reglas que valen para todas las tablas de gestión

1. **Tablas de tenant.** Todas llevan `tenantId NOT NULL`, índice compuesto que empieza por `tenantId`, `ENABLE` + `FORCE ROW LEVEL SECURITY` con `tenant_isolation` (receta `tenantIsolationPolicy`, en la misma migración que crea la tabla) y se registran en `MODEL_REGISTRY` con sus `appPrivileges`. **Sin política para `superadmin` ni `system`** (D20 y D47.5), salvo las dos excepciones de §8.5 (`IndexValue` e `ManagementStats`).
2. **Llaves compuestas.** Todo hijo referencia a su padre con FK compuesta `(parentId, tenantId)`; así un registro de A no puede apuntar a uno de B aunque se conozca el UUID (`23503`), incluso si fallara RLS. Cada tabla padre declara `UNIQUE (id, tenantId)`.
3. **Montos** en `bigint`, en la **unidad mínima de la moneda** (centavos de ARS o de USD), siempre con su `currency` (`ARS` | `USD`). `CHECK (amount > 0 AND amount <= 9000000000000000)` (cabe en un entero seguro de JavaScript). Nunca `float` ni `numeric` para dinero.
4. **Porcentajes** en **basis points** (`int`, 10000 = 100 %). **Índices** (ICL, IPC) como `bigint` escalado a **6 decimales** (`valueE6`): `8,123456 → 8123456`. El redondeo es **siempre mitad hacia arriba** sobre enteros (`(2·n + d) / (2·d)`), en un único módulo (`rounding.ts` de `packages/shared`) usado por la API y por las pruebas de los casos de oro.
5. **Fechas.** Instantes (`createdAt`, `postedAt`) en `timestamptz` UTC. Los **días de negocio** (`occurredOn`, `dueDate`, `receivedOn`, `startDate`, `endDate`, `periodMonth`) son `date` **sin zona horaria**, calculados con `Tenant.timezone` y el `Clock` inyectado (`localDay`). `periodMonth` es siempre el día 1 del mes (`CHECK (extract(day from "periodMonth") = 1)`).
6. **Sin datos personales en el libro, el outbox, `AuditLog`, `ErrorLog` ni los logs.** El libro y sus tablas hijas guardan solo **IDs, códigos y montos**; el texto que ve el usuario («Cuota 08/2026 · García») se arma al leer, uniendo `Person` bajo RLS. La descripción de un asiento no se guarda. Los datos personales viven solo en `Person`, `ImportRow.data` y `Document.fileName`, todos de tenant con RLS.
7. **Nombres.** Existen ya `Payment` (suscripción de la inmobiliaria con SmartProp, M8) y `Charge` (cobros únicos de SmartProp, D43). Para no colisionar con tablas, enums y DTOs, el cobro de un alquiler se llama **`LeasePayment`** y el enum es `LEASE_PAYMENT_STATUSES`; la cuota es **`Installment`**. El documento de interfaz usa «cobro» para `LeasePayment`.
8. **Quién escribe.** Todo lo escribe la API en el contexto de un tenant (rol `app` con `app.tenant_id`) o un job del worker en **una transacción por tenant** (D20). Las únicas escrituras fuera de un tenant son las de `IndexValue` (superadmin y job `system`). El superadmin **no lee** ninguna otra tabla de gestión.
9. **Auditoría (I16).** Cada operación que cambia dinero o estado escribe `AuditLog` en la misma transacción (`entity`, `entityId`, `action`, `before`/`after` solo con estados, montos y códigos; **nunca** nombres, documentos, CBU, emails ni teléfonos). Una edición de `Person` registra solo la lista de campos modificados.
10. **Migraciones** `063` en adelante, una por hito (§8.9), con `migrator`; cada una otorga a `app` sus privilegios de forma explícita (sin default) y registra el modelo en `MODEL_REGISTRY`.

### 8.2 Diagramas entidad-relación

#### E07 · Libro y caja

```mermaid
---
title: E07 · Libro de partida doble y caja
---
erDiagram
    TENANT ||--o{ CASH_ACCOUNT : "cajas y bancos"
    TENANT ||--o{ LEDGER_ACCOUNT : "plan de cuentas"
    TENANT ||--o{ LEDGER_TRANSACTION : "libro diario"
    LEDGER_TRANSACTION ||--|{ LEDGER_ENTRY : "movimientos"
    LEDGER_ACCOUNT ||--o{ LEDGER_ENTRY : "afecta"
    LEDGER_TRANSACTION |o--o| LEDGER_TRANSACTION : "revierte a"
    CASH_ACCOUNT ||--|| LEDGER_ACCOUNT : "se registra en"
    PERSON |o--o{ LEDGER_ACCOUNT : "sub-cuenta de"
    LEASE_CONTRACT |o--o{ LEDGER_ACCOUNT : "sub-cuenta de"
    CASH_ACCOUNT ||--o{ CASH_TRANSFER : "origen o destino"
    CASH_TRANSFER ||--|| LEDGER_TRANSACTION : "genera"
    TENANT ||--|| MANAGEMENT_SETTINGS : configura
    TENANT ||--o{ MANAGEMENT_SEQUENCE : numera

    CASH_ACCOUNT {
        uuid id PK
        uuid tenantId FK
        text name
        text kind "cash|bank"
        text custody "third_party|own"
        text currency "ARS|USD"
        text bankName
        text accountLast4
        bool isActive
    }
    LEDGER_ACCOUNT {
        uuid id PK
        uuid tenantId FK
        text code "1.1 a 5.2 del plan"
        text type "asset|liability|income|expense|equity"
        text normalBalance "debit|credit"
        text currency
        uuid personId FK
        uuid contractId FK
        uuid cashAccountId FK
        bool isActive
    }
    LEDGER_TRANSACTION {
        uuid id PK
        uuid tenantId FK
        text kind
        date occurredOn
        text sourceType
        uuid sourceId
        text idempotencyKey "único por tenant"
        uuid reversesTransactionId FK
        text reasonCode
        uuid createdBy FK
        bigint txid
        timestamptz createdAt
    }
    LEDGER_ENTRY {
        uuid id PK
        uuid tenantId FK
        uuid transactionId FK
        smallint lineNo
        uuid accountId FK
        text direction "debit|credit"
        bigint amount "centavos, mayor que 0"
        text currency
        date occurredOn
    }
    CASH_TRANSFER {
        uuid id PK
        text kind "deposit|between_accounts|own_funds_withdrawal"
        uuid fromCashAccountId FK
        uuid toCashAccountId FK
        bigint amount
        bigint feesRecognizedAmount
        uuid transactionId FK
    }
    MANAGEMENT_SETTINGS {
        uuid tenantId PK
        smallint receiptPointOfSale
        bool agentsCanCollect
        int unsettledOwnerAlertDays
        int contractEndAlertDays
        int adjustmentLeadDays
        bool alertDigestEnabled
    }
```

#### E08 · Personas, propietarios y contratos

```mermaid
---
title: E08 · Personas, propietarios y contratos
---
erDiagram
    TENANT ||--o{ PERSON : "conoce a"
    CONTACT |o--o| PERSON : "origen opcional"
    PROPERTY ||--o{ PROPERTY_OWNER : "titulares"
    PERSON ||--o{ PROPERTY_OWNER : "es titular"
    PROPERTY ||--o{ LEASE_CONTRACT : "se alquila por"
    PERSON ||--o{ LEASE_CONTRACT : "inquilino"
    LEASE_CONTRACT ||--|{ LEASE_CONTRACT_OWNER : "propietarios al firmar"
    PERSON ||--o{ LEASE_CONTRACT_OWNER : "es propietario"
    LEASE_CONTRACT ||--o{ LEASE_CONTRACT_GUARANTOR : "garantes"
    PERSON ||--o{ LEASE_CONTRACT_GUARANTOR : "es garante"
    LEASE_CONTRACT ||--o{ CONTRACT_LINE_TEMPLATE : "cargos programados"
    LEASE_CONTRACT ||--o{ RENT_ADJUSTMENT : "historial de ajustes"
    LEASE_CONTRACT |o--o| LEASE_CONTRACT : "renueva a"

    PERSON {
        uuid id PK
        uuid tenantId FK
        text kind "natural|legal"
        text name "PII"
        text documentType
        text documentNumber "PII"
        text emailNorm "PII"
        text phoneE164 "PII"
        text cbu "PII financiero"
        text[] roles "owner|lessee|guarantor|supplier"
        uuid contactId FK
        timestamptz archivedAt
        timestamptz anonymizedAt
    }
    PROPERTY_OWNER {
        uuid id PK
        uuid propertyId FK
        uuid personId FK
        int shareBp "suma 10000 por inmueble"
    }
    LEASE_CONTRACT {
        uuid id PK
        uuid tenantId FK
        int number
        uuid propertyId FK
        uuid lesseeId FK
        text status "draft|active|ended|terminated"
        text regime "law27551|law27737|dnu70_2023"
        date startDate
        date endDate
        text currency
        bigint baseRentAmount
        bigint currentRentAmount
        text indexType "icl|ipc|none"
        smallint adjustEveryMonths
        smallint dueDay
        int lateFeeDailyBp
        text lateFeeDestination "owner|agency"
        int adminFeeBp
        text adminFeeBase "rent|owner_collected"
        bigint depositAmount
        text depositStatus
    }
    LEASE_CONTRACT_OWNER {
        uuid contractId FK
        uuid personId FK
        int shareBp
    }
    CONTRACT_LINE_TEMPLATE {
        uuid id PK
        uuid contractId FK
        text kind "expenses|utilities|charge|discount"
        bigint amount "nulo = variable"
        date fromPeriod
        date toPeriod
    }
    RENT_ADJUSTMENT {
        uuid id PK
        uuid contractId FK
        date effectivePeriod
        text status "pending_index|proposed|applied|skipped|reverted"
        text source "index|manual"
        bigint previousAmount
        bigint newAmount
        bigint startIndexE6
        bigint endIndexE6
    }
```

#### E09 · Cuotas, cobros, liquidaciones y gastos

```mermaid
---
title: E09 · Cuotas, cobros, liquidaciones y gastos
---
erDiagram
    LEASE_CONTRACT ||--o{ INSTALLMENT : "genera"
    INSTALLMENT ||--|{ INSTALLMENT_LINE : "líneas"
    LEASE_CONTRACT ||--o{ LEASE_PAYMENT : "recibe"
    LEASE_PAYMENT ||--|{ PAYMENT_ALLOCATION : "se imputa en"
    INSTALLMENT ||--o{ PAYMENT_ALLOCATION : "recibe imputación"
    INSTALLMENT_LINE |o--o{ PAYMENT_ALLOCATION : "recibe imputación"
    LEASE_PAYMENT ||--|| RECEIPT : "emite"
    LEASE_PAYMENT ||--|{ PAYMENT_OWNER_SHARE : "se reparte entre propietarios"
    PERSON ||--o{ PAYMENT_OWNER_SHARE : "propietario"
    OWNER_SETTLEMENT ||--|{ SETTLEMENT_LINE : "detalle"
    OWNER_SETTLEMENT |o--o{ PAYMENT_OWNER_SHARE : "incluye"
    OWNER_SETTLEMENT |o--o{ EXPENSE_OWNER_SHARE : "incluye"
    PERSON ||--o{ OWNER_SETTLEMENT : "se le liquida"
    EXPENSE ||--|{ EXPENSE_OWNER_SHARE : "se reparte"
    PERSON |o--o{ EXPENSE : "proveedor"
    PROPERTY |o--o{ EXPENSE : "del inmueble"
    LEASE_CONTRACT |o--o{ EXPENSE : "del contrato"

    INSTALLMENT {
        uuid id PK
        uuid tenantId FK
        uuid contractId FK
        date periodMonth
        date dueDate
        text status "draft|issued|partial|paid|void"
        bigint totalAmount
        bigint paidAmount
        date interestFromDate
        text reviewReason
    }
    INSTALLMENT_LINE {
        uuid id PK
        uuid installmentId FK
        smallint position
        text kind "rent|expenses|utilities|charge|discount"
        bigint amount "descuento negativo"
        uuid templateId FK
        uuid reimbursesExpenseId FK
    }
    LEASE_PAYMENT {
        uuid id PK
        uuid tenantId FK
        uuid contractId FK
        uuid cashAccountId FK
        bigint amount
        bigint principalAmount
        bigint lateFeeAmount
        date receivedOn
        text method "cash|bank_transfer|check|other"
        text status "posted|reversed"
        text idempotencyKey
        uuid transactionId FK
    }
    PAYMENT_ALLOCATION {
        uuid id PK
        uuid paymentId FK
        uuid installmentId FK
        uuid installmentLineId FK
        text kind "line|late_fee"
        bigint amount
    }
    PAYMENT_OWNER_SHARE {
        uuid id PK
        uuid paymentId FK
        uuid ownerPersonId FK
        text kind "collection|reversal"
        bigint grossAmount
        bigint lateFeeAmount
        bigint feeAmount
        uuid settlementId FK
        timestamptz voidedAt
    }
    RECEIPT {
        uuid id PK
        smallint pointOfSale
        int number
        uuid paymentId FK
        date issuedOn
        timestamptz voidedAt
        uuid documentId FK
    }
    OWNER_SETTLEMENT {
        uuid id PK
        uuid tenantId FK
        int number
        uuid ownerPersonId FK
        text currency
        text status "draft|issued|paid|void"
        date cutoffDate
        bigint netAmount "puede ser negativo"
        date paidOn
        uuid paidCashAccountId FK
        uuid documentId FK
    }
    SETTLEMENT_LINE {
        uuid id PK
        uuid settlementId FK
        smallint position
        text kind "collection|late_fee|fee|expense|carryover|reversal"
        text referenceType
        uuid referenceId
        bigint amount "con signo"
    }
    EXPENSE {
        uuid id PK
        uuid tenantId FK
        uuid propertyId FK
        uuid contractId FK
        uuid supplierId FK
        text chargedTo "owner|lessee|agency"
        text category
        bigint amount
        date incurredOn
        text status "registered|paid|void"
    }
    EXPENSE_OWNER_SHARE {
        uuid id PK
        uuid expenseId FK
        uuid ownerPersonId FK
        bigint amount
        uuid settlementId FK
    }
```

#### E10 · Documentos, índices, alertas e importación

```mermaid
---
title: E10 · Documentos, índices, alertas e importación
---
erDiagram
    TENANT ||--o{ DOCUMENT : "archivos privados"
    TENANT ||--o{ ALERT : "avisos"
    TENANT ||--o{ IMPORT_JOB : "importaciones"
    IMPORT_JOB ||--|{ IMPORT_ROW : "filas"
    TENANT ||--|| MANAGEMENT_STATS : "conteos para el backoffice"
    INDEX_VALUE }o--o{ RENT_ADJUSTMENT : "se copia al ajuste"

    DOCUMENT {
        uuid id PK
        uuid tenantId FK
        text kind "contract|identity|receipt|settlement|invoice|other"
        text ownerType
        uuid ownerId
        text fileName "PII posible"
        text mimeType "pdf|jpeg|png"
        bigint sizeBytes
        text storageKey "tenants/tenantId/documents/id"
        text sha256
        text status "pending|available|deleted"
    }
    ALERT {
        uuid id PK
        uuid tenantId FK
        text type
        text severity
        text dedupeKey "único por tenant"
        text status "open|dismissed|resolved"
        jsonb data "solo números y fechas"
    }
    IMPORT_JOB {
        uuid id PK
        uuid tenantId FK
        text status
        text fileFormat "csv|xlsx"
        text fileSha256
        int rowsTotal
        int rowsError
        bool skipInvalidRows
        timestamptz expiresAt
    }
    IMPORT_ROW {
        uuid id PK
        uuid jobId FK
        text sheet
        int rowNo
        text status "valid|error|skipped|applied"
        jsonb data "PII"
        jsonb errors "solo códigos"
    }
    INDEX_VALUE {
        uuid id PK
        text series "icl|ipc"
        date valueDate
        bigint valueE6
        text source "provider|manual"
    }
    MANAGEMENT_STATS {
        uuid tenantId PK
        int peopleCount
        int activeContractsCount
        int documentsCount
        timestamptz refreshedAt
    }
```

### 8.3 Diccionario de datos de gestión

Columnas: **Sensib.** como en §4 (🔴 dato personal · 🟠 secreto · 🟡 dato comercial del tenant · ⚪ técnico). Salvo que se indique otra cosa, todas las tablas llevan `id uuid PK`, `tenantId`, `createdAt` y, si se modifican, `updatedAt`.

#### 8.3.1 Libro (I1) y caja (I10)

**`LedgerAccount`** · escribe: el servicio `ensureAccount()` del módulo `ledger` (nunca el cliente) · `app`: `SELECT, INSERT, UPDATE` (un trigger permite cambiar solo `isActive`).

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `code` | text | uno de `LEDGER_ACCOUNT_CODES` (plan de `gestion-inmobiliaria.md` §3). El prefijo fija el tipo: `1.x` asset, `2.x` liability, `3.x` equity, `4.x` income, `5.x` expense (`CHECK`) | ⚪ | Permanente |
| `type`, `normalBalance` | text | `type` ∈ asset/liability/income/expense/equity; `normalBalance` = `debit` para asset y expense, `credit` para el resto (`CHECK` cruzado con `type`) | ⚪ | — |
| `currency` | text | `ARS` o `USD`. **Una cuenta = una moneda** | ⚪ | — |
| `personId`, `contractId`, `cashAccountId` | uuid | sub-cuenta según el código (`CHECK`): `2.1`, `2.2`, `2.4`, `2.5` exigen `personId`; `1.4` y `2.3` exigen `contractId`; `1.1`, `1.2` y `1.3` exigen `cashAccountId`; los demás, ninguno. FK compuestas `(…, tenantId)` | ⚪ | — |
| Unicidad | — | `UNIQUE NULLS NOT DISTINCT (tenantId, code, currency, personId, contractId, cashAccountId)` y `UNIQUE (id, currency, tenantId)` (para que un movimiento tenga la moneda de su cuenta) | — | — |
| `isActive` | bool | se desactiva una cuenta sin movimientos pendientes; nunca se borra | ⚪ | — |

**`LedgerTransaction`** · **append-only** · escribe: solo `postTransaction()` (único servicio autorizado, de `modules/ledger`) · `app`: `SELECT, INSERT`.

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `kind` | text | `LEDGER_TRANSACTION_KINDS` (cuota, cobro, gasto, pago de gasto, pago de liquidación, traspaso, depósito recibido, depósito devuelto, saldo inicial, reversa) | ⚪ | Permanente |
| `occurredOn` | date | día de negocio en `Tenant.timezone`; **no puede ser futuro**; hacia atrás solo hasta 62 días (más antiguo: solo `owner`, y lo registra `AuditLog`). Sin cierre de período en la v1 (U6 fuera de alcance) | ⚪ | — |
| `sourceType`, `sourceId` | text, uuid | entidad de negocio que originó el asiento (`installment`, `lease_payment`, `expense`, `owner_settlement`, `cash_transfer`, `lease_contract`, `import_job`) | ⚪ | — |
| `idempotencyKey` | text | 1 a 200 caracteres, `UNIQUE (tenantId, idempotencyKey)`. Convención: `installment:<id>:issue`, `lease_payment:<id>`, `lease_payment:<id>:reversal`, `expense:<id>:register`, `expense:<id>:pay`, `settlement:<id>:pay`, `cash_transfer:<id>`, `deposit:<contractId>:received`, `import:<jobId>:opening:<moneda>:<n>` (la apertura de cada moneda en asientos de hasta 100 movimientos, O-77). Reintentar la misma clave devuelve la transacción existente, no una segunda | ⚪ | — |
| `reversesTransactionId` | uuid | solo en `kind = 'reversal'` (`CHECK ((kind = 'reversal') = (reversesTransactionId IS NOT NULL))`); `UNIQUE` parcial: **una sola reversa por transacción**; no se revierte una reversa (la reversa de una reversa es la transacción correcta nueva) | ⚪ | — |
| `reasonCode` | text | `REVERSAL_REASON_CODES`; obligatorio en la reversa. **Sin texto libre** (podría contener datos personales) | ⚪ | — |
| `createdBy` | uuid | usuario (FK compuesta); nulo si lo generó un job (cuotas) | ⚪ | — |
| `txid` | bigint | `DEFAULT txid_current()`: lo usa el trigger que impide agregar movimientos a una transacción ya confirmada (§8.6) | ⚪ | — |

**`LedgerEntry`** · **append-only** · mismo escritor · `app`: `SELECT, INSERT`.

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `transactionId`, `lineNo` | uuid, smallint | FK compuesta `(transactionId, tenantId)`; `UNIQUE (transactionId, lineNo)`, `lineNo` ≥ 1 | ⚪ | Permanente |
| `accountId`, `currency` | uuid, text | FK compuesta `(accountId, currency, tenantId)`: **la moneda del movimiento es la de la cuenta** | ⚪ | — |
| `direction` | text | `debit` o `credit` | ⚪ | — |
| `amount` | bigint | `> 0`; un movimiento nunca es negativo (la reversa invierte el lado) | 🟡 | — |
| `occurredOn` | date | copia de la transacción, completada por un trigger `BEFORE INSERT`; permite el saldo por fecha sin `JOIN` | ⚪ | — |
| Balance | — | por transacción y **por moneda**, Σ débitos = Σ créditos y al menos dos movimientos, verificado por un **trigger de restricción diferido** al confirmar (§8.6) | — | — |

**Vista `LedgerBalance`** (`security_invoker = true`, hereda RLS): `(tenantId, accountId, currency, debitTotal, creditTotal, balance)` con `balance = debitTotal − creditTotal` en cuentas de saldo normal deudor y `creditTotal − debitTotal` en las acreedoras. **No existe `BalanceSnapshot` en la v1**: con un índice `(tenantId, accountId, occurredOn)`, sumar los movimientos de una cuenta es una lectura por rango (una inmobiliaria de 200 contratos produce ~10.000 movimientos por mes). Se agrega una foto diaria recalculable solo si el p95 de una consulta de saldo supera 100 ms en la prueba de carga (decisión abierta O-11 de `plan-gestion.md`). Los saldos **nunca se guardan a mano**.

**`CashAccount`** (I10) · escribe: `owner` y `admin` desde la pantalla de caja · `app`: `SELECT, INSERT, UPDATE` (trigger: solo `name` e `isActive`).

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `name` | text | 1 a 80, único por tenant entre las activas | ⚪ | Permanente |
| `kind`, `custody` | text | `cash`/`bank` y `third_party`/`own`. Cuenta en el plan: efectivo → `1.1` (cualquier custodia); banco de terceros → `1.2`; banco propio → `1.3`. **Banco propio con custodia `third_party`, o banco de terceros con `own`, no existe** (`CHECK`) | ⚪ | — |
| `currency` | text | `ARS`/`USD`; no cambia | ⚪ | — |
| `bankName`, `accountLast4` | text | opcionales; `accountLast4` son 4 dígitos. **Nunca se guarda el CBU completo de la inmobiliaria** | 🟡 | — |
| `ledgerAccountId` | — | se crea junto con la caja (`ensureAccount`); no hay columna: el vínculo es `LedgerAccount.cashAccountId` | — | — |

**`CashTransfer`** · escribe: servicio `cash` · `app`: `SELECT, INSERT, UPDATE` (trigger: solo `status` y los campos de reversa).

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `kind` | text | `deposit` (efectivo → banco, misma custodia), `between_accounts` (misma custodia y misma moneda) y `own_funds_withdrawal` (terceros → propio: **asiento E**) | ⚪ | Permanente |
| `fromCashAccountId`, `toCashAccountId` | uuid | distintas, de la misma moneda; en `own_funds_withdrawal`, origen `third_party` y destino `own` | ⚪ | — |
| `amount`, `feesRecognizedAmount` | bigint | `feesRecognizedAmount` ≤ `amount` y ≤ saldo de `2.7`; el resto (`amount − feesRecognizedAmount`) son fondos propios ya reconocidos (punitorios de la inmobiliaria). **Después del traspaso, el efectivo y banco de terceros deben seguir cubriendo los pasivos de terceros** (§8.9, INV-07; si no, 409 `INSUFFICIENT_THIRD_PARTY_FUNDS`) | 🟡 | — |
| `occurredOn`, `reference`, `transactionId`, `status` | — | `reference` ≤ 60 caracteres sin datos personales; `status` `posted`/`reversed` | ⚪ | — |

**`ManagementSettings`** · una fila por tenant, creada al primer uso (`INSERT … ON CONFLICT DO NOTHING`) · escribe: solo `owner` · `app`: `SELECT, INSERT, UPDATE`.

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `receiptPointOfSale` | smallint | 1 a 9999 (default 1); se imprime como `R 0001-00000123`. **Es una numeración interna, no un punto de venta fiscal** | ⚪ | Permanente |
| `agentsCanCollect` | bool | default `false`: **quién cobra** (D10/I16). Con `false`, solo `owner` y `admin` registran cobros | ⚪ | — |
| `unsettledOwnerAlertDays` | int | 1 a 365, default 40: días sin liquidar a un propietario con saldo a pagar | ⚪ | — |
| `contractEndAlertDays` | int | 1 a 365, default 90 | ⚪ | — |
| `adjustmentLeadDays` | int | 1 a 90, default 30: con cuántos días de anticipación se prepara la propuesta de ajuste | ⚪ | — |
| `alertDigestEnabled` | bool | default `true`: el resumen diario por email a `owner` y `admin` | ⚪ | — |
| `alertsLastRunOn`, `adjustmentsLastRunOn` | date | último día local en que corrieron los jobs diarios `management-alerts` y `adjustments-prepare` para este tenant (marca de idempotencia por día, como `MetricSummaryDay`); los escribe el job | ⚪ | — |

**`ManagementSequence`** · PK `(tenantId, name)` · `name` ∈ `receipt`, `settlement`, `contract` · `lastValue int`. Se incrementa con `INSERT … ON CONFLICT (tenantId, name) DO UPDATE SET "lastValue" = "lastValue" + 1 RETURNING` **dentro de la transacción** que usa el número: si esa transacción se revierte, el número no se consume (**numeración sin saltos**). `app`: `SELECT, INSERT, UPDATE`. Costo asumido: dos recibos simultáneos de un mismo tenant se serializan en esa fila.

#### 8.3.2 Personas (I2) y propietarios del inmueble (I3)

**`Person`** · escribe: `owner`, `admin` y `agent` (el agente no ve ni carga `cbu`) · `app`: `SELECT, INSERT, UPDATE`, **sin `DELETE`** (se archiva o se anonimiza).

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `kind` | text | `natural` o `legal` | ⚪ | — |
| `name` | text | 1 a 160 (persona o razón social); `nameNorm` generada con `catalog_norm` + GIN `pg_trgm` para la búsqueda, como `Contact` | 🔴 | Ver «Retención» abajo |
| `documentType`, `documentNumber` | text | `dni`, `cuit`, `cuil`, `passport`, `other`; el número se guarda **normalizado** (solo dígitos en DNI, CUIT y CUIL; mayúsculas sin espacios en el resto). CUIT y CUIL con dígito verificador (el validador de `Tenant.cuit`). Ambos o ninguno. Índice único parcial `(tenantId, documentType, documentNumber)`: un duplicado devuelve 409 `PERSON_DUPLICATE` con el id de la existente | 🔴 | — |
| `emailNorm`, `phoneE164` | text | mismas reglas que `Contact`; no son únicos (un matrimonio comparte teléfono) | 🔴 | — |
| `address` | text | domicilio, hasta 200 | 🔴 | — |
| `cbu`, `cbuAlias` | text | CBU de 22 dígitos con los dos dígitos verificadores (algoritmo del BCRA); alias de 6 a 20 caracteres. Para el pago de liquidaciones. Solo `owner` y `admin` lo leen; las listas lo devuelven enmascarado (`••••1234`); jamás en logs ni `AuditLog` | 🔴 (financiero) | — |
| `roles` | text[] | no vacío; subconjunto de `PERSON_ROLES` (`owner`, `lessee`, `guarantor`, `supplier`); `CHECK (roles <@ ARRAY[…] AND cardinality(roles) >= 1)`. El rol se agrega solo al usar a la persona (propietario de un inmueble, inquilino de un contrato…); quitarlo exige que no tenga relaciones vivas | ⚪ | — |
| `contactId` | uuid | opcional; FK compuesta a `Contact`. Solo informa de dónde vino (§8.8) | ⚪ | — |
| `archivedAt`, `anonymizedAt` | timestamptz | archivada = oculta de los selectores, conserva el historial | ⚪ | — |

**`PropertyOwner`** (I3) · escribe: `owner` y `admin` · `app`: `SELECT, INSERT, UPDATE, DELETE` (se reemplaza el conjunto completo en una transacción).

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `propertyId`, `personId` | uuid | FK compuestas; `UNIQUE (propertyId, personId)`; la persona debe tener el rol `owner` | ⚪ | Con el inmueble |
| `shareBp` | int | 1 a 10000. **La suma por inmueble es exactamente 10000** (trigger de restricción diferido: se valida al confirmar, así se puede reemplazar el conjunto). Un inmueble sin titulares cargados es válido, pero no se puede activar un contrato sobre él | ⚪ | — |

#### 8.3.3 Contratos (I4)

**`LeaseContract`** · escribe: `owner`, `admin` (el `agent` crea y edita borradores, no activa) · `app`: `SELECT, INSERT, UPDATE, DELETE` (el `DELETE` solo sobre borradores; ver nota).

> **Nota sobre `DELETE`.** Un contrato en borrador (sin cuotas, cobros ni asientos) es lo único de gestión que se puede borrar, junto con sus hijos. Por eso `LeaseContract`, `LeaseContractOwner`, `LeaseContractGuarantor` y `ContractLineTemplate` otorgan `DELETE` a `app`, **limitado por un trigger que lo permite solo si el contrato está en `draft`**. Un contrato activado no se borra: se finaliza o se rescinde.

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `number` | int | de `ManagementSequence('contract')`, asignado al crear; `UNIQUE (tenantId, number)` | ⚪ | Permanente |
| `propertyId`, `lesseeId` | uuid | FK compuestas; el inquilino tiene el rol `lessee` | ⚪ | — |
| `status` | text | `draft → active → ended` \| `terminated`; `active` solo desde `draft`; `ended` lo fija el job al pasar `endDate` (o el usuario al finalizar); `terminated` por rescisión (`terminatedOn` + `terminationReason`). No vuelve atrás | ⚪ | — |
| `regime` | text | `law27551`, `law27737`, `dnu70_2023`. Reglas de dominio en `packages/shared` (`LEASE_REGIME_RULES`, **a validar** por abogado): `law27551` ⇒ `indexType = icl` y `adjustEveryMonths = 12`; `law27737` ⇒ `icl` y 4 meses; `dnu70_2023` ⇒ libre (`icl`, `ipc` o `none`). No son `CHECK` de la base: si la norma cambia, se corrige el contrato de `shared` (expand) sin migrar datos | ⚪ | — |
| `startDate`, `endDate` | date | `endDate > startDate`; plazo máximo 120 meses. Se interpretan en `Tenant.timezone` | ⚪ | — |
| `currency` | text | `ARS` o `USD`; no cambia | ⚪ | — |
| `baseRentAmount` | bigint | `> 0`; el alquiler del primer período | 🟡 | — |
| `currentRentAmount`, `currentRentFrom` | bigint, date | alquiler vigente y desde qué `periodMonth`; **solo lo actualiza la aplicación de un ajuste, en la misma transacción** (INV-09: igual al `newAmount` del último ajuste `applied`, o a `baseRentAmount`) | 🟡 | — |
| `indexType` | text | `icl`, `ipc` o `none` (monto fijo, sin ajustes) | ⚪ | — |
| `adjustEveryMonths` | smallint | 1 a 12; nulo si y solo si `indexType = none` (`CHECK`) | ⚪ | — |
| `indexLagMonths`, `indexLagDays` | smallint | desfase de la ventana del índice (§8.3.4): `indexLagMonths` 0 a 3 (solo IPC, default 2) e `indexLagDays` 0 a 31 (solo ICL, default 0). **Valores por defecto a validar** | ⚪ | — |
| `dueDay` | smallint | 1 a 28 (vence ese día del mes del período) | ⚪ | — |
| `lateFeeDailyBp` | int | 0 a 100 (**tasa punitoria diaria** simple en bp: 10 = 0,10 % por día); 0 = sin punitorios | ⚪ | — |
| `lateFeeDestination` | text | `owner` o `agency` (D47.6): a quién se asignan los punitorios del contrato | ⚪ | — |
| `adminFeeBp` | int | 0 a 2500: **honorarios de administración**. Siempre se descuentan al propietario (D47; los honorarios por colocación del contrato nuevo, cuenta `4.3`, quedan fuera: decisión abierta O-6) | 🟡 | — |
| `adminFeeBase` | text | `rent` (solo lo imputado a líneas de alquiler, neto de descuentos) u `owner_collected` (todo lo imputado a líneas que se acreditan al propietario: alquiler, expensas, servicios y cargos; **nunca** punitorios) | ⚪ | — |
| `firstInstallmentPeriod` | date | día 1 del primer mes a generar (≥ mes de `startDate`); por defecto el mayor entre el mes de inicio y el mes actual al activar. **Los períodos anteriores no se generan** (un contrato con historia se carga con la importación, L20) | ⚪ | — |
| `adjustmentAnchor` | date | desde cuándo se cuenta la periodicidad del ajuste: `startDate` o, tras aplicar un ajuste, su `effectivePeriod`; en un contrato importado, el último ajuste conocido. Los períodos de ajuste son `mes(anchor) + k × adjustEveryMonths` | ⚪ | — |
| `depositAmount`, `depositStatus` | bigint, text | `depositAmount` ≥ 0 en la moneda del contrato (**no se actualiza**, D47.6); `depositStatus` `none` (0), `pending`, `held` (recibido), `returned` | 🟡 | — |
| `notifyLesseeOfAdjustments` | bool | default `true`: aviso por email al inquilino al aplicar un ajuste (si tiene email) | ⚪ | — |
| `terminatedOn`, `terminationReason` | date, text | `TERMINATION_REASONS`; solo en `terminated` | ⚪ | — |
| `previousContractId` | uuid | renovación: contrato anterior del mismo inmueble | ⚪ | — |
| `activatedAt`, `activatedBy` | timestamptz, uuid | al activar | ⚪ | — |
| Solapamiento | — | `EXCLUDE USING gist (tenantId WITH =, propertyId WITH =, daterange(startDate, COALESCE(terminatedOn, endDate), '[]') WITH &&) WHERE (status = 'active')` (requiere la extensión `btree_gist` en `db:bootstrap`). Un inmueble no tiene dos contratos activos a la vez: 409 `CONTRACT_OVERLAP` | — | — |

Retención: permanente mientras exista el tenant; ver §8.7.

**`LeaseContractOwner`** · propietarios **al firmar** (copia de `PropertyOwner` al activar, para que una venta posterior no cambie liquidaciones pasadas). `contractId`, `personId`, `shareBp`; `UNIQUE (contractId, personId)`; la suma es 10000 (mismo trigger diferido). Se puede editar solo en `draft`; **después de activado es inmutable** (trigger). Si cambia la titularidad durante el contrato, se rescinde y se firma uno nuevo (decisión abierta O-8). 🟡.

**`LeaseContractGuarantor`** · `contractId`, `personId` (rol `guarantor`), `UNIQUE (contractId, personId)`. Se puede agregar y quitar mientras el contrato no esté `ended` ni `terminated`. ⚪.

**`ContractLineTemplate`** · cargos programados del contrato (I5: expensas, servicios, cargos y descuentos).

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `kind` | text | `expenses`, `utilities`, `charge` o `discount` | ⚪ | Con el contrato |
| `description` | text | 1 a 80; **sin datos personales** (la interfaz lo advierte) | ⚪ | — |
| `amount` | bigint | `> 0` o **nulo = variable** (se carga cada mes: las expensas); un `discount` guarda el monto en positivo y la línea resultante es negativa | 🟡 | — |
| `fromPeriod`, `toPeriod` | date | días 1 de mes; `toPeriod` nulo = sin fin; igual a `fromPeriod` = un solo mes (cargo único) | ⚪ | — |
| `reimbursesExpenseId` | uuid | si nace de un gasto a cargo del inquilino (§8.3.7) | ⚪ | — |
| Regla | — | todas las líneas se **acreditan al propietario** (por su `shareBp`). Las líneas a favor de un proveedor o de la inmobiliaria no existen en la v1 (decisión abierta O-5). Un `discount` reduce la línea de alquiler del mismo período | — | — |

#### 8.3.4 Índices (I6) y ajustes

**`IndexValue`** · **global, sin `tenantId`** · lo escriben el job `system` `index-sync` y el superadmin (carga manual) · `app`: `SELECT, INSERT, UPDATE`, sin `DELETE`.

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `series` | text | `icl` o `ipc` (`INDEX_SERIES`) | ⚪ | Permanente |
| `valueDate` | date | ICL: el día de la publicación del BCRA (**valor diario**). IPC: el **día 1 del mes** al que corresponde el nivel (`CHECK` por serie, con `extract(day …) = 1` para `ipc`) | ⚪ | — |
| `valueE6` | bigint | el **nivel** del índice a 6 decimales, `> 0`. Se guarda el nivel y no la variación porque la razón de dos niveles **es** el encadenamiento (tres meses de 2 % dan 6,1208 %, no 6 %) | ⚪ | — |
| `source` | text | `provider` (job) o `manual` (superadmin). Un valor `manual` no lo pisa el job: lo corrige otro `manual` | ⚪ | — |
| `loadedBy` | uuid | superadmin (`User.id`); nulo si `provider` | ⚪ | — |
| Unicidad | — | `UNIQUE (series, valueDate)`. Toda alta o corrección escribe `AuditLog` con `tenantId` nulo (`series`, `valueDate`, valor anterior y nuevo) | — | — |

**`RentAdjustment`** · escribe: el job `adjustments-prepare` (crea `pending_index` y `proposed`) y `owner`/`admin` (aplican, omiten o revierten) · `app`: `SELECT, INSERT, UPDATE` (trigger: un ajuste `applied` solo admite cambiar `noticeSentAt` y pasar a `reverted`).

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `effectivePeriod` | date | mes (día 1) desde el que rige el nuevo alquiler; `UNIQUE (contractId, effectivePeriod)`. Los ajustes se aplican **en orden**: no se aplica uno si hay otro anterior sin resolver | ⚪ | Permanente |
| `status` | text | `pending_index` (falta un valor; **no se inventa**) → `proposed` (con vista previa) → `applied` \| `skipped` (con `skipReason`); `applied` → `reverted` solo si la cuota de ese período no se emitió (si se emitió, se anula antes, L22) | ⚪ | — |
| `source` | text | `index` (calculado) o `manual` (el usuario fija el nuevo monto: contratos escalonados o acuerdos; exige `owner`/`admin` y nota) | ⚪ | — |
| `previousAmount`, `newAmount` | bigint | `newAmount` nulo mientras `pending_index`; `newAmount = redondeo(previousAmount × endIndexE6 / startIndexE6)` | 🟡 | — |
| `startIndexDate`, `startIndexE6`, `endIndexDate`, `endIndexE6` | date, bigint | **copia** de los valores usados (el ajuste conserva su historia aunque el superadmin corrija el índice después). Ventana: **IPC**: `fin = mes(effectivePeriod) − indexLagMonths`, `inicio = fin − adjustEveryMonths`; **ICL**: `fin = effectivePeriod − indexLagDays`, `inicio` = fecha de inicio del período de ajuste anterior (o `startDate`). La ventana por defecto es **a validar** | ⚪ | — |
| `skipReason`, `note` | text | código de `ADJUSTMENT_SKIP_REASONS` y nota de hasta 140 caracteres sin datos personales | ⚪ | — |
| `noticeSentAt` | timestamptz | cuándo se encoló el aviso al inquilino | ⚪ | — |

#### 8.3.5 Cuotas (I5)

**`Installment`** · escribe: el job `installments-generate` (crea y emite) y `owner`/`admin`/`agent` (completan borradores) · `app`: `SELECT, INSERT, UPDATE` (trigger: una cuota emitida solo cambia `status`, `paidAmount`, `interestFromDate` y los campos de anulación). Sin `DELETE`.

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `periodMonth` | date | día 1 del mes. `UNIQUE (contractId, periodMonth) WHERE status <> 'void'` (una cuota anulada se puede volver a emitir) | ⚪ | Permanente |
| `dueDate` | date | `periodMonth` + (`dueDay` − 1) | ⚪ | — |
| `status` | text | `draft` (sin efecto en el libro) → `issued` (asiento A) → `partial` → `paid`; `void` (anulada con reversa). **«Vencida» no es un estado: se deduce** (`issued` o `partial` con `dueDate < hoy` en `Tenant.timezone`) | ⚪ | — |
| `reviewReason` | text | por qué quedó en borrador: `partial_period` (primer o último mes incompleto: **sin prorrateo automático**, el operador carga el monto), `variable_amount` (hay una línea variable sin monto). Si falta resolver un ajuste de alquiler, la cuota **no se genera** (§8.3.4) | ⚪ | — |
| `totalAmount` | bigint | Σ de las líneas (descuentos incluidos), `≥ 0`; en `draft` es provisional | 🟡 | — |
| `paidAmount` | bigint | capital imputado (sin punitorios), `0 ≤ paidAmount ≤ totalAmount`; **denormalizado**: solo lo actualiza el cobro y su reversa en la misma transacción (INV-10) | 🟡 | — |
| `interestFromDate` | date | desde qué día corren los punitorios del saldo vigente; arranca en `dueDate` y avanza a la fecha de cada cobro (§8.3.6) | ⚪ | — |
| `lateFeeUnpaid` | bigint | punitorios ya devengados por días anteriores y todavía impagos (un cobro menor que los punitorios deja un resto). **Es un dato de control fuera del libro**: el libro reconoce un punitorio solo cuando se cobra (asiento G en el cobro). `≥ 0` | 🟡 | — |
| `issuedAt`, `issueTransactionId`, `voidedAt`, `voidTransactionId` | — | trazabilidad con el libro | ⚪ | — |

**`InstallmentLine`** · `installmentId`, `position` (≥ 1, `UNIQUE (installmentId, position)`), `kind` (`rent`, `expenses`, `utilities`, `charge`, `discount`), `description` (hasta 80), `amount` (bigint con signo: `discount` ≤ −1, el resto ≥ 1; `CHECK` por `kind`), `templateId` y `reimbursesExpenseId` (opcionales). En `draft` se editan; **al emitir la cuota quedan inmutables** (trigger). `app`: `SELECT, INSERT, UPDATE, DELETE` limitado por trigger a cuotas `draft`. 🟡.

#### 8.3.6 Cobranzas (I7), recibos y cuenta corriente (I8)

**`LeasePayment`** · escribe: `owner`, `admin` (y `agent` si `agentsCanCollect`) · `app`: `SELECT, INSERT, UPDATE` (trigger: solo `status` y los campos de reversa).

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `contractId`, `cashAccountId` | uuid | FK compuestas; la caja es de la **moneda del contrato**; el cobro de una cuota en otra moneda no existe en la v1 (422 `CURRENCY_MISMATCH`, decisión abierta O-4) | ⚪ | Permanente |
| `amount` | bigint | `> 0` y ≤ lo adeudado más los punitorios a la fecha (si no, 422 `PAYMENT_EXCEEDS_DEBT`: sin pagos adelantados en la v1, O-3) | 🟡 | — |
| `principalAmount`, `lateFeeAmount` | bigint | `principalAmount + lateFeeAmount = amount` (`CHECK`); `lateFeeAmount` es la parte imputada a punitorios | 🟡 | — |
| `receivedOn` | date | no futuro; hacia atrás, como `occurredOn` del libro | ⚪ | — |
| `method` | text | `cash`, `bank_transfer`, `check` u `other`; `cash` exige una caja `kind = cash` | ⚪ | — |
| `reference` | text | número de transferencia o de cheque, hasta 60, sin datos personales | ⚪ | — |
| `idempotencyKey` | text | **obligatoria** (`Idempotency-Key` del request), 8 a 100 caracteres; `UNIQUE (tenantId, idempotencyKey)`. Misma clave y mismo cuerpo → se devuelve el cobro ya registrado (200); misma clave y otro cuerpo → 409 `IDEMPOTENCY_CONFLICT` | ⚪ | — |
| `requestHash` | text | SHA-256 del cuerpo canónico, para detectar el conflicto | ⚪ | — |
| `status` | text | `posted` o `reversed` | ⚪ | — |
| `transactionId`, `reversalTransactionId` | uuid | enlaces con el libro | ⚪ | — |
| `reversedAt`, `reversalReasonCode`, `reversalNote` | — | la nota (hasta 140) vive **aquí**, no en `AuditLog` ni en el libro | 🟡 | — |

**`PaymentAllocation`** · **append-only** · `paymentId`, `installmentId`, `installmentLineId` (nulo en un punitorio), `kind` (`line` o `late_fee`), `amount` (> 0). Σ de las imputaciones = `LeasePayment.amount` (INV-11). Orden de imputación (**supuesto D47.6**): cuotas **más viejas primero**; dentro de una cuota, **primero el punitorio y después las líneas en el orden de `position`** (alquiler antes que expensas; supuesto propio, decisión abierta O-9). `app`: `SELECT, INSERT`.

**`PaymentOwnerShare`** · lo que le corresponde a cada propietario de un cobro, y la unidad que luego entra a una liquidación. `paymentId`, `ownerPersonId`, `kind` (`collection` o `reversal`), `grossAmount` (principal acreditado al propietario por su `shareBp`), `lateFeeAmount` (punitorios asignados al propietario, `0` si van a la inmobiliaria), `feeAmount` (honorarios retenidos), `settlementId` (nulo hasta que una liquidación lo incluye), `voidedAt`. **Neto** = `grossAmount + lateFeeAmount − feeAmount`. Reparto entre propietarios con `splitByShares`, **acumulado por prefijos** (propietarios ordenados por `personId`; el propietario *i* recibe `⌊x · C_i / 10000⌋ − ⌊x · C_(i−1) / 10000⌋`, con `C_i` la suma de porcentajes hasta él: el último absorbe el resto, y como las cuotas y los cobros usan **la misma función por línea**, no quedan centavos sueltos en `2.2`); honorarios por propietario, **acumulados** (§ casos de oro): `fee = redondeo(brutoAcumuladoDelContratoYPropietario × bp / 10000) − honorariosYaRetenidos`, así los pagos parciales suman el mismo honorario que un pago total. `app`: `SELECT, INSERT, UPDATE` (trigger: solo `settlementId` y `voidedAt`).

**`Receipt`** · escribe: el servicio de cobros, en la misma transacción que el cobro · `app`: `SELECT, INSERT, UPDATE` (trigger: solo `voidedAt` y `documentId`).

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `pointOfSale`, `number` | smallint, int | de `ManagementSequence('receipt')`; `UNIQUE (tenantId, pointOfSale, number)`; **sin saltos**; un recibo anulado conserva su número y no se reutiliza | ⚪ | Permanente |
| `paymentId` | uuid | `UNIQUE`: un recibo por cobro | ⚪ | — |
| `issuedOn`, `voidedAt` | date, timestamptz | `voidedAt` al revertir el cobro; el PDF anulado se genera con la marca «ANULADO» | ⚪ | — |
| `documentId` | uuid | el PDF guardado la primera vez que se pide (`Document.kind = receipt`) | ⚪ | — |
| Leyenda | — | el PDF dice «Comprobante interno no válido como factura» | — | — |

**Cuenta corriente (I8).** No es una tabla: es la **lectura del libro** filtrada. Del inquilino/contrato: movimientos de `1.4⟨contrato⟩` (saldo = lo que debe). Del propietario: `2.1⟨propietario⟩` (saldo = lo que se le debe) y `2.2`. Los movimientos se unen por `sourceType`/`sourceId` para mostrar «Cuota 08/2026», «Cobro R 0001-00000123», «Liquidación 17».

#### 8.3.7 Gastos (I11) y liquidaciones (I9)

**`Expense`** · escribe: `owner`, `admin` · `app`: `SELECT, INSERT, UPDATE` (trigger: solo estado, pago y anulación).

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `chargedTo` | text | `owner`, `lessee` o `agency`. `owner`: se descuenta de la cuenta `2.1` de cada propietario por su porcentaje; `lessee`: **igual**, y además crea el **cargo de reintegro** en la próxima cuota (`ContractLineTemplate` de un mes con `reimbursesExpenseId`) para que, al pagarlo el inquilino, el propietario recupere lo adelantado; `agency`: gasto propio, a `5.2` | ⚪ | Permanente |
| `propertyId`, `contractId` | uuid | `owner` y `lessee` exigen inmueble; `lessee` exige contrato. Los titulares salen del contrato (`LeaseContractOwner`) si hay contrato, y de `PropertyOwner` si no | ⚪ | — |
| `supplierId` | uuid | persona con rol `supplier`; obligatorio en `owner` y `lessee`, opcional en `agency` | ⚪ | — |
| `category` | text | `maintenance`, `repair`, `taxes`, `utilities`, `insurance`, `other` | ⚪ | — |
| `description`, `amount`, `currency`, `incurredOn` | — | `description` 1 a 120 sin datos personales; monto `> 0`; moneda del contrato o del inmueble administrado | 🟡 | — |
| `status` | text | `registered` (asiento de reconocimiento) → `paid` (asiento de pago); `void` (con reversa; si estaba pagado se revierte primero el pago) | ⚪ | — |
| `paidOn`, `paidCashAccountId` | date, uuid | el pago sale de una caja de **custodia `third_party` si `chargedTo` es `owner` o `lessee`** y de una caja `own` si es `agency` (422 `EXPENSE_CUSTODY_MISMATCH`: nunca se paga un gasto de la inmobiliaria con plata de terceros) | ⚪ | — |
| `registerTransactionId`, `payTransactionId` | uuid | libro | ⚪ | — |

**`ExpenseOwnerShare`** · `expenseId`, `ownerPersonId`, `amount` (reparto con `splitByShares`), `settlementId` (nulo hasta que una liquidación lo incluye), `voidedAt`. Existe solo para `owner` y `lessee`. `app`: `SELECT, INSERT, UPDATE` (trigger: solo `settlementId` y `voidedAt`).

**`OwnerSettlement`** · escribe: `owner`, `admin` crean y emiten; `owner` revierte · `app`: `SELECT, INSERT, UPDATE` (trigger: un borrador cambia libremente; una `issued` solo pasa a `paid` o `void`; una `paid` solo vuelve a `issued` por la reversa del pago; una `void` es inmutable). Sin `DELETE`.

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `ownerPersonId`, `currency` | uuid, text | **una liquidación por propietario y moneda**. Un solo `draft` por propietario y moneda (índice único parcial) | ⚪ | Permanente |
| `number` | int | de `ManagementSequence('settlement')`, asignado **al emitir**; `UNIQUE (tenantId, number)` | ⚪ | — |
| `carriedIntoSettlementId` | uuid | si el resultado fue negativo o cero, en qué liquidación posterior se arrastró (como línea `carryover`) | ⚪ | — |
| `emailedAt` | timestamptz | cuándo el worker envió el email al propietario (nulo si no tiene email o falló) | ⚪ | — |
| `status` | text | `draft → issued → paid`; `void` desde `draft` o `issued` (libera lo incluido). `paid` con `netAmount ≤ 0` es «cerrada sin transferencia» (§ L18) | ⚪ | — |
| `cutoffDate` | date | se incluye lo cobrado y lo gastado hasta ese día (en `Tenant.timezone`) | ⚪ | — |
| `grossAmount`, `lateFeeAmount`, `feeAmount`, `expenseAmount`, `carryoverAmount`, `netAmount` | bigint | totales de las líneas; `netAmount = gross + lateFee − fee − expense + carryover`; **puede ser negativo** (el propietario le debe a la inmobiliaria; se arrastra a la próxima) | 🟡 | — |
| `issuedOn`, `issuedBy`, `paidOn`, `paidBy`, `paidCashAccountId`, `paymentReference`, `payTransactionId`, `documentId`, `voidedAt` | — | `paymentReference` hasta 60; la caja es de custodia `third_party`, misma moneda | ⚪ | — |

**`SettlementPayAttempt`** (O-67, migración 068) · **append-only para cualquier rol** · una clave por fila: `settlementId`, `attempt` (1 a 99; el mismo número de `payAttempt` y de la clave del asiento D, O-57; **no es único**: un intento puede tener más de una clave), `idempotencyKey` (la cabecera `Idempotency-Key` del pago, 8 a 100 caracteres visibles; `UNIQUE (tenantId, idempotencyKey)`), `requestHash` (SHA-256 de la liquidación y del cuerpo canónico del pago; `^[0-9a-f]{64}$`), `createdBy`, `createdAt`; índice `(tenantId, settlementId, attempt)`. Vive en una tabla aparte porque `OwnerSettlement` solo guarda el intento vigente y la reversa del pago la devuelve a `issued`: una columna ahí olvidaría la clave de un intento revertido, justo la que un reintento tardío vuelve a traer. Reglas: la misma clave del intento vigente con el mismo cuerpo → 200 con el mismo resultado; la misma clave con otro cuerpo (o sobre otra liquidación) → 409 `IDEMPOTENCY_CONFLICT`; la clave de un intento revertido → 409 `ALREADY_REVERSED`, sin asiento ni escrituras; una clave nueva con la liquidación `issued` abre el intento siguiente; una clave nueva con el **mismo cuerpo** sobre el pago vigente → 200 y la clave queda anotada contra ese intento (si luego se revierte el pago, esa clave también da 409 `ALREADY_REVERSED`). Solo IDs y un hash: sin datos personales. ⚪.

**`SettlementLine`** · **append-only desde que se emite** · `settlementId`, `position`, `kind` (`collection`, `late_fee`, `fee`, `expense`, `carryover`, `reversal`), `referenceType` y `referenceId` (`payment_owner_share`, `expense_owner_share` u `owner_settlement` para el arrastre), `contractId` y `propertyId` (para agrupar el PDF), `periodMonth`, `amount` (con signo). Es una **foto**: en `draft` se regenera completa; al emitir, trigger de inmutabilidad. **Sin nombres ni textos**: el PDF los resuelve al renderizar. 🟡.

#### 8.3.8 Documentos (I13), alertas (I12), importación (I15) y conteos

**`Document`** · escribe: `owner`, `admin` (y `agent` en documentos de contrato, no de identidad) · `app`: `SELECT, INSERT, UPDATE` (trigger: solo `status`, `deletedAt` y los datos de verificación), sin `DELETE`.

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `kind` | text | `contract`, `identity` (DNI, CUIT…), `receipt`, `settlement`, `invoice` u `other` | ⚪ | Mientras viva el objeto al que pertenece |
| `ownerType`, `ownerId` | text, uuid | `lease_contract`, `person`, `property`, `expense`, `owner_settlement` o `receipt`. **Polimórfico**: no hay FK; el servicio verifica, bajo RLS, que el objeto es del tenant antes de insertar (404 si no) | ⚪ | — |
| `fileName` | text | hasta 120, **saneado** (sin `/`, `\`, `..`, ni caracteres de control); puede contener datos personales, por eso nunca va a logs | 🔴 | — |
| `mimeType`, `sizeBytes` | text, bigint | solo `application/pdf`, `image/jpeg`, `image/png`; hasta 10 MB (10.485.760). El tipo se verifica **por los primeros bytes** (`%PDF-`, `FF D8 FF`, `89 50 4E 47`), no por la extensión ni por lo que declara el cliente | ⚪ | — |
| `storageKey` | text | **siempre** `tenants/<tenantId>/documents/<id>`: `CHECK (storageKey = 'tenants/' || "tenantId" || '/documents/' || "id")`, así una clave de otro tenant no entra por ningún camino | ⚪ | — |
| `sha256` | text | del contenido, para detectar duplicados y alteraciones | ⚪ | — |
| `status` | text | `pending` (subida en curso) → `available` → `deleted`. Un `pending` de más de 1 hora lo limpia el job | ⚪ | — |
| `uploadedBy`, `deletedAt` | uuid, timestamptz | el objeto de R2 de un documento `deleted` se borra a los 7 días | ⚪ | — |

El **bucket de R2 no tiene acceso público**; la descarga es solo por **URL firmada de 5 minutos** emitida por la API después de verificar tenant y permiso (D47.3, §arquitectura).

**`Alert`** · escribe: el job `management-alerts` y `owner`/`admin` (descartar) · `app`: `SELECT, INSERT, UPDATE`.

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `type` | text | `overdue` (mora), `adjustment_pending_index`, `adjustment_proposed`, `contract_ending`, `owner_unsettled`, `installment_draft`, `coverage_deficit` | ⚪ | 12 meses desde que se resuelve |
| `severity` | text | `info`, `warning` o `critical` | ⚪ | — |
| `contractId`, `personId`, `installmentId` | uuid | referencias opcionales (FK compuestas) | ⚪ | — |
| `dedupeKey` | text | `UNIQUE (tenantId, dedupeKey)`, p. ej. `overdue:<installmentId>`; el job hace `UPSERT`, así corre cualquier cantidad de veces sin duplicar | ⚪ | — |
| `status` | text | `open` → `resolved` (la condición dejó de cumplirse, lo marca el job) o `dismissed` (lo descarta un usuario; reaparece solo si la severidad sube) | ⚪ | — |
| `data` | jsonb | **solo números y fechas** (días de atraso, monto): lo valida un schema Zod estricto; nunca nombres | ⚪ | — |

**`ImportJob`** · escribe: `owner`, `admin`; confirma el worker · `app`: `SELECT, INSERT, UPDATE`. Columnas agregadas por la migración 069 (O-73): `failureCode` (O-72), `createdBy`, `confirmedBy`, `confirmedAt` y `finishedAt`.

| Entidad.campo | Tipo | Validación / regla | Sensib. | Retención |
|---|---|---|---|---|
| `status` | text | `validated` → `confirmed` → `running` → `completed` \| `failed`; `cancelled`; `expired` | ⚪ | 12 meses |
| `fileFormat`, `sizeBytes`, `fileSha256` | — | `csv` o `xlsx`; hasta 5 MB y 5.000 filas; `UNIQUE (tenantId, fileSha256) WHERE status IN ('confirmed','running','completed')`: **el mismo archivo no se importa dos veces** (409 `IMPORT_DUPLICATE_FILE`). **El archivo no se guarda**: se procesa en memoria y solo quedan las filas | ⚪ | — |
| `rowsTotal`, `rowsError`, `skipInvalidRows` | — | contadores y opción de confirmación | ⚪ | — |
| `summary` | jsonb | solo conteos por hoja | ⚪ | — |
| `expiresAt` | timestamptz | creación + 7 días si no se confirma | ⚪ | — |

**`ImportRow`** · `jobId`, `sheet` (`people`, `properties`, `contracts`, `opening_lessee`, `opening_owner`, `opening_deposit`, `opening_cash`), `rowNo`, `status` (`valid`, `error`, `skipped`, `applied`), `data` (jsonb **con datos personales**), `errors` (jsonb: `[{field, code}]`, **sin los valores**), `createdEntityType`/`createdEntityId` al aplicarse. **`data` se vacía a los 7 días de terminar o expirar el trabajo** y la fila se borra a los 30 (job de barrido); `app`: `SELECT, INSERT, UPDATE, DELETE` (el borrado solo por el barrido, bajo RLS). 🔴.

**`ManagementStats`** · una fila por tenant: `peopleCount`, `managedPropertiesCount`, `activeContractsCount`, `documentsCount`, `ledgerTransactionsCount`, `lastLedgerActivityAt`, `refreshedAt`. La calcula a diario el job `management-stats` en el contexto de cada tenant. Es **lo único** de gestión que el superadmin lee (D47.5): solo conteos. `app`: `SELECT, INSERT, UPDATE`. ⚪.

### 8.4 Enums nuevos para `packages/shared`

Cada enum se define **una sola vez** en `packages/shared/src/enums/` (o `management/`), se guarda como `TEXT` + `CHECK` generado desde el mismo arreglo (como en la migración 018) y lleva su `*Schema` de Zod. Se agregan por *expand*: ninguna clave existente cambia. La clave de feature `management` **ya existe** en `FEATURE_KEYS` (M8-01, Pro y Full).

| Enum (`UPPER_CASE`) | Valores | Lo usa |
|---|---|---|
| `LEDGER_ACCOUNT_CODES` | `1.1`, `1.2`, `1.3`, `1.4`, `1.5`, `2.1`, `2.2`, `2.3`, `2.4`, `2.5`, `2.6`, `2.7`, `3.1`, `4.1`, `4.2`, `4.3`, `4.4`, `5.1`, `5.2` (con un mapa `code → {name, type, scope}`). **Se crean cuentas solo de los códigos que la v1 usa**: `1.1`–`1.4`, `2.1`–`2.4`, `2.7`, `3.1`, `4.1`, `4.4`, `5.2`. Los demás (`1.5`, `2.5`, `2.6`, `4.2`, `4.3`, `5.1`) están reservados para etapas futuras | `LedgerAccount` |
| `LEDGER_ACCOUNT_TYPES` | `asset`, `liability`, `income`, `expense`, `equity` | `LedgerAccount` |
| `LEDGER_DIRECTIONS` | `debit`, `credit` | `LedgerEntry` |
| `LEDGER_TRANSACTION_KINDS` | `installment_issue`, `lease_payment`, `expense_register`, `expense_payment`, `settlement_payment`, `cash_transfer`, `deposit_received`, `deposit_returned`, `opening_balance`, `reversal` | `LedgerTransaction` |
| `LEDGER_SOURCE_TYPES` | `installment`, `lease_payment`, `expense`, `owner_settlement`, `cash_transfer`, `lease_contract`, `import_job` | `LedgerTransaction` |
| `REVERSAL_REASON_CODES` | `wrong_amount`, `wrong_account`, `wrong_contract`, `duplicate`, `entered_in_error`, `other` | reversas |
| `MANAGEMENT_CURRENCIES` | `ARS`, `USD` (el mismo conjunto que `PRICE_CURRENCIES`) | todo |
| `PERSON_KINDS` | `natural`, `legal` | `Person` |
| `PERSON_ROLES` | `owner`, `lessee`, `guarantor`, `supplier` | `Person.roles` |
| `PERSON_DOCUMENT_TYPES` | `dni`, `cuit`, `cuil`, `passport`, `other` | `Person` |
| `CASH_ACCOUNT_KINDS` | `cash`, `bank` | `CashAccount` |
| `CASH_CUSTODIES` | `third_party`, `own` | `CashAccount` |
| `CASH_TRANSFER_KINDS` | `deposit`, `between_accounts`, `own_funds_withdrawal` | `CashTransfer` |
| `LEASE_STATUSES` | `draft`, `active`, `ended`, `terminated` | `LeaseContract` |
| `LEASE_REGIMES` | `law27551`, `law27737`, `dnu70_2023` | `LeaseContract` |
| `LEASE_INDEX_TYPES` | `icl`, `ipc`, `none` | `LeaseContract` |
| `INDEX_SERIES` | `icl`, `ipc` | `IndexValue` |
| `INDEX_VALUE_SOURCES` | `provider`, `manual` | `IndexValue` |
| `LATE_FEE_DESTINATIONS` | `owner`, `agency` | `LeaseContract` |
| `FEE_BASES` | `rent`, `owner_collected` | `LeaseContract` |
| `DEPOSIT_STATUSES` | `none`, `pending`, `held`, `returned` | `LeaseContract` |
| `TERMINATION_REASONS` | `mutual_agreement`, `lessee_request`, `lessor_request`, `breach`, `other` | `LeaseContract` |
| `INSTALLMENT_STATUSES` | `draft`, `issued`, `partial`, `paid`, `void` | `Installment` |
| `INSTALLMENT_LINE_KINDS` | `rent`, `expenses`, `utilities`, `charge`, `discount` | `InstallmentLine` |
| `INSTALLMENT_REVIEW_REASONS` | `partial_period`, `variable_amount` | `Installment` |
| `ADJUSTMENT_STATUSES` | `pending_index`, `proposed`, `applied`, `skipped`, `reverted` | `RentAdjustment` |
| `ADJUSTMENT_SOURCES` | `index`, `manual` | `RentAdjustment` |
| `ADJUSTMENT_SKIP_REASONS` | `agreed_no_adjustment`, `contract_ending`, `other` | `RentAdjustment` |
| `PAYMENT_METHODS` | `cash`, `bank_transfer`, `check`, `other` | `LeasePayment` |
| `LEASE_PAYMENT_STATUSES` | `posted`, `reversed` | `LeasePayment` |
| `PAYMENT_ALLOCATION_KINDS` | `line`, `late_fee` | `PaymentAllocation` |
| `OWNER_SHARE_KINDS` | `collection`, `reversal` | `PaymentOwnerShare` |
| `SETTLEMENT_STATUSES` | `draft`, `issued`, `paid`, `void` | `OwnerSettlement` |
| `SETTLEMENT_LINE_KINDS` | `collection`, `late_fee`, `fee`, `expense`, `carryover`, `reversal` | `SettlementLine` |
| `EXPENSE_CHARGED_TO` | `owner`, `lessee`, `agency` | `Expense` |
| `EXPENSE_CATEGORIES` | `maintenance`, `repair`, `taxes`, `utilities`, `insurance`, `other` | `Expense` |
| `EXPENSE_STATUSES` | `registered`, `paid`, `void` | `Expense` |
| `DOCUMENT_KINDS` | `contract`, `identity`, `receipt`, `settlement`, `invoice`, `other` | `Document` |
| `DOCUMENT_OWNER_TYPES` | `lease_contract`, `person`, `property`, `expense`, `owner_settlement`, `receipt` | `Document` |
| `DOCUMENT_STATUSES` | `pending`, `available`, `deleted` | `Document` |
| `DOCUMENT_MIME_TYPES` | `application/pdf`, `image/jpeg`, `image/png` | `Document` |
| `ALERT_TYPES` | `overdue`, `adjustment_pending_index`, `adjustment_proposed`, `contract_ending`, `owner_unsettled`, `installment_draft`, `coverage_deficit` | `Alert` |
| `ALERT_SEVERITIES` | `info`, `warning`, `critical` | `Alert` |
| `ALERT_STATUSES` | `open`, `dismissed`, `resolved` | `Alert` |
| `IMPORT_SHEETS` | `people`, `properties`, `contracts`, `opening_lessee`, `opening_owner`, `opening_deposit`, `opening_cash` | `ImportRow` |
| `IMPORT_FORMATS` | `csv`, `xlsx` | `ImportJob` |
| `IMPORT_STATUSES` | `validated`, `confirmed`, `running`, `completed`, `failed`, `cancelled`, `expired` | `ImportJob` |
| `IMPORT_ROW_STATUSES` | `valid`, `error`, `skipped`, `applied` | `ImportRow` |
| `MANAGEMENT_EMAIL_TEMPLATES` | `settlement_issued`, `rent_adjustment_notice`, `alerts_digest` | outbox `email` |
| `OUTBOX_JOB_TYPES` (ampliado) | se suma `management_import` (la confirmación de una importación corre en el worker). Hay que actualizar la prueba de `enums.test.ts` que fija la lista | outbox |

Constantes y funciones puras de `packages/shared` (sin framework): `LEASE_REGIME_RULES`, `roundHalfUp`, `splitByShares` (acumulado por prefijos), `computeLateFee`, `computeAdjustment`, `allocatePayment`, `computeFee` y los límites (`MAX_DOCUMENT_BYTES`, `MAX_IMPORT_ROWS`, `MAX_AMOUNT`). La API y las pruebas de los casos de oro usan **las mismas funciones**.

### 8.5 Aislamiento, privilegios y acceso fuera de un tenant

Resumen del `MODEL_REGISTRY` de gestión. Todas son `scope: "tenant-column"` salvo `IndexValue`. **Ninguna** otorga `superadminRead` ni `nullInsert` ni política a `system`, con las dos excepciones indicadas.

| Tabla | `appPrivileges` | Superadmin | `system` | Notas |
|---|---|---|---|---|
| `LedgerAccount` | SELECT, INSERT, UPDATE | — | — | trigger: solo `isActive` |
| `LedgerTransaction` | SELECT, INSERT | — | — | append-only (§8.6) |
| `LedgerEntry` | SELECT, INSERT | — | — | append-only (§8.6) |
| `CashAccount` | SELECT, INSERT, UPDATE | — | — | trigger: `name`, `isActive` |
| `CashTransfer` | SELECT, INSERT, UPDATE | — | — | trigger: solo reversa |
| `ManagementSettings` | SELECT, INSERT, UPDATE | — | — | |
| `ManagementSequence` | SELECT, INSERT, UPDATE | — | — | sin DELETE |
| `Person` | SELECT, INSERT, UPDATE | — | — | **PII**; sin DELETE |
| `PropertyOwner` | SELECT, INSERT, UPDATE, DELETE | — | — | suma 10000 (trigger diferido) |
| `LeaseContract` | SELECT, INSERT, UPDATE, DELETE | — | — | DELETE solo en `draft` |
| `LeaseContractOwner`, `LeaseContractGuarantor`, `ContractLineTemplate` | SELECT, INSERT, UPDATE, DELETE | — | — | DELETE solo con el contrato en `draft` (propietarios: inmutables al activar) |
| `RentAdjustment` | SELECT, INSERT, UPDATE | — | — | `applied` casi inmutable |
| `Installment` | SELECT, INSERT, UPDATE | — | — | sin DELETE |
| `InstallmentLine` | SELECT, INSERT, UPDATE, DELETE | — | — | solo con la cuota en `draft` |
| `LeasePayment` | SELECT, INSERT, UPDATE | — | — | trigger: solo reversa |
| `PaymentAllocation` | SELECT, INSERT | — | — | append-only |
| `PaymentOwnerShare`, `ExpenseOwnerShare` | SELECT, INSERT, UPDATE | — | — | trigger: `settlementId`, `voidedAt` |
| `Receipt` | SELECT, INSERT, UPDATE | — | — | trigger: `voidedAt`, `documentId` |
| `Expense` | SELECT, INSERT, UPDATE | — | — | |
| `OwnerSettlement` | SELECT, INSERT, UPDATE | — | — | máquina de estados por trigger |
| `SettlementLine` | SELECT, INSERT, DELETE | — | — | DELETE solo en borrador (regeneración) |
| `SettlementPayAttempt` | SELECT, INSERT | — | — | append-only para cualquier rol (trigger); `UPDATE`, `DELETE` y `TRUNCATE` lanzan |
| `Document` | SELECT, INSERT, UPDATE | — | — | **sin DELETE**; trigger de columnas |
| `Alert` | SELECT, INSERT, UPDATE | — | — | |
| `ImportJob` | SELECT, INSERT, UPDATE | — | — | |
| `ImportRow` | SELECT, INSERT, UPDATE, DELETE | — | — | **PII**; DELETE solo del barrido |
| `ManagementStats` | SELECT, INSERT, UPDATE | **SELECT** (política `superadmin_read`) | — | **única** lectura del superadmin: conteos (D47.5) |
| `IndexValue` | SELECT, INSERT, UPDATE | **INSERT, UPDATE** | **INSERT, UPDATE** | global, sin `tenantId`; lectura para todos los roles; ver abajo |

**`IndexValue` (global).** No es una tabla de tenant: no tiene `tenantId` ni datos de nadie, son valores públicos del BCRA y el INDEC. Lleva RLS con `FORCE` y un nuevo tipo `globalRls: "index"`: `SELECT` para todos los roles (también un contexto de tenant, que necesita leer el índice para calcular el ajuste de su contrato); `INSERT` y `UPDATE` solo con `app.role` `superadmin` (carga manual) o `system` (job `index-sync`). Sin `DELETE`. No introduce funciones `SECURITY DEFINER` (CLAUDE.md).

**El superadmin no lee gestión.** Ni por endpoint ni con una consulta directa bajo `app.role = 'superadmin'`: las tablas de arriba, salvo `ManagementStats` e `IndexValue`, devuelven 0 filas (**SEC-19**). El backoffice muestra, por inmobiliaria, solo los conteos de `ManagementStats` y si la feature está activa.

**Jobs.** Los jobs de gestión (`installments-generate`, `adjustments-prepare`, `management-alerts`, `management-stats`, barridos) listan los tenants con `app.role = 'system'` y trabajan **una transacción por tenant** con su `app.tenant_id` (D20, SEC-12). Antes de operar en un tenant verifican, dentro de su transacción, que la feature `management` esté activa y el tenant no esté `suspended`, `canceled` ni `purged`.

### 8.6 Tablas append-only y cómo se refuerza (I1)

`LedgerTransaction`, `LedgerEntry` y `PaymentAllocation` son **append-only**; `SettlementLine` lo es desde que la liquidación se emite; `AuditLog` ya lo es. Refuerzo en **cuatro capas** más la protección de los triggers (si una falla, la siguiente frena):

1. **Privilegios.** El rol `app` tiene solo `SELECT` e `INSERT` sobre esas tablas (sin `UPDATE`, `DELETE` ni `TRUNCATE`). Un `UPDATE` o `DELETE` con `app` falla con `42501` (**SEC-22**).
2. **RLS.** No hay política de `UPDATE` ni de `DELETE` (como en `AuditLog` y `ListingStatusHistory`): aun con el privilegio, no hay filas visibles para modificar.
3. **Triggers.** `BEFORE UPDATE OR DELETE` por fila y `BEFORE TRUNCATE` por sentencia que lanzan una excepción para **cualquier** rol, incluido `migrator`. Un cambio estructural legítimo (migración) debe deshabilitar el trigger de forma explícita y dejarlo en la propia migración.
4. **Integridad del asiento.** Dos triggers sobre `LedgerEntry`:
   - **`BEFORE INSERT` de «sellado»**: la transacción de la que cuelga el movimiento debe haberse creado en la **misma** transacción de base de datos (`LedgerTransaction.txid = txid_current()`). Nadie puede agregar movimientos a un asiento ya confirmado, ni siquiera balanceados. El mismo trigger completa `occurredOn`.
   - **`CONSTRAINT TRIGGER … DEFERRABLE INITIALLY DEFERRED`** (se evalúa al `COMMIT`): para cada transacción y cada moneda, Σ débitos = Σ créditos, hay al menos un débito y un crédito, y no hay una sola línea. Una transacción desbalanceada **no se puede confirmar** (**SEC-23**).
   - **`CONSTRAINT TRIGGER … DEFERRABLE INITIALLY DEFERRED` de reversa** (INV-03, **SEC-37**): una transacción `reversal` no se revierte a sí misma, tiene el mismo `sourceType` y `sourceId` que su original, `occurredOn` no anterior al de la original y, como multiconjunto, los mismos movimientos (cuenta, moneda, monto) con el lado invertido. Una reversa parcial, con otra cuenta o con otro monto **no se puede confirmar**.
5. **Los triggers no se esquivan.** Todos los triggers de estas tablas (y los de `LedgerAccount`, `CashAccount` y `ManagementSequence`) están en `ENABLE ALWAYS`: siguen disparando con `session_replication_role = replica`, y apagarlos exige ser dueño de la tabla (el rol `app` no lo es: `42501`). `ManagementSequence` solo avanza de a uno (`INSERT` con `lastValue = 1`; `UPDATE` con `OLD + 1`).

La **corrección** de un error nunca modifica: inserta una transacción `reversal` (mismos movimientos con el lado invertido, `reversesTransactionId` apuntando a la original) y después la transacción correcta (L22). Un `UNIQUE` parcial impide revertir dos veces la misma transacción.

El resto de las tablas son mutables **de forma acotada**: un trigger por tabla (tabla de §8.5) permite cambiar solo ciertas columnas o ciertas transiciones, siguiendo el patrón de `tenant_protect_columns` y de D26. El servicio es la primera barrera; el trigger, la última.

### 8.7 Retención y datos personales

| Dato | Retención | Observaciones |
|---|---|---|
| Libro (`LedgerTransaction`, `LedgerEntry`, `LedgerAccount`) | **Permanente** mientras exista el tenant | Sin datos personales (solo IDs, códigos y montos). La retención contable legal (hasta 10 años, CCyC art. 328) es responsabilidad de la inmobiliaria y **está por validar con el contador**; la exportación del libro en CSV (I14) es su copia |
| `Person` | Mientras tenga relaciones vivas (contratos, saldos) y después, mientras la ley exija conservar el vínculo contable (**a validar**). Luego se **anonimiza** (`anonymizedAt`: nombre «Persona anonimizada», documento, CBU, email, teléfono y domicilio en nulo) | **No** se anonimiza a los 24 meses sin actividad como `Contact` (D6, RN-08): una persona con contrato tiene otra base legal (la relación contractual) y la inmobiliaria debe poder rendir cuentas. El pedido de un titular (Ley 25.326) se atiende anonimizando solo si no hay obligación legal de conservar |
| `Document` | Mientras viva el objeto al que pertenece; el borrado lógico elimina el objeto de R2 a los 7 días | |
| `ImportRow.data` | Se vacía a los 7 días de terminar o expirar el trabajo; la fila se borra a los 30 | PII transitoria |
| `Alert` | 12 meses desde que se resuelve | Sin PII |
| `IndexValue` | Permanente | Datos públicos |
| Contratos, cuotas, cobros, recibos, liquidaciones, gastos | Permanente mientras exista el tenant | |
| **Baja del tenant (D11, 180 días)** | A los 180 días: `Person` se anonimiza, los objetos de R2 se borran, `ImportRow` se borra. El libro y los montos se conservan sin personas | **Extiende D11, que hoy solo habla del MVP-A: decisión abierta O-10.** Antes de la baja, la inmobiliaria puede pedir la exportación (D24/D25), que debe incluir el libro y las liquidaciones |
| Logs, `ErrorLog`, `AuditLog`, outbox | Ya definidos (§4.5) | **Nunca** con personas, CBU, documentos ni textos; el outbox solo guarda IDs |

### 8.8 `Person` y `Contact`: estrategia de convivencia (expand/contract)

**Decisión de diseño (la menos riesgosa):** **`Person` es una tabla nueva, independiente de `Contact`, con `contactId` opcional.** `Contact`, `Lead`, `LeadActivity`, `Consent` y `Visit` **no cambian** en la v1.

Por qué no se migra `Contact` a `Person` (la idea original de D6 y de `gestion-informe-plan.md` §3):

- `Contact` es una tabla de **solo `SELECT` e `INSERT`** (migración 018), con índices únicos por email y teléfono, y se **anonimiza a los 24 meses sin actividad** (RN-08). Una persona con un contrato de locación no puede perder su nombre por inactividad comercial.
- Cambiar `Contact` obliga a tocar el formulario público del sitio, el CRM, la anonimización y las pruebas de leads, **durante un canary en el que conviven dos versiones del sitio con una sola API** (CLAUDE.md, expand/contract).
- Los requisitos de dato son distintos: `Person` necesita documento, CBU y domicilio, que un lead nunca debe tener.

**Cómo conviven (expand):**

1. `Person.contactId` (opcional) guarda de qué contacto nació. Es informativo: no se sincroniza.
2. La acción «**Convertir en persona**» (`POST /management/people/from-contact/:contactId`) **copia** nombre, email y teléfono a una `Person` nueva (con los roles que el usuario elija) y completa el resto a mano. Si ya existe una `Person` con ese documento, devuelve 409 `PERSON_DUPLICATE`.
3. Si el contacto se anonimiza después, la `Person` conserva su copia: es otro registro con otra finalidad.
4. Las personas también se crean directamente (`POST /management/people`) y por importación (L20), sin pasar por un lead.

**Contract (fuera de la v1):** si más adelante se quiere un único registro, se agrega `Contact.personId` (nulo) y un proceso de fusión asistido, siempre por expand/contract y con decisión nueva. Mientras tanto no hay `Contact → Person` automático ni migración de datos.

### 8.9 Invariantes, índices y migraciones

**Invariantes** (las verifican pruebas basadas en propiedades sobre secuencias aleatorias de operaciones, y la suite de aislamiento donde corresponde):

| ID | Invariante |
|---|---|
| INV-01 | Por transacción y por moneda, Σ débitos = Σ créditos; cada movimiento tiene la moneda de su cuenta |
| INV-02 | `LedgerTransaction`, `LedgerEntry` y `PaymentAllocation` nunca se modifican ni se borran |
| INV-03 | Una transacción tiene a lo sumo una reversa, y su reversa equivale al **saldo neto cero** de esa transacción |
| INV-04 | El saldo de una cuenta (`LedgerBalance`) es la suma de sus movimientos; ninguna columna guarda un saldo que lo contradiga |
| INV-05 | Σ `PaymentOwnerShare` de un cobro (bruto + punitorios del propietario − honorarios) + honorarios + punitorios de la inmobiliaria = monto del cobro |
| INV-06 | Con todas las cuotas emitidas, `1.4` = `2.2` (sin cobros no hay nada que dividir entre propietarios) |
| INV-07 | **Cobertura de terceros:** saldo de las cajas de custodia `third_party` ≥ Σ de los saldos positivos de `2.1`, `2.3`, `2.4` y `2.7`. Ninguna operación (traspaso, pago de gasto, pago de liquidación) la deja negativa; una reversa (O-49) o el reconocimiento de un gasto (O-66) sí pueden dejarla negativa y levantan la alerta `coverage_deficit` |
| INV-08 | La suma de `shareBp` por inmueble y por contrato es 10000 |
| INV-09 | `LeaseContract.currentRentAmount` = `newAmount` del último ajuste `applied` (o `baseRentAmount`) |
| INV-10 | `Installment.paidAmount` = Σ de `PaymentAllocation.amount` de tipo `line` de cobros `posted` de esa cuota; su estado deriva de eso y de `totalAmount` |
| INV-11 | Σ `PaymentAllocation.amount` de un cobro = `LeasePayment.amount` |
| INV-12 | Un `PaymentOwnerShare` o `ExpenseOwnerShare` está en **a lo sumo una** liquidación no anulada |
| INV-13 | Los honorarios acumulados de un propietario sobre un contrato = `redondeo(base cobrada acumulada × bp / 10000)`, sin importar si se cobró en uno o en varios pagos |
| INV-14 | Ni `Alert.data`, ni `AuditLog`, ni el outbox, ni los logs contienen un dato personal del conjunto de prueba (**SEC-08** y **SEC-30**) |

**Índices principales.**

| Tabla | Índice | Para qué |
|---|---|---|
| `LedgerEntry` | `(tenantId, accountId, occurredOn)` y `(tenantId, transactionId)` | Saldos y cuenta corriente por rango; el balance diferido |
| `LedgerTransaction` | `(tenantId, occurredOn DESC, createdAt DESC)`, `(tenantId, sourceType, sourceId)`, único `(tenantId, idempotencyKey)`, único parcial `(reversesTransactionId)` | Libro diario, origen de un asiento, idempotencia, una reversa |
| `LedgerAccount` | único `NULLS NOT DISTINCT (tenantId, code, currency, personId, contractId, cashAccountId)` | `ensureAccount` idempotente |
| `Person` | únicos parciales `(tenantId, documentType, documentNumber)`; GIN `pg_trgm` en `nameNorm`; GIN en `roles` | Deduplicación y búsqueda |
| `LeaseContract` | `(tenantId, status, endDate)`, `(tenantId, propertyId)`, `(tenantId, lesseeId)`, `EXCLUDE` de solapamiento, único `(tenantId, number)` | Listados, alertas de fin de contrato, solapamiento |
| `Installment` | `(tenantId, status, dueDate)`, único parcial `(contractId, periodMonth) WHERE status <> 'void'` | Morosidad y generación idempotente |
| `LeasePayment` | `(tenantId, contractId, receivedOn DESC)`, único `(tenantId, idempotencyKey)` | Cuenta corriente e idempotencia |
| `PaymentOwnerShare`, `ExpenseOwnerShare` | `(tenantId, ownerPersonId) WHERE settlementId IS NULL AND voidedAt IS NULL` | «Lo pendiente de liquidar» de un propietario |
| `OwnerSettlement` | `(tenantId, ownerPersonId, status)`, único parcial del único `draft` por propietario y moneda | Liquidaciones |
| `Alert` | único `(tenantId, dedupeKey)`, `(tenantId, status, severity)` | Bandeja de alertas |
| `Document` | `(tenantId, ownerType, ownerId)` | Documentos de un contrato o persona |
| `IndexValue` | único `(series, valueDate)` | Ventana del ajuste |

**Migraciones previstas** (una por hito, números a partir de la `063`; la última existente es la `062`):

| Migración | Hito | Contenido |
|---|---|---|
| `063-management-ledger` | GM1 | `btree_gist` (en `db:bootstrap`), `LedgerAccount`, `LedgerTransaction`, `LedgerEntry`, vista `LedgerBalance`, triggers de §8.6, `CashAccount`, `ManagementSequence`, `ManagementSettings` |
| `064-management-people-contracts` | GM2 | `Person`, `PropertyOwner`, `LeaseContract` y sus hijos, `Document` |
| `065-management-installments-indexes` | GM3 | `IndexValue` (con su política `index`), `RentAdjustment`, `Installment`, `InstallmentLine`, `Alert` (parte de alertas de cuotas) |
| `066-management-payments` | GM4 | `LeasePayment`, `PaymentAllocation`, `PaymentOwnerShare`, `Receipt` |
| `067-management-settlements-cash` | GM5 | `Expense`, `ExpenseOwnerShare`, `OwnerSettlement`, `SettlementLine`, `CashTransfer` |
| `068-settlement-pay-attempt` | GM5-13 | `SettlementPayAttempt` (O-67); reemplaza `owner_settlement_guard` (`CREATE OR REPLACE` explícito): un PDF `deleted` se reemplaza (O-68) y el documento nuevo debe ser de esa liquidación (`ownerType = owner_settlement`, `ownerId`) |
| `069-management-import-stats` | GM6 | `ImportJob`, `ImportRow`, `ManagementStats` (con su política de lectura del superadmin) |

Cada migración incluye `down`, las políticas RLS, los privilegios mínimos explícitos, los triggers de su tabla y la entrada en `MODEL_REGISTRY`; se prueba en los tres tipos de suite (integración, contrato, aislamiento).
