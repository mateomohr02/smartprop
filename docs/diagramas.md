# SmartProp — Diagramas de lógica (v0.1)

> Día 4 de la guía: flujos, estados y secuencias. Formato **Mermaid** (se renderiza en GitHub/VS Code y se exporta a PNG para el `.docx`).
> Cada diagrama indica las decisiones de [`decisiones.md`](decisiones.md) que representa. Si un diagrama y una decisión se contradicen, manda la decisión y el diagrama se corrige.

## Índice

| # | Diagrama | Tipo | Decisiones | Imagen |
|---|---|---|---|---|
| L01 | [Recorrido de una request por la API](#l01--recorrido-de-una-request-por-la-api) | Flujo | D2, D10, D11, backend-standards | [`L01-recorrido-request-api.png`](img/v0.1/L01-recorrido-request-api.png) |
| L02 | [Estados de una publicación](#l02--estados-de-una-publicación) | Estados | D1.3, D12 | [`L02-estados-publicacion.png`](img/v0.1/L02-estados-publicacion.png) |
| L03 | [Envío de una consulta desde el sitio](#l03--envío-de-una-consulta-desde-el-sitio) | Secuencia | D6, D3 | [`L03-envio-consulta-lead.png`](img/v0.1/L03-envio-consulta-lead.png) |
| L04 | [Estados de un lead](#l04--estados-de-un-lead) | Estados | D6 | [`L04-estados-lead.png`](img/v0.1/L04-estados-lead.png) |
| L05 | [Captura e ingesta de métricas](#l05--captura-e-ingesta-de-métricas) | Secuencia | D3 | [`L05-captura-ingesta-metricas.png`](img/v0.1/L05-captura-ingesta-metricas.png) |
| L06 | [Resumen nocturno y retención de métricas](#l06--resumen-nocturno-y-retención-de-métricas) | Flujo | D3, D13 | [`L06-resumen-nocturno-retencion.png`](img/v0.1/L06-resumen-nocturno-retencion.png) |
| L07 | [Edición y publicación de la configuración del sitio](#l07--edición-y-publicación-de-la-configuración-del-sitio) | Secuencia | D1, D1.5 | [`L07-publicacion-configuracion-sitio.png`](img/v0.1/L07-publicacion-configuracion-sitio.png) |
| L08 | [Revalidación del sitio al editar una publicación](#l08--revalidación-del-sitio-al-editar-una-publicación) | Secuencia | D1, D1.2, D8 | [`L08-revalidacion-sitio.png`](img/v0.1/L08-revalidacion-sitio.png) |
| L09 | [Onboarding de una inmobiliaria](#l09--onboarding-de-una-inmobiliaria) | Flujo | D1.5 | [`L09-onboarding-inmobiliaria.png`](img/v0.1/L09-onboarding-inmobiliaria.png) |
| L10 | [Liberación de la plantilla](#l10--liberación-de-la-plantilla) | Flujo | D4 | [`L10-liberacion-plantilla.png`](img/v0.1/L10-liberacion-plantilla.png) |
| L11 | [Estados de la suscripción](#l11--estados-de-la-suscripción) | Estados | D11 | [`L11-estados-suscripcion.png`](img/v0.1/L11-estados-suscripcion.png) |
| L12 | [Login y redirección por rol](#l12--login-y-redirección-por-rol) | Flujo | D2, D10 | [`L12-login-redireccion-rol.png`](img/v0.1/L12-login-redireccion-rol.png) |
| L13 | [Alta de una ubicación nueva](#l13--alta-de-una-ubicación-nueva) | Flujo | D9 | [`L13-alta-ubicacion.png`](img/v0.1/L13-alta-ubicacion.png) |

### Decisión de diseño transversal: *outbox* para efectos secundarios (propuesta IA, nueva)

Varias operaciones disparan efectos que pueden fallar sin que deba fallar la operación principal: enviar emails, revalidar un sitio, notificar al superadmin. Patrón: en la **misma transacción** de base de datos que guarda el dato principal se inserta una fila en `OutboxJob (type, payload, status, attempts, nextRunAt)`. Un worker la procesa con **reintentos con espera creciente** (1 min, 5 min, 30 min…) y la marca `done` o `failed` (alerta en el backoffice). Garantiza que **ningún lead se pierde** aunque el proveedor de email esté caído, y que **no se envían duplicados** (cada job tiene una clave idempotente).

---

## L01 — Recorrido de una request por la API

Orden único de middlewares (skill de backend, sección 9). Respuestas siempre con el formato del response handler; errores vía `AppError` + `errorController`.

```mermaid
---
title: L01 · Recorrido de una request por la API
---
flowchart TD
    A[Request entrante] --> B{Tipo de ruta}

    B -->|Pública del sitio| P1[validateTenant<br/>tenantId agregado por el servidor del sitio]
    P1 --> P2{Tenant activo?<br/>status distinto de suspended o canceled}
    P2 -->|No| E503[503 Sitio no disponible]
    P2 -->|Sí| V

    B -->|Panel / admin| A1[authenticate<br/>cookie httpOnly con JWT]
    A1 --> A2{Token válido?}
    A2 -->|No / vencido| R1{Refresh token válido?}
    R1 -->|No| E401[401 No autenticado]
    R1 -->|Sí| A1b[Renueva access token] --> A3
    A2 -->|Sí| A3[restrictTo rol]
    A3 --> A4{Rol permitido?}
    A4 -->|No| E403[403 No autorizado]
    A4 -->|Sí| A5[validateSubscription]
    A5 --> A6{Suscripción}
    A6 -->|blocked: día 7 o más| E402[403 SUBSCRIPTION_BLOCKED<br/>solo pantalla de pago]
    A6 -->|active / past_due| A7[requireFeature clave del plan]
    A7 --> A8{Plan incluye la feature?}
    A8 -->|No| E403b[403 Feature no incluida]
    A8 -->|Sí| V

    V[validateBody con schema Zod de packages/shared] --> V2{Datos válidos?}
    V2 -->|No| E422[422 Error de validación<br/>con detalle por campo]
    V2 -->|Sí| S[Controller → Service<br/>tenantId SIEMPRE desde la sesión]
    S --> S2{Resultado}
    S2 -->|OK| OK[200 / 201 sendResponse]
    S2 -->|No existe o es de otro tenant| E404[404 No encontrado]
    S2 -->|Conflicto: slug o email duplicado| E409[409 Recurso existente]
    S2 -->|Error inesperado| E500[500 + log, sin detalles internos]
```

**Reglas clave.** Un recurso de otro tenant responde **404, no 403** (no se revela que existe). El superadmin no pasa por `validateSubscription`. 2FA se exige en el login de superadmin (L12).

---

## L02 — Estados de una publicación

```mermaid
---
title: L02 · Estados de una publicación
---
stateDiagram-v2
    [*] --> draft: Alta en el panel
    draft --> published: Publicar<br/>(valida campos obligatorios)
    published --> paused: Desactivar
    paused --> published: Reactivar
    published --> closed_sold: Marcar vendida
    published --> closed_rented: Marcar alquilada
    paused --> closed_sold: Marcar vendida
    paused --> closed_rented: Marcar alquilada
    draft --> [*]: Eliminar borrador
    closed_sold --> [*]
    closed_rented --> [*]

    note right of draft
        No visible. Sin URL pública.
    end note
    note right of published
        Visible, en listado, mapa y sitemap. HTTP 200.
    end note
    note right of paused
        Fuera del sitio y del sitemap. HTTP 404.
        Reversible. El inmueble sigue en el panel.
    end note
    note left of closed_sold
        Baja definitiva. HTTP 410.
        Fuera de listado y sitemap.
        El inmueble (Property) se conserva.
    end note
```

**Reglas.** Cada transición se registra (fecha, usuario) → permite calcular **días en el mercado** (D3) y el historial de precios. Solo dueño/admin pueden eliminar o archivar (D10). Una publicación cerrada no se reabre: si el inmueble vuelve al mercado, se crea una **nueva** publicación (nueva URL), evitando reutilizar una URL que Google ya registró como 410.

---

## L03 — Envío de una consulta desde el sitio

```mermaid
---
title: L03 · Envío de una consulta desde el sitio
---
sequenceDiagram
    autonumber
    actor V as Visitante
    participant S as Sitio del tenant<br/>(apps/site)
    participant A as API
    participant DB as PostgreSQL
    participant W as Worker outbox
    participant M as Proveedor de email

    V->>S: Completa formulario + acepta consentimiento
    S->>S: Validación con schema Zod compartido
    S->>A: POST /public/leads firmado con SITE_API_KEY (HMAC + timestamp)<br/>tenantId desde TENANT_ID, atribución, listingId, token Turnstile
    A->>A: Firma válida para ese tenant? Honeypot vacío? Rate limit por IP? Turnstile válido?
    alt Sospecha de bot
        A-->>S: 200 OK simulado (no se guarda, se cuenta el rechazo)
    else Válido
        A->>A: Zod + normalizar email y teléfono (E.164)
        A->>DB: BEGIN
        A->>DB: Buscar Contact por email o teléfono
        alt Contacto existente
            A->>DB: Reusar Contact - ¿Lead abierto para esa publicación?
        else Nuevo
            A->>DB: Crear Contact
        end
        A->>DB: Crear o actualizar Lead (status new) + LeadActivity "consulta recibida"<br/>+ asignar al agente de la publicación
        A->>DB: Guardar consentimiento (versión de texto + fecha)
        A->>DB: Insertar OutboxJob x2 (aviso a la inmobiliaria, confirmación al visitante)
        A->>DB: COMMIT
        A-->>S: 201 Created
        S-->>V: "Recibimos tu consulta"
        S->>A: Evento lead_submit (L05)
        W->>DB: Toma jobs pendientes
        W->>M: Envía emails
        alt Falla el proveedor
            W->>DB: attempts+1, reprogramar con espera creciente
        else OK
            W->>DB: status done
        end
    end
```

**Fallos.** Si la API está caída, el sitio muestra un error con los botones de WhatsApp y teléfono como alternativa (nunca se pierde la intención de contacto). Si falla el `COMMIT`, no se envía ningún email (el outbox está en la misma transacción). Objetivo del MVP: aviso a la inmobiliaria **< 1 minuto**.

---

## L04 — Estados de un lead

```mermaid
---
title: L04 · Estados de un lead
---
stateDiagram-v2
    [*] --> new: Formulario o carga manual
    new --> contacted: Primer contacto<br/>(define tiempo de primera respuesta)
    new --> lost: Descartar
    contacted --> visit_scheduled: Agenda visita
    contacted --> negotiating: Negocia sin visita
    contacted --> lost
    visit_scheduled --> visited: Visita realizada
    visit_scheduled --> contacted: Visita cancelada
    visit_scheduled --> lost
    visited --> negotiating
    visited --> visit_scheduled: Nueva visita
    visited --> lost
    negotiating --> won: Operación cerrada
    negotiating --> lost
    lost --> contacted: Reabrir
    won --> [*]
    lost --> anonymized: 24 meses sin actividad
    anonymized --> [*]

    note right of lost
        Requiere motivo: precio, ubicación,
        financiación, no respondió,
        operó en otro lado, otro.
    end note
```

**Reglas.** Todo cambio de estado crea una `LeadActivity` (fecha, usuario). `seenAt` se registra la primera vez que un usuario abre el lead (no es un estado). Todos los usuarios del tenant ven y pueden mover cualquier lead (D6).

---

## L05 — Captura e ingesta de métricas

```mermaid
---
title: L05 · Captura e ingesta de métricas
---
sequenceDiagram
    autonumber
    actor V as Visitante
    participant B as Navegador
    participant S as Sitio (/api/e)
    participant A as API (/events)
    participant DB as PostgreSQL

    V->>B: Navega (página visible ≥ 1 s, bloque visible, click en WhatsApp…)
    B->>S: sendBeacon {type, pageType, entityId o listingIds, entry, sección, señales de la entrada, idioma}
    Note over B: Sin cookies ni storage. Las señales de la entrada (UTM, referrer) viven en memoria de la carga. Si el script no corre, no hay evento.
    S->>S: Agrega tenantId (TENANT_ID), user-agent, IP y geolocalización (headers de Vercel)
    alt Preview, draft mode o entorno no productivo
        S-->>B: 204 (descartado)
    else Producción
        S->>A: POST /events (firmado con secreto del sitio)
        A->>A: Zod · isbot(user-agent) · lista de referrers spam
        A->>A: visitorId = hash(IP + UA + tenantId + sal diaria) — la IP se descarta
        A->>A: Frecuencia del visitante > N/min?
        A->>A: Clasificar canal / plataforma / campaña (de cualquier evento con señales)
        A->>DB: Mismo visitante + tipo + entidad en los últimos 10 s?
        alt Bot, spam, exceso o duplicado
            A->>DB: MetricRejection (motivo, día) +1
        else search_impression (apariciones)
            A->>DB: Tope por lote y por visitante/minuto; suma a ListingImpressionDay solo ids publicados del tenant + fila liviana de frecuencia
        else Válido
            A->>DB: INSERT Metric (crudo, append-only; page_view con entry)
        end
        A-->>S: 204
    end
```

**Entradas y apariciones (D33, D34).** Una *visita* es una entrada al sitio (`entry`): el primer `page_view` de una carga de documento con referrer ajeno o vacío que no es recarga ni atrás/adelante; los demás `page_view` son páginas vistas. Una aparición es una publicación mostrada en una página de resultados: el sitio manda los ids en un solo `search_impression`, la API los valida contra el tenant de la firma (los ajenos se descartan en silencio) y los suma al contador diario.

**Fallos.** Los eventos son "mejor esfuerzo": si la API no responde, se pierden sin afectar al visitante (no hay reintentos en el navegador). El sitio nunca espera la respuesta.

---

## L06 — Resumen nocturno y retención de métricas

```mermaid
---
title: L06 · Resumen nocturno y retención de métricas
---
flowchart TD
    C[Cron 03:00 hora local de cada tenant] --> R1[Agregar eventos del día anterior<br/>cortado en la zona horaria del tenant<br/>por las dimensiones de D3]
    R1 --> R2[UPSERT MetricSummary<br/>idempotente: recalcular el mismo día da el mismo resultado]
    R2 --> R3[Agregar búsquedas en rangos → SearchSummary<br/>+ contador de 0 resultados]
    R3 --> R4[Recalcular contadores de Listing<br/>visualizations, heat]
    R4 --> R5[Actualizar dataset market.* D13<br/>solo celdas con ≥3 inmobiliarias y ≥10 publicaciones]
    R5 --> R6{Todo OK?}
    R6 -->|Sí| D[Borrar Metric crudo de más de 30 días]
    R6 -->|No| F[No borrar nada · alerta en backoffice<br/>reintento en la próxima corrida]
```

**Regla.** El borrado del crudo solo ocurre si el resumen de esos días existe: si el cron falla varios días, los datos crudos esperan (por eso la retención de 30 días deja margen para recalcular).

**Tiempo real (D3 ampliada).** El resumen nocturno no es lo que ve el panel el día en curso: cada lectura del panel agrega en vivo, desde el crudo, los días que todavía no tienen resumen (hasta 7; si hay más, la respuesta avisa con `hasPendingDays`) y suma el resumen de los demás. El número en vivo de un día es igual al que da su resumen después (MET-06).

---

## L07 — Edición y publicación de la configuración del sitio

```mermaid
---
title: L07 · Edición y publicación de la configuración del sitio
---
sequenceDiagram
    autonumber
    actor SA as Superadmin
    participant P as Backoffice (/admin)
    participant A as API
    participant DB as PostgreSQL
    participant S as Sitio del tenant

    SA->>P: Edita colores, textos, secciones…
    P->>A: PATCH /admin/tenants/:id/site/draft
    A->>A: Zod: TenantSiteSchema (packages/shared)<br/>+ secciones permitidas por el plan
    A->>DB: Guardar draftConfig
    SA->>P: Vista previa
    P->>S: iframe con draft mode (token firmado de un solo uso)
    S->>A: GET config (draft)
    S-->>P: Render del borrador
    SA->>P: Publicar
    P->>A: POST /admin/tenants/:id/site/publish
    A->>DB: BEGIN · publishedConfig = draftConfig · guardar versión N · auditoría · OutboxJob(revalidar) · COMMIT
    A-->>P: 200 (versión N)
    Note over A,S: El worker llama a S /api/revalidate con REVALIDATE_SECRET<br/>(reintentos si el sitio no responde)
    S->>S: revalidateTag(tenant:id:site)
```

**Rollback.** Publicar una versión anterior = copiar la versión N-1 al borrador y publicar (nueva versión N+1, el historial no se reescribe).

---

## L08 — Revalidación del sitio al editar una publicación

```mermaid
---
title: L08 · Revalidación del sitio al editar una publicación
---
sequenceDiagram
    autonumber
    actor U as Usuario del panel
    participant A as API
    participant DB as PostgreSQL
    participant W as Worker outbox
    participant S as Sitio del tenant

    U->>A: PUT /listings/:id (precio, estado, fotos…)
    A->>DB: BEGIN · actualizar · Modification (antes/después) · OutboxJob(revalidar tags) · COMMIT
    A-->>U: 200
    W->>S: POST /api/revalidate {tags: listing:id, tenant:id:listings, tenant:id:sitemap, tenant:id:locations}
    alt Sitio responde
        S->>S: revalidateTag(...) → próxima visita regenera la página
    else Falla
        W->>W: Reintento con espera creciente, tras N fallos, alerta en backoffice
    end
```

---

## L09 — Onboarding de una inmobiliaria

```mermaid
---
title: L09 · Onboarding de una inmobiliaria
---
flowchart TD
    A[Llamada o formulario comercial] --> B{Contrata en la llamada?}
    B -->|Sí| B1[Setup con descuento D14]
    B -->|No| B2[Setup sin descuento]
    B1 --> C[Acepta TyC con checkbox<br/>5 cláusulas de D11]
    B2 --> C
    C --> D[Pago del setup + alta de suscripción Mercado Pago]
    D --> E{Pago aprobado?}
    E -->|No| E1[Reintento / otro medio] --> D
    E -->|Sí| F[Cliente completa formulario de onboarding]
    F --> G{Datos completos y textos propios?}
    G -->|No| G1[Pedido de faltantes] --> F
    G -->|Sí| H[Script onboard slug]
    H --> H1[Tenant provisioning + TenantSite validado]
    H1 --> H2[Assets a Cloudinary]
    H2 --> H3[Invitación al dueño]
    H3 --> H4[Proyecto Vercel + env vars]
    H4 --> H5[Vista previa protegida con contraseña y noindex<br/>sin producción hasta tener el dominio propio]
    H5 --> I{Algún paso falló?}
    I -->|Sí| I1[El script es re-ejecutable:<br/>retoma desde el último paso OK] --> H
    I -->|No| J[Revisión del cliente]
    J --> K{Aprueba?}
    K -->|No| K1[Ajustes de configuración<br/>sin redeploy] --> J
    K -->|Sí| L[Dominio + DNS + SSL + redirect canónico]
    L --> M[Search Console: TXT + sitemap]
    M --> N[Smoke test automático]
    N --> O{Pasa?}
    O -->|No| O1[Corregir y repetir] --> N
    O -->|Sí| P[Tenant active]
```

**Regla.** El script `onboard` es **idempotente y re-ejecutable**: guarda el progreso por paso y no duplica recursos (proyecto de Vercel, usuarios) si se corre de nuevo.

---

## L10 — Liberación de la plantilla

```mermaid
---
title: L10 · Liberación de la plantilla
---
flowchart TD
    A[Merge a main] --> B[CI: lint, typecheck, tests]
    B --> C{Pasa?}
    C -->|No| X[Se corrige antes de desplegar]
    C -->|Sí| D{Qué cambió? turbo-ignore}
    D -->|apps/api| D1[Railway despliega la API<br/>cambios expand/contract]
    D -->|apps/smartprop| D2[Vercel despliega panel y sitio comercial]
    D -->|apps/site o packages/shared| D3[Vercel despliega los sitios PILOTO]
    D3 --> E[Smoke test + revisión manual en pilotos]
    E --> F{OK?}
    F -->|No| G[Rollback de pilotos y fix] --> A
    F -->|Sí| H[git push origin main:release]
    H --> I[Vercel despliega los N sitios restantes]
    I --> J{Smoke test por sitio}
    J -->|Falla alguno| K[Instant rollback por script]
    J -->|OK| L[Liberación completa]
```

---

## L11 — Estados de la suscripción

```mermaid
---
title: L11 · Estados de la suscripción
---
stateDiagram-v2
    [*] --> provisioning: Contrato + pago del setup
    provisioning --> active: Onboarding completo
    active --> past_due: Falla el cobro (día 0)
    past_due --> active: Pago registrado
    past_due --> blocked: Día 7 sin pago
    blocked --> active: Pago registrado
    blocked --> site_suspended: Día 15 sin pago
    site_suspended --> active: Pago (se reactiva el sitio)
    site_suspended --> canceled: Día 30 sin pago
    canceled --> active: Recontrata antes del día 180<br/>(recupera datos y métricas, con hueco)
    canceled --> purged: Día 180
    purged --> [*]

    note right of blocked
        Panel: solo pantalla de pago.
        Sitio online, métricas y avisos de leads siguen.
    end note
    note right of site_suspended
        Sitio: "temporalmente no disponible", 503 + Retry-After.
        Sin métricas.
    end note
    note right of canceled
        Proyecto de Vercel eliminado. Datos en soft delete.
        Exportación a pedido.
    end note
    note right of purged
        Datos personales anonimizados de forma irreversible.
        Se conservan agregados (D13).
    end note
```

**Reactivación desde `canceled`:** se corre `onboard` sobre el tenant existente (recrea proyecto y dominio).

---

## L12 — Login y redirección por rol

```mermaid
---
title: L12 · Login y redirección por rol
---
flowchart TD
    A[Login en el sitio de SmartProp] --> B{Rate limit / bloqueo temporal?<br/>ventana deslizante}
    B -->|Bloqueado| B1[429 Demasiados intentos<br/>Retry-After exacto]
    B -->|OK| C{Email y contraseña válidos<br/>y usuario activo?}
    C -->|No| C1[401 genérico: no revela si el email existe<br/>ni si la cuenta está desactivada]
    C -->|Sí| D{Rol}
    D -->|superadmin| E[2FA obligatorio]
    E --> E0{2FA bloqueado?}
    E0 -->|Sí| E2[429 · bloqueo 1 h; luego 24 h<br/>sin reinicio del contador<br/>+ email al superadmin]
    E0 -->|No| E1{Código válido?}
    E1 -->|No| E3[401 + desafío de reintento]
    E1 -->|Sí| F[Cookie httpOnly · redirect /admin]
    D -->|owner / admin / agent| H{Estado del tenant}
    H -->|blocked / site_suspended / canceled| H1[Pantalla de pago / reactivación<br/>dentro de /panel]
    H -->|active / past_due| I[Cookie httpOnly · redirect /panel]
```

---

## L13 — Alta de una ubicación nueva

```mermaid
---
title: L13 · Alta de una ubicación nueva
---
flowchart TD
    A[Usuario escribe ubicación en el formulario] --> B[Búsqueda unaccent + pg_trgm<br/>sobre ubicaciones globales]
    B --> C{Encontró la buscada?}
    C -->|Sí| D[Selecciona la existente]
    C -->|No| E[Crear nueva dentro de su localidad padre]
    E --> F[Estado pending_review<br/>usable de inmediato por el tenant]
    F --> G[OutboxJob: aviso al superadmin<br/>con la carga y los parecidos]
    G --> H{Superadmin revisa}
    H -->|Correcta| I[Aprobar]
    H -->|Con errores| J[Corregir nombre]
    H -->|Duplicada| K[Fusionar con existente<br/>reasignar referencias + alias]
```

---

## Supuestos y pendientes de estos diagramas

- El proveedor de email y el mecanismo del worker (cron en Railway, cola en Postgres) se eligen en la arquitectura (Día 6).
- Panel bloqueado: **403 con código `SUBSCRIPTION_BLOCKED`** (resuelto en la revisión del Día 9, RT-04).
- El umbral de frecuencia de eventos (N/min) y la ventana de deduplicación (10 s) se calibran con datos reales.
- La regla "una publicación cerrada no se reabre" (L02) fue confirmada en D15.
