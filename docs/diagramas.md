# SmartProp — Diagramas de lógica (v0.1)

> Día 4 de la guía: flujos, estados y secuencias (L01 a L13: MVP-A; L14 a L22: gestión inmobiliaria v1, D47). Formato **Mermaid** (se renderiza en GitHub/VS Code y se exporta a PNG para el `.docx`).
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
| L14 | [Alta de un contrato de locación](#l14--alta-de-un-contrato-de-locación) | Flujo | D47, D12, D10 | Solo Mermaid |
| L15 | [Generación mensual de cuotas](#l15--generación-mensual-de-cuotas) | Flujo | D47, D15, D18, D20 | Solo Mermaid |
| L16 | [Ajuste de alquiler por índice](#l16--ajuste-de-alquiler-por-índice) | Flujo | D47.4, D47.7 | Solo Mermaid |
| L17 | [Cobro de una cuota](#l17--cobro-de-una-cuota) | Flujo | D47.6, D10 | Solo Mermaid |
| L18 | [Liquidación al propietario](#l18--liquidación-al-propietario) | Estados y flujo | D47 | Solo Mermaid |
| L19 | [Gasto del inmueble](#l19--gasto-del-inmueble) | Flujo | D47 | Solo Mermaid |
| L20 | [Importación desde planilla](#l20--importación-desde-planilla) | Flujo | D47 | Solo Mermaid |
| L21 | [Alertas diarias](#l21--alertas-diarias) | Flujo | D47, D15 | Solo Mermaid |
| L22 | [Corrección por reversa](#l22--corrección-por-reversa) | Flujo | D47 | Solo Mermaid |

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

## Gestión inmobiliaria v1 (D47): L14 a L22

> Todos estos diagramas valen **solo con la feature `management`** (`requireFeature('management')`, L01) y con el tenant en estado `active` o `past_due`. Montos en centavos, porcentajes en basis points, días de negocio en `Tenant.timezone` con el `Clock` inyectado. Cada rama lleva un **ID** (`L14-01`…) para que QA las cubra una por una (`matriz-trazabilidad.md` §7). Tablas y reglas: [`modelo-datos.md`](modelo-datos.md) §8. Contratos y errores: [`arquitectura.md`](arquitectura.md) «Gestión». Los supuestos contables son **a validar por un contador**.

### Convenciones de estos diagramas

- **Asiento A** = devengamiento de la cuota; **B** = cobro; **C** = gasto; **D** = pago de liquidación; **E** = retiro de fondos propios; **F** = depósito en garantía; **G** = punitorios; **H** = reversa (`gestion-inmobiliaria.md` §4).
- Una operación que escribe dinero abre **una** transacción de base de datos con `SET LOCAL app.tenant_id`, escribe el dato de negocio, el asiento (`postTransaction()`), el `AuditLog` y, si corresponde, el `OutboxJob` (solo IDs), y confirma todo junto o nada.
- El código de error HTTP de cada rama es el de la columna «Resultado».

---

## L14 — Alta de un contrato de locación

Decisiones: D47, D12 (el inmueble existe aunque no se publique), D10.

```mermaid
---
title: L14 · Alta de un contrato de locación
---
flowchart TD
    A["Panel: Nuevo contrato<br/>owner, admin o agent"] --> B["Elegir el inmueble"]
    B --> C{"El inmueble tiene propietarios cargados?"}
    C -->|No| C1["422 OWNERS_REQUIRED<br/>cargar propietarios con su porcentaje"]
    C -->|Sí| C2{"Los porcentajes suman 100 por ciento?"}
    C2 -->|No| C3["422 OWNER_SHARES_INVALID"]
    C2 -->|Sí| D["Elegir el inquilino"]
    D --> D1{"Es una persona nueva?"}
    D1 -->|Sí| D2{"Ya existe una persona con ese documento?"}
    D2 -->|Sí| D3["409 PERSON_DUPLICATE<br/>propone la existente"]
    D2 -->|No| D4["Crear Person con rol lessee"]
    D1 -->|No| D5["Usar la Person existente<br/>se le agrega el rol lessee"]
    D4 --> E
    D5 --> E["Agregar garantes opcionales<br/>y los datos del contrato:<br/>plazo, monto, moneda, régimen, índice,<br/>vencimiento, punitorios, honorarios,<br/>depósito y cargos programados"]
    E --> F{"El régimen es compatible<br/>con el índice y la periodicidad?"}
    F -->|No| F1["422 LEASE_REGIME_MISMATCH"]
    F -->|Sí| G{"Datos válidos?<br/>fechas, montos mayores que 0,<br/>día de vencimiento 1 a 28"}
    G -->|No| G1["422 con el detalle por campo"]
    G -->|Sí| H["Guardar en borrador<br/>number desde ManagementSequence<br/>copia de los propietarios del inmueble<br/>AuditLog"]
    H --> I{"Adjuntar documentos?"}
    I -->|No| K
    I -->|Sí| J["Subir cada archivo<br/>POST /management/documents"]
    J --> J1{"Tipo y tamaño permitidos?"}
    J1 -->|Tipo| J2["422 DOCUMENT_TYPE_NOT_ALLOWED"]
    J1 -->|Tamaño| J3["413 DOCUMENT_TOO_LARGE"]
    J1 -->|Sí| J4["Verifica los primeros bytes<br/>guarda en R2 y deja el Document available"]
    J4 --> K["Revisar el borrador"]
    K --> L["Activar el contrato<br/>solo owner o admin"]
    L --> L0{"Rol permitido?"}
    L0 -->|No| L01["403 FORBIDDEN"]
    L0 -->|Sí| L1{"Otro contrato activo<br/>se superpone en ese inmueble?"}
    L1 -->|Sí| L2["409 CONTRACT_OVERLAP"]
    L1 -->|No| M["status active<br/>propietarios al firmar quedan inmutables<br/>fija firstInstallmentPeriod y adjustmentAnchor"]
    M --> N{"Tiene depósito en garantía?"}
    N -->|No| P
    N -->|Sí, ya recibido| N1["Asiento F: Debe caja de terceros,<br/>Haber depósito 2.3<br/>depositStatus held"]
    N -->|Sí, todavía no| N2["depositStatus pending<br/>se registra después, con el mismo asiento F"]
    N1 --> P
    N2 --> P{"El contrato empieza en el pasado?"}
    P -->|Sí| P1["Solo se generan las cuotas desde<br/>firstInstallmentPeriod. El historial<br/>se carga con la importación L20"]
    P -->|No| Q["El job L15 genera la primera cuota<br/>el día 1 de su mes"]
    P1 --> Q
```

| ID | Rama | Resultado |
|---|---|---|
| L14-01 | Inmueble sin propietarios cargados | 422 `OWNERS_REQUIRED` |
| L14-02 | Porcentajes de propietarios que no suman 10000 bp | 422 `OWNER_SHARES_INVALID` |
| L14-03 | Inquilino nuevo (se crea la persona con el rol `lessee`) | 201; `AuditLog` sin datos personales |
| L14-04 | Inquilino con un documento ya cargado | 409 `PERSON_DUPLICATE` (devuelve el id de la existente) |
| L14-05 | Inquilino existente (se le agrega el rol) | 200 |
| L14-06 | Régimen incompatible con índice o periodicidad (`law27551` exige ICL anual) | 422 `LEASE_REGIME_MISMATCH` |
| L14-07 | Datos inválidos (fin ≤ inicio, monto ≤ 0, `dueDay` fuera de 1 a 28, moneda inválida) | 422 por campo |
| L14-08 | Borrador guardado con número propio y propietarios copiados | 201 `LeaseContractDto` en `draft` |
| L14-09 | Documento con tipo no permitido (por los primeros bytes) | 422 `DOCUMENT_TYPE_NOT_ALLOWED` |
| L14-10 | Documento de más de 10 MB | 413 `DOCUMENT_TOO_LARGE` |
| L14-11 | Documento válido guardado en R2 | 201 `DocumentDto` (`available`) |
| L14-12 | Activar sin permiso (`agent`) | 403 `FORBIDDEN` |
| L14-13 | Activar con otro contrato activo superpuesto en el inmueble | 409 `CONTRACT_OVERLAP` |
| L14-14 | Activación correcta | 200; propietarios inmutables; `AuditLog` `management.lease.activated` |
| L14-15 | Con depósito recibido: asiento F | transacción `deposit_received` |
| L14-16 | Con depósito pendiente | `depositStatus = pending`; el asiento F se registra después |
| L14-17 | Contrato que empieza en el pasado | solo se generan cuotas desde `firstInstallmentPeriod` |
| L14-18 | Contrato de otro tenant, inmueble o persona de otro tenant | 404 (nunca 403) |

---

## L15 — Generación mensual de cuotas

Decisiones: D47, D15 (outbox y jobs), D18 (zona horaria), D20 (jobs `system` y una transacción por tenant). Job `installments-generate`, programado cada 15 minutos (como `metrics-summary`), con candado de asesoramiento `cron:management-installments` para que solo una réplica lo corra.

```mermaid
---
title: L15 · Generación mensual de cuotas
---
flowchart TD
    A["Cron cada 15 minutos<br/>candado cron:management-installments"] --> B{"Obtuvo el candado?"}
    B -->|No| B1["Omite: otra instancia lo ejecuta"]
    B -->|Sí| C["system lista los tenants<br/>id, timezone, status"]
    C --> D["Por cada tenant: una transacción<br/>SET LOCAL app.tenant_id"]
    D --> E{"Tenant active o past_due<br/>y feature management activa?"}
    E -->|No| E1["Omite el tenant"]
    E -->|Sí| F["hoy = día local con Tenant.timezone y Clock"]
    F --> G["Contratos active cuyo próximo período<br/>periodMonth es menor o igual al mes de hoy<br/>y menor o igual al mes del fin o la rescisión"]
    G --> H["Por cada contrato, en orden de período:<br/>tope de 12 períodos por corrida"]
    H --> I{"Ya existe una cuota no anulada<br/>para ese período?"}
    I -->|Sí| I1["No hace nada: idempotente"]
    I -->|No| J{"Corresponde un ajuste en este período<br/>y no está applied ni skipped?"}
    J -->|Sí| J1["Crea el ajuste si no existía<br/>NO genera la cuota<br/>alerta de ajuste que bloquea"]
    J -->|No| K["Arma las líneas:<br/>alquiler vigente del período,<br/>cargos programados, descuentos,<br/>reintegros de gastos"]
    K --> L{"Hay una línea variable sin monto<br/>o el período es parcial?"}
    L -->|Sí| L1["Cuota en draft<br/>reviewReason y alerta installment_draft<br/>sin asiento"]
    L -->|No| M["Inserta Installment issued<br/>con sus líneas inmutables"]
    M --> N["Asiento A: Debe 1.4 del contrato,<br/>Haber 2.2 de cada propietario<br/>clave installment:ID:issue<br/>AuditLog"]
    N --> O{"Terminó el último período<br/>o pasó la fecha de fin?"}
    O -->|Sí| O1["El contrato pasa a ended<br/>sus deudas siguen cobrables"]
    O -->|No| H
    J1 --> H
    L1 --> H
    I1 --> H
    D --> Q{"Falló un tenant o un contrato?"}
    Q -->|Sí| Q1["Registra ErrorLog sin datos personales<br/>y sigue con el resto<br/>reintenta en la próxima corrida"]
    Q -->|No| R["Fin de la corrida"]
```

| ID | Rama | Resultado |
|---|---|---|
| L15-01 | Otra réplica tiene el candado | omite sin error |
| L15-02 | Tenant sin la feature, suspendido, cancelado o purgado | omite el tenant |
| L15-03 | Cuota nueva de un contrato activo, con líneas fijas | `Installment` `issued` + asiento A + `AuditLog` |
| L15-04 | Corrida repetida (mismo día, o dos réplicas): ya existe la cuota | sin cambios; sin segundo asiento (clave idempotente) |
| L15-05 | Día 1 a las 00:00 del `Tenant.timezone`, no del UTC (Córdoba y São Paulo) | la cuota de un mes se emite al empezar ese mes **local**, no antes |
| L15-06 | Línea variable (expensas) sin monto | cuota `draft` con `reviewReason = variable_amount` y alerta; sin asiento |
| L15-07 | Primer o último período incompleto (el contrato no empieza el día 1 o no termina fin de mes) | cuota `draft` con `partial_period`; sin prorrateo automático |
| L15-08 | Corresponde un ajuste en el período y no está aplicado ni omitido | no se genera la cuota; se crea el ajuste y se alerta (L16) |
| L15-09 | Cuando el ajuste se aplica, la próxima corrida emite la cuota con el alquiler nuevo | cuota `issued` con el monto ajustado |
| L15-10 | El sistema estuvo caído varios meses | genera los períodos faltantes en orden, hasta 12 por corrida y contrato |
| L15-11 | Mes de 28 días y `dueDay = 28` | `dueDate` el 28; sin desbordar al mes siguiente |
| L15-12 | Contrato que llegó a su fin con todas las cuotas generadas | pasa a `ended`; las cuotas impagas siguen cobrables |
| L15-13 | Falla un contrato o un tenant | `ErrorLog` (solo IDs); los demás se procesan; se reintenta |
| L15-14 | Descuento en la cuota | línea negativa que reduce el alquiler; el total nunca queda negativo |
| L15-15 | Gasto a cargo del inquilino pendiente de reintegro | línea `charge` con `reimbursesExpenseId` en la próxima cuota |
| L15-16 | Contrato `terminated` | no se generan más cuotas desde el mes siguiente a la rescisión |

---

## L16 — Ajuste de alquiler por índice

Decisiones: D47.4 y D47.7 (el cálculo encadena índices, nunca los suma; si falta el índice, el ajuste queda pendiente y **no se inventa un valor**). Dos jobs globales y una acción del usuario.

```mermaid
---
title: L16 · Ajuste de alquiler por índice
---
flowchart TD
    A["Job index-sync diario<br/>rol system, sin tenant"] --> B["IndexProvider: ICL del BCRA<br/>e IPC del INDEC"]
    B --> C{"El proveedor respondió?"}
    C -->|No| C1["Reintenta mañana<br/>admin_alert si falta el valor<br/>hace más de N días"]
    C -->|Sí| D["UPSERT IndexValue<br/>un valor manual no se pisa"]
    E["Superadmin carga o corrige un valor<br/>POST /admin/indexes/series/values"] --> F{"Valor válido?"}
    F -->|No| F1["422 INDEX_VALUE_INVALID"]
    F -->|Sí| G["IndexValue source manual<br/>AuditLog sin tenant"]
    D --> H
    G --> H["Job adjustments-prepare diario<br/>por tenant, una transacción cada uno"]
    H --> I["Contratos activos con índice:<br/>próximo período de ajuste =<br/>mes de adjustmentAnchor + k veces adjustEveryMonths"]
    I --> J{"El período está dentro de<br/>adjustmentLeadDays?"}
    J -->|No| J1["Todavía no"]
    J -->|Sí| K{"Están los dos valores de la ventana?<br/>IPC: mes fin y mes inicio<br/>ICL: fecha fin y fecha inicio"}
    K -->|No| K1["RentAdjustment pending_index<br/>sin monto, no se inventa<br/>alerta adjustment_pending_index"]
    K -->|Sí| L["Calcula el nuevo monto:<br/>redondeo mitad arriba de<br/>alquiler anterior por fin sobre inicio"]
    L --> M["RentAdjustment proposed<br/>copia de los valores usados<br/>alerta adjustment_proposed"]
    K1 --> H2["Cuando se cargue el valor,<br/>la próxima corrida lo pasa a proposed"]
    M --> N["Usuario owner o admin:<br/>vista previa del ajuste"]
    N --> O{"Decisión"}
    O -->|Rechazar| O1["skipped con motivo<br/>el alquiler no cambia"]
    O -->|Monto a mano| O2["source manual con nota<br/>solo owner o admin"]
    O -->|Confirmar| P{"El índice cambió desde la vista previa?"}
    P -->|Sí| P1["409 INDEX_CHANGED<br/>se recalcula y se vuelve a mostrar"]
    P -->|No| Q{"Hay un ajuste anterior sin resolver?"}
    Q -->|Sí| Q1["409 ADJUSTMENT_ORDER"]
    Q -->|No| R{"La cuota de ese período ya se emitió?"}
    R -->|Sí| R1["409 ADJUSTMENT_PERIOD_ISSUED<br/>primero anular la cuota L22"]
    R -->|No| S["status applied<br/>currentRentAmount y adjustmentAnchor<br/>en la misma transacción<br/>AuditLog"]
    O2 --> R
    S --> T{"Aviso al inquilino activado<br/>y la persona tiene email?"}
    T -->|Sí| T1["OutboxJob email rent_adjustment_notice<br/>solo el id del ajuste"]
    T -->|No| T2["Sin aviso. Se indica en pantalla"]
    S --> U["El job L15 emite la cuota con el monto nuevo"]
```

| ID | Rama | Resultado |
|---|---|---|
| L16-01 | El proveedor responde: se guardan ICL e IPC | `IndexValue` `provider` |
| L16-02 | El proveedor no responde | reintento al día siguiente; `admin_alert` si el valor falta más de N días |
| L16-03 | Un valor `manual` no lo pisa el proveedor | se conserva el manual |
| L16-04 | Superadmin carga o corrige un valor | `IndexValue` `manual` + `AuditLog` sin tenant |
| L16-05 | Valor de índice inválido (≤ 0, fecha de IPC que no es día 1, fuera de rango) | 422 `INDEX_VALUE_INVALID` |
| L16-06 | Un tenant (rol de tenant) intenta escribir un índice | 403 |
| L16-07 | Contrato fuera de la ventana de anticipación | no se hace nada todavía |
| L16-08 | Falta algún valor de la ventana | `pending_index`, sin monto; alerta; **no se inventa** |
| L16-09 | Se carga el valor faltante | la próxima corrida pasa el ajuste a `proposed` |
| L16-10 | Ambos valores disponibles | `proposed` con la vista previa (valores, factor, monto anterior y nuevo) |
| L16-11 | Factor menor que 1 (el índice bajó) | `proposed` con aviso destacado; exige confirmación explícita |
| L16-12 | Confirmar un ajuste vigente | `applied`, nuevo alquiler desde el período, historial guardado |
| L16-13 | El índice cambió entre la vista previa y la confirmación | 409 `INDEX_CHANGED` |
| L16-14 | Confirmar con un ajuste anterior sin resolver | 409 `ADJUSTMENT_ORDER` |
| L16-15 | Confirmar cuando la cuota del período ya se emitió | 409 `ADJUSTMENT_PERIOD_ISSUED` |
| L16-16 | Omitir el ajuste con un motivo | `skipped`; el alquiler sigue igual; la cuota se genera |
| L16-17 | Monto manual (contrato escalonado o acuerdo) | `applied` con `source = manual` y nota |
| L16-18 | Aviso al inquilino con email | `OutboxJob` solo con el id; el worker lee el email al enviar |
| L16-19 | Aviso al inquilino sin email, o desactivado | sin email; se informa en pantalla |
| L16-20 | Revertir un ajuste aplicado cuya cuota no se emitió | `reverted`; el alquiler vuelve al anterior |
| L16-21 | Cálculo encadenado: tres meses de IPC (2,5 %, 2 %, 1,5 %) | factor 1,06118 (no 1,06); caso de oro CO-01 |
| L16-22 | Ajuste de otro tenant | 404 |
| L16-23 | Cuota del período bloqueada por ajuste sin resolver | alerta crítica; la cuota se emite recién al resolverlo (L15-08, L15-09) |

---

## L17 — Cobro de una cuota

Decisiones: D47.6 (imputación a las cuotas más viejas primero; mora sobre el saldo vencido con la tasa diaria del contrato; punitorios al propietario o a la inmobiliaria), idempotencia (`gestion-inmobiliaria.md` §2), D10 (quién cobra).

```mermaid
---
title: L17 · Cobro de una cuota
---
flowchart TD
    A["Panel: Registrar cobro<br/>monto, fecha, medio, caja, referencia<br/>cabecera Idempotency-Key"] --> B{"Rol permitido?<br/>owner y admin siempre,<br/>agent solo si agentsCanCollect"}
    B -->|No| B1["403 FORBIDDEN"]
    B -->|Sí| C{"La clave ya se usó en este tenant?"}
    C -->|Sí, mismo cuerpo| C1["200 devuelve el cobro ya registrado<br/>sin nuevo asiento"]
    C -->|Sí, otro cuerpo| C2["409 IDEMPOTENCY_CONFLICT"]
    C -->|No| D{"Contrato del tenant, no borrador<br/>caja activa, misma moneda y custodia de terceros?"}
    D -->|Contrato o caja ajenos| D1["404"]
    D -->|Moneda distinta| D2["422 CURRENCY_MISMATCH"]
    D -->|Caja propia| D3["422 CASH_ACCOUNT_CUSTODY_INVALID"]
    D -->|Sí| E{"Fecha válida?<br/>no futura, sin retroceder más de 62 días<br/>ni antes del último cobro de la cuota"}
    E -->|No| E1["422 BACKDATE_NOT_ALLOWED"]
    E -->|Sí| F["Bloquea las cuotas abiertas del contrato<br/>de la más vieja a la más nueva"]
    F --> G["Calcula la deuda a la fecha de cobro:<br/>capital pendiente y punitorios por cuota<br/>días por saldo por tasa diaria en bp<br/>redondeo mitad arriba"]
    G --> H{"Hay deuda?"}
    H -->|No| H1["409 NOTHING_TO_ALLOCATE"]
    H -->|Sí| I{"El monto supera la deuda total?"}
    I -->|Sí| I1["422 PAYMENT_EXCEEDS_DEBT"]
    I -->|No| J["Imputa en orden:<br/>cuotas más viejas primero,<br/>en cada cuota primero el punitorio<br/>y luego las líneas por posición"]
    J --> K{"Quedó saldo en alguna cuota?"}
    K -->|Sí| K1["Cuota partial<br/>interestFromDate avanza a la fecha de cobro<br/>el punitorio impago queda en lateFeeUnpaid"]
    K -->|No| K2["Cuota paid"]
    K1 --> L
    K2 --> L["Reparte entre propietarios con splitByShares<br/>y calcula los honorarios acumulados de cada uno<br/>según la base del contrato"]
    L --> M{"Destino de los punitorios del contrato"}
    M -->|owner| M1["Haber 2.1 de cada propietario<br/>por su porcentaje"]
    M -->|agency| M2["Haber 4.4 punitorios cobrados"]
    M1 --> N
    M2 --> N["postTransaction: Debe caja por el monto,<br/>Debe 1.4 y Haber destino por el punitorio,<br/>Haber 1.4 por lo imputado,<br/>Debe 2.2 y Haber 2.1 y 2.7 por cada propietario<br/>clave lease_payment:ID"]
    N --> O["Crea LeasePayment, imputaciones, partes por propietario<br/>y Receipt con número sin saltos<br/>AuditLog, todo en la misma transacción"]
    O --> P["201 con el cobro y el id del recibo"]
    P --> Q["GET recibo: PDF no fiscal<br/>se guarda en R2 la primera vez"]
```

| ID | Rama | Resultado |
|---|---|---|
| L17-01 | `agent` con `agentsCanCollect = false` | 403 `FORBIDDEN` |
| L17-02 | `owner` o `admin`; o `agent` con `agentsCanCollect = true` | continúa |
| L17-03 | Reintento con la misma clave y el mismo cuerpo (doble clic, corte de red) | 200 con el mismo cobro; **un solo** asiento y **un solo** recibo |
| L17-04 | Misma clave con otro cuerpo | 409 `IDEMPOTENCY_CONFLICT` |
| L17-05 | Contrato en borrador, o contrato o caja de otro tenant | 404 |
| L17-06 | Caja de otra moneda que el contrato | 422 `CURRENCY_MISMATCH` |
| L17-07 | Caja de custodia propia (`own`) | 422 `CASH_ACCOUNT_CUSTODY_INVALID` |
| L17-08 | Fecha futura, o anterior al último cobro de la cuota, o a más de 62 días (salvo `owner`) | 422 `BACKDATE_NOT_ALLOWED` |
| L17-09 | Contrato sin deuda | 409 `NOTHING_TO_ALLOCATE` |
| L17-10 | Monto mayor que la deuda más los punitorios | 422 `PAYMENT_EXCEEDS_DEBT` |
| L17-11 | Cobro total de una cuota en término (sin punitorios) | cuota `paid`; asiento B; honorarios en `2.7` |
| L17-12 | Cobro parcial en término | cuota `partial`; imputa a las líneas por posición |
| L17-13 | Cobro con la cuota vencida: punitorios devengados | punitorio imputado primero; asiento G |
| L17-14 | Punitorios a la inmobiliaria (`agency`) | Haber `4.4` |
| L17-15 | Punitorios al propietario (`owner`) | Haber `2.1` de cada propietario por su porcentaje; sin honorarios sobre ellos |
| L17-16 | Cobro menor que los punitorios | paga punitorios parcialmente; `lateFeeUnpaid` conserva el resto; capital sin cambios |
| L17-17 | Cobro que cubre varias cuotas | imputa de la más vieja a la más nueva; una imputación por cuota y línea |
| L17-18 | Cobro después de un parcial anterior | punitorios solo por los días desde `interestFromDate` sobre el saldo (caso de oro CO-03) |
| L17-19 | Varios propietarios | reparto con `splitByShares`; honorarios por propietario, acumulados |
| L17-20 | Honorarios `rent` vs `owner_collected` | la base la fija el contrato; los punitorios nunca son base |
| L17-21 | Dos cobros simultáneos sobre el mismo contrato | se serializan por el bloqueo de las cuotas: el segundo ve los saldos ya actualizados |
| L17-22 | Cobro en efectivo (`method = cash`) | exige una caja `kind = cash` |
| L17-23 | Recibo: número correlativo sin saltos; PDF no fiscal con la leyenda | `R 0001-00000123`; una transacción revertida no consume el número |
| L17-24 | Recibo de un cobro revertido | PDF con la marca «ANULADO» (L22) |
| L17-25 | Contrato `ended` o `terminated` con deuda | se puede cobrar |
| L17-26 | Cobro de otro tenant por id | 404 |

---

## L18 — Liquidación al propietario

Decisiones: D47 (borrador → emitida → pagada), asiento D, asiento E, supuesto D47.6 (honorarios reconocidos al retirarlos). Una liquidación por **propietario y moneda**.

```mermaid
---
title: L18 · Estados de la liquidación a un propietario
---
stateDiagram-v2
    [*] --> draft: crear con propietario, moneda y fecha de corte
    draft --> draft: recalcular o excluir ítems
    draft --> issued: emitir (número, PDF, email)
    draft --> void: anular
    issued --> paid: pagar (asiento D) o cerrar si el neto no es positivo
    issued --> void: anular (libera los ítems)
    paid --> issued: revertir el pago (solo owner)
    void --> [*]
    paid --> [*]
```

```mermaid
---
title: L18 · Liquidación al propietario, emisión y pago
---
flowchart TD
    A["Panel: Nueva liquidación<br/>propietario, moneda, fecha de corte<br/>owner o admin"] --> B{"Hay un borrador del mismo propietario y moneda?"}
    B -->|Sí| B1["Se abre el borrador existente"]
    B -->|No| C["Reúne lo pendiente hasta la fecha de corte:<br/>partes de cobros sin liquidar,<br/>partes de gastos sin liquidar,<br/>arrastre de un resultado negativo anterior"]
    C --> D{"Hay algo para liquidar?"}
    D -->|No| D1["422 NOTHING_TO_LIQUIDATE"]
    D -->|Sí| E["Líneas: cobrado, punitorios del propietario,<br/>honorarios en negativo, gastos en negativo,<br/>reversas y arrastre<br/>neto con signo"]
    E --> F["Borrador con vista previa<br/>puede excluir ítems para dejarlos para después"]
    F --> G["Emitir"]
    G --> H{"Los ítems siguen libres?"}
    H -->|No| H1["409 SETTLEMENT_ITEMS_TAKEN"]
    H -->|Sí| I["Número correlativo, ítems marcados con la liquidación,<br/>líneas inmutables, PDF en R2<br/>AuditLog"]
    I --> J{"El propietario tiene email?"}
    J -->|Sí| J1["OutboxJob email settlement_issued<br/>solo el id de la liquidación<br/>el worker adjunta el PDF"]
    J -->|No| J2["Sin email: se avisa en pantalla<br/>se entrega el PDF a mano"]
    J1 --> K
    J2 --> K["Estado issued"]
    K --> L{"Neto de la liquidación"}
    L -->|Mayor que 0| M["Pagar: elegir caja de terceros de la moneda<br/>fecha y referencia"]
    L -->|Cero o negativo| N["Cerrar sin transferencia<br/>el negativo se arrastra a la próxima liquidación"]
    M --> O{"La caja tiene saldo suficiente<br/>y el saldo del propietario cubre el neto?"}
    O -->|Caja sin saldo| O1["409 INSUFFICIENT_THIRD_PARTY_FUNDS"]
    O -->|Propietario sin saldo| O2["409 SETTLEMENT_NOT_PAYABLE"]
    O -->|Sí| P["Asiento D: Debe 2.1 del propietario,<br/>Haber caja de terceros por el neto<br/>clave settlement:ID:pay"]
    P --> Q["Estado paid"]
    N --> Q
    Q --> R["Más adelante: retiro de fondos propios<br/>asiento E, desde caja de terceros a propia"]
    R --> S{"El monto es menor o igual a los honorarios<br/>por retirar más los fondos propios en la caja?<br/>y la cobertura de terceros queda intacta?"}
    S -->|No| S1["409 INSUFFICIENT_THIRD_PARTY_FUNDS"]
    S -->|Sí| T["Debe caja propia, Haber caja de terceros<br/>Debe 2.7, Haber 4.1 por los honorarios<br/>se reconocen como ingreso al retirarlos"]
```

| ID | Rama | Resultado |
|---|---|---|
| L18-01 | Crear con un borrador ya existente del mismo propietario y moneda | abre el existente (no crea otro) |
| L18-02 | Nada para liquidar a esa fecha | 422 `NOTHING_TO_LIQUIDATE` |
| L18-03 | Borrador con cobros y gastos del período | líneas `collection`, `fee`, `expense`; neto con signo |
| L18-04 | Excluir un ítem del borrador | queda libre para la próxima liquidación |
| L18-05 | Propietario con varios contratos | todas sus líneas agrupadas por inmueble en el PDF |
| L18-06 | Propietario en copropiedad (60/40) | cada uno recibe su liquidación con su parte (caso de oro CO-04) |
| L18-07 | Punitorios asignados al propietario | línea `late_fee` positiva, sin honorarios |
| L18-08 | Emitir con un ítem que otra liquidación tomó | 409 `SETTLEMENT_ITEMS_TAKEN` |
| L18-09 | Emitir: número sin saltos, PDF guardado, líneas inmutables | `issued`; `AuditLog` |
| L18-10 | Email al propietario con dirección | `OutboxJob` solo con el id; el PDF va adjunto; una vez aunque se reintente |
| L18-11 | Propietario sin email | no hay envío; aviso en pantalla |
| L18-12 | Falla el proveedor de email | reintentos con espera creciente; la liquidación no cambia (L08, FUN-02) |
| L18-13 | Reenviar el email | nuevo `OutboxJob` con clave distinta |
| L18-14 | Pagar con neto positivo | asiento D; `paid` |
| L18-15 | Pagar con caja de saldo insuficiente | 409 `INSUFFICIENT_THIRD_PARTY_FUNDS` |
| L18-16 | Pagar con el saldo `2.1` del propietario menor que el neto | 409 `SETTLEMENT_NOT_PAYABLE` |
| L18-17 | Neto cero o negativo | se cierra sin transferencia; el negativo se arrastra |
| L18-18 | Arrastre: la próxima liquidación incluye la línea `carryover` | resta lo que el propietario le debe a la inmobiliaria |
| L18-19 | Anular un borrador o una emitida | `void`; libera todos los ítems |
| L18-20 | Anular una liquidación pagada | 409 `INVALID_TRANSITION`: se revierte primero el pago |
| L18-21 | Revertir el pago de una liquidación (solo `owner`) | reversa del asiento D; vuelve a `issued` |
| L18-22 | Retiro de honorarios: monto ≤ `2.7` + fondos propios; cobertura intacta | asiento E; `4.1` reconoce el ingreso |
| L18-23 | Retiro mayor al disponible, o que deja sin cobertura a los terceros | 409 `INSUFFICIENT_THIRD_PARTY_FUNDS` |
| L18-24 | Retiro de punitorios de la inmobiliaria (fondos propios ya reconocidos en `4.4`) | solo traspaso de caja, sin tocar `2.7` |
| L18-25 | `agent` intenta emitir, pagar o retirar | 403 `FORBIDDEN` |
| L18-26 | Liquidación de otro tenant | 404 |
| L18-27 | PDF de una liquidación emitida | URL firmada de 5 minutos; nunca pública |

---

## L19 — Gasto del inmueble

Decisiones: D47 (gastos a cargo del propietario, del inquilino o de la inmobiliaria, con proveedor), asiento C. Un gasto se **reconoce** y luego se **paga**; pueden ir juntos.

```mermaid
---
title: L19 · Gasto de un inmueble
---
flowchart TD
    A["Panel: Nuevo gasto<br/>owner o admin"] --> B["Proveedor, inmueble o contrato,<br/>categoría, monto, moneda, fecha<br/>a cargo de quién<br/>comprobante opcional"]
    B --> C{"A cargo de"}
    C -->|owner| D["Titulares del contrato o del inmueble<br/>reparto con splitByShares"]
    C -->|lessee| E["Igual que el propietario<br/>y además un cargo de reintegro<br/>en la próxima cuota del contrato"]
    C -->|agency| F["Gasto propio de la inmobiliaria<br/>proveedor opcional"]
    D --> G{"Datos válidos?<br/>proveedor con rol supplier,<br/>moneda del inmueble o contrato"}
    E --> G
    F --> G
    G -->|No| G1["422 por campo"]
    G -->|Sí| H["Reconocer el gasto"]
    H --> H1{"Tipo"}
    H1 -->|owner o lessee| H2["Debe 2.1 de cada propietario,<br/>Haber 2.4 del proveedor<br/>clave expense:ID:register"]
    H1 -->|agency| H3["Debe 5.2 gastos operativos,<br/>Haber 2.4 del proveedor"]
    H2 --> I
    H3 --> I["Expense registered<br/>partes por propietario sin liquidar<br/>AuditLog"]
    I --> J{"Pagar ahora?"}
    J -->|No| J1["Queda a pagar en la cuenta del proveedor"]
    J -->|Sí| K{"Caja con la custodia correcta?"}
    K -->|Gasto de la inmobiliaria con caja de terceros| K1["422 EXPENSE_CUSTODY_MISMATCH"]
    K -->|Gasto de propietario o inquilino con caja propia| K1
    K -->|Sí| L{"La caja tiene saldo?"}
    L -->|No| L1["409 INSUFFICIENT_THIRD_PARTY_FUNDS"]
    L -->|Sí| M["Debe 2.4 del proveedor, Haber la caja<br/>clave expense:ID:pay<br/>Expense paid"]
    J1 --> N
    M --> N["El gasto entra a la próxima liquidación del propietario<br/>como línea expense en negativo"]
    N --> O{"Anular el gasto"}
    O -->|Registrado sin pagar| O1["Reversa del reconocimiento<br/>libera las partes"]
    O -->|Pagado| O2["Revierte primero el pago<br/>y luego el reconocimiento L22"]
    O -->|Ya incluido en una liquidación| O3["409 IN_ISSUED_SETTLEMENT<br/>anular antes la liquidación"]
```

| ID | Rama | Resultado |
|---|---|---|
| L19-01 | Gasto a cargo del propietario (un titular) | asiento C de reconocimiento: Debe `2.1`, Haber `2.4` |
| L19-02 | Gasto a cargo de varios propietarios | reparto con `splitByShares`; una parte por titular |
| L19-03 | Gasto a cargo del inquilino | igual que el propietario + línea `charge` de reintegro en la próxima cuota (L15-15) |
| L19-04 | Gasto de la inmobiliaria | Debe `5.2`, Haber `2.4`; sin partes ni liquidación |
| L19-05 | Proveedor sin el rol `supplier` o de otro tenant | 422 (o 404 si es de otro tenant) |
| L19-06 | Inmueble o contrato de otro tenant | 404 |
| L19-07 | Moneda distinta de la del contrato o inmueble | 422 `CURRENCY_MISMATCH` |
| L19-08 | Registrar sin pagar | `registered`; saldo a pagar al proveedor |
| L19-09 | Pagar desde una caja de terceros (gasto de propietario o inquilino) | Debe `2.4`, Haber caja; `paid` |
| L19-10 | Pagar un gasto de la inmobiliaria con caja de terceros, o uno de propietario con caja propia | 422 `EXPENSE_CUSTODY_MISMATCH` |
| L19-11 | Caja sin saldo | 409 `INSUFFICIENT_THIRD_PARTY_FUNDS` |
| L19-12 | El gasto entra a la liquidación | línea `expense` negativa; el neto baja |
| L19-13 | Gasto de un propietario con saldo `2.1` insuficiente | se reconoce igual: el saldo queda negativo y se arrastra (L18-17) |
| L19-14 | Comprobante adjunto | `Document` con `ownerType = expense` |
| L19-15 | Anular un gasto no pagado | reversa del reconocimiento |
| L19-16 | Anular un gasto pagado | primero la reversa del pago, luego la del reconocimiento |
| L19-17 | Anular un gasto ya incluido en una liquidación emitida o pagada | 409 `IN_ISSUED_SETTLEMENT` |
| L19-18 | `agent` intenta registrar un gasto | 403 `FORBIDDEN` |

---

## L20 — Importación desde planilla

Decisiones: D47 (I15, barrera de adopción). El archivo **no se guarda**: se valida en memoria, se muestran los resultados y, al confirmar, un job del worker aplica todo en **una sola transacción** (todo o nada).

```mermaid
---
title: L20 · Importación desde planilla
---
flowchart TD
    A["Panel: Importar<br/>owner o admin descarga la plantilla"] --> B["Sube el archivo csv o xlsx"]
    B --> C{"Formato y tamaño?<br/>hasta 5 MB y 5000 filas<br/>xlsx sin fórmulas ni macros"}
    C -->|Demasiado grande| C1["413 IMPORT_FILE_TOO_LARGE"]
    C -->|Formato, columnas o fórmulas| C2["422 IMPORT_FILE_INVALID"]
    C -->|Mismo archivo ya importado| C3["409 IMPORT_DUPLICATE_FILE"]
    C -->|Sí| D["Lee en memoria las hojas:<br/>personas, inmuebles, contratos,<br/>saldos de inquilinos, saldos de propietarios,<br/>depósitos y caja y bancos"]
    D --> E["Valida cada fila:<br/>campos, documentos y CBU, fechas, montos,<br/>duplicados dentro del archivo y contra la base,<br/>referencias entre hojas, régimen e índice"]
    E --> F["ImportJob validated<br/>ImportRow valid o error con códigos sin valores"]
    F --> G["Vista previa:<br/>conteos, primeras filas con error,<br/>asientos de apertura que se generarían"]
    G --> H{"Decisión"}
    H -->|Cancelar o vence a los 7 días| H1["cancelled o expired<br/>se vacían los datos de las filas"]
    H -->|Corregir y volver a subir| B
    H -->|Confirmar| I{"Hay filas con error?"}
    I -->|Sí y no se omiten| I1["409 IMPORT_HAS_ERRORS"]
    I -->|No, u omitirlas| J["OutboxJob management_import<br/>solo el id del trabajo<br/>ImportJob confirmed"]
    J --> K["Worker: una transacción del tenant<br/>status running"]
    K --> L["Crea personas, inmuebles mínimos y contratos activos<br/>con propietarios y cargos programados"]
    L --> M["Saldos iniciales como asientos de apertura:<br/>cuotas adeudadas emitidas, saldos de propietarios 2.1,<br/>depósitos 2.3 y cajas y bancos<br/>la diferencia va a 3.1 Patrimonio"]
    M --> N{"Todo aplicó y el asiento balancea por moneda?"}
    N -->|No| N1["Rollback completo<br/>status failed con código sin datos personales"]
    N -->|Sí| O["status completed<br/>filas applied, AuditLog con conteos"]
    O --> P["A los 7 días se vacía ImportRow.data<br/>a los 30 se borran las filas"]
```

| ID | Rama | Resultado |
|---|---|---|
| L20-01 | Archivo de más de 5 MB o más de 5.000 filas | 413 `IMPORT_FILE_TOO_LARGE` |
| L20-02 | Formato no admitido, columnas que faltan, hoja desconocida | 422 `IMPORT_FILE_INVALID` |
| L20-03 | `.xlsx` con fórmulas, macros o vínculos externos (o un zip que se expande de más) | 422 `IMPORT_FILE_INVALID`; nunca se evalúa una fórmula |
| L20-04 | Mismo archivo (mismo SHA-256) ya confirmado | 409 `IMPORT_DUPLICATE_FILE` |
| L20-05 | Fila con campo inválido (documento, CBU, fecha, monto, moneda, régimen) | fila `error` con código por campo, sin el valor |
| L20-06 | Persona repetida dentro del archivo, o que ya existe por documento | fila `error` (`DUPLICATE_IN_FILE`, `ALREADY_EXISTS`) |
| L20-07 | Contrato que referencia una persona o inmueble inexistente | fila `error` (`REFERENCE_NOT_FOUND`) |
| L20-08 | Propietarios del contrato que no suman 100 % | fila `error` |
| L20-09 | Vista previa con conteos y primeras filas con error | 200 `ImportPreviewDto` |
| L20-10 | Confirmar con errores y sin omitir | 409 `IMPORT_HAS_ERRORS` |
| L20-11 | Confirmar omitiendo las filas inválidas | las inválidas quedan `skipped`; el resto se aplica |
| L20-12 | Confirmar una importación vencida o ya confirmada | 409 `IMPORT_EXPIRED` o `IMPORT_DUPLICATE_FILE` |
| L20-13 | Aplicación correcta | `completed`; contratos `active` con su `adjustmentAnchor` |
| L20-14 | Saldos iniciales: asientos de apertura que balancean con `3.1` | transacciones `opening_balance` por moneda, de hasta 100 movimientos cada una, en la misma transacción del job (O-77) |
| L20-15 | Falla algo al aplicar | rollback completo; nada queda a medias |
| L20-16 | Se pide la importación de otro tenant | 404 |
| L20-17 | Cancelar o vencer sin confirmar | se vacían los datos personales de las filas |
| L20-18 | Celdas con `=`, `+`, `-` o `@` iniciales | se importan como texto y se rechazan en campos numéricos; nunca se interpretan como fórmula |
| L20-19 | `agent` intenta importar | 403 `FORBIDDEN` |

---

## L21 — Alertas diarias

Decisiones: D47 (I12: mora, ajuste próximo, fin de contrato, propietarios sin rendir), D15 (outbox). Job `management-alerts`: se programa cada 30 minutos y actúa cuando en cada tenant son las 07:00 locales (o más tarde) y todavía no corrió ese día local.

```mermaid
---
title: L21 · Alertas diarias
---
flowchart TD
    A["Cron cada 30 minutos<br/>candado cron:management-alerts"] --> B["system lista los tenants<br/>una transacción por tenant"]
    B --> C{"Feature activa, tenant activo<br/>y pasaron las 07:00 locales<br/>sin haber corrido hoy?"}
    C -->|No| C1["Omite el tenant"]
    C -->|Sí| D["Calcula las condiciones"]
    D --> D1["Mora: cuotas issued o partial vencidas<br/>severidad por días de atraso"]
    D --> D2["Ajustes: pending_index o proposed<br/>dentro de adjustmentLeadDays<br/>crítico si bloquea la cuota"]
    D --> D3["Contratos que terminan dentro de<br/>contractEndAlertDays"]
    D --> D4["Propietarios con saldo a pagar y sin liquidar<br/>hace más de unsettledOwnerAlertDays"]
    D --> D5["Cuotas en borrador del mes en curso"]
    D --> D6["Cobertura de terceros negativa<br/>INV-07"]
    D1 --> E["UPSERT Alert por dedupeKey"]
    D2 --> E
    D3 --> E
    D4 --> E
    D5 --> E
    D6 --> E
    E --> F["Las alertas open cuya condición<br/>ya no se cumple pasan a resolved"]
    F --> G{"alertDigestEnabled y hay alertas nuevas<br/>o críticas abiertas?"}
    G -->|No| G1["Sin email"]
    G -->|Sí| H["OutboxJob email alerts_digest<br/>clave por tenant y día local<br/>solo el id de la corrida"]
    H --> I["Worker: arma el resumen con conteos<br/>y lo envía a owner y admin activos"]
```

| ID | Rama | Resultado |
|---|---|---|
| L21-01 | Antes de las 07:00 locales, o ya corrió ese día local | no hace nada |
| L21-02 | Cuota vencida: alerta `overdue` con los días de atraso | `warning` de 1 a 30 días, `critical` desde 31 |
| L21-03 | Se cobra la cuota | la alerta pasa a `resolved` |
| L21-04 | Ajuste `pending_index` dentro de la ventana | `warning`; `critical` si el período ya empezó (la cuota está bloqueada) |
| L21-05 | Ajuste `proposed` sin confirmar | `info`; `warning` a 7 días; `critical` si bloquea la cuota |
| L21-06 | Contrato que termina dentro de `contractEndAlertDays` | `info`; `warning` a 30 días |
| L21-07 | Propietario con saldo `2.1` positivo y sin liquidación hace más de N días | `owner_unsettled` `warning` |
| L21-08 | Cuota en borrador con motivo de revisión (O-39) | `installment_draft` `warning` en el mes en curso; `critical` en meses anteriores |
| L21-09 | Cobertura de fondos de terceros negativa | `coverage_deficit` `critical` |
| L21-10 | Correr el job dos veces el mismo día | mismas alertas (sin duplicados) |
| L21-11 | Un usuario descarta una alerta | `dismissed`; reaparece solo si sube la severidad |
| L21-12 | Resumen por email con alertas nuevas o críticas | `OutboxJob` con clave por día local; el email lleva conteos, **sin nombres** |
| L21-13 | `alertDigestEnabled = false` | sin email; las alertas siguen en el panel |
| L21-14 | Tenant con zonas horarias distintas (Córdoba y São Paulo) | cada uno corre a sus 07:00 locales |
| L21-15 | `Alert.data` con un texto o un dato personal | el schema estricto lo rechaza; solo números y fechas |
| L21-16 | Las alertas de un tenant no se ven en otro | 404 / sin filas |

---

## L22 — Corrección por reversa

Decisiones: asiento H de `gestion-inmobiliaria.md`; D47 (los asientos no se editan ni se borran); permisos D10. Corregir = **revertir** (los mismos movimientos con el lado invertido, `reversesTransactionId`) y después **cargar de nuevo** lo correcto.

```mermaid
---
title: L22 · Corrección por reversa
---
flowchart TD
    A["Panel: Revertir<br/>cobro, pago de gasto, gasto, pago de liquidación,<br/>traspaso o cuota emitida<br/>owner o admin, con motivo"] --> B{"Rol permitido?"}
    B -->|No| B1["403 FORBIDDEN"]
    B -->|Sí| C{"Existe en este tenant?"}
    C -->|No| C1["404"]
    C -->|Sí| D{"Ya fue revertida,<br/>o es una reversa?"}
    D -->|Ya revertida| D1["409 ALREADY_REVERSED"]
    D -->|Es una reversa| D2["409 REVERSAL_NOT_ALLOWED"]
    D -->|No| E{"Qué se revierte"}
    E -->|Cobro| F{"Sus partes están en una liquidación emitida?"}
    F -->|Sí| F1["409 IN_ISSUED_SETTLEMENT<br/>anular antes la liquidación"]
    F -->|No| G["Reversa del asiento B<br/>cobro reversed, recibo anulado<br/>cuotas vuelven a pending, partial o overdue"]
    E -->|Pago de gasto o gasto| H["Revierte el pago y luego el reconocimiento<br/>libera las partes de propietarios"]
    E -->|Pago de liquidación| I["Reversa del asiento D<br/>la liquidación vuelve a issued"]
    E -->|Traspaso| J["Reversa del asiento E o del traspaso"]
    E -->|Cuota emitida| K{"Tiene cobros imputados?"}
    K -->|Sí| K1["409 INSTALLMENT_HAS_PAYMENTS<br/>primero revertir los cobros"]
    K -->|No| L["Reversa del asiento A<br/>cuota void"]
    G --> M{"Las partes ya estaban en una liquidación pagada?"}
    M -->|Sí| M1["Se crea una parte reversal negativa<br/>que entra a la próxima liquidación"]
    M -->|No| M2["Las partes sin liquidar se marcan voided"]
    M1 --> N
    M2 --> N["postTransaction kind reversal<br/>mismos movimientos, lados invertidos<br/>clave ID:reversal"]
    H --> N
    I --> N
    J --> N
    L --> N
    N --> O{"La reversa deja un saldo de terceros en negativo?"}
    O -->|Sí| O1["Se permite solo a owner<br/>alerta coverage_deficit"]
    O -->|No| P["AuditLog con el código de motivo<br/>sin texto libre en el libro"]
    O1 --> P
    P --> Q["Se carga de nuevo lo correcto<br/>nueva operación con su propia clave"]
```

| ID | Rama | Resultado |
|---|---|---|
| L22-01 | `agent` intenta revertir | 403 `FORBIDDEN` |
| L22-02 | Transacción, cobro o gasto de otro tenant | 404 |
| L22-03 | Revertir una operación ya revertida | 409 `ALREADY_REVERSED` |
| L22-04 | Revertir una reversa | 409 `REVERSAL_NOT_ALLOWED` |
| L22-05 | Revertir un cobro cuyas partes no están liquidadas | `reversed`; reversa del asiento B; recibo `voidedAt`; cuotas recalculadas |
| L22-06 | Revertir un cobro con partes en una liquidación **emitida** | 409 `IN_ISSUED_SETTLEMENT` |
| L22-07 | Revertir un cobro con partes en una liquidación **pagada** | se crea una parte `reversal` negativa para la próxima liquidación |
| L22-08 | La reversa deja un saldo de propietario o de `2.7` en negativo (honorarios ya retirados) | solo `owner`; alerta `coverage_deficit` |
| L22-09 | Revertir una cuota emitida sin cobros | `void`; reversa del asiento A |
| L22-10 | Revertir una cuota con cobros imputados | 409 `INSTALLMENT_HAS_PAYMENTS` |
| L22-11 | Revertir el pago de un gasto, luego el gasto | dos reversas encadenadas |
| L22-12 | Revertir el pago de una liquidación | la liquidación vuelve a `issued` |
| L22-13 | Revertir un traspaso o un retiro de fondos propios | reversa; si deja a los terceros sin cobertura, 409 `INSUFFICIENT_THIRD_PARTY_FUNDS` |
| L22-14 | Reintentar la misma reversa (misma clave) | 200 con la reversa existente; una sola |
| L22-15 | Corrección completa: cobro de 50.000 en vez de 500.000 (caso de oro CO-06) | reversa + cobro nuevo; el historial muestra ambos; ningún asiento se modificó |
| L22-16 | Intentar `UPDATE` o `DELETE` de un asiento con el rol de la aplicación | falla (`42501`); un trigger lo impide aun para `migrator` |
| L22-17 | Reversa sin código de motivo | 422 |
| L22-18 | Revertir un ajuste de alquiler aplicado | ver L16-20 (no genera asiento) |
| L22-19 | Importación ya completada | no se revierte en la v1: se corrige con reversas individuales (decisión abierta O-12) |

---

## Supuestos y pendientes de estos diagramas

- El proveedor de email y el mecanismo del worker (cron en Railway, cola en Postgres) se eligen en la arquitectura (Día 6).
- Panel bloqueado: **403 con código `SUBSCRIPTION_BLOCKED`** (resuelto en la revisión del Día 9, RT-04).
- El umbral de frecuencia de eventos (N/min) y la ventana de deduplicación (10 s) se calibran con datos reales.
- La regla "una publicación cerrada no se reabre" (L02) fue confirmada en D15.
