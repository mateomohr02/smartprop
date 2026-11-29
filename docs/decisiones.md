# SmartProp — Registro de decisiones de diseño

> Documento de trabajo. Fuente para el `.docx` de presentación y para el `CLAUDE.md` de desarrollo.
> Estados: **Cerrada** · **Abierta** · **A verificar** (supuesto que se valida al implementar).

---

## Índice de decisiones

| ID | Tema | Estado |
|---|---|---|
| D1 | Despliegue de sitios públicos | Cerrada |
| D1.1 | Secciones, features y personalización por tenant | Cerrada (política comercial abierta) |
| D1.2 | SEO por tenant: sitemap, robots, canónicos | Cerrada |
| D1.3 | Propiedades vendidas / alquiladas | Cerrada |
| D1.4 | Multi-idioma | Cerrada |
| D1.5 | Onboarding de un tenant | Cerrada |
| D1.6 | Carga inicial de propiedades | Cerrada |
| D1.7 | Quién edita la configuración del sitio | Cerrada |
| D2 | Aplicaciones del sistema: sitio, panel, backoffice | Cerrada |
| D3 | Métricas: eventos propios, bots, retención, búsquedas | Cerrada (aspecto legal a verificar) |
| D4 | Monorepo y despliegue | Cerrada |
| D5 | Alcance del MVP | Cerrada (MVP-A; gestión en etapa posterior; contenido de planes abierto) |
| D6 | Pipeline de leads y asignación a agentes | Cerrada |
| D7 | Monedas (propiedades y suscripción) | Cerrada |
| D8 | Arquitectura frontend y stack del sitio público | Cerrada |
| D9 | Ubicaciones compartidas: origen de los datos | Cerrada |
| D10 | Backoffice superadmin y roles | Cerrada |
| D11 | Suspensión por falta de pago | Cerrada (detalles a confirmar) |
| D12 | Inmueble (`Property`) vs publicación (`Listing`) | Cerrada |
| D13 | Uso de datos agregados por Smart Business | Cerrada (a validar legalmente) |
| D14 | Precios y arancel de onboarding | Cerrada (valores a calcular) |
| D15 | Decisiones derivadas de los diagramas de lógica | Cerrada |
| D16 | Decisiones del modelo de datos | Cerrada |
| D17 | Arquitectura y tecnologías candidatas | Cerrada |
| D18 | Seguridad y validación | Cerrada |
| D19 | Hallazgos de la revisión adversarial (Día 9) | Cerrada |
| D20 | Acceso fuera de un tenant (superadmin, jobs y consultas previas al tenant) | Cerrada (ampliada el 2026-11-10) |
| D21 | Políticas de autenticación, de límites y de pruebas | Cerrada (2026-11-12) |
| D47 | Gestión inmobiliaria, versión 1 (alquileres) | Aprobada (2026-11-27; supuestos contables a validar) |
| D48 | Decisiones de diseño de la gestión v1 (O-1 a O-18) | Provisional (2026-11-27; adoptadas por recomendación, revisables por el humano) |

---

## D1 — Despliegue de sitios públicos · Cerrada

**Contexto.** El planteo original: un template Next.js desplegado individualmente por cliente en Vercel.

**Alternativas evaluadas.**
- **A. Un deploy por cliente.** Personalización total, aislamiento de fallos, release gradual posible. Riesgo: deriva entre copias, N builds.
- **B. App única multi-tenant por host.** Un deploy, onboarding = datos. Riesgo: un bug afecta a todos, personalización limitada a configuración, aislamiento de caché por tenant.
- **C. Híbrido.** Mismo código, N deploys con `TENANT_ID`.

**Decisión.** Se mantiene **A**, implementada con la mecánica de C:
- **Un único repositorio de plantilla, sin forks.** Cada cliente es un proyecto de Vercel vinculado al mismo repo, diferenciado solo por variables de entorno (`TENANT_ID`, `API_URL`, `REVALIDATE_SECRET`, `SITE_API_KEY` — esta última agregada en D17).
- **La personalización es dato, no código**: colores, logo, legales, imágenes de fondo, sección de servicios, orden y visibilidad de secciones viven en la base (`TenantSite`) y se leen vía API con ISR.

**Motivo.** La personalización es un servicio incluido: el cliente no aprende a configurar nada. El deploy por cliente permite releases canary.

**Riesgos aceptados.** N builds por release · revalidación cruzada API → deploy de cada tenant · onboarding con más pasos (mitigado con script).

**A verificar.** Límites de proyectos, builds y dominios del plan de Vercel a usar (Hobby no admite uso comercial).

---

## D1.1 — Secciones, features y personalización · Cerrada

- **Activar / desactivar / reordenar secciones** = configuración (`TenantSite.sections[]`, array ordenado con `enabled`).
- **Dos capas:** el **plan habilita** (`Plan.features`), el **tenant decide si muestra**. Visible = `plan habilita AND tenant enabled`.
- **Feature nueva pagada por un cliente:**
  - Reutilizable → se desarrolla en la plantilla detrás de un **feature flag por tenant**.
  - Exclusiva de verdad → **slot de extensión** aislado (`custom/<slug>/`) montado en un punto definido. Nunca se modifica un componente compartido.
- **Modelo:** `TenantFeature (tenantId, featureKey, enabled, source: plan | addon | custom, config JSONB)`.
- **Prohibido:** código específico de un cliente fuera de un flag o slot; modificar un deploy puntual.

**Abierto (comercial).** Precio = desarrollo único + abono de mantenimiento. Cláusula de propiedad intelectual: ¿Smart Business puede re-ofrecer la feature a otros (con/sin período de exclusividad)?

---

## D1.2 — SEO por tenant · Cerrada

- `sitemap.ts` dinámico por deploy: base URL desde `Tenant.siteUrl`; páginas estáticas + propiedades `active` + posts (si la feature está activa); `lastModified = updatedAt`. Se revalida con el mismo webhook que las páginas.
- `robots.ts`: en producción `Allow` + `Disallow: /api/` y listados con query de filtros; declara el sitemap del dominio.
- Fuera de producción (`VERCEL_ENV !== 'production'`): `Disallow: /` + `noindex`.
- Middleware: 301 de `*.vercel.app` y de la variante www/no-www al dominio canónico. `metadataBase` y canónicos desde el dominio del tenant.
- Panel: `noindex` global.
- **Bots de IA.** Criterio: se permiten los que aportan visibilidad y se bloquean los que no.

  | Permitidos (búsqueda / acción del usuario) | Bloqueados (solo entrenamiento) |
  |---|---|
  | `Googlebot`, `Bingbot` (también alimenta Copilot), `OAI-SearchBot`, `ChatGPT-User`, `Claude-SearchBot`, `Claude-User`, `PerplexityBot`, `Perplexity-User` | `GPTBot`, `ClaudeBot`, `Google-Extended`, `CCBot` |

  Verificado en la documentación de OpenAI: los controles son independientes, y bloquear `GPTBot` no impide aparecer en la búsqueda de ChatGPT (eso depende de `OAI-SearchBot`). Anthropic separa de la misma forma `ClaudeBot` (entrenamiento) de `Claude-SearchBot` y `Claude-User`. Google declara que `Google-Extended` no afecta a Google Search ni es una señal de ranking. Además, las propiedades cambian rápido, así que su presencia en datos de entrenamiento queda desactualizada enseguida.
- **Datos estructurados** schema.org en cada propiedad (`RealEstateListing`, `Offer`, `Place`) para buscadores y asistentes de IA.
- **Los textos del sitio deben ser únicos por tenant** (nunca el default de la plantilla) para evitar contenido duplicado.
- Search Console: verificación por TXT (Smart Business gestiona el DNS) y envío de sitemap, automatizado en el onboarding.

**A verificar.** Disponibilidad y cuotas de la Site Verification API y la Search Console API.

---

## D1.3 — Propiedades vendidas / alquiladas · Cerrada

- El agente la **marca manualmente** (`status: sold | rented`).
- Desaparece del listado de activas, del sitemap y no se muestra. La URL responde **410 Gone**.
- **Ajuste por D12:** lo que se marca como vendido/alquilado y responde 410 es la **publicación** (`Listing`), no el inmueble (`Property`), que sigue existiendo y gestionándose desde el panel.
- **Resuelto (Día 10):** la página 410 muestra **solo el aviso de que la propiedad no está disponible**, sin propiedades similares (decisión del alumno; la sugerencia de la IA de mostrar similares se rechazó).

---

## D1.4 — Multi-idioma · Cerrada

- **Feature `i18n`** (add-on / plan superior) para inmobiliarias en zonas limítrofes o turísticas.
- Rutas: idioma default sin prefijo; secundario con prefijo y slug traducido (`/pt/<operación>/<slug>`; la operación no se traduce).
- UI de la plantilla: archivos de mensajes (`es`, `en`, `pt`).
- Contenido del tenant (secciones, legales): campos por locale en `TenantSite`.
- Publicaciones: `ListingTranslation (listingId, locale, title, description, slug)`.
- Traducción: **manual en el MVP** (la IA quedó fuera del MVP en D5). El borrador automático con IA queda para el plan Full. *(Corregido en la revisión del Día 9, RT-01.)*
- **Regla:** una propiedad aparece en el idioma secundario solo con traducción aprobada; si no, no figura en ese listado ni sitemap.
- Sitemap con `alternates` / `hreflang` (`es-AR`, `pt-BR`, `x-default`).

---

## D1.5 — Onboarding de un tenant · Cerrada

**Datos a recolectar (formulario de onboarding):**

| Bloque | Datos |
|---|---|
| Comercial | Plan, ciclo, add-ons |
| Legal/fiscal | Razón social, CUIT, matrícula del corredor y colegio, dirección |
| Contacto | Emails receptores de leads, teléfono, WhatsApp, redes, horarios |
| Dominio | **Obligatorio** (decisión del alumno: no hay despliegue sin dominio propio). Si el cliente no tiene, se registra antes del onboarding, con el cliente como titular; delegación de DNS |
| Marca | Logo SVG (claro/oscuro), isotipo/favicon, colores, tipografía opcional |
| Imágenes | Fondos de hero (≥1920px), equipo, oficina |
| Textos únicos | Hero, quiénes somos, servicios, legales (términos, privacidad Ley 25.326, cookies) |
| Sitio | Secciones y orden, idiomas |
| Usuarios | Dueño y agentes (nombre, email, rol) |
| **Zona horaria** | Zona horaria de la región de la inmobiliaria (IANA, ej. `America/Argentina/Cordoba`, `America/Sao_Paulo`). Define el corte de los días en métricas, la hora del cron y las fechas del panel (D18) |
| **Email** | Dirección remitente, nombre visible y dirección de respuesta **en el dominio de la inmobiliaria** (D17) |
| Tracking (opcional) | Meta Pixel, GTM, GA4 |

**Paso a paso:**
1. **Comercial:** contrato (incluye cláusula de IP) · pago de setup y alta de suscripción (Mercado Pago).
2. **Aprovisionamiento (script `onboard <slug>`):** crea `Tenant` (`provisioning`) + `TenantSite` validado con Zod · sube assets a Cloudinary (`smartprop/<tenantId>/`) · crea al dueño e invita por email · crea proyecto Vercel con env vars (`REVALIDATE_SECRET` y `SITE_API_KEY` generados y guardados cifrados) · **registra el dominio de email del tenant y crea sus registros DKIM/SPF/DMARC en Cloudflare** (fusionando un SPF existente) · despliegue de **vista previa protegida** (URL de preview de Vercel con protección por contraseña y `noindex`), solo para que el cliente revise. **No hay despliegue de producción sin el dominio propio del cliente.**
3. **Revisión:** el cliente aprueba sobre la vista previa protegida; los ajustes son de configuración (sin redeploy).
4. **Producción:** dominio en Vercel + DNS + SSL + redirect canónico · Search Console · smoke test automático (home 200, sitemap con dominio real, robots de prod, 301 desde vercel.app, lead de prueba recibido, **email de prueba enviado desde el dominio de la inmobiliaria**) · `Tenant` → `active`.

**Ciclo de vida:** `provisioning → active → suspended → canceled` (comportamiento en `suspended`: ver D11).

**Configuración:** `draftConfig` / `publishedConfig` con preview (draft mode de Next) y versionado para rollback.

**Releases de la plantilla:** proyectos piloto siguen `main`; el resto sigue `release`. Release = merge a `main` → verificación en pilotos → fast-forward de `release`. Rollback = script sobre el instant rollback de Vercel.

| Cambio | ¿Redeploy? |
|---|---|
| Colores, logo, fondos, textos, servicios, legales | No (revalidación) |
| Reordenar / activar / desactivar secciones | No |
| Cambio de plan (downgrade oculta, no borra) | No |
| Feature nueva / a medida / bugfix | Sí (pipeline de release) |

---

## D1.6 — Carga inicial de propiedades · Cerrada

- **Manual**, desde el panel. No hay importador ni integración con portales en el MVP.
- **Motivo:** el mercado objetivo son inmobiliarias chicas y regionales, donde Zonaprop no es necesariamente el portal dominante y el volumen de propiedades es manejable.
- **Consecuencia de diseño:** el formulario de alta de propiedad pasa a ser una pantalla crítica. Requisitos derivados: carga múltiple de imágenes con reordenamiento, **duplicar propiedad** como punto de partida, guardado como borrador, validación inline.

---

## D1.7 — Quién edita la configuración del sitio · Cerrada

- **Solo el superadmin (Smart Business)** edita la configuración del sitio desde el backoffice.
- Los cambios pedidos por el cliente después del alta **se cotizan** como servicio.
- El cliente sí gestiona su contenido operativo desde el panel (propiedades, leads, blog si aplica).
- **Consecuencia:** el backoffice de superadmin entra en el alcance del MVP (ver D10).

---

## D2 — Aplicaciones del sistema · Cerrada

**Alternativas evaluadas.**
- Panel dentro de la plantilla del sitio (`(public)` + `(panel)` en cada deploy) → **descartada**: con D1 implicaría N copias del panel, login expuesto en cada dominio de cliente y sesiones en N dominios.
- Tres apps `site` / `panel` / `api` (propuesta IA).
- **Tres apps `site` / `smartprop` / `api`, con el panel integrado al sitio comercial de SmartProp (decisión).**

**Decisión.**

| App | Deploys | Dominio | Contenido |
|---|---|---|---|
| `apps/site` | N (uno por tenant) | dominio del cliente | Plantilla pública con el tema del tenant. Solo tiene un link "Acceso inmobiliarias" que redirige al login de SmartProp |
| `apps/smartprop` | 1 | `smartbusiness.ar` (producto en `/smartprop`) | Sitio comercial (indexable) + panel de las inmobiliarias + backoffice de superadmin |
| `apps/api` | 1 (Railway) | `api.smartbusiness.ar` | Backend compartido: recibe las propiedades, leads y eventos de métricas de los sitios y los sirve al panel filtrados por tenant |

- `apps/smartprop` se organiza en route groups: `(marketing)` indexable, `(panel)` y `(admin)` con `noindex` y `Disallow` en robots. Encaja con la separación público/panel de la skill de frontend.
- **Un solo login** para todos. Después de autenticarse se redirige según el rol: `superadmin → /admin`, usuario de tenant → `/panel`.
- El middleware de Next protege `/panel/*` y `/admin/*` por prefijo y rol. **La autorización real está en la API** (`restrictTo('superadmin')`); ocultar rutas en el front no se considera un control.
- **Usuario ↔ tenant 1:N:** cada usuario pertenece a una sola inmobiliaria (`User.tenantId`). El tenant activo sale de la sesión, nunca de un parámetro del request. El superadmin no tiene tenant.

**Controles derivados (para D8 seguridad).** 2FA obligatorio para `superadmin` · rate limit y bloqueo temporal en el login · auditoría de toda acción de superadmin.

**Consecuencias.**
- El sitio comercial actual (HTML estático en `contexto/web smartbusiness`) se migra a Next dentro de `apps/smartprop`.
- Un cambio en el sitio comercial redespliega el panel (y viceversa). Se acepta: es un solo deploy y Next separa los bundles por ruta.

**Abierto.**
- ~~Dominio definitivo de SmartProp~~ → **Resuelto (Día 10):** dominio `smartbusiness.ar`. SmartProp vive en la ruta `smartbusiness.ar/smartprop` (el alumno la llamó "subdominio"; técnicamente es una **ruta**, lo que conviene para el SEO porque suma autoridad al dominio principal). Rutas: `/smartprop` (producto y planes), `/smartprop/ingresar`, `/smartprop/panel`, `/smartprop/admin`. API en `api.smartbusiness.ar`; **no hay sitios provisorios en subdominios de Smart Business**: todo sitio de una inmobiliaria se publica solo en su dominio propio; emails de cuenta y facturación desde `smartbusiness.ar`.
- ¿Puede el superadmin "entrar como" un tenant (impersonación) para dar soporte? Si sí: solo lectura por defecto, con banner visible y registro en auditoría.

---

## D3 — Métricas · Cerrada (aspecto legal a verificar)

**Alternativas evaluadas.** A. GA4 por tenant + Data API · B. Eventos propios · C. Analytics self-hosted (Umami/Plausible).

**Decisión.** **B: eventos propios** como única fuente de verdad del panel.
- GA4 / Meta Pixel / GTM: opcionales, se inyectan si el tenant los provee; el panel no depende de ellos.
- Search Console: integración en fase 2 (única fuente de "consultas de Google que traen visitas").
- Búsquedas y **búsquedas sin resultados: dentro del MVP**.

**Motivo.** Es la única opción que cruza tráfico con propiedades y leads (embudo por propiedad), y permite diferenciar planes por nivel de información.

### Captura
- Beacon desde el navegador (`navigator.sendBeacon`), porque las páginas ISR no pasan por el servidor en cada visita.
- El beacon va a una ruta del **mismo sitio** (`/api/e`) que reenvía a la API: evita bloqueadores de terceros y el `tenantId` lo agrega el servidor desde `TENANT_ID`, nunca el navegador.
- Tipos de evento: `page_view`, `section_view`, `property_view`, `post_view`, `whatsapp_click`, `instagram_click`, `phone_click`, `contact_click`, `property_share`, `post_share`, `lead_submit`, `search`.
- **Visitas por sección, en dos niveles:**
  - **Página:** dimensión `pageType` (`home`, `listing`, `property_detail`, `blog`, `post_detail`, `services`, `about`, `contact`, `legal`). Se guarda el tipo de página, no la URL.
  - **Bloque:** evento `section_view` cuando un bloque configurable (D1.1) entra en pantalla (IntersectionObserver), una vez por visita. Sirve para recomendarle al cliente qué secciones reordenar.

### Atribución del origen del tráfico
Tres dimensiones jerárquicas:
- **Canal:** `organic_search · paid_search · organic_social · paid_social · ai_assistant · referral · email · messaging · direct`.
- **Plataforma:** `google · bing · instagram · facebook · tiktok · chatgpt · perplexity · gemini · copilot · claude · whatsapp · …`.
- **Campaña:** `utm_campaign`.

Orden de clasificación: **1)** UTM → **2)** IDs de click (`gclid` → Google Ads; `ttclid` → TikTok Ads) → **3)** referrer (dominio → plataforma) → **4)** `direct`.

Limitaciones conocidas:
- Los navegadores internos de Instagram y TikTok suelen borrar el referrer: el tráfico orgánico de esas redes aparece como `direct` si el link no tiene UTM.
- Asistentes de IA: ChatGPT suele agregar `utm_source=chatgpt.com`; Perplexity, Gemini, Copilot y Claude suelen enviar su dominio como referrer. No está garantizado (hay reportes de un período en 2026 en que ChatGPT dejó de enviarlo), así que **el canal `ai_assistant` es un piso, no un total**.
- **La consulta del usuario (lo que escribió en Google o en una IA) nunca llega al sitio.** Las consultas de Google solo se obtienen en forma agregada vía Search Console (fase 2); las IA no ofrecen un equivalente.

**Generador de links con UTM (MVP, en el panel):** la inmobiliaria elige el destino (propiedad, home, etc.) y el canal (bio de Instagram, historia, TikTok, estado de WhatsApp, email) y obtiene el link listo para pegar. Es lo que permite medir el orgánico de redes.

### Métricas derivadas (MVP)
| Métrica | Fuente |
|---|---|
| Leads y operaciones cerradas por canal / campaña | El lead guarda canal, plataforma y campaña + su estado final en el pipeline (D6) |
| Tiempo de primera respuesta a un lead | `lead.createdAt` → primer cambio de estado (D6) |
| Días en el mercado por propiedad | Historial de estados de la propiedad (publicada → vendida/alquilada) |
| Historial de precios vs consultas | `Modification` + resúmenes de métricas |
| Intención de contacto (WhatsApp / formulario / llamada) | `whatsapp_click`, `contact_click`, `phone_click`, `lead_submit` |
| Geografía del visitante (país / provincia) | Headers de geolocalización de Vercel; solo país y región, nunca la IP |
| Página de entrada | Primer `page_view` del visitante en el día |

**Fuera del MVP:** interés en el detalle (fotos de galería vistas, mapa abierto, video reproducido).

### Privacidad (diseño "sin tocar el dispositivo")
- **Sin cookies ni `localStorage`/`sessionStorage`** para analítica.
- Identificador de visitante calculado **en el servidor**: `hash(IP + user-agent + tenantId + sal diaria)`. La sal rota cada 24 h y se descarta; la IP nunca se persiste.
- Consecuencias aceptadas: los visitantes únicos son **por día** (no hay únicos mensuales reales; el mensual muestra visitas) · la atribución de un lead a su sesión funciona dentro del mismo día.
- **Banner de cookies condicional:** el sitio no lo muestra por defecto; **se muestra solo si el tenant activa GA4, Meta Pixel o GTM**.
- La política de privacidad de cada sitio informa la medición propia (transparencia, aunque no requiera consentimiento).

### Filtrado de bots (por capas, en la ingesta)
1. **Ejecución de JS:** el evento solo existe si el navegador ejecutó el script → descarta la mayoría de crawlers.
2. **Señales de visibilidad:** `page_view` se envía con `document.visibilityState === 'visible'` y tras una permanencia mínima (≈1 s).
3. **User-agent:** librería tipo `isbot` (crawlers conocidos, headless).
4. **Frecuencia:** un visitante con más de N eventos/minuto se descarta (umbral a calibrar).
5. **Tráfico interno:** se excluyen previews, draft mode, entornos no productivos y usuarios logueados del panel que abren el sitio.
6. **Spam de referrer:** lista de dominios bloqueados.
- Los eventos rechazados no se guardan, pero se cuentan por motivo y por día (`MetricRejection`) para calibrar los filtros.

### Ingesta y deduplicación
- Validación Zod, rate limit por IP y tenant.
- Mismo visitante + mismo tipo + misma entidad dentro de una ventana corta (≈10 s) = un evento.

### Almacenamiento y retención
- **Crudo** (`Metric`, append-only): retención **30 días**. Sirve para el "hoy" en vivo, para recalcular si falla el cron y para depurar.
- **Resumen diario** (`MetricSummary`, permanente). Dimensiones: `tenant · día · tipo de evento · pageType · sección · propiedad/post · canal · plataforma · campaña · dispositivo · idioma · país · provincia`. Métricas: `count`, `uniqueVisitors`, `entries` (visitas que empezaron en esa página).
- **Regla:** toda segmentación que se quiera consultar después de 30 días **debe ser una dimensión del resumen**; lo que no esté ahí se pierde con el crudo.
- Mensual = suma de días. Contadores de `Property` (`visualizations`, `heat`) se recalculan cada noche desde los resúmenes.

### Búsquedas
- Evento `search` con los filtros aplicados y la cantidad de resultados.
- Resumen diario (`SearchSummary`) por **combinación normalizada en rangos** (operación, tipo, zona, dormitorios, rango de precio) + contador de búsquedas con 0 resultados. Sin rangos, cada precio sería una combinación distinta.
- Panel: "lo que buscan tus visitantes y no tenés".

### Volumen (supuesto)
≈3.000 visitas × 5 eventos ≈ 15.000 filas/mes por tenant; con 50 tenants ≈ 750.000/mes. Con 30 días de retención el crudo se mantiene acotado.

### A verificar (legal)
- **Argentina:** la Ley 25.326 no tiene una regla específica de cookies; el consentimiento se exige para tratar datos personales. El diseño busca no tratar datos personales persistentes, pero **no se encontró guía oficial de la AAIP sobre cookies** y las fuentes secundarias se contradicen. Hay varios proyectos de reforma en el Congreso (2025–2026) que podrían cambiar el panorama.
- **Brasil (LGPD) / UE (GDPR):** pueden aplicar a sitios con i18n orientados a visitantes extranjeros (D1.4). Revisar la guía de cookies de la ANPD.
- Consultar con un abogado antes de lanzar.

---

## D4 — Monorepo y despliegue · Cerrada

**Decisión.** Monorepo con **pnpm workspaces + Turborepo**.

```
smartprop/
├── apps/
│   ├── api/          → Railway (1 deploy)
│   ├── site/         → Vercel (N proyectos, uno por tenant)
│   └── smartprop/    → Vercel (1 proyecto: marketing + panel + admin)
├── packages/
│   ├── shared/       → schemas Zod, DTOs de respuesta, enums, taxonomía de eventos/canales, schema de TenantSite y de cada sección
│   └── config/       → tsconfig, ESLint, Prettier compartidos
└── docs/
```

- **Regla de `shared`:** sin dependencias de framework (ni Sequelize, ni React, ni Express); solo Zod y TypeScript.
- **Motivo:** una sola fuente para validaciones y contratos. El editor de configuración (backoffice) y el render de secciones (sitio) usan el mismo schema; el sitio y la API comparten la taxonomía de eventos.

### Configuración de cada proyecto de Vercel (lo hace el script `onboard`)
| Parámetro | Valor |
|---|---|
| Root Directory | `apps/site` |
| Production Branch | `main` (pilotos) · `release` (resto) |
| Ignored Build Step | `npx turbo-ignore @smartprop/site` → no reconstruye si el commit no tocó `site` ni `shared` |
| Env vars | `TENANT_ID`, `API_URL`, `REVALIDATE_SECRET`, `SITE_API_KEY` |

- **Builds independientes de los datos:** no se prerenderizan propiedades en el build (`generateStaticParams` vacío o solo destacadas); todo se genera con ISR bajo demanda. El build tarda lo mismo con 10 o 500 propiedades y no falla si la API está caída.
- Railway despliega `apps/api` solo cuando cambia esa carpeta (watch paths).
- **Compatibilidad hacia atrás de la API (regla para CLAUDE.md):** durante un canary conviven dos versiones del sitio y una sola API. Los cambios de contrato se hacen en dos pasos: *expand* (agregar sin quitar) → todos los sitios migran → *contract* (quitar lo viejo).

### Liberación — MVP (dos ramas)
1. Push a `main` → API (si cambió), panel y **sitios piloto** (staging + Mohr).
2. Verificación en pilotos (smoke test + revisión manual).
3. `git push origin main:release` (fast-forward) → los N sitios restantes.
4. Rollback: script que llama al instant rollback de Vercel en cada proyecto.

### Liberación — evolución (≈15–20 tenants): GitHub Actions por tandas
- Los proyectos de la rama `release` dejan de desplegarse solos (`Ignored Build Step` siempre omite); **el workflow es el único que despliega**. Los pilotos siguen automáticos desde `main`.
- **Fuente de la lista de destinos:** endpoint de superadmin de la API (`GET /admin/deploy-targets`) → `{ tenantId, vercelProjectId, siteUrl, wave }`.
- **Tandas (`wave`):** 0 = pilotos · 1 = clientes nuevos / de bajo tráfico · 2+ = el resto, en grupos de ~5–10. La tanda se asigna desde el backoffice.
- **Flujo del workflow** (se dispara con push a `release` o manualmente):
  1. **Verificación única:** lint, typecheck, tests, build de prueba.
  2. **Por cada tanda, en orden:** despliega los proyectos de la tanda en paralelo (`vercel deploy --prod`; el build corre en Vercel, Actions solo orquesta).
  3. **Smoke test por sitio:** home 200, una propiedad 200, `sitemap.xml` con el dominio real, `robots.txt` de producción, ingesta de un evento de prueba, y **header `x-smartprop-version` igual al commit liberado** (confirma que la versión nueva está viva).
  4. **Compuerta:** si un sitio falla → rollback de la tanda, se cancelan las tandas siguientes y se notifica. Opcional: aprobación manual entre tandas (GitHub Environments con revisor requerido).
- **Registro:** tabla `Deployment (tenantId, version, wave, status, startedAt, finishedAt)`. El backoffice muestra qué versión de la plantilla corre cada cliente.
- **Secretos:** `VERCEL_TOKEN` (token de equipo) en los secretos de GitHub; token de superadmin de la API para leer los destinos.

**A verificar.** Límite de builds concurrentes del plan de Vercel (define cuánto tarda una liberación completa) · minutos de GitHub Actions del plan (bajo, porque el build corre en Vercel) · cómo consumen `shared` Next (`transpilePackages`) y la API en producción (posible compilación con `tsup`).

---

## D8 — Arquitectura frontend y stack del sitio público · Cerrada

**Alternativas.** Arquitectura del PDF del panel (`types/api|domain|ui` + `lib/`, tres capas: API DTO → Domain → UI DTO) vs estructura por módulos de la skill de frontend.

**Decisión.** Estructura por módulos de la skill, con **dos capas**:
```
DTO de respuesta (packages/shared) → [view mapper opcional en el módulo] → componente
```
- **Motivo:** la API es propia, vive en el mismo repo y comparte los tipos, así que su contrato ya es el modelo de dominio. Tres capas = tres tipos y dos mappers por entidad sin beneficio. Cuanto menos desfase entre DTOs, mejor.
- **Se conserva del PDF:** los componentes solo renderizan; un componente no recibe el DTO crudo cuando hay transformaciones de presentación (precio con moneda, fechas, etiquetas de estado) → view mapper.

**Estructura.**
- `apps/smartprop`: `app/(marketing)`, `app/(panel)/panel/...`, `app/(admin)/admin/...` · `modules/{property, lead, metric, user, tenant-site, billing, auth, utm-builder}/{components, actions, views, hooks}` · `lib/api/` · `components/ui/` (shadcn).
- `apps/site`: `app/[locale]/...` (next-intl) · `modules/{property, lead, search}/components/public` · `sections/<key>/` (un componente por sección; su schema en `shared`) · `lib/api/` · `lib/tracking/` (beacon de D3).

**Estado.** Sin Redux. React Hook Form para formularios, Server Components para datos, Context liviano para la sesión. Filtros del sitio en la URL (`searchParams`): indexables y compartibles.

**Caché del sitio.** Fetch etiquetados por tenant (`tenant:<id>:listings`, etc.) para que la revalidación de D1 invalide solo lo que cambió. El panel es dinámico (sin ISR).

### Stack de `apps/site` (prioridad: SEO + atractivo + rendimiento)
| Capa | Elección |
|---|---|
| Renderizado | Server Components por defecto; `'use client'` solo en lo interactivo |
| Estilos | Tailwind + variables CSS con el tema del tenant (inyectadas en `:root`) |
| Primitivos interactivos | shadcn/Radix solo donde aporta accesibilidad: filtros (Select, Popover), menú móvil (Sheet), galería (Dialog + Carousel/Embla), Accordion |
| Secciones | Componentes propios con diseño cuidado |
| Imágenes | `next/image` con loader de Cloudinary |
| Fuentes | `next/font` |
| Mapa | **Leaflet** (D17) con proveedor de teselas comercial y carga diferida |
| Animaciones | CSS (transiciones, `@starting-style`, view transitions). **Se elimina framer-motion** |
| i18n | next-intl |

**Criterios de aceptación.** Core Web Vitals "bueno" en mobile (LCP < 2,5 s · INP < 200 ms · CLS < 0,1) · Lighthouse ≥ 90 en Performance, SEO y Accesibilidad para home y detalle de propiedad · JS inicial de la home ≤ 100 KB comprimido (a calibrar).

**Template v2.** Se reescribe desde cero en TypeScript dentro de `apps/site`. **Solo se conserva el diseño visual** (y assets). El diseño se rehace en Figma como parte de los wireframes/prototipo del Día 7.

---

## D5 — Alcance del MVP · Cerrada (MVP-A)

**Decisión final.** Se libera **MVP-A (comercial)**: sitio, CRM, métricas, blog, mapa, i18n, backoffice y sitio comercial. Con esto se hace el onboarding de las 3 inmobiliarias. La **gestión inmobiliaria** queda para una etapa posterior, que se desarrollará con el feedback de los pilotos y formará parte del **plan 2 o 3**. Su diseño completo está documentado en [`gestion-inmobiliaria.md`](gestion-inmobiliaria.md) para revisarlo al llegar a esa etapa.

**Planes (cerrado).**
| | **Base** | **Premium** | **Pro** | **Full** |
|---|---|---|---|---|
| Sitio, propiedades, mapa, blog | ✅ | ✅ | ✅ | ✅ |
| CRM de leads, carga manual, visitas | ✅ | ✅ | ✅ | ✅ |
| Usuarios ilimitados | ✅ | ✅ | ✅ | ✅ |
| Generador de UTM | ✅ | ✅ | ✅ | ✅ |
| Métricas generales (visitas, más vistas, leads, intención de contacto, blog) | ✅ | ✅ | ✅ | ✅ |
| Búsquedas sin resultados: top 5 | ✅ | — | — | — |
| Búsquedas sin resultados: detalle completo | — | ✅ | ✅ | ✅ |
| Métricas segmentadas (canal, plataforma, campaña, geografía, secciones, página de entrada) | — | ✅ | ✅ | ✅ |
| Embudo por propiedad, tiempo de respuesta, días en el mercado, motivos de pérdida | — | ✅ | ✅ | ✅ |
| Segundo idioma (i18n) | — | ✅ | ✅ | ✅ |
| Gestión inmobiliaria (etapa posterior) | — | — | ✅ | ✅ |
| Informe de mercado de su zona (D13, futuro) | — | — | ✅ | ✅ |
| Alertas para visitantes (futuro) | — | — | ✅ | ✅ |
| IA: bot de WhatsApp, insights, blog y traducción automáticos | — | — | — | ✅ |
| Prioridad en features a medida | — | — | — | ✅ |

- **Lanzamiento:** se venden solo **Base y Premium**. Pro y Full aparecen como "Próximamente" en el sitio comercial.
- **Implementación:** cada funcionalidad es una clave en `packages/shared` (ej. `metrics.segmented`, `search.unmet.full`, `i18n`); cada plan tiene su lista; la API la verifica con `requireFeature('...')`. Al contratar se guarda `featuresSnapshot` (cambiar un plan no afecta a quien ya lo tiene). Add-ons y features a medida (D1.1) se suman encima.
- Las **alertas para visitantes** quedan como funcionalidad futura del plan Pro (fuera del MVP-A).

**Pendiente.** Precios (D14).

> El resto de esta sección conserva el historial de la discusión.

### Historial de la discusión

**Objetivo del MVP (cerrado).** Onboarding de **3 inmobiliarias** en producción al terminar el MVP. Criterios de soporte: tenant online en ≤ 7 días desde el formulario · lead notificado en < 1 min · alta de propiedad completa en < 5 min · el piloto responde "de dónde vienen mis consultas" desde el panel.

**Incluido (cerrado).**
- Sitio: home con secciones configurables, listado con filtros, detalle, **vista de mapa**, páginas institucionales y legales, 410, SEO técnico, tracking, formulario de lead con consentimiento.
- **i18n completo** (rutas con locale, `ListingTranslation`, contenido por idioma), aunque al principio no se use. La traducción **automática con IA queda fuera** (IA fuera del MVP): la traducción es manual.
- **Blog:** la inmobiliaria publica contenido para SEO; métricas por post de **visualizaciones, interacciones y compartidos**. Si el cliente no lo quiere, lo desactiva (D1.1).
- Panel: propiedades, CRM de leads con aviso por email, métricas (D3), generador de UTM, usuarios.
- Backoffice: tenants, editor de `TenantSite`, features, auditoría, 2FA, script `onboard`.
- Sitio comercial de SmartProp.
- ~~**Gestión inmobiliaria** (alquileres, ventas, contratos, comisiones, gastos), "completa", excepto facturación electrónica.~~ → Movida a una etapa posterior (ver decisión final arriba).

**Fuera del MVP (cerrado).** Toda integración con **IA** (pasa al plan superior) · facturación electrónica (ARCA) · Search Console · publicación en portales · Meta/Google Ads · liberación por tandas.

**Planes.** Se mantienen **4 planes**; el superior es el que incluye IA. Falta definir qué incluye cada uno (en particular, en qué plan entra la gestión).

### Gestión inmobiliaria — propuesta de la IA (pendiente de validación)
Basada en relevamiento de software argentino de administración de alquileres (Ubiquo, Cuadra, Rentik, Habita, Inmosoft, Rentaloop, entre otros) y de referentes internacionales (AppFolio, Buildium), y del marco vigente (DNU 70/2023: índice y periodicidad de ajuste libres entre las partes).

| # | Módulo | Contenido |
|---|---|---|
| G1 | Personas | Entidad única con roles: propietario, inquilino, garante, comprador, proveedor. DNI/CUIT, contacto, CBU |
| G2 | Inmueble vs publicación | Separar el **inmueble** (activo en cartera, con propietarios y % de titularidad) de la **publicación** (oferta de venta o alquiler en el sitio) |
| G3 | Autorizaciones | Mandato de venta/alquiler: exclusividad, vencimiento, comisión pactada |
| G4 | Contratos de locación | Tipo (vivienda, comercial, temporario), partes, plazos, monto y moneda, índice (ICL, IPC, CER, UVA, CAC, fijo, escalonado), periodicidad, desfase, día de vencimiento, punitorios, depósito, garantías, honorarios, renovación y rescisión |
| G5 | Cuotas | Generación mensual: alquiler + expensas + impuestos/servicios a cargo del inquilino + cargos programados − descuentos + punitorios |
| G6 | Ajustes por índice | Índices desde BCRA (ICL) e INDEC (IPC), cálculo, vista previa, aviso al inquilino, historial |
| G7 | Cobranzas | Pagos totales o parciales, medio de pago, imputación, recibo PDF numerado (no fiscal) |
| G8 | Cuentas corrientes | Inquilino y propietario. Movimientos inmutables: no se editan ni borran, se revierten |
| G9 | Liquidaciones a propietarios | Cobrado − honorarios de administración − gastos a cargo del propietario = a transferir. PDF y estado |
| G10 | Caja | Ingresos y egresos por cuenta (efectivo, banco), separando **fondos de terceros** de **fondos propios** |
| G11 | Gastos | De la inmobiliaria y de los inmuebles (a cargo de quién), proveedores, comprobantes |
| G12 | Operaciones de venta | Reserva → seña/boleto → escritura; montos, fechas, escribanía, documentos; vinculada al lead (D6) |
| G13 | Comisiones | Por operación (comprador/vendedor, honorarios de alquiler), reparto entre agentes, operaciones compartidas con otras inmobiliarias, liquidación a agentes |
| G14 | Vencimientos y alertas | Fin de contrato, próximos ajustes, mora, garantías/seguros, autorizaciones vencidas |
| G15 | Reclamos y mantenimiento | Incidencia, proveedor, presupuesto, a cargo de quién |
| G16 | Documentos | Contratos, DNI, comprobantes: almacenamiento **privado** con URLs firmadas (no Cloudinary público) |
| G17 | Reportes | Morosidad, contratos vigentes y montos, liquidaciones, caja, comisiones, ingresos de la inmobiliaria |

**Candidatos a quedar fuera aun con gestión "completa":** cobro online / cuenta recaudadora · portal de propietarios e inquilinos · firma electrónica · conciliación bancaria automática · envíos masivos por WhatsApp · contabilidad formal (plan de cuentas, balances).

**A verificar.** Vigencia del DNU 70/2023 al momento de lanzar (hay demandas judiciales) · fuente programática del ICL (el BCRA lo publica en archivos y comunicaciones "B"; no se confirmó un endpoint de API) y del IPC · reglas de honorarios por jurisdicción (Colegio de Corredores de Entre Ríos, Ley 9739; en CABA el inquilino no paga honorarios) · tratamiento de fondos de terceros con un contador.

---

## D12 — Inmueble vs publicación · Cerrada (confirmada por el alumno el 2026-11-09)

**Problema.** Hoy `Property` mezcla el activo ("el departamento") con el aviso ("lo que muestro en la web"). El panel actual resuelve "bajar del sitio sin borrar" con un flag de activa/inactiva, que cubre ese caso pero no estos:
- Un inmueble con **aviso de venta** y a la vez **contrato de alquiler** vigente.
- Un inmueble ofrecido en **venta y en alquiler** a precios distintos.
- El **historial**: publicado en venta en 2025, retirado, publicado en alquiler en 2026.
- Métricas y leads atribuidos a **cada aviso**, no a la mezcla.
- (Etapa de gestión) un inmueble administrado que **nunca se publicó**.

**Propuesta.**
- **`Property` (inmueble):** dirección, ubicación, características, ambientes, superficie, fotos, propietarios (etapa de gestión). Existe aunque no se publique.
- **`Listing` (publicación):** pertenece a un `Property`. Operación (`sale | rent | temporary`), precio y moneda, expensas, título y descripción comercial (con traducciones), slug, destacada, y **estado**:
  - `draft` → no visible.
  - `published` → visible en el sitio.
  - `paused` → **es el "desactivar" actual**: se baja del sitio sin borrar nada; la URL responde 404 y sale del sitemap; se puede volver a publicar.
  - `closed` (`sold | rented`) → baja definitiva: 410 (D1.3).
- Una publicación por operación: si se ofrece en venta y en alquiler son dos `Listing` con dos URLs (mejor SEO: `/venta/...` y `/alquiler/...`); cada una enlaza a la otra.
- Los eventos de métricas (D3) y los leads (D6) referencian el **`listingId`**; el `propertyId` se deriva.
- **En el panel del MVP-A se ve como una sola pantalla "Propiedad"**: al cargarla se crean el inmueble y su publicación. El usuario no ve la separación hasta que la necesite (segunda operación o etapa de gestión).

**Motivo.** Hacer la separación ahora cuesta poco; hacerla con datos en producción obliga a migrar URLs, métricas y leads.

---

## D6 — Pipeline de leads · Cerrada

**Modelo.**
```
Contact   (persona; deduplicación por tenant + email o teléfono normalizado E.164)
  └─ Lead  (oportunidad: interés concreto, listingId opcional, agente asignado, estado, atribución)
       └─ LeadActivity  (consulta recibida, nota, llamada, cambio de estado, visita)
```
- Si la misma persona vuelve a escribir, se suma la consulta a su línea de tiempo; se abre un lead nuevo solo si es sobre otra publicación.
- `Contact` evoluciona a la `Persona` (G1) de la etapa de gestión.
- Cada lead guarda la atribución del momento: canal, plataforma, campaña, página de entrada, idioma (D3).

**Estados.** `new → contacted → visit_scheduled → visited → negotiating → won | lost`.
- Motivos de pérdida: precio, ubicación, financiación, no respondió, operó en otro lado, otro.
- Cada cambio de estado se registra con fecha y usuario → tiempo de primera respuesta y conversión por canal (D3).
- "Visto" no es un estado: es `seenAt`.

**Orígenes.** Formularios del sitio (automático) · **carga manual** por el agente para consultas por WhatsApp, teléfono u oficina (origen y publicación seleccionables).
- Limitación conocida: si la carga manual se usa poco, las métricas de conversión subestiman a WhatsApp. La pantalla de alta rápida debe pedir el mínimo (nombre, teléfono, origen, publicación).

**Visibilidad.** **Todos los usuarios de la inmobiliaria ven todos los leads.** El panel ofrece el filtro "Mis leads". Todo cambio queda en `LeadActivity` (quién y cuándo).

**Asignación y avisos.** Por defecto, al agente responsable de la publicación; si no tiene, bandeja "sin asignar". Email al asignado (o a los administradores) en < 1 min. **Email automático de confirmación al visitante.** Reparto por turnos: fase posterior.

**Visitas.** Agenda simple desde el lead (fecha, publicación, agente) + lista de próximas visitas. Google Calendar: fase 2.

**Protección del formulario.** Honeypot · rate limit por IP · Cloudflare Turnstile invisible.

**Privacidad (Ley 25.326).** Consentimiento con texto versionado (versión y fecha aceptadas) · supresión/anonimización a pedido · **leads perdidos o inactivos se anonimizan a los 24 meses** (las métricas agregadas se conservan).

---

## D7 — Monedas · Cerrada

**Decisión final de la suscripción.** Solo **ARS con Mercado Pago** (suscripción con débito automático, ajuste trimestral por IPC). **El cobro en USD queda fuera.** El modelo guarda igual un `paymentProvider` para poder sumar medios en el futuro (por ejemplo Paddle si aparecen clientes del exterior).

> Historial de la discusión:

**Publicaciones (cerrado).**
- Moneda por publicación: **ARS, USD, BRL, EUR** (como en el v2; BRL y EUR son útiles para sitios con i18n en zonas turísticas o limítrofes).
- Flag **`priceVisible`** ("Consultar precio").
- Expensas en ARS.
- Filtro de precio **sin conversión**: el visitante elige la moneda y ve las publicaciones en esa moneda.
- Montos como enteros en la unidad mínima.

**Suscripción a SmartProp.**
- **Cerrado:** precio en **ARS con ajuste trimestral por IPC**, cobrado con Mercado Pago (suscripciones). El setup se cobra una sola vez.
- **Cerrado:** existe además un **arancel en USD** como alternativa de pago.
- **Abierto:** con qué medio se cobra el arancel en USD (ver análisis abajo).

**Análisis de la IA sobre el cobro en USD (2026-11-09).**
| Opción | Situación | Comentario |
|---|---|---|
| Stripe directo | Según la mayoría de las fuentes, **no admite empresas con sede en Argentina** | Requiere una LLC en EE. UU. (Stripe Atlas o similar) + cuenta bancaria en EE. UU. y luego traer los fondos. Costo y complejidad legal/contable |
| Merchant of Record (Paddle, Lemon Squeezy) | Venden en tu nombre y liquidan impuestos; ~5% + USD 0,50 por transacción. Lemon Squeezy lista Argentina para pagos bancarios (página antigua) | Pensados para vender **a clientes del exterior**. A un cliente argentino le llega una factura extranjera: no le sirve como crédito fiscal y su tarjeta puede sumar percepciones (situación 2026 contradictoria entre fuentes) |
| **Transferencia bancaria en USD** a una cuenta en dólares de Smart Business, con factura local | Disponible ya | Para pocos clientes argentinos es lo más simple: sin comisiones de pasarela, factura válida para el cliente. Conciliación manual |

**Recomendación de la IA:** para clientes argentinos, USD por **transferencia bancaria** (y ARS por Mercado Pago). Recién si aparecen clientes **del exterior**, evaluar un Merchant of Record (Paddle) antes que montar una LLC para Stripe.

**A verificar.** Disponibilidad real de Stripe en Argentina (página oficial de países) · que Mercado Pago permita actualizar el monto de una suscripción por API (ajuste por IPC) · tratamiento fiscal con un contador.

---

## D9 — Ubicaciones compartidas · Cerrada

**Decisión.** Combina la idea del alumno (seed inicial + carga por la inmobiliaria con aviso para revisar) con la propuesta de la IA:
1. **Seed inicial** de las provincias donde se lanza el producto, tomando provincias, departamentos y localidades de la **API Georef** (no a mano). Se amplía al sumar provincias.
2. **Sugerencias al cargar:** búsqueda tolerante a acentos, mayúsculas y errores de tipeo (`unaccent` + similitud por trigramas `pg_trgm` en Postgres) sobre las ubicaciones existentes.
3. **Si no existe, la inmobiliaria la crea** y **puede usarla de inmediato** (no se bloquea su trabajo). Queda en estado `pending_review`.
4. **Aviso al superadmin** (email + bandeja en el backoffice) con lo cargado y los parecidos existentes.
5. El superadmin puede **aprobar**, **corregir** o **fusionar** con una existente. La fusión reasigna todas las referencias (inmuebles, búsquedas, resúmenes de métricas) y deja un alias para que la búsqueda por el nombre viejo siga funcionando.

**Se mantiene.** Tablas globales + filtro del sitio con las ubicaciones donde el tenant tiene publicaciones activas.

### Historial

**Corrección del alumno.** Las tablas de ubicación (país, provincia, ciudad, barrio) **ya son compartidas** entre todas las inmobiliarias: son las únicas tablas globales. El filtro dinámico del sitio consulta **las ubicaciones donde la inmobiliaria tiene publicaciones activas**. La IA había asumido erróneamente que eran por tenant.

**Se mantiene (cerrado).** Tablas globales + filtro basado en ubicaciones con publicaciones activas. La consulta se cachea con el tag del tenant y se revalida cuando cambia una publicación (D1, D8).

**Propuesta de la IA (pendiente).** El riesgo que sigue vigente es **quién crea las filas**: si cualquier inmobiliaria puede crear una ciudad o barrio, los duplicados ("CABA" / "Capital Federal") afectan **a todas**, porque las tablas son compartidas.
- Provincias, departamentos y localidades: se importan de la **API Georef** (fuente oficial) y nadie las crea a mano.
- Barrios: la inmobiliaria puede proponer uno nuevo; el sistema sugiere los parecidos antes de crearlo y el superadmin puede fusionar duplicados.
- Coordenadas con pin en el mapa; flag `showExactLocation` (ubicación aproximada para quien no quiere mostrar la dirección exacta).

### Ampliación de D9 — Provincias de lanzamiento, fuente de Brasil y visibilidad de barrios pendientes · Cerrada (confirmada por el alumno el 2026-11-12)

**Decisión.**
1. **Provincias del seed inicial (Argentina, API Georef):** Entre Ríos, Santa Fe, Córdoba y Misiones.
2. **Brasil:** estados de **Santa Catarina, Rio Grande do Sul y Paraná**. Georef es solo argentina, así que la fuente oficial de Brasil es la **API de Localidades del IBGE**. Equivalencia con el modelo (`País → Provincia → Departamento → Localidad`): **estado (UF) → provincia**, **microrregión → departamento**, **município → localidad**. Nadie los crea a mano. Los barrios (`bairros` y barrios argentinos) los proponen las inmobiliarias, como en D9.
3. **Snapshot versionado:** los datos se cargan desde un snapshot versionado dentro del repo (generado una vez por un script contra las APIs públicas de Georef e IBGE; las pruebas usan solo el snapshot y los fakes, nunca las APIs reales). Se amplía al sumar provincias o estados.
4. **Visibilidad de un barrio `pending_review`:** hasta que el superadmin lo apruebe, lo ven (y se sugiere en las búsquedas) **solo la inmobiliaria que lo creó y el superadmin**; las demás ven únicamente los aprobados. Se implementa con una política RLS por `createdByTenantId` (los catálogos siguen siendo tablas globales). Al aprobarse, pasa a ser visible para todas; al fusionarse, queda como alias del barrio destino.
5. **Idioma de los nombres:** el nombre oficial de la fuente (sin traducir); la búsqueda es tolerante a acentos, mayúsculas y errores de tipeo (`unaccent` + `pg_trgm`).

6. **Brasil queda fuera de M2 (decisión del alumno, 2026-11-12).** La API del IBGE no es alcanzable desde el entorno de desarrollo y el alumno resolvió cerrar M2 solo con Argentina. Santa Catarina, Rio Grande do Sul y Paraná se cargan en un hito posterior con `node scripts/snapshots/build-geo-snapshot.mjs` (el modelo, la equivalencia estado→provincia, microrregión→departamento, município→localidad, el seed y las pruebas ya lo soportan; la prueba del snapshot exige los tres estados en cuanto el archivo declara la fuente IBGE).

**Motivo.** Cubrir la región donde se lanza el producto (incluido el sur de Brasil) con fuentes oficiales, y evitar que una inmobiliaria vea las zonas que otra está cargando (información comercial).

---

## D10 — Roles · Cerrada

Usuarios ilimitados por inmobiliaria. Un solo dueño por inmobiliaria. Control de permisos en la API (`restrictTo`).

| Acción | Dueño | Admin | Agente |
|---|---|---|---|
| Ver y gestionar propiedades, leads, blog y métricas | ✅ | ✅ | ✅ |
| Eliminar o archivar publicaciones | ✅ | ✅ | ❌ |
| Invitar y desactivar usuarios | ✅ | ✅ | ❌ |
| Ver la suscripción y los pagos | ✅ | ✅ | ❌ |
| Transferir la titularidad de la cuenta | ✅ | ❌ | ❌ |

`superadmin`: rol global de Smart Business (D2).

---

## D11 — Suspensión por falta de pago · Cerrada (detalles a confirmar)

**Decisión del alumno.**
| Día | Qué pasa |
|---|---|
| 0 | Falla el cobro; Mercado Pago reintenta; email al dueño |
| 7 | **Se bloquea el acceso al panel** |
| 15 | **Se bloquea el sitio** |
| 30 | **Se elimina el proyecto de Vercel** |
| hasta 180 | **Los datos no se modifican.** Si vuelve a contratar, recupera todo, incluidas las métricas viejas, con un hueco en el período sin servicio |

**Detalles confirmados.**
- **Panel bloqueado (día 7):** la **única** pantalla disponible es la de pago.
- **Leads y métricas:** los avisos de leads por email y la carga de métricas siguen funcionando **hasta que se bloquea el sitio** (día 15).
- **Sitio bloqueado (día 15–30):** página "temporalmente no disponible" con el teléfono de la inmobiliaria y respuesta **503 + `Retry-After`**.
- **Día 30:** se avisa al cliente que su dominio (es suyo, D1.5) dejará de mostrar el sitio.
- **Reactivación:** se vuelve a correr `onboard` sobre el tenant existente (recrea el proyecto de Vercel y el dominio).
- Los pilotos sin costo están exentos.

**Borrado de datos (día 180).**
- Durante los 180 días se usa **soft delete** (los datos quedan marcados, no se muestran ni se procesan).
- Al vencer el plazo, los **datos personales** (leads, contactos, usuarios, consentimientos) se **anonimizan de forma irreversible** o se borran. El soft delete solo no alcanza: la Ley 25.326 (art. 4 inc. 7) exige destruir los datos cuando dejan de ser necesarios. Los datos anonimizados dejan de ser personales y pueden conservarse.
- Se conservan: resúmenes de métricas (ya son agregados), inmuebles y publicaciones sin datos de personas.
- **Requisito contractual:** SmartProp trata los datos por cuenta de la inmobiliaria. Según el art. 25 de la Ley 25.326, al terminar el servicio los datos deben destruirse, salvo **autorización expresa** del cliente para conservarlos (hasta **2 años**) ante la posibilidad de una nueva contratación. Los términos del servicio deben incluir esa autorización para los 180 días.

**Exportación de datos (cerrada).** El cliente **puede exportar** sus datos (propiedades, publicaciones, leads, posts) a pedido durante los 180 días posteriores a la baja. Los pedidos de titulares de datos (acceso, rectificación, supresión) se atienden sin costo en cualquier momento.

**Cláusulas que deben figurar en los TyC (aceptados con checkbox al contratar).**
1. Autorización expresa para conservar los datos 180 días después de la baja (art. 25, Ley 25.326).
2. Derecho del cliente a exportar sus datos durante ese plazo.
3. Atención sin costo de pedidos de titulares de datos.
4. Anonimización irreversible de datos personales al vencer el plazo.
5. Licencia de uso de datos agregados y anonimizados a favor de Smart Business (D13).

> Historial de la discusión:
- Postura inicial del alumno: no hay exportación automática; si el cliente la quiere, la pide y la paga como extra.
- Análisis de la IA: no se encontró una prohibición explícita de cobrarla en una relación B2B, pero (1) la inmobiliaria es la responsable de los datos de sus leads y necesita acceder a ellos para responder a los pedidos de sus titulares; (2) retener los datos como forma de presión puede considerarse una cláusula abusiva y, comercialmente, juega en contra ("si me voy, pierdo todo" es una objeción de venta). **Recomendación:** exportación básica (CSV de propiedades, leads y posts) **sin costo a pedido** durante los 180 días, y cobrar como extra la **migración asistida** a otro sistema. **A validar con un abogado.**

---

## D13 — Uso de datos agregados por Smart Business · Cerrada (a validar legalmente)

**Objetivo del alumno.** Ser dueño de la información que genera la plataforma para capitalizarla en el futuro (análisis de mercado, etc.), anonimizada.

**Límite legal.** Respecto de los **datos personales** (leads, contactos, visitantes), Smart Business es quien los trata **por cuenta** de la inmobiliaria: según el art. 25 de la Ley 25.326 no puede usarlos para un fin propio distinto al del servicio. Por eso:
- **No** se usan datos personales para fines propios, ni siquiera "internamente".
- **Sí** se pueden usar datos **agregados y anonimizados**, que dejan de ser datos personales (la ley define la "disociación de datos" en su art. 2), si los TyC otorgan una **licencia** para ese uso.

**Decisión.** En lugar de "propiedad" de los datos del cliente (que generaría rechazo y choca con la ley), los TyC otorgan a Smart Business una **licencia perpetua, no exclusiva e irrevocable** para crear y explotar **datasets agregados y anonimizados**, que se conserva aunque el cliente se dé de baja. Los datos del cliente siguen siendo del cliente.

**Dataset de mercado (diseño).**
- Se construye **de forma continua** (no solo al dar de baja) mediante un proceso nocturno separado, en un esquema propio (`market.*`) que no contiene identificadores de tenants ni de personas.
- Dimensiones: provincia · localidad · barrio · tipo de inmueble · operación · ambientes/dormitorios (rangos) · mes.
- Métricas: precio mediano y por m² (por moneda) · stock publicado · días en el mercado · altas y bajas · demanda de búsqueda y demanda insatisfecha (D3) · visitas por zona · origen de la demanda (país/provincia del visitante).
- **Umbrales anti-reidentificación:** una celda solo se publica o usa si agrega **al menos 3 inmobiliarias y 10 publicaciones** (umbrales a calibrar). Así ningún dato revela el negocio de una inmobiliaria concreta.
- **Regla de competencia:** los clientes son competidores entre sí. Nunca se muestra a una inmobiliaria información que permita inferir datos de otra.

**Oportunidad comercial (futuro).** Informes de mercado por zona ("precio por m² en Crespo", "qué se busca y no hay") como funcionalidad de los planes superiores o como producto aparte.

**Consultoría a terceros (decisión del alumno).** Se podrá vender como consultoría o informes a terceros (desarrolladores, inversores, municipios, entidades financieras), por ejemplo **dónde y qué busca la gente**. Condiciones:
- La licencia de los TyC debe mencionar **explícitamente la comercialización a terceros** de datos agregados y anonimizados (no basta con "uso interno").
- Solo datos del dataset `market.*` con los umbrales aplicados. Los eventos de búsqueda ya no contienen datos personales por diseño (D3: sin cookies ni IP guardada).
- **Tensión comercial a gestionar:** los datos salen de los sitios de los clientes y podrían servir a sus competidores. Mitigación propuesta: transparencia en los TyC y un beneficio para los clientes (por ejemplo, el informe de su zona incluido en su plan).
- **Honestidad metodológica:** los informes reflejan el tráfico de los sitios de clientes de SmartProp, no todo el mercado. Cada informe debe declarar su muestra y su método.

**Transparencia.** La política de privacidad de cada sitio informa que se elaboran estadísticas agregadas y anónimas.

**A validar con un abogado.** Redacción de la licencia en los TyC · alcance de la "disociación" · si los datos agregados de inmuebles (no personales) requieren algún resguardo adicional.

---

## D14 — Precios y arancel de onboarding · Cerrada (valores a calcular)

**Decisión del alumno.** Se mantiene el **descuento en llamada**: el setup tiene un precio con descuento si se contrata en la llamada y un precio sin descuento fuera de ella. Se descarta la propuesta de la IA (validez de 7 días / Programa Fundadores).

**Resguardos para que el esquema se sostenga (aporte de la IA).**
- **El precio sin descuento tiene que ser real:** es el que paga quien contrata sin llamada (por ejemplo, desde el formulario del sitio comercial). Si nadie lo paga nunca, funciona como precio ficticio.
- **Regla igual para todos:** mismo descuento, misma ventana (por ejemplo, durante la llamada o dentro de las 48 h siguientes, por escrito en la propuesta). Sin excepciones caso por caso.
- **Ambos precios publicados** en el sitio comercial, con el descuento explicado. La transparencia neutraliza el riesgo de que las inmobiliarias comparen y se sientan engañadas.
- Los valores se calculan con el método propuesto: setup por horas reales medidas en los pilotos × valor hora; abono validado con los 3 pilotos dentro del rango de mercado. Ajuste trimestral por IPC.

> Historial de la discusión:

**Planteo del alumno.** El PDF original fija un setup por plan con dos precios: "en llamada" (más barato) y "off-call", para que el descuento en la llamada genere urgencia.

**Datos de mercado (búsqueda 2026-11-09).** Escasos y no oficiales: un artículo (Develop Argentina, marzo 2026) ubica el software de gestión inmobiliaria entre **$20.000 y $100.000 ARS/mes**; Tokko Broker figura "desde EUR 39/mes por agente" (estimación de un blog). No se encontraron precios confiables de sitios web para inmobiliarias en Argentina.

**Propuesta de la IA.**
- **Setup por costo:** horas reales de un onboarding con el script (revisión del formulario, assets, textos, configuración, DNS, Search Console, smoke test, capacitación) × valor hora. Estimación a medir con los pilotos: Base ≈ 6–8 h; Premium ≈ 8–12 h (traducción de textos y legales si usa segundo idioma).
- **Abono:** hipótesis dentro del rango de mercado, **a validar con los 3 pilotos** (preguntando disposición a pagar antes de fijarlo).
- **Urgencia sin descuento ficticio:** en lugar de "precio en llamada vs precio off-call", una **propuesta escrita con validez de 7 días** después de la demo, y un **Programa Fundadores** para las primeras 10 inmobiliarias (setup bonificado, abono congelado 12 meses sin ajuste por IPC, a cambio de feedback mensual y testimonio). La escasez es real y cuenta una historia ("sos de las primeras").
- **Motivos:** (1) en un mercado regional chico las inmobiliarias se conocen y comparan precios: un "precio de lista" que nadie paga se descubre rápido y daña la confianza; (2) la lógica de "en llamada más barato" está invertida en costos: la llamada consume más tiempo tuyo; (3) un precio de referencia que no se cobra realmente puede considerarse engañoso según la normativa de lealtad comercial (a verificar).

**Pendiente.** Elección del esquema de urgencia · valores definitivos tras validar con los pilotos.

---

## D15 — Decisiones derivadas de los diagramas de lógica · Cerrada (confirmada por el alumno)

Surgieron al modelar los flujos en [`diagramas.md`](diagramas.md) (v0.1):
1. **Patrón outbox** para efectos secundarios (emails, revalidaciones, avisos al superadmin): el job se inserta en la misma transacción que el dato principal y un worker lo procesa con reintentos. Garantiza que no se pierdan leads ni se dupliquen emails.
2. **Una publicación cerrada (vendida/alquilada) no se reabre:** si el inmueble vuelve al mercado se crea una publicación nueva con URL nueva (la anterior ya respondió 410).
3. **Recursos de otro tenant responden 404, no 403**, para no revelar que existen.
4. **Bot detectado en el formulario de leads → 200 simulado** (no se guarda, se cuenta): el bot no aprende que fue detectado.
5. **Panel bloqueado por falta de pago → 403 con código de error propio `SUBSCRIPTION_BLOCKED`** que el front traduce a la pantalla de pago. *(Se resolvió la alternativa 402/403 en la revisión del Día 9, RT-04: 402 es un código reservado y poco soportado por clientes HTTP.)*
6. **Script `onboard` idempotente y re-ejecutable:** guarda el progreso por paso y retoma desde el último exitoso.
7. **El borrado de eventos crudos solo ocurre si existe el resumen** de esos días.
8. **Fallback del formulario:** si la API no responde, el sitio muestra los botones de WhatsApp y teléfono.

---

## D16 — Decisiones del modelo de datos · Cerrada

**Confirmadas por el alumno:** 2, 3, 5, 6, 7, 8 (el punto 1, PostgreSQL, se presentó sin objeciones). **Confirmadas tras explicación:** 4 (enums en código, con la condición del alumno de que **se mantengan la segmentación, el desglose y el detalle**: los valores se guardan como texto en las mismas dimensiones de `MetricSummary`, así que el desglose no cambia) y 9 (verificación de pagos).
- Sobre 5 (`AuditLog`): cubre el requisito del alumno de **registrar cada modificación de una propiedad o publicación y quién la hizo** (usuario, fecha, valores antes y después).
- Sobre 7 (outbox sin PII): el alumno aclara y se confirma que **los visitantes no entregan datos personales salvo que envíen el formulario**, momento en que pasan a ser un lead; solo en ese caso aceptan el consentimiento (coherente con D3 y D6).

Surgieron al revisar el modelo del v2 contra las decisiones (detalle en [`modelo-datos.md`](modelo-datos.md)):
1. **PostgreSQL como único motor** (más Cloudinary para archivos). Se descartan NoSQL, series temporales, vectorial y grafos para el MVP, con criterio de reevaluación documentado; si la IA necesita embeddings, `pgvector` en el mismo Postgres.
2. **Catálogos globales**: tipos de inmueble, ambientes y amenities pasan de "por tenant" a **globales**, con propuestas de los tenants en revisión (mismo mecanismo que D9). Motivo: filtros coherentes y dataset de mercado comparable (D13).
3. **`PropertyMedia` como tabla** (en lugar de JSON) para orden, portada y texto alternativo por idioma.
4. **Enums de dominio en código** (`packages/shared`) guardados como `TEXT` + `CHECK`, en lugar de tablas `Metric_Type`, `Metric_Source`, `Campaign`.
5. **`AuditLog` genérico** reemplaza a `Modification`, más `ListingStatusHistory` dedicado para días en el mercado.
6. **Particiones diarias** de los eventos crudos: la retención de 30 días se cumple borrando particiones enteras.
7. **El outbox no guarda PII**: guarda IDs y el worker lee los datos al ejecutar.
8. **El precio de una publicación es obligatorio aunque no se muestre** (`priceVisible = false`), porque lo usan las métricas y el dataset de mercado.
9. **Pagos: se verifica el webhook de Mercado Pago consultando el pago a su API** y un job diario reconcilia por si se perdió alguno.

---

## D17 — Arquitectura y tecnologías candidatas · Cerrada

Detalle y alternativas en [`arquitectura.md`](arquitectura.md).
1. **Worker separado** de la API (mismo código, otro proceso en Railway) para outbox y cron.
2. **Firma HMAC sitio → API** con un secreto por tenant (`SITE_API_KEY`), además de `REVALIDATE_SECRET` (API → sitio).
3. **Cola propia** (`OutboxJob` + `SKIP LOCKED` + `node-cron`), sin Redis.
4. **Email desde el dominio de cada inmobiliaria** (decisión del alumno), configurado en el onboarding (D1.5) junto con el resto de los requerimientos iniciales. Proveedor: Resend con plan que admita muchos dominios (o Amazon SES). Mientras el dominio no esté verificado, se usa un dominio de SmartProp como respaldo.
5. **Mapas: Leaflet** (ya usado en el v2, decisión del alumno) + proveedor comercial de teselas con URL configurable.
6. **Editor del blog:** Tiptap.
7. **Autenticación propia** según la skill + TOTP para superadmin.
8. **Rate limiting sobre Postgres.**
9. **DNS de clientes en Cloudflare** (sin proxy), gestionado por API.
10. **Monitoreo:** Sentry + monitor de disponibilidad + logs estructurados.
11. **Backups:** los de Railway + `pg_dump` nocturno cifrado a almacenamiento externo, con prueba de restauración mensual. Objetivos propuestos: RPO 24 h, RTO 4 h.
12. **API versionada** (`/api/v1`) con contratos en `packages/shared`.
13. **Escalabilidad desde el día 0:** API sin estado con **2 réplicas** en Railway; worker de 1 réplica con advisory lock; pool de conexiones acotado (PgBouncer al sumar réplicas); Cloudflare como proxy delante de la API; prueba de carga con k6 antes del lanzamiento (50 req/s, p95 < 300 ms). Detalle en `arquitectura.md`.

**Estado final:** todos confirmados, con 4 y 5 modificados por el alumno, 6 (**Tiptap**) aceptado tras la explicación y 10 **modificado: registro de errores nativo en lugar de Sentry** (diseño en `arquitectura.md`, sección "Registro de errores nativo"). Se mantiene un monitor de disponibilidad externo: un sistema no puede avisar de su propia caída.

---

## D18 — Seguridad y validación · Cerrada (confirmada por el alumno)

Detalle en [`seguridad-validacion.md`](seguridad-validacion.md).
1. **Aislamiento entre tenants como requisito crítico** (el alumno lo marca como lo más importante): **defensa en profundidad de 7 capas** detallada en `seguridad-validacion.md` §2.1, con **Row-Level Security en todas las tablas de tenant** (no solo las de datos personales), un guard en el ORM que **falla cerrado** si una consulta no lleva `tenantId`, contexto de tenant también en los jobs del worker, y la suite automática de pruebas de aislamiento como condición de cada despliegue.
2. **Usuarios de base de datos con privilegio mínimo:** `app`, `migrator`, `readonly`; `AuditLog` solo con inserción.
3. **CSP estricta** en sitios y panel; el blog se renderiza desde el JSON de Tiptap con lista blanca de nodos (nunca HTML crudo).
4. **Recuperación de contraseña** con token hasheado de un solo uso que vence a los 30 minutos, y aviso por email al cambiarla.
5. **Desactivar un usuario revoca sus sesiones** al instante.
6. **Los días de las métricas se cortan en la zona horaria de la región de cada inmobiliaria** (`Tenant.timezone`, decisión del alumno), definida en la **configuración inicial** del onboarding. El cron nocturno corre a las 03:00 hora local de cada tenant y el panel muestra fechas en esa zona. Sin esto, lo que pasa en las últimas horas del día se contaría en el día siguiente.
7. **Objetivos de recuperación:** RPO 24 h, RTO 4 h, con prueba de restauración mensual.
8. **Rotación de secretos por tenant** desde el backoffice.
9. **Validación de contraste AA** al guardar los colores del sitio de un tenant.
10. **Escaneo de secretos y dependencias en CI.**
11. **Criterios de aceptación** (seguridad, funcionales, métricas y no funcionales) como condición para lanzar; los marcados 🔴 son bloqueantes.

---

## D19 — Hallazgos de la revisión adversarial · Cerrada (confirmada por el alumno)

Detalle en [`red-team.md`](red-team.md). Las 6 contradicciones (RT-01 a RT-06) ya se corrigieron en los documentos. Requieren decisión:
1. **RT-07 · Consentimiento de cookies** cuando el tenant activa GA4/Pixel/GTM: componente propio que no carga esos scripts hasta que el visitante acepta.
2. **RT-08 · Plantilla base de política de privacidad** provista por SmartProp (medición propia, datos agregados, formulario).
3. **RT-09 · Emails del sistema:** los de leads salen del dominio de la inmobiliaria; los de cuenta y facturación, del dominio de SmartProp.
4. **RT-10 · Cambio de dominio** con redirección 301 permanente y actualización de Search Console y remitente.
5. **RT-11 · Filtro de datos personales** también en mensajes y stacks del registro de errores.
6. **RT-12 · Ocultar celdas** con menos de 3 visitantes únicos al cruzar geografía en el panel.
7. **RT-13 · Email único entre usuarios activos** (un agente puede pasar a otra inmobiliaria).
8. **RT-14 · Cambio de zona horaria** solo hacia adelante, solo por superadmin.
9. **RT-15 · Cambio de moneda** registrado en el historial; el mercado no mezcla monedas.
10. **RT-17 · Dataset de mercado fuera del MVP-A** (se calcula hacia atrás cuando haya ≥10 inmobiliarias en una región).
11. **RT-18 · Onboarding con automatización progresiva:** MVP-A automatiza DB, Vercel y variables; DNS, email y Search Console con checklist guiada; smoke test automático desde el inicio.
12. **RT-19 · Revisar el tamaño de `MetricSummary`** a los 3 meses con datos reales.
13. **RT-20 a RT-22 · Validar con los pilotos** el volumen de tráfico, el tiempo de carga de una propiedad y los precios.

---

## D20 — Acceso fuera de un tenant (superadmin y jobs) · Cerrada (confirmada por el alumno el 2026-11-10)

**Hallazgo (revisión de `CLAUDE.md`, 2026-11-10).** D18 exige RLS en todas las tablas de tenant, con `app.tenant_id` fijado en cada transacción. Pero dos actores legítimos necesitan ver más de un tenant y no estaban contemplados: el **superadmin** (el backoffice lista inmobiliarias, edita su configuración, revisa errores y envíos fallidos) y los **jobs que recorren tenants** (ciclo de suscripción, conciliación con Mercado Pago, retención, particiones). Sin una regla explícita, al implementar se terminaría desactivando RLS o usando un usuario de base con privilegios totales.

**Propuesta.**
- **`app.role = 'superadmin'`** (lo fija la API solo tras autenticar a un superadmin con 2FA). Las políticas RLS le permiten:
  - **lectura** de `Tenant`, `Subscription`, `Payment`, `TenantSite` y sus versiones, `TenantFeature`, `Deployment`, `OnboardingRun`, `ErrorLog`, `OutboxJob`, `AuditLog`, catálogos y ubicaciones en revisión;
  - **escritura** de `Tenant`, `TenantSite`, `TenantFeature` y catálogos;
  - **ningún acceso** a `Contact`, `Lead`, `LeadActivity`, `Visit`, `Consent` (datos personales de terceros). El soporte con esos datos queda fuera del MVP-A (la impersonación ya estaba excluida).
  - Toda operación queda en `AuditLog`.
- **`app.role = 'system'`** (solo procesos del worker): puede **listar** `Tenant` y `Subscription` para saber sobre qué tenants trabajar. Todo trabajo sobre los datos de un tenant se hace en **una transacción por tenant** con su `app.tenant_id`, como un request normal.
- El rol `aggregator` (D13) no existe en el MVP-A.
- **Casos de prueba nuevos (bloqueantes):** SEC-11 (un superadmin no puede leer leads ni contactos por ningún endpoint ni consulta) y SEC-12 (un job `system` que procesa el tenant A no lee ni escribe filas de B).

### Ampliación de D20 — Consultas antes de conocer el tenant · Cerrada (confirmada por el alumno el 2026-11-10)

**Hallazgo (orquestador, al detallar M1).** Con RLS que falla cerrado en `User`, `RefreshToken` y `Tenant`, cinco operaciones necesitan encontrar una fila **antes** de conocer el tenant y hoy devolverían 0 filas: **login** (login único con email único), **refresh**, **aceptar invitación**, **recuperar contraseña** y **obtener la clave del sitio** por `TENANT_ID` para verificar la firma HMAC.

**Alternativas evaluadas.**
- Rol `app.role = 'auth'` con política de lectura en `User` y `RefreshToken`: RLS no puede limitar *cómo* se consulta; con ese rol se leen todos los usuarios de todos los tenants. Descartada.
- Tabla global de identidad sin RLS: emails y hashes quedan legibles por el rol `app` fuera de RLS. Descartada.
- Excluir `User` y `RefreshToken` de RLS: rompe la regla de RLS en todas las tablas de tenant. Descartada.
- **Funciones `SECURITY DEFINER` de búsqueda puntual. Elegida.**

**Decisión.**
1. **Cinco funciones de Postgres**, de solo lectura, cada una busca **una fila por una clave única exacta** y devuelve solo las columnas necesarias:

   | Función | Clave | Devuelve |
   |---|---|---|
   | `auth_lookup_user_by_email(email_norm)` | email normalizado, solo usuarios activos | id, `tenantId` (nulo si es superadmin), rol, hash de contraseña, si exige 2FA |
   | `auth_lookup_refresh_token(token_hash)` | hash del refresh token | id del token, usuario, `tenantId`, vencimiento, revocado |
   | `auth_lookup_invitation(token_hash)` | hash del token de invitación | invitación, `tenantId`, email, rol, vencimiento, si ya se usó |
   | `auth_lookup_password_reset(token_hash)` | hash del token de recuperación | token, usuario, `tenantId`, vencimiento, si ya se usó |
   | `site_lookup_key(tenant_id)` | id del tenant | clave del sitio cifrada y estado del tenant |

   El pedido de recuperación ("olvidé mi contraseña") usa `auth_lookup_user_by_email`.
2. **Garantías de cada función:** `SECURITY DEFINER` con `SET search_path` fijo; dueño `migrator`; `REVOKE ALL ... FROM PUBLIC` y `GRANT EXECUTE` solo al rol `app`; sin `LIKE`, rangos ni comodines; `LIMIT 1`; **no escriben**.
3. **Solo las usan** el módulo `auth` y el middleware `validateSiteSignature`. Una regla de lint impide importarlas desde otro módulo.
4. **En cuanto se conoce el tenant, se vuelve al camino normal:** todo lo que sigue (rotar el refresh, registrar intentos fallidos, marcar invitación o token como usados, crear la sesión) corre en una transacción con `SET LOCAL app.tenant_id` y RLS activo. Para un superadmin, `app.role = 'superadmin'` se fija recién **después** de validar el 2FA.
5. **Resguardos:**
   - Tiempo de respuesta parejo: con un email inexistente se compara igual contra un hash ficticio; mismo mensaje genérico que con contraseña incorrecta.
   - El rate limit del login corre **antes** de la búsqueda, sobre una tabla global de infraestructura que guarda un hash de email e IP (sin datos personales en claro).
   - **Lista cerrada de funciones privilegiadas:** una prueba falla si existe una función `SECURITY DEFINER` fuera de estas cinco. Agregar una exige decisión nueva y revisión de seguridad.
6. **Modelo de datos:** se agregan `Invitation` y `PasswordResetToken` (con `tenantId`, hash del token, vencimiento, uso único y RLS) y la tabla global `LoginRateLimit` (ver `modelo-datos.md` §4.1).
7. **Casos de prueba nuevos (bloqueantes):** **SEC-13** (las funciones no son ejecutables por `PUBLIC`; con clave inexistente, comodín o vacía devuelven 0 filas y nunca más de 1; no existe otra función `SECURITY DEFINER`) y **SEC-14** (un refresh, una invitación o un token de recuperación del tenant A no permiten leer ni modificar nada de B; el login con email inexistente responde igual y en tiempo comparable al de contraseña incorrecta).

**Motivo.** Con estas funciones, el peor bug posible expone la fila de una clave que el atacante ya conoce (su propio email o token). El aislamiento por RLS sigue intacto para todo lo demás.

### Segunda ampliación de D20 — Filas sin tenant, worker, fingerprint y nombre · Cerrada (confirmada por el alumno el 2026-11-10)

**Hallazgo (revisión de M1-03).** D20 y su primera ampliación no definían: (1) quién accede a las filas con `tenantId` nulo (`User` y `RefreshToken` del superadmin; `AuditLog`, `ErrorLog` y `OutboxJob` de eventos fuera de tenant); (2) cómo reclama jobs el worker; (3) la unicidad de `ErrorLog.fingerprint` frente a RLS por tenant; (4) el nombre del usuario, ausente del modelo. Además, la revisión de seguridad detectó que un superadmin operando "dentro de un tenant" heredaba la política `tenant_isolation` (lectura y escritura de `User`, tokens y, a futuro, PII): eso contradice D20 y queda prohibido.

**Decisión.**
1. **El superadmin nunca fija `app.tenant_id`.** Para registrar en `AuditLog` una acción sobre un tenant usa un parámetro aparte (`app.audit_tenant_id`) que solo consulta la política de `INSERT` de `AuditLog`.
2. **Filas sin tenant, políticas acotadas.** Tras validar el 2FA, el middleware fija además `app.user_id` (solo desde ahí). El superadmin accede únicamente a **sus propias** filas de `User` (lectura y actualización) y `RefreshToken` (lectura, alta y rotación). En `AuditLog`, `ErrorLog` y `OutboxJob`: el superadmin lee todo; `system` y `superadmin` pueden **insertar** filas con `tenantId` nulo; no hay otra operación de `system` sobre ellas.
3. **Worker: ciclo por tenant.** `system` solo lista `Tenant`; cada tenant se procesa en su transacción con `SET LOCAL app.tenant_id` y `SKIP LOCKED` dentro del tenant. No hay política de lectura de `OutboxJob` entre tenants.
4. **`ErrorLog.fingerprint`:** único por `(tenantId, fingerprint)`, con el tenant nulo tratado como un valor más (`NULLS NOT DISTINCT`).
5. **`User.name`** y **`Invitation.name`**: texto obligatorio de 1 a 120 caracteres (dato personal 🔴).
6. **Columnas de `Tenant`:** el rol `app` solo puede actualizar las columnas que el propio tenant edita (datos legales); `status`, claves y datos de despliegue los cambian solo el superadmin y el job del ciclo de suscripción.
7. **Casos de prueba (bloqueantes):** **SEC-15** (el superadmin, con o sin contexto de auditoría, no lee ni escribe `User`, `RefreshToken`, `Invitation` ni `PasswordResetToken` de ningún tenant ni filas ajenas con tenant nulo, y no accede a PII) y ampliación de SEC-12 (el worker procesa un tenant por transacción).

**Motivo.** Mantiene el principio de D20 (acceso mínimo y explícito por rol) y evita tanto un tenant "de plataforma" que cambiaría D10 como tablas duplicadas.

### Tercera ampliación de D20 — Worker: alertas globales y estado del tenant · Cerrada (confirmada por el alumno el 2026-11-11)

**Hallazgo (M1-06).** El worker no podía procesar los `admin_alert` sin tenant (D20 solo deja a `system` listar `Tenant` e insertar esas filas), ni el job del ciclo de suscripción (L11) podía cambiar `Tenant.status` (`system` no tenía UPDATE y el trigger lo bloquea desde un contexto de tenant).

**Decisión.**
1. **`OutboxJob` con `tenantId` nulo:** se agregan políticas de lectura y actualización para `system`, **solo sobre esas filas**. No ve ni toca filas de ningún tenant; sin DELETE.
2. **`Tenant.status`:** `system` puede actualizar `Tenant`, limitado por el trigger a las columnas `status` y `updatedAt`; sin INSERT ni DELETE. El resto de las columnas sigue protegido.
3. **Diferido a M11 (endurecimiento):** cambiar el dueño de las funciones `SECURITY DEFINER` a un rol sin login ni `BYPASSRLS`, y separar los pools de conexión (backoffice y worker con roles de login propios, para que un SQL arbitrario en la API pública no pueda fijar `app.role`).
4. **Errores globales:** una fila de `ErrorLog` sin tenant no cuenta repeticiones (solo se inserta); el backoffice las muestra "sin conteo" en el MVP-A.

**Motivo.** Acceso mínimo y explícito por rol, sin ensanchar el proceso del worker a `superadmin`.



---

## D21 — Políticas de autenticación, de límites y de pruebas · Cerrada (confirmada por el alumno el 2026-11-12)

**Contexto.** Al cerrar M1 aparecieron seis puntos que el diseño no fijaba o que cambiaban una política de seguridad. El alumno los resolvió así.

**Decisión.**
1. **Bloqueo del 2FA del superadmin, progresivo y sin reinicio.** Se rechaza el reinicio del contador al colocarse el bloqueo (cambio de M1-04c). Los fallos de 2FA se acumulan: al llegar a 10 se bloquea **1 h**; tras ese primer bloqueo el contador **no se reinicia**, así que cualquier nuevo fallo vuelve a bloquear, ahora **24 h** (y los siguientes también 24 h). El contador solo vuelve a cero con un 2FA exitoso. **En cada bloqueo se avisa por email al superadmin**: se encola un `OutboxJob` sin tenant (tipo `admin_alert`, plantilla `superadmin_2fa_locked`, solo IDs; el handler de email llega en un hito posterior). Prueba nueva bloqueante: el escalado 1 h → 24 h, la ausencia de reinicio y el job encolado en cada bloqueo.
2. **Rate limit con ventana deslizante.** El limitador sobre Postgres pasa de ventana fija a **contador ponderado de dos ventanas** (ventana actual más la anterior ponderada por el tiempo restante), con `Retry-After` exacto (segundos hasta que el contador ponderado vuelve a quedar por debajo del límite). Corrige el borde de ventana (hasta 2×límite−1 intentos seguidos) y el texto "15 minutos" de la interfaz. Aplica al limitador compartido (login y demás rutas).
3. **L12.** Se aprueban dos cambios del diagrama: **G1**, un usuario desactivado recibe el mismo 401 genérico que cualquier credencial inválida (no se revela la baja; SEC-14 y D20); **H1**, el tenant `blocked` ve la pantalla de pago **dentro de `/panel`** (sin cambiar de URL), igual que `site_suspended` y `canceled`.
4. **Invitación a un email que ya existe en otro tenant.** Se acepta que el rechazo (409) llegue **al aceptar**. El invitado ve un mensaje claro (no revela en qué inmobiliaria existe la cuenta); quien invita ve la invitación como **"pendiente"**.
5. **`test.fail` en pruebas.** Se permite **solo** con un bug reportado: comentario con **ID del bug y fecha** junto al `test.fail`, y la fila de la matriz en 🟥. **Nunca** en la suite de aislamiento ni en casos SEC bloqueantes. **Ningún hito se cierra con `test.fail` presente**; un chequeo en CI lo verifica. Detalle en `estrategia-pruebas.md` §8 y en la skill `smartprop-pruebas`.

**Motivo.** Mantener la política de seguridad original del 2FA (cambiarla exigía decisión humana) y endurecerla; eliminar un borde de los límites; alinear el diagrama con lo implementado y probado; y evitar que un bug conocido se esconda detrás de una prueba "verde".

---

## Decisiones abiertas — propuesta inicial de la IA (pendientes de discusión)

## D22 — Quién puede pausar y cerrar una publicación · Cerrada (confirmada por el alumno el 2026-11-13)

**Decisión.** El agente puede pausar y reactivar publicaciones, pero **no cerrarlas** (vendida, alquilada, archivada) ni eliminarlas: cerrar y eliminar son de owner y admin. Es la lectura estricta de D10 y es lo que implementa `checkTransition` en `packages/shared`.

**Motivo.** Cerrar es irreversible ("una cerrada no se reabre"); pausar se deshace. UC-06 se alinea con esto.

---

## D23 — Particiones, sal diaria, retención de métricas y remitente de emails · Cerrada (confirmada por el alumno el 2026-11-14)

**Contexto.** M5 y M6 mostraron cuatro puntos que el diseño no fijaba. El revisor de seguridad bloqueó dos implementaciones iniciales.

**Decisión.**
1. **Particiones de `MetricEvent` por día UTC:** se crean en cada despliegue con el rol de migraciones, con 365 días por delante (`pnpm db:ensure-partitions`, parte de `db:deploy`). El worker no tiene credencial de DDL; solo verifica el horizonte y alerta si quedan < 60 días (en producción no arranca con < 3 días). El despliegue debe usar `db:deploy`.
2. **Sal diaria del `visitorDayHash`:** tabla global `DailySalt` con sal aleatoria de 32 bytes por día, conservando solo la de hoy (D3: se descarta a las 24 h). Sin secreto derivable.
3. **Retención del crudo (30 días):** el rol `app` recibe `DELETE` sobre `MetricEvent` (acotado por tenant con RLS; `UPDATE` sigue denegado); solo lo usa el job de resumen y solo borra crudo ya cubierto por un día resumido (MET-07). Alternativa descartada: borrar particiones enteras (la partición es global y la regla es por tenant).
4. **Remitente de emails (D17):** columnas `emailFromAddress`, `emailFromName`, `emailReplyTo` y `emailDomainStatus` en `Tenant`, que solo escribe el superadmin; el dominio propio solo se usa con `verified`, con respaldo al dominio de SmartProp. Destinatario de las alertas internas: variable `ADMIN_ALERT_EMAIL` (sin leer `User` ni nuevas políticas, D20 intacta).

**Motivo.** Mantener mínimo privilegio en el worker, cumplir D3 y no perder avisos de leads.

---

## D24 — Cobro y ciclo de suscripción (M8) · Cerrada (confirmada por el alumno el 2026-11-14)

**Contexto.** Al contratar M8 aparecieron puntos que el diseño no fijaba o que se contradecían (D14 sin precios; webhook sin tenant; SEC-03 contra L11; cómputo de los 180 días).

**Decisión.**
1. **Precios (D14):** son datos del seed, no código. El seed trae valores de prueba claramente falsos; el alumno carga los reales en ARS antes de activar clientes.
2. **Resolución del tenant del webhook de Mercado Pago (ampliación de D20):** el rol `system` puede leer `Subscription` **solo por `providerSubscriptionId`** (lectura puntual, solo los campos necesarios para ubicar al tenant). Apenas se conoce el tenant, todo sigue con `SET LOCAL app.tenant_id` y RLS. No se crea una sexta función `SECURITY DEFINER`. El `external_reference` lleva solo `sub:<subscriptionId>`, nunca el `tenantId`.
3. **Gracia:** `past_due` y los plazos de D11 (7, 15, 30 y 180 días) se cuentan **por tiempo desde el vencimiento** (día 0 = día siguiente al fin del período pagado); un pago rechazado **no cambia estados** (SEC-03) y solo dispara avisos por email. Un pago aprobado no reactiva por sí solo a un tenant `canceled` (L11: `recontracted` + `onboard`).
4. **Purga:** a los 180 días contados desde el día 0 del vencimiento (criterio de la tabla de D11, el más conservador).
5. **Propuestas del orquestador, aprobadas con el hito:** el snapshot de features se regraba al cambiar de plan; una fila `TenantFeature` con `enabled=false` no quita una feature del plan (la visibilidad la decide `TenantSite.sections[].enabled`); alta y upgrade rigen al confirmarse el pago, el downgrade al fin del período; la exportación a pedido la solicita el superadmin (`POST /admin/tenants/:id/export`), con un job `export` nuevo (CHECK de `OutboxJob`), CSV, descarga firmada de 15 minutos y archivo conservado 7 días; contracargos y reembolsos no cambian estado; los pilotos exentos no tienen fila `Subscription`; claves de feature reservadas (`management`, `market.report`, `visitor.alerts`, `ai`, `custom.priority`) sin verificación hasta que existan.
6. **Aclaración de la regla de checkout (decisión del humano, 2026-11-15):** con la suscripción vencida (`past_due` o `blocked`), `POST /billing/checkout` admite **cualquier plan vendible** (el actual, un upgrade o un cambio a otro plan) para regularizar; el precio es siempre el vigente de `Plan` en el servidor, nunca el del cuerpo, y el pago aprobado reactiva y deja el plan elegido (L11). Con la suscripción al día no cambia nada: repetir el plan actual es 409 y rigen las reglas de cambio de plan del punto 5. Un plan inexistente o no vendible sigue siendo 422.

**Motivo.** Mantener mínimo privilegio, no cobrar ni bloquear por un único evento de pago, y no fijar precios en el repositorio.

---

## D25 — Exportación de datos de un tenant por el superadmin (excepción acotada a D20) · Cerrada (confirmada por el alumno el 2026-11-15)

**Contexto.** La exportación a pedido de los datos de una inmobiliaria (D11, D24) incluye contactos y leads (nombre, email, teléfono). La revisión de seguridad de M8-04 la marcó como contradicción de D20 (el superadmin nunca lee esos datos). El alumno decidió mantener la descarga por el superadmin y ampliar D20 de forma acotada.

**Decisión.**
1. Solo el **superadmin** (con 2FA) solicita y descarga la exportación de un tenant. El archivo lo genera el worker en contexto del tenant (`app.tenant_id`); la API nunca devuelve su contenido.
2. **Salvaguardas obligatorias:** reautenticación con 2FA en cada descarga; URL firmada de 15 minutos; **máximo 3 descargas por pedido**; un pedido activo por tenant; archivo conservado 7 días y luego borrado (también el de pedidos fallidos); `AuditLog` con el `tenantId` exportado y quién descargó (sin PII); `admin_alert` a `ADMIN_ALERT_EMAIL` en cada solicitud y cada descarga.
3. **Base contractual:** SmartProp actúa como encargado del tratamiento de los datos de la inmobiliaria; el contrato de servicio debe prever la exportación y la entrega al titular. Responsabilidad del alumno con su asesor legal antes de lanzar.
4. La excepción no amplía ninguna otra lectura del superadmin: sigue sin acceso interactivo a contactos, leads, actividades ni consentimientos fuera de este archivo.

**Motivo.** Permitir la portabilidad y la entrega de datos a tenants dados de baja o bloqueados, con trazabilidad y el menor acceso posible.

## D26 — Escrituras del superadmin para el backoffice (M9, amplía D20) · Cerrada (aprobada por el humano el 2026-11-15)

**Contexto.** El backoffice (editor del sitio de un tenant, onboarding, errores, reintento de jobs, vista previa) necesita escribir en tablas que D20 no listaba. La revisión de seguridad de M9-02 lo marcó como desalineación entre diseño y código (veredicto: aprueba, sujeto a registrar esta decisión). Ninguna de estas tablas contiene contactos, leads, actividades ni consentimientos; el superadmin sigue sin leerlos (D20, D25.4).

**Propuesta.** El superadmin (`app.role = 'superadmin'`, con 2FA) puede escribir **solo** lo siguiente, siempre con el límite indicado (trigger de columnas o política por tipo) y con `AuditLog` que lleva el tenant afectado:

| Tabla | Comando | Límite |
| --- | --- | --- |
| `TenantSite` | INSERT, UPDATE | Solo `draftConfig`, `publishedConfig`, `publishedVersion`, `publishedAt`, `draftUpdatedAt`, `draftUpdatedBy`, `draftBasedOnVersion`, `updatedAt` (trigger); nunca `tenantId` ni PK |
| `TenantSiteVersion` | INSERT | Inmutable: sin UPDATE ni DELETE |
| `OnboardingRun` | UPDATE | Solo `steps`, `finishedAt`, `updatedAt` (trigger) |
| `OnboardingChecklistItem` | INSERT, UPDATE | Solo `status`, `note`, `completedAt`, `completedBy`, `updatedAt` (trigger) |
| `ErrorLog` | UPDATE | Solo `status` y `updatedAt` (trigger) |
| `OutboxJob` | INSERT | Solo `type = 'revalidate'` y `tenantId = app.audit_tenant_id` (`withAuditTenant`); el payload no lleva datos personales |
| `OutboxJob` | UPDATE | Solo `failed → pending`; columnas `status`, `attempts`, `nextRunAt`, `updatedAt` (trigger) |
| `TenantFeature` | INSERT, UPDATE, DELETE | Solo filas con `source <> 'plan'`; el contexto de un tenant queda con SELECT |

Además: el rol `owner` en `Invitation` solo lo crea `migrator` (script de onboarding); ni `app` ni el superadmin pueden invitar o cambiar un `role` a `owner` (trigger). Las tablas `SitePreviewSession` y `SitePreviewUse` (sesión de vista previa de un solo uso, 300 s) son de tenant con RLS. `Deployment` es de solo lectura para el superadmin.

**Motivo.** Mínimo privilegio con trazabilidad: cada escritura está acotada por columnas o tipo, ninguna toca datos personales y el aislamiento entre tenants no cambia.

## D27 — Acceso a `CommercialInquiry` (consultas del sitio comercial) · Cerrada (aprobada por el humano el 2026-11-15)

**Contexto.** `CommercialInquiry` (formulario de contacto de smartbusiness.ar/smartprop) es una tabla **global de SmartProp**, sin `tenantId`, con datos personales de potenciales clientes (nombre, email, teléfono, mensaje). La migración 050 le aplica RLS `ENABLE` + `FORCE`. La revisión de seguridad de M10 señaló que ninguna decisión aprobaba el acceso del superadmin a esa tabla (hasta ahora lo daba un trigger de la migración 040).

**Propuesta.**
1. Son datos de SmartProp (no de un tenant): el **superadmin** puede leerlas y gestionarlas desde el backoffice (marcar leída, archivar; solo `readAt` y `archivedAt`); el detalle con datos personales queda en `AuditLog` (solo id).
2. El rol **`system`** inserta (alta pública y outbox) y anonimiza a los 90 días (una sola vez, idempotente, con el reloj inyectado). Nadie borra filas.
3. Ningún contexto de tenant (`app.tenant_id`), ni `aggregator`, ni la ausencia de contexto leen o escriben la tabla (0 filas).
4. Sin funciones `SECURITY DEFINER`; el outbox guarda solo `inquiryId`; los datos personales no van a logs, `ErrorLog` ni `AuditLog`.
5. Tope global del formulario (200 por hora, 1000 por día), contado solo para consultas que llegan a guardarse (después de honeypot, Turnstile, validación y límite por email).

**Motivo.** Registrar el acceso real que ya existía, con el mínimo privilegio y sin ampliar la lectura del superadmin a datos de tenants (D20, D25.4).

## D28 — Inicio de sesión con Google · Cerrada (aprobada por el humano el 2026-11-21)

**Contexto.** El humano pidió que los usuarios puedan entrar con su cuenta de Google. No estaba en el MVP-A y toca autenticación.

**Decisión.**
1. **Quién.** Solo usuarios de inmobiliarias (dueño, admin, agente). El superadmin sigue entrando con contraseña + 2FA; el botón de Google no le da acceso (la API rechaza a un superadmin por esta vía con el mismo 401 genérico).
2. **Sin alta propia.** Google solo inicia sesión en una cuenta que **ya existe y está activa**. No crea usuarios ni tenants, y no acepta invitaciones (la invitación se sigue aceptando con contraseña).
3. **Vínculo.** La primera vez se busca al usuario por el **email verificado** de Google (`email_verified = true`) y se guarda el `sub` de Google en el usuario. Desde entonces se exige que coincida el `sub` (un cambio de dueño del email no da acceso). Email no verificado, `sub` distinto, usuario inexistente, desactivado o de un tenant bloqueado → el mismo 401 genérico que el login con contraseña (D21.3, SEC-14); no se revela si la cuenta existe.
4. **Flujo.** OpenID Connect con *authorization code* + PKCE, del lado de la API: `state` y `nonce` en cookie `httpOnly` de corta vida; el `id_token` se valida (firma con las claves publicadas de Google, `iss`, `aud` = client id, `exp`, `nonce`). La sesión resultante es la misma que la del login con contraseña (cookies `httpOnly`, refresh, auditoría).
5. **Búsqueda antes del tenant.** Usa la función existente `auth_lookup_user_by_email` (D20 ampliada). **No se crean funciones `SECURITY DEFINER` nuevas.** Apenas se conoce el tenant, todo sigue con `SET LOCAL app.tenant_id` y RLS.
6. **Integración.** Detrás de una interfaz (`apps/api/src/integrations/google-oauth`) con implementación real y falsa; los tests y la demo usan un proveedor OIDC falso. El *client id* y el secreto van solo en variables de entorno; el humano crea las credenciales en Google Cloud (ningún agente crea recursos en cuentas externas).
7. **Datos personales.** Nada del perfil de Google se guarda salvo el `sub`; ni el `id_token` ni el email van a logs, `ErrorLog`, `AuditLog` u outbox.

**Motivo.** Facilitar el acceso sin abrir un camino de alta sin control ni debilitar el acceso privilegiado del superadmin.

## D29 — Token de los emails de recuperación e invitación · Cerrada (aprobada por el humano el 2026-11-21)

**Contexto.** Los emails de recuperación de contraseña y de invitación no se enviaban: el worker no tenía plantilla y el outbox no puede guardar el token (solo IDs).

**Decisión.** El **worker genera el token al enviar** el email: guarda solo su **hash**, vence a los **30 minutos**, es de **un solo uso**, y **reenviar invalida el anterior**. El outbox guarda solo IDs (`userId`, `invitationId`). El enlace apunta a las pantallas existentes (`/smartprop/restablecer`, `/smartprop/invitacion`). Pasa por revisión de seguridad y pruebas de aislamiento antes de integrarse.

**Motivo.** Cumplir "el outbox no guarda datos personales ni secretos" sin dejar tokens vivos en la base ni en la cola.

## D30 — Cuentas reales de Resend y Cloudinary en la demo local · Cerrada (aprobada por el humano el 2026-11-22)

**Contexto.** El humano quiere probar la demo local con sus cuentas reales de Resend y Cloudinary. Con Resend real, la demo enviaría emails de verdad a las direcciones inventadas de las inmobiliarias de ejemplo (`*.example.com`), que rebotan y dañan la reputación del dominio remitente.

**Decisión.**
1. **Igual que Google (D28).** La demo usa Resend y Cloudinary reales solo si sus claves están en `apps/api/.env.local` (ignorado por git); si faltan, sigue con Mailpit y el Cloudinary falso. Ningún agente crea recursos en esas cuentas ni lee o imprime las claves.
2. **Destinatarios permitidos fuera de producción.** Con Resend real y `NODE_ENV` distinto de producción, solo se envía a las direcciones de una lista explícita (`EMAIL_ALLOWED_RECIPIENTS`). Cualquier otro destinatario va al envío local (Mailpit) y no sale a internet. En producción la variable se rechaza.
3. **Inmobiliaria real de prueba.** La demo agrega una tercera inmobiliaria cuyos usuarios reciben emails reales: un admin y un agente con las direcciones que eligió el humano. Esas direcciones viven solo en `apps/api/.env.local` (no en el repositorio). Las inmobiliarias de ejemplo no cambian.
4. **Remitente.** Mientras la inmobiliaria no tenga su dominio verificado se usa el remitente de respaldo de SmartProp (D17, `EMAIL_FALLBACK_FROM_ADDRESS`), que tiene que estar en un dominio verificado en Resend por el humano.

**Motivo.** Probar los flujos reales de email y fotos sin enviar a direcciones inexistentes ni dejar datos personales en el repositorio.

## D31 — Emails en HTML con los colores de la inmobiliaria · Cerrada (pedida por el humano el 2026-11-22)

**Contexto.** Hasta ahora los emails salían solo en texto plano, para que nada de lo que escribe un visitante pudiera llegar como marcado. El humano pidió estilarlos con los colores de cada inmobiliaria.

**Decisión.**
1. Cada email lleva HTML (layout común de tablas y estilos en línea, sin CSS externo, fuentes remotas ni JS) **y** su versión en texto plano.
2. El tema sale del `TenantSite` publicado, leído al enviar dentro de la transacción del tenant (RLS); si falta o es inválido, azul SmartProp. Los emails sin tenant (superadmin, alertas al equipo, consulta comercial) van en azul SmartProp.
3. Colores solo si cumplen el regex hex del schema compartido; texto de contraste AA (si no, blanco o negro); todo texto se neutraliza y se escapa; logo solo de Cloudinary bajo `smartprop/<tenantId>/` del mismo tenant; botones solo con URLs `http(s)` sin credenciales. El outbox sigue guardando solo IDs.

**Motivo.** Emails con la identidad de la inmobiliaria sin abrir una vía de inyección de marcado ni de mezcla entre tenants.

## D32 — Filtros por características y amenities, expensas y financiación · Cerrada (pedida por el humano el 2026-11-22)

**Contexto.** El humano probó la demo y detectó que el sitio no filtra por características ni amenities, que las expensas no se ven donde hacen falta y que no hay forma de indicar financiación.

**Decisión.**
1. **Filtros nuevos del listado** (en la URL, mismas reglas que D8): amenities del catálogo global (varios, se exigen todos, tope 10; la cochera es una comodidad del catálogo, no hay cantidad de cocheras), baños mínimos, superficie total mínima, expensas máximas (ARS) y «con financiación». Parámetros en español y estables.
2. **Expensas** visibles en las tarjetas del listado y en el detalle (como hasta ahora, aunque el precio esté oculto).
3. **Financiación** en la publicación (`Listing`): `financingAvailable` (booleano, falso por defecto) y `financingDetail` (texto plano opcional, ≤ 500 caracteres, solo en español en el MVP-A). Se carga en el panel, se ve en el detalle y es filtrable. Migración con valor por defecto (expand/contract).

**Motivo.** Son criterios de búsqueda habituales en el mercado argentino y el visitante los espera.

## D33 — Visitas al sitio distintas de páginas vistas · Cerrada (bug reportado por el humano el 2026-11-22)

**Contexto.** El panel contaba cada `page_view` como una visita: ir de la home a /propiedades y volver sumaba 3 visitas para 1 visitante.

**Decisión.**
1. **Visita** = entrada al sitio: el primer `page_view` de una carga de documento cuyo `referrer` no es el mismo sitio (o está vacío) y que no es una recarga ni un atrás/adelante (`PerformanceNavigationTiming.type`). Las navegaciones internas no son entradas. El beacon lleva `entry: boolean`; **no** se usan cookies ni storage (D3 sigue igual).
2. El panel muestra **Visitas** (entradas), **Páginas vistas** (todos los `page_view`, con desglose por tipo de página: D3 no guarda URLs) y **Visitantes únicos** (sin cambios).
3. Los `page_view` anteriores a esta decisión no tienen el dato: se cuentan como entradas (no hay forma de distinguirlos).

**Motivo.** Que "visitas" signifique lo que cualquier herramienta de analítica entiende por visita.

## D34 — Métricas por publicación y ficha de la propiedad en el panel · Cerrada (pedida por el humano el 2026-11-22)

**Contexto.** El humano pidió una página de detalle de cada propiedad en el panel, desde la que se accede a editar, con la información completa y sus métricas.

**Decisión.**
1. **Ficha** `/smartprop/panel/propiedades/[id]`: datos completos, fotos, publicación y estado; botón «Editar» que lleva al editor actual. El listado del panel abre la ficha.
2. **Métricas de la publicación** (rango elegible, en tiempo real como D3 ampliada): apariciones en resultados de búsqueda, vistas del detalle, visitantes únicos del detalle, consultas, y desglose de vistas y consultas por canal y campaña (UTM).
4. **Atribución de las vistas del detalle:** el sitio guarda en memoria (nunca cookies ni storage) las señales de origen de la entrada de esa carga de documento y las adjunta a los eventos posteriores de la misma carga (salvo apariciones). La API clasifica canal y campaña de todo evento que traiga señales; sin señales, queda «sin atribución». Una recarga o una pestaña nueva no hereda el origen.
3. **Apariciones:** el sitio manda un evento `search_impression` por página de resultados con los IDs de las publicaciones mostradas (tope = tamaño de página). Se guarda como contador diario por publicación (tabla nueva de tenant, con RLS `FORCE` y guard del ORM), sin datos del visitante.

**Motivo.** La inmobiliaria necesita saber si una propiedad no se consulta porque no aparece o porque aparece y no interesa.

## D35 — Inicio del panel: últimas consultas en lugar de demanda insatisfecha · Cerrada (pedida por el humano el 2026-11-22)

**Decisión.** El bloque «Lo que buscan y no tenés» sale del Inicio y en su lugar va **«Últimas consultas»**: las 5 más recientes que el usuario puede ver según su rol, con nombre, publicación, origen, estado y antigüedad, y un enlace a Consultas. La demanda insatisfecha sigue en Métricas.

## D36 — Tema de cuatro colores y rediseño de la plantilla del sitio · Cerrada (pedida por el humano el 2026-11-22)

**Decisión.**
1. El tema suma **terciario** y **contraste** (cada uno con su color de texto encima) a primario y secundario, con la misma validación de contraste AA. Expand/contract: son opcionales al leer y, si faltan, se derivan del primario y el secundario; el panel y el onboarding los piden.
2. **Rediseño de la plantilla** (`apps/site`): navbar nuevo, hero con búsqueda rápida (operación, tipo, ubicación), tipografía moderna autoalojada (sin pedidos a terceros) y pulido general con las skills `design-taste-frontend` e `impeccable`. Sigue siendo una sola plantilla: todo lo que cambia entre inmobiliarias es dato.
3. Se mantienen las metas de D8 y de Calidad: Lighthouse ≥ 90 y Core Web Vitals "bueno" en mobile, accesibilidad sin errores de axe.

## D37 — Inmobiliaria de prueba «SmartProp» en la demo · Cerrada (pedida por el humano el 2026-11-22)

**Decisión.** La demo local suma el tenant **SmartProp** (logo de la marca), con 10 publicaciones con todos los datos completos y **fotos reales** con licencia libre (Unsplash License), subidas al Cloudinary de la demo bajo `smartprop/<tenantId>/` (D30). Las fuentes y créditos de las fotos quedan listados en `scripts/demo/`. Solo para la demo: no se usa en producción.

## D38 — Marcas: SmartProp es producto de SmartBusiness · Cerrada (indicada por el humano el 2026-11-23)

**Contexto.** El isotipo usado hasta ahora como «SmartProp» (`smartprop-azul.svg`, `smartprop-blanco.svg`, `smart-metal.svg`, dos flechas) es en realidad el de **SmartBusiness**, la agencia. SmartProp tiene su propio isotipo (casa con flecha, degradado azul a celeste).

**Decisión.**
1. Archivos de marca en `apps/smartprop/public/brand/`: `smartprop-isotipo.png` (SmartProp) y `smartbusiness-isotipo.png` (SmartBusiness), provistos por el humano.
2. El producto (panel, login, páginas comerciales de SmartProp, emails sin tenant y el tenant de prueba «SmartProp» de la demo) usa el isotipo de **SmartProp**. La marca de **SmartBusiness** queda para la atribución de la agencia («un producto de SmartBusiness») donde corresponda.
3. Los archivos `smartprop-*.svg` y `smart-metal.svg` se renombran o reemplazan para que el nombre diga la marca real.

## D39 — Métricas por origen en barras apiladas · Cerrada (pedida por el humano el 2026-11-23)

**Decisión.** En los planes que incluyen segmentación (gating existente de métricas), los gráficos de visitas del panel (Métricas e Inicio si muestra la serie, y la ficha de la propiedad para vistas del detalle) muestran **barras apiladas por origen**: cada barra (día, semana o mes) se divide por plataforma/fuente de atribución (Instagram, TikTok, Google, WhatsApp, email, otras con UTM, directo/sin atribución). Las fuentes con poco volumen se agrupan en «Otras» (tope de series para que se lea). Los planes sin segmentación siguen con la barra simple. Mismas reglas de tiempo real y de celdas chicas que el resto de las métricas.

## D40 — Tablas del panel con filtros y orden por columna · Cerrada (pedida por el humano el 2026-11-23)

**Decisión.** Todas las tablas del panel de la inmobiliaria (`/smartprop/panel`) tienen, en el encabezado de cada columna, un menú al estilo planilla: ordenar ascendente/descendente y filtrar (lista de valores con casillas para columnas categóricas, texto «contiene», rango para números y fechas). Los filtros y el orden quedan en la URL (compartibles). Las tablas paginadas en el servidor filtran y ordenan **en la API** con una lista blanca de campos por tabla (nunca SQL armado con nombres del cliente); las que se cargan completas pueden hacerlo en el cliente. Accesible con teclado y lector de pantalla. El backoffice de superadmin queda fuera de esta decisión.

## D41 — Sitio: orden por popularidad, filtros desde el inicio en mobile · Cerrada (pedida por el humano el 2026-11-23)

**Decisión.**
1. **Orden del listado:** se muestra el selector con «Más recientes», «Precio: menor a mayor», «Precio: mayor a menor» y el nuevo **«Más populares»** (`orden=populares`): vistas del detalle de los últimos 30 días (días cerrados del resumen más los abiertos en vivo), desempate por más reciente. La regla de `priceVisible` del orden por precio no cambia. **Orden por precio sin moneda elegida:** se agrupa por moneda (USD primero, después ARS) y se ordena por monto dentro de cada grupo; nunca se convierte entre monedas (D7). Con una moneda elegida, solo esa. La popularidad no expone números al visitante. **Las publicaciones destacadas van siempre primero** en cualquier orden (recientes, precio y populares), sin importar su popularidad; el orden elegido se aplica dentro de las destacadas y dentro del resto (pedido del humano).
2. **Mobile:** desde el inicio se pueden abrir y aplicar todos los filtros; al aplicar, se navega al listado con los filtros en la URL. En el panel de filtros (mobile y desktop) el botón **Aplicar** queda siempre visible (fijo al pie), sin tener que desplazarse.
3. El acceso a la vista de mapa en mobile debe funcionar con **un** toque (el arreglo anterior no alcanzó; se verifica en un dispositivo móvil emulado con toque).

## D42 — Vistas sin origen conocido cuentan como «Directo» · Cerrada (pedida por el humano el 2026-11-23)

**Contexto.** D34 deja «sin atribución» las vistas del detalle de una carga de documento que no es entrada (recarga, pestaña nueva, atrás o adelante desde otra página): sin cookies ni storage no se puede heredar el origen. En la ficha de la propiedad esa fila se mostraba como «Sin origen (carga manual)», que solo es cierto para las consultas.

**Decisión.**
1. En las lecturas de métricas, las vistas del detalle (`property_view`) y las visitas sin canal se cuentan como canal **«Directo»** (igual que Google Analytics con lo que no puede atribuir). Se resuelve al leer (`COALESCE`), así cubre también los datos anteriores; la ingesta y lo guardado no cambian.
2. Las **consultas** (`Lead`) sin canal siguen aparte y se muestran como **«Carga manual»**: son las que se cargan a mano en el panel.
3. Se mantiene la regla de privacidad de D34: el origen no se hereda entre cargas de documento.

## D43 — Cobro de configuración, períodos de contratación y cambios de plan con Mercado Pago · Cerrada (aprobada por el humano el 2026-11-23)

**Contexto.** D14 fija un arancel de configuración (setup) con dos precios ("en llamada" y de lista), pero M8 solo implementó la suscripción mensual. El humano pide la integración real según la documentación de Mercado Pago (Checkout Pro y Suscripciones), con link de pago para la configuración y luego la suscripción, varios períodos de contratación con precio propio, cambios de plan, pagos vencidos y aprobación demorada. Amplía D24; lo que no se menciona acá sigue como en D11 y D24.

**Decisión.**
1. **Dos tipos de cobro.**
   - **Pago único** con Checkout Pro (`POST /checkout/preferences`; se comparte su `init_point`): la **configuración** y el **prorrateo de un upgrade**. Tabla nueva de tenant `Charge` (RLS como el resto): `kind` (`setup` | `proration`), plan y ciclo, monto y moneda (copia del precio del servidor), variante de precio (`list` | `call`, solo setup), estado (`pending` | `paid` | `expired` | `canceled` | `waived`), id de la preferencia, vencimiento, fecha de pago y quién lo creó. `external_reference` = `chg:<chargeId>`, nunca el tenant (como `sub:` en D24.2). Un `Payment` pertenece a una suscripción o a un `Charge`.
   - **Suscripción** con preaprobación sin plan asociado y pago pendiente (`POST /preapproval`, `status: pending`, se redirige al `init_point`). Es lo que ya existe, ahora con la frecuencia del ciclo elegido.
2. **Configuración.**
   - Precios por plan como datos (D24.1): `setupListAmount` y `setupCallAmount`. El seed trae valores de prueba falsos.
   - El **superadmin** genera el link desde el backoffice para una inmobiliaria, eligiendo plan y variante; nunca tipea un monto. El link "en llamada" vence a las **48 h** y el de lista a los **7 días** (regla igual para todos, D14). Un solo cobro de configuración activo por tenant: generar otro cancela el anterior.
   - El dueño ve el link y su estado en la pantalla de pago (P8).
   - El superadmin puede **bonificar** la configuración (`waived`, pilotos o acuerdos), con `AuditLog`.
3. **Orden.** El **alta** de la suscripción (`POST /billing/checkout` sin suscripción previa) exige la configuración `paid` o `waived`; si no, responde 409 `SETUP_REQUIRED`. Regularizar un vencido o cambiar de plan no lo exige. Los pilotos exentos siguen sin `Subscription` (D24.5).
4. **Períodos.**
   - `BILLING_CYCLES` = `monthly`, `quarterly`, `semiannual` y `annual` (frecuencia de 1, 3, 6 y 12 meses en Mercado Pago).
   - El precio de cada plan en cada ciclo es un dato (tabla global `PlanPrice`, como `Plan`).
   - Por *expand/contract*, `Plan.priceAmount` y `Plan.billingCycle` se mantienen como el precio mensual hasta una migración de contracción.
5. **Cambios de plan y de período.**
   - **Upgrade** a mitad de un período pagado: se cobra ya, con un pago único (`proration`, vence a las 48 h), la diferencia del ciclo actual proporcional a los días que faltan: `round((precioNuevo − precioActual) × díasRestantes / díasDelPeríodo)`, en la unidad mínima. Al acreditarse, el plan y las features cambian en el acto y el monto de la preaprobación se actualiza (`PUT /preapproval/{id}`, por outbox y reintentable).
   - Si la diferencia queda por debajo del mínimo cobrable, el cambio rige sin cobro.
   - **Downgrade y cambio de período:** rigen al fin del período pagado, con una preaprobación nueva que empieza el día siguiente (el mecanismo de D24.5). No hay reintegros.
   - **Un cambio por vez:** un pedido que sube de plan y cambia de período a la vez se rechaza (422) con el mensaje de hacerlo en dos pasos: primero el upgrade (prorrateo) y después el cambio de período (programado). Mientras haya un prorrateo o un cambio programado pendiente, no se acepta otro cambio (409); se puede cancelar el pendiente.
   - **Mínimo cobrable:** `MIN_CHARGE_AMOUNT` es provisorio hasta confirmarlo en el sandbox de Mercado Pago.
6. **Aprobación demorada.**
   - Checkout Pro admite medios offline (Rapipago, Pago Fácil) y pagos `pending` o `in_process`, así que no se usa `binary_mode`.
   - El cobro queda `pending`, y el panel lo muestra «en acreditación», hasta que la API **consulta** el pago aprobado. El vencimiento del ticket no supera el del link.
   - Un pago aprobado sobre un cobro ya vencido o cancelado se registra y genera una alerta al superadmin, sin aplicar cambios (devolución manual).
   - Además del webhook, un cron cada 10 minutos consulta los cobros y preaprobaciones pendientes. La conciliación diaria sigue.
7. **Pagos vencidos.** Siguen los plazos de D11 y D24.3. Mercado Pago reintenta cada cuota rechazada hasta 4 veces en 10 días y da de baja la preaprobación tras 3 cuotas rechazadas. Si la API ve la preaprobación cancelada por Mercado Pago, la suscripción sigue su ciclo por tiempo y el dueño regulariza con un checkout nuevo (cualquier plan y ciclo, D24.6).
8. **Webhooks.**
   - Cada preferencia y preaprobación lleva su `notification_url`.
   - La firma `x-signature` sigue siendo **obligatoria**. Si el sandbox muestra que las notificaciones de suscripciones llegan sin firma, las cubre el cron del punto 6. No se abre un camino sin firma sin decisión nueva.
   - El cuerpo del webhook nunca es la fuente del estado.
9. **Entornos.**
   - Mercado Pago no acepta `localhost` en `back_urls` ni puede llamar al webhook local. La prueba contra el sandbox real se hace en **staging** (M11) con credenciales de prueba.
   - La demo local y los E2E usan el simulador de Mercado Pago, que también simula la aprobación demorada.
   - Producción usa credenciales productivas y un secreto de webhook distinto.

**Motivo.** Mantener los precios como datos y la regla de D14 igual para todos, no cobrar dos veces lo ya pagado (prorrateo), seguir la integración que documenta Mercado Pago y no depender de que llegue cada webhook.

**Enmiendas (aprobadas por el humano el 2026-11-23, tras la revisión de seguridad del backend).**
1. **Actualización del monto de la preaprobación (reemplaza "por outbox" del punto 5).**
   - El monto nuevo se guarda como marca durable en la propia suscripción (`Subscription.providerAmountTarget`), en la misma transacción que aplica el pago y sin datos personales.
   - Se intenta el `PUT /preapproval/{id}` tras el pago, y el cron del punto 6 lo reintenta de forma idempotente hasta que Mercado Pago confirme el monto.
   - No se intenta si la preaprobación está cancelada o no autorizada.
   - Si la marca queda pendiente más de 24 h, se genera una alerta al superadmin.
   - Mientras la marca esté activa, un cobro de la suscripción por el monto anterior se acepta, para no dejar en mora a quien pagó.
   - Cumple la regla de efectos secundarios del outbox: durable, transaccional, idempotente y sin datos personales. Evita agregar un tipo de job solo para esto.
2. **Lectura puntual de `Charge` por el rol `system` (amplía D20).**
   - Política RLS `system_charge_lookup`: el rol `system` (webhook y cron) puede leer **un único** `Charge` por su id, fijado en `app.charge_id` con `set_config` local a la transacción, solo para conocer su `tenantId`.
   - Inmediatamente después, todo sigue con `SET LOCAL app.tenant_id` y RLS.
   - Sin la variable, devuelve 0 filas. Copia el patrón de la lectura de `Subscription` por `providerSubscriptionId` (D24).
   - **No es una función `SECURITY DEFINER`**: las cinco de D20 siguen siendo las únicas.
3. **Precio "en llamada" fuera del panel.** `setupCallAmount` no se entrega al panel del tenant (`GET /billing/plans`). Solo lo ven el backoffice y el monto del link generado.
4. **Un cobro no pasa a `paid` sin pago.** La base exige un `Payment` aprobado del mismo monto y moneda para marcar un `Charge` como `paid`.

## D44 — Variantes de plantilla del sitio, demos en la landing y cuentas reales de la demo · Cerrada (pedida por el humano el 2026-11-24)

**Contexto.** El humano quiere que la landing de SmartProp muestre plantillas ya desarrolladas como demo. La demo "en llamada" que se pide desde la landing muestra solo el panel de administración. D36 fijaba una sola plantilla; esta decisión la amplía.

**Decisión.**
1. **Variantes de plantilla como dato.**
   - `TenantSite.template` elige la variante visual del sitio. Los valores son `classic` (la actual de D36, valor por defecto), `editorial` y `essential`.
   - Es expand: si falta, rige `classic`.
   - Las variantes cambian **solo el diseño**: tienen las mismas secciones de `TenantSite`, los mismos datos y endpoints de la API, el mismo tracking de métricas (que se ven en el mismo panel), los mismos filtros en la URL, i18n, SEO, consentimiento y accesibilidad.
   - No hay forks por cliente: el código de cada variante vive en `apps/site` y lo elige el dato.
   - La variante la fija el superadmin (backoffice o seed). El panel del tenant no cambia.
   - Cada variante cumple las metas de D8 y Calidad: Lighthouse ≥ 90, Core Web Vitals "bueno" en mobile y axe sin errores.
   - Se diseñan con las skills `design-taste-frontend` e `impeccable`.
2. **Demos en la landing.**
   - La landing de `apps/smartprop` suma una sección «Demos» con una card por sitio de demo: la SmartProp de D37 (`classic`, sin cambios) y dos inmobiliarias de demo nuevas, una por variante (`editorial` y `essential`). Cada demo nueva tiene publicaciones y fotos con licencia libre, como D37.
   - Las cards llevan al sitio de cada demo.
   - El CTA «Solicitar demo» agenda una demostración **del panel de administración**.
   - Los tenants de prueba `norte` y `sur` (y otros de pruebas) siguen existiendo para la suite de aislamiento y los E2E, pero no aparecen en la sección Demos ni se crean en staging ni en producción.
3. **Dominios de las demos.**
   - Excepción a la regla de dominio propio: los sitios de demo son de SmartBusiness, no de un cliente, y se publican en subdominios de `smartbusiness.ar` con la forma `<slug>.demo.smartbusiness.ar`.
   - Llevan `noindex`, para no competir en buscadores con clientes reales.
4. **Cuentas reales.**
   - En la demo y en staging, el superadmin y el dueño de la inmobiliaria SmartProp de demo usan direcciones reales que se configuran **solo por variables de entorno** sin commitear (`DEMO_SUPERADMIN_EMAIL` y `DEMO_SMARTPROP_OWNER_EMAIL`). Nunca se guardan en el repo, en el estado de la demo ni en los logs.
   - Ingresan con Google o con contraseña. La contraseña la define el titular con «recuperar contraseña».
   - El superadmin mantiene el 2FA obligatorio (D21) y entra **solo con contraseña + 2FA**, también en la demo y en staging: el botón de Google no le da acceso (confirmado por el humano el 2026-11-24, sin cambios respecto de D27.1). La cuenta del dueño de la demo SmartProp sí puede usar Google o contraseña. Como el superadmin no se recupera por email, en la demo y en staging define su contraseña en su propia terminal (`staging-set-password`, sin eco); ese cambio cierra sus sesiones, reinicia sus bloqueos y **queda en `AuditLog`** con la acción `auth.superadmin_password_set`, sin datos personales (confirmado por el humano el 2026-11-24).
   - Esas dos direcciones se suman a la lista permitida de envíos reales de D30.

**Motivo.** Mostrar el producto terminado sin exponer datos de pruebas, sin forks por cliente (la variante es dato), y separar la demo pública de las plantillas de la demo guiada del panel.

## D45 — Inmobiliarias bonificadas: la pantalla de suscripción muestra «sin cargo» · Cerrada (aprobada por el humano el 2026-11-24; criterio corregido el mismo día)

**Contexto.** Los pilotos exentos no tienen `Subscription` (D24.5) y la demo SmartProp de staging tiene una sin id de Mercado Pago. En los dos casos `GET /billing/subscription` responde 404 y P8 muestra «Contratar un plan», que no corresponde a una inmobiliaria que no paga por acuerdo. La primera versión deducía la bonificación de los datos («`active` sin suscripción confirmada»), pero en el flujo normal (L11) una inmobiliaria pasa a `active` al completar el onboarding y **antes** de contratar: se habría visto «sin cargo» y el panel le habría escondido el pago. Las pruebas de cobros (E2E-13) lo detectaron; el humano eligió una marca explícita.

**Decisión.**
1. **Marca explícita.** `Tenant` suma `complimentaryReason` (texto, 3 a 200 caracteres) y `complimentarySince` (fecha), los dos nulos o los dos cargados (expand: columnas nulas). Solo el **superadmin** la pone o la quita desde el backoffice (B2), con motivo obligatorio y `AuditLog` sin datos personales. El tenant no puede modificarla (fuera de las columnas editables del trigger `tenant_protect_columns`).
2. Una inmobiliaria está **bonificada** si tiene la marca **y** además: `Tenant.status` es `active`, no tiene suscripción confirmada con Mercado Pago (`providerSubscriptionId` nulo o sin `Subscription`), no tiene una contratación en curso (`pendingProviderSubscriptionId` y `pendingPlanId` nulos) y no tiene un `Charge` pendiente. Sin la marca, nunca es bonificada, aunque esté `active` sin suscripción.
3. P8 muestra un estado «Sin cargo»: «Plan <nombre> · sin cargo» si su `Subscription` habilita features, o «Plan bonificado» si no, con el texto de que la bonificación la gestiona SmartBusiness. **No** ofrece contratar, cambiar de plan ni de período, ni el link de la configuración. Pasar a un plan pago lo hace el superadmin (quitar la marca), como hoy.
4. El contrato se amplía con *expand/contract*: `GET /billing/overview` es nuevo; ninguna respuesta existente cambia de forma (incluido el 404 de `GET /billing/subscription`).
5. Las rutas de cobro no cambian sus reglas. Iniciar un checkout sobre una fila bonificada no le quita sus features hasta que se aprueba el pago (el plan elegido vive en `pending*`).
6. La demo SmartProp (seed local y de staging) y los pilotos se marcan con un motivo fijo. Pasa por el circuito de auditoría estricta de pagos y por la suite de aislamiento.

**Motivo.** La demo y los 3 pilotos tienen que ver su situación real en el panel sin inventar un cobro ni un id de Mercado Pago, y un cliente nuevo nunca tiene que ver «sin cargo» por estar activo antes de contratar.

## D46 — Descripción opcional para publicar y logos cargados desde el backoffice · Cerrada (pedida por el humano el 2026-11-27)

**Contexto.** Probando staging desde el celular, el humano encontró el formulario de carga de propiedades demasiado estricto: para publicar se exigía una descripción de al menos 50 caracteres. Además, el logo de la inmobiliaria (claro y oscuro) y el favicon, que el schema de `TenantSite` ya admite (D1.5), solo se cargaban durante el onboarding: el superadmin no tenía dónde subirlos.

**Decisión.**
1. **Descripción opcional.** Una publicación se puede publicar sin descripción en el idioma principal: `validatePublishable` ya no emite `DESCRIPTION_REQUIRED` ni `DESCRIPTION_TOO_SHORT` (los códigos siguen en el enum por *expand/contract*; `DESCRIPTION_MIN_TO_PUBLISH` deja de usarse). El tope de 5000 caracteres no cambia. Las demás reglas para publicar (título de 10 caracteres o más, foto de portada con texto alternativo, precio, ubicación, matrícula) no cambian.
2. **Si no hay descripción, se usa el título.** Donde el sitio muestra o declara la descripción (ficha, tarjetas, meta description, Open Graph, JSON-LD), una descripción vacía se reemplaza por el título de la publicación. Una traducción aprobada en otro idioma sigue necesitando título; su descripción también pasa a ser opcional, con el mismo reemplazo.
3. **Logos desde el backoffice.** El editor del sitio del superadmin (B2) permite subir, reemplazar y quitar el logo claro, el logo oscuro y el favicon del tenant, sobre el borrador de `TenantSite` (se publican con el flujo de L07). La subida es directa a Cloudinary con una firma de la API que pide el superadmin para ese tenant, en la carpeta del tenant (`smartprop/<tenantId>/brand/`), con los mismos controles de tipo y tamaño que las fotos (D16; el logo además admite SVG; el favicon solo png o ico). No se agregan variantes nuevas al schema.

**Motivo.** Cargar propiedades desde el celular sin trabas que no aportan a la publicación, y que el superadmin pueda completar la marca de cada inmobiliaria sin repetir el onboarding.

## D47 — Gestión inmobiliaria, versión 1 (alquileres) · Aprobada por el humano el 2026-11-27 (supuestos contables a validar)

**Contexto.** El humano aprobó avanzar con las funcionalidades imprescindibles del módulo de gestión (informe [`gestion-informe-plan.md`](gestion-informe-plan.md), §4.1) y con Cloudflare R2 para los documentos privados. Pidió además que **no llegue a staging hasta estar validado** (staging se usa para captar clientes) y que **no haya funcionalidades a medias**. Modifica D5 (la gestión deja de ser solo "etapa posterior") y amplía D20.

**Decisión.**
1. **Alcance de la versión 1 = I1–I16** del informe: libro de partida doble, personas, propietarios del inmueble, contratos de locación, cuotas, ajustes por índice, cobranzas con recibo no fiscal, cuentas corrientes, liquidaciones con PDF y email, caja y bancos con separación de fondos, gastos del inmueble, alertas, documentos privados, reportes con exportación del libro en CSV, importación desde planilla, permisos y auditoría. Sigue el diseño de [`gestion-inmobiliaria.md`](gestion-inmobiliaria.md). Todo lo "útil" y "opcional" del informe (ARCA, portal, link de Mercado Pago, WhatsApp, conciliación, ventas, comisiones, reclamos, autorizaciones, cierre de período, adelantos) sigue **fuera** hasta una decisión nueva.
2. **Integración sin pasar por staging.** El desarrollo se integra en la rama `feat/gestion` (PRs de cada tarea contra esa rama, con el CI completo). `feat/gestion` entra a `main` en **un solo PR**, recién cuando la versión 1 está completa, con todas las pruebas en verde y **aprobada por el humano** después de su validación. Además, todo queda detrás de la feature `management` (planes Pro y Full; D5), apagada para todos los tenants hasta que el superadmin la habilite.
3. **Documentos privados en Cloudflare R2**, detrás de la interfaz `DocumentStorage` (implementación real con la API S3 de R2 y una falsa para las pruebas). Bucket sin acceso público; descarga solo por URL firmada de 5 minutos emitida por la API después de verificar tenant y permiso. Claves `tenants/<tenantId>/documents/<id>`. La cuenta y las claves las crea el humano.
4. **Índices.** Interfaz `IndexProvider` (real: archivos del BCRA para el ICL e INDEC para el IPC; falsa en las pruebas). Los valores de índices son **datos globales** (no de un tenant), los carga un job `system` y el superadmin puede cargarlos o corregirlos a mano. Si falta el índice de un ajuste, el ajuste queda pendiente y se avisa; nunca se inventa un valor.
5. **Ampliación de D20.** El superadmin **no lee** personas, propietarios, contratos, cuotas, cobros, liquidaciones, libro, gastos ni documentos de un tenant; solo conteos agregados para el backoffice. Las tablas nuevas tienen RLS con `FORCE` y entran en la suite de aislamiento (bloqueante). El outbox, los logs y `AuditLog` guardan solo IDs.
6. **Supuestos contables provisionales** (a validar por un contador antes de liberar; el sistema los deja como configuración o en un único lugar del código):
   - los honorarios de administración se reconocen como ingreso cuando la inmobiliaria los **retira** de la cuenta de terceros (asientos B y E del diseño);
   - los **punitorios** se asignan por contrato al propietario o a la inmobiliaria;
   - el **depósito en garantía** se guarda en su moneda y no se actualiza;
   - la imputación de un cobro va a las cuotas más viejas primero;
   - la mora se calcula sobre el saldo vencido de cada cuota, con tasa diaria del contrato.
7. **Regímenes de ajuste.** El contrato guarda su régimen (`law27551`, `law27737`, `dnu70_2023`) además del índice y la periodicidad; el cálculo encadena los índices, nunca los suma.
8. **Validación antes de `main`.** La versión 1 se considera validada cuando: (a) todos los hitos GM1–GM6 cierran con sus compuertas; (b) los casos de oro (liquidaciones calculadas a mano) coinciden al centavo; (c) la suite de aislamiento y la revisión de seguridad con el circuito estricto de pagos están en verde; (d) el humano la prueba en un entorno de validación separado de staging y la aprueba.

**Motivo.** Entregar el ciclo completo de administración de alquileres sin exponer a los clientes de staging a algo incompleto, con dinero de terceros tratado con el mismo rigor que los pagos.

## D48 — Decisiones de diseño de la gestión v1 (O-1 a O-18) · Provisional (2026-11-27)

**Contexto.** El diseño detallado de la gestión v1 (Fase 1 de D47) encontró 18 huecos que el diseño previo no resolvía. Están descriptos con opciones en [`desarrollo/plan-gestion.md`](desarrollo/plan-gestion.md) §7. El humano pidió avanzar sin esperar y documentar todo; por la regla de autonomía del orquestador se adopta la **recomendación** de cada una, aislada en un solo lugar del código para poder cambiarla sin migrar datos.

**Decisión (provisional, revisable por el humano antes de GM7).**
1. **O-1** Ventana de índices configurable por contrato (por defecto, IPC con 2 meses de desfase e ICL con 0 días). A validar con un abogado y los pilotos.
2. **O-2** Los ajustes se aplican **a mano** con vista previa; sin confirmar, la cuota no se emite y hay alerta crítica.
3. **O-3** Un cobro mayor que la deuda se **rechaza** (sin saldos a favor en la v1).
4. **O-4** Un cobro en otra moneda que la del contrato se **rechaza** (sin tipo de cambio en la v1).
5. **O-5** Todas las líneas de la cuota se acreditan al propietario; los gastos se pagan desde su cuenta y el inquilino los reintegra.
6. **O-6** Honorarios de colocación (cuenta 4.3) fuera de la v1.
7. **O-7** Una sola cuenta 1.1 de efectivo; la custodia la indica la caja (`CashAccount`).
8. **O-8** Los propietarios de un contrato firmado no cambian: se rescinde y se firma uno nuevo.
9. **O-9** Imputación dentro de la cuota: punitorio, alquiler, expensas, servicios, cargos; los punitorios se reconocen al cobrarlos. A confirmar por el contador.
10. **O-10** A los 180 días de la baja de un tenant se anonimizan las personas, se borran sus documentos e importaciones y se conserva el libro sin personas; la exportación previa incluye la gestión.
11. **O-11** Sin fotos de saldos (`BalanceSnapshot`) en la v1; se agregan si el p95 de un saldo supera 100 ms.
12. **O-12** Una importación no se deshace entera: se corrige con reversas.
13. **O-13** Sin antivirus en la v1: solo PDF, JPEG y PNG verificados por contenido y descarga forzada.
14. **O-14** La lista bloqueante de `CLAUDE.md` se amplía con los casos de gestión al integrar (GM7-06), con aprobación del humano.
15. **O-15** Sin cierre de período: un asiento admite hasta 62 días hacia atrás, solo el `owner`, con `AuditLog`.
16. **O-16** La importación crea inmuebles mínimos (sin publicación) cuando no existen.
17. **O-17** Regla del régimen `law27737` (ICL cada 4 meses) en un solo lugar de `packages/shared`, a validar por un abogado.
18. **O-18** Cobros sin identificar y conciliación de tres vías fuera de la v1; el control propio es la cobertura de fondos de terceros.

**Motivo.** Avanzar con el criterio más conservador para el dinero de terceros (rechazar antes que adivinar) y dejar cada supuesto en un único lugar para revisarlo con el contador, el abogado y los pilotos.

**Ampliación de D48 (2026-11-27, revisión de seguridad de GM1).** Políticas del libro adoptadas por el orquestador según el circuito estricto de pagos:
- **O-19** Un asiento común sobre una cuenta o caja **inactiva** se rechaza (`ACCOUNT_INACTIVE`); una reversa sí se permite, para que corregir nunca quede bloqueado.
- **O-20** Una reversa no puede fecharse **antes** que el asiento original.
- **O-21** La base impone INV-03: una reversa invierte exactamente los movimientos de la original (mismo origen, sin autorreferencia), además del servicio.
- **O-22** Tope de volumen: los débitos acumulados por tenant y moneda (sin reversas) no superan la mitad de `MAX_MANAGEMENT_AMOUNT` (`AMOUNT_LIMIT_EXCEEDED`), para que ningún saldo pueda pasar el entero seguro y bloquear las lecturas. Un asiento tiene como máximo 100 movimientos.
- **O-23** Toda ruta de gestión declara sus roles; ninguna admite `agent` salvo que figure en una lista explícita de excepciones (vacía en GM1).
- **O-24** La numeración de recibos y liquidaciones solo avanza de a uno (lo impone la base).

**Ampliación de D48 (2026-11-27, revisión de seguridad de GM2).** El `agent` ve el documento de una persona enmascarado, pero podría probar valores y deducir, por el 409, quién existe:
- **O-25** Un `agent` **no cambia** `documentType` ni `documentNumber` en `PUT /people/:id` (403, como el CBU). En `POST /people` el `409 PERSON_DUPLICATE` **no incluye `existingId`** para un `agent` (owner y admin sí). Las altas del `agent` tienen un tope de 30 por hora y por usuario.
- **O-25 (residuo aceptado, 2026-11-27, 2.ª verificación de seguridad de GM2)** el `agent` sigue distinguiendo un `409` de un `201` al dar de alta una persona, lo que revela que ese documento ya existe en el tenant, sin decir de quién (sin `existingId`, y con el documento enmascarado al leer). La fuga queda acotada por el tope de 30 altas por hora y por usuario; no se cierra porque ocultar el duplicado impediría al agente corregir el alta.

**Ampliación de D48 (2026-11-27, cierre de GM2).** Criterios adoptados por el orquestador durante GM2, a revisar por el humano:
- **O-26** Los garantes de un contrato se pueden quitar mientras esté en borrador o activo; los propietarios al firmar y los cargos programados solo cambian en borrador (un cargo activo se cierra con `toPeriod`).
- **O-27** Al activar un contrato se conservan los propietarios del borrador (copiados del inmueble al crearlo); solo se copian de nuevo si el borrador no tiene ninguno.
- **O-28** Un documento borrado se purga de R2 a los 7 días en todo tenant, tenga o no la feature; cada borrado queda en `AuditLog` (solo IDs). El enlace de descarga usa un nombre genérico (`documento-<id>.<ext>`).
- **O-29** El agente ve, sube y descarga solo documentos de tipo contrato de un contrato; no borra ni ve los de identidad.
- **O-30** Subidas de documentos: 20 por hora por usuario y como máximo 2 simultáneas por usuario y 2 por tenant, con 30 s para recibir el archivo.

**Ampliación de D48 (2026-11-27, contratos de GM3).** Huecos del diseño de cuotas y ajustes, resueltos por el orquestador con el criterio más conservador (revisables por el humano y a validar con el contador y el abogado):
- **O-31** (precisada por O-40) Un ajuste `reverted` cuenta como resuelto: no bloquea la cuota de su período, que se emite con el monto previo. Si hacía falta otro valor, se carga un ajuste manual (O-2) en un período posterior. Revertir solo se permite si la cuota del período no se emitió (`ADJUSTMENT_PERIOD_ISSUED`).
- **O-32** El ancla del ajuste (`adjustmentAnchor`) avanza tanto al aplicar como al omitir un ajuste: cada ventana cubre un solo período, también para el ICL.
- **O-33** No se generan ajustes de períodos anteriores al primer período con cuota del contrato (`firstInstallmentPeriod`).
- **O-34** El job no propone el ajuste N+1 de un contrato hasta que el N esté resuelto (aplicado, omitido o revertido).
- **O-35** Índice esperado: el IPC del mes M se espera hasta el día 20 del mes M+1; el ICL del día D, hasta el día D+3. Pasado ese plazo sin valor, alerta.
- **O-36** Una línea de cuota sin monto (variable o alquiler de un período parcial) solo puede existir en una cuota en borrador; la cuota no se emite hasta completarla.
- **O-37** Si el total de una cuota diera negativo, la cuota queda en borrador con un motivo de revisión y una alerta; nunca se emite ni se asienta.

**Ampliación de D48 (2026-11-27, ajuste de alertas de GM3).** Criterios del orquestador sobre los avisos de índices y de cuotas en borrador:
- **O-38** Índice faltante → aviso al superadmin. Cuando `index-sync` detecta un valor esperado vencido (O-35), encola un `admin_alert` global (sin tenant) por outbox, agrupado: como máximo **uno por serie y por día** (de Buenos Aires), con la clave `index-missing:<serie>:<día>:notify-admin`, sin importar cuántos valores falten (una instalación nueva no manda decenas de emails). Si siguen faltando, vuelve a avisar al día siguiente. El payload lleva solo la plantilla `index_value_missing` y la serie (la lista blanca del outbox no admite números, así que no dice cuántos faltan); ningún dato de tenants.
- **O-39** Cuotas en borrador de meses anteriores. La alerta `installment_draft` se mantiene mientras exista un borrador con motivo de revisión de cualquier mes hasta el actual: `warning` en el mes en curso y `critical` en meses anteriores (la cuota está atrasada sin emitir). Un borrador de un mes futuro no alerta.

**Ampliación de D48 (2026-11-27, revisión de seguridad de GM3).** Criterios del orquestador tras la revisión de seguridad del hito (circuito estricto de pagos):
- **O-40** Revertir un ajuste. Se rechaza con `409 ADJUSTMENT_PERIOD_ISSUED` si existe una cuota **no anulada y no borrador** (emitida, parcial o pagada) con `periodMonth >= effectivePeriod` del ajuste: las cuotas posteriores encadenan el monto. Los **borradores** de esos períodos se descartan (`draft → void`, sin asiento, con su `AuditLog`) en la misma transacción del revert, para que el job los regenere con el monto previo. La misma regla (`>=`) la impone el disparador `rent_adjustment_guard` al revertir; aplicar sigue mirando solo la cuota del propio período. Reemplaza el «solo si la cuota del período no se emitió» de O-31. Para que no haya carrera, emitir una cuota, aplicar, omitir y revertir bloquean en el mismo orden: contrato, cuota, ajustes.
- **O-41** Plausibilidad de índices. `index-sync` rechaza el lote **entero** (`invalid_response`, no guarda nada) si una revisión de un valor `provider` ya guardado cambia más de 1 %, o si un valor nuevo difiere del vecino anterior de la serie más de 25 % (IPC, mensual) o más de 2 % (ICL, diario); los límites son estrictos (exactamente 1, 2 o 25 % se acepta) y un valor manual cuenta como vecino pero no se toca. En ese caso, y también cuando se aceptan revisiones (`updated > 0`), encola un `admin_alert` global (sin datos de tenants), como máximo uno por serie y día de Buenos Aires: plantilla `index_value_suspect`, clave `index-suspect:<serie>:<día>:notify-admin`. Además, el aviso de índice faltante (O-38) sale también del job `management-alerts` (una vez por serie y día, misma clave), de modo que no depende de que haya URLs de proveedor configuradas.
- Contratos rescindidos: `adjustments-prepare` los incluye hasta su mes de rescisión y los ajustes de períodos `<= terminatedOn` se pueden aplicar u omitir; así ninguna cuota queda bloqueada para siempre por un ajuste abierto.
**Ampliación de D48 (2026-11-28, contrato de GM4).** Criterios del orquestador por recomendación, a revisar por el humano y, los contables, por el contador:
- **O-42** Vista previa del cobro **sin endpoint propio**: el panel calcula la imputación con la misma `allocatePayment` de `packages/shared` sobre `GET /contracts/:id/debt`; la API recalcula todo al registrar y nunca confía en la vista previa del cliente.
- **O-43** Descuentos con varios propietarios: el cobro que **cancela** una cuota ajusta su reparto por propietario para que la suma de los cobros de esa cuota sea exactamente lo acreditado por el asiento A (sin residuos de 1 o 2 centavos en `2.2`); los cobros parciales previos usan `splitByShares` sobre el neto. **A validar con el contador.**
- **O-44** Punitorios con varios propietarios: el punitorio del cobro que corresponde al propietario se reparte **una vez por cobro**, con `splitByShares` sobre las participaciones del contrato (una partida por propietario en el libro).
- **O-45** Cobro en efectivo contra una caja que no es de efectivo: **422 `VALIDATION_ERROR`** sobre el campo `method` (L17-22), sin código nuevo. Cajas con nombre repetido o desactivar una caja con saldo: **409 `CONFLICT`**.
- **O-46** El agente con `agentsCanCollect` registra y ve cobros, pero **no ve honorarios**: la API devuelve `ownerShares` vacío para el rol `agent` (mínimo privilegio; los honorarios son información de la inmobiliaria).
- **O-47** El agente con `agentsCanCollect` puede **leer** `GET /cash-accounts` (solo cajas activas, con su saldo, para elegir dónde entra el cobro: quien cobra en efectivo ya maneja esa caja); sin la opción, 403. Crear, editar, desactivar y ver movimientos sigue siendo de owner y admin. En la suite, las rutas de cobro del agente se prueban con la opción activada (404 entre tenants) y apagada (el mismo 403 para un id propio, ajeno o inexistente, sin mirar el recurso).
- **O-48** Reversa repetida de un cobro (L22-03/L22-14): mismo cobro con el mismo motivo y la misma nota → 200 con la misma reversa; con otro motivo o nota → 409 `ALREADY_REVERSED`. `/reverse` no exige `Idempotency-Key`.
- **O-49** Reversa que deja sin cobertura los fondos de terceros (L22-08, INV-07): el **owner** puede revertir igual y se abre la alerta `coverage_deficit` (una por moneda, sin reabrir una descartada); el **admin** recibe 409 `INSUFFICIENT_THIRD_PARTY_FUNDS`.
- **O-50** Revertir un cobro que no es el último de su cuota: se recompone el estado de la cuota repitiendo los cobros vigentes (el punitorio que el cobro revertido había cancelado vuelve a quedar impago); los honorarios ya retenidos se acotan a `redondeo(base × bp)` sin devolución. **A validar con el contador.** Hasta GM5, toda parte con `settlementId` cuenta como liquidación emitida y la reversa se rechaza con `IN_ISSUED_SETTLEMENT`.
- **O-51** Registrar un cobro no encola emails ni avisos (el diseño no los define): deja asiento, recibo y `AuditLog`.
- **O-52** Recibos: una sola secuencia sin saltos por tenant (`ManagementSequence('receipt')`), no por punto de venta; cambiar el punto de venta no reinicia la numeración. El PDF lleva la razón social (`Tenant.legalName`; si falta, el slug). El PDF de un recibo anulado es un `Document` aparte con «ANULADO»; `Receipt.documentId` no cambia.
- **O-53** Cuentas corrientes: las dos (inquilino y propietario) son solo de owner y admin. Se mantiene el invariante de GM1 «el libro nunca es del agente»; el agente con `agentsCanCollect` ve lo que necesita para cobrar en `GET /contracts/:id/debt` (mismo 403 sin la opción). La del propietario muestra el Haber de `2.1` neto de honorarios, sin una línea de honorarios aparte.
- **O-54** Anular una cuota emitida (L22-09/10): solo sin cobros vigentes imputados (si no, 409 `INSTALLMENT_HAS_PAYMENTS`); repetirla siempre responde 409 `ALREADY_REVERSED` (como la tabla de `arquitectura.md`, a diferencia de O-48 para cobros). En el detalle de una cuota, el agente sin `agentsCanCollect` ve el estado pero no las imputaciones. La deuda de un contrato en borrador es vacía (no 404).
- **O-55** Mora (`overdue`, L21-02/03): una alerta por cuota emitida o parcial vencida con capital impago; `warning` de 1 a 30 días y `critical` desde 31; se resuelve al cobrarse o anularse y se reabre si una reversa la deja vencida; una descartada vuelve solo al pasar a `critical`. La cuota vencida de un contrato rescindido o terminado **sigue en mora** (la deuda no se extingue con el contrato).
- **O-56** Reparto por propietario de un cobro (corrige O-43 tras los hallazgos H1 y H2 de las pruebas de propiedades de GM4): por **acumulado** de cada cuota. El objetivo es el reparto de lo acreditado por el asiento A proporcional al capital acumulado cobrado; el bruto de cada propietario es objetivo menos lo ya repartido (leído de los `PaymentOwnerShare` vigentes), recortado a `[0, lo que le falta]` y ajustado para sumar el capital del cobro. Garantiza brutos no negativos, que nadie supere lo acreditado y el cierre exacto al cancelar la cuota. Límite conocido: `PaymentOwnerShare` guarda un bruto por cobro y propietario (no por cuota); si un cobro de **varias cuotas** queda desfasado por la reversa de un cobro anterior que compartía una cuota, el cierre por cuota puede diferir en centavos, pero el `2.2` de cada propietario del contrato cierra en 0. Si un honorario supera el bruto de un propietario en un cobro (pocos centavos), el neto negativo se asienta al Debe de `2.1`. **A validar con el contador.**
**Ampliación de D48 (2026-11-28, contrato de GM5).** Criterios del orquestador por recomendación, a revisar por el humano y, los contables, por el contador:
- **O-57** Pagar una liquidación después de revertir su pago: la clave idempotente del asiento D lleva el número de intento (`settlement:<id>:pay` el primero, `settlement:<id>:pay:<n>` los siguientes) y la liquidación guarda el intento. Corrige un hueco de `modelo-datos.md` §8.3.1, donde un segundo pago repetía la clave y devolvía el asiento ya revertido.
- **O-58** Cerrar una liquidación con neto cero o negativo usa el mismo `POST /settlements/:id/pay` sin caja: `cashAccountId` es obligatorio si el neto es positivo y se rechaza (422) si no lo es. El neto negativo se arrastra a la próxima liquidación del propietario.
- **O-59** No se revierte el pago (o cierre) de una liquidación cuyo neto negativo ya se arrastró a otra: 409 `INVALID_TRANSITION` (evita contar el arrastre dos veces).
- **O-60** Reenviar la liquidación a un propietario sin email y pedir el libro diario por más de 366 días responden 422 `VALIDATION_ERROR`, sin códigos nuevos.
- **O-61** Retiro de fondos propios (asiento E): solo si el excedente de cobertura de terceros (INV-07) no queda negativo; con un déficit previo no se retira nada, tampoco honorarios. Es lo más conservador; aflojarlo requiere decisión del humano.
- **O-62** Las exclusiones de un borrador de liquidación se guardan en `OwnerSettlement.excludedItems` (`jsonb`, solo ids, máximo 500), sin tabla aparte. Las partes de cobros y gastos se marcan con `settlementId` **al emitir** (el borrador es una vista previa; `SETTLEMENT_ITEMS_TAKEN` si otra liquidación las tomó) y se liberan al anular, en la misma transacción. El arrastre (`carriedIntoSettlementId`) se fija al emitir la liquidación que lo absorbe; una liquidación de neto cero se arrastra sin línea.
- **O-63** Columnas que la migración 067 agrega sobre `modelo-datos.md` §8.3: idempotencia (`idempotencyKey`, `requestHash`) y campos de anulación/reversa en `Expense` y `CashTransfer` (como `LeasePayment`), `createdBy`, `excludedItems` y `payAttempt` (O-57) en `OwnerSettlement`.
- **O-64** Gastos (GM5-03): un gasto a cargo de la inmobiliaria exige proveedor (el asiento acredita `2.4`, que es por persona; 422 en `supplierId`). Pagar desde una caja de terceros respeta INV-07 con el criterio de O-61 (409 `INSUFFICIENT_THIRD_PARTY_FUNDS` también con déficit previo); reconocer el gasto no se frena (L19-13). Anular un gasto ya anulado: mismo motivo → 200, otro → 409 `ALREADY_REVERSED` (como O-48). Reintegro del inquilino: va a la primera cuota sin emitir del contrato (si no queda ninguna, 422 en `contractId`); anular el gasto con la línea en una cuota emitida → 409 `INVALID_TRANSITION` (primero se anula la cuota); con un borrador, la línea se quita y el total se recalcula. Alta y pago de gastos con el tope de 60 por minuto y usuario del diseño.
- **O-65** Emitir una liquidación exige que el borrador siga siendo lo que se vio: si desde la vista previa entró un cobro, se anuló una parte o la tomó otra liquidación → 409 `SETTLEMENT_ITEMS_TAKEN` y se vuelve a abrir el borrador. El pago es idempotente por estado y por la clave del asiento D (O-57); repetir la reversa de un pago ya revertido → 409 `ALREADY_REVERSED`. Una liquidación anulada con número entrega un PDF aparte con «ANULADA».
- **O-66** Reconocer un gasto a cargo de un propietario con `2.1` en cero o negativo sube `2.4` sin fondos que lo respalden y puede dejar negativa la cobertura de terceros (INV-07, hallazgo GM5-11-H1). La deuda con el proveedor es real, así que el alta **no se frena** para ningún rol (se mantiene O-64 y L19-13), pero si después del asiento la cobertura de esa moneda queda negativa se abre la alerta `coverage_deficit` como en O-49 (una por moneda, sin reabrir una descartada), en la misma transacción. Se evalúa en todo gasto reconocido sin pago en el acto (de propietario, inquilino o inmobiliaria), porque cualquiera sube `2.4`. INV-07 pasa a nombrar dos excepciones: la reversa (O-49) y el reconocimiento de un gasto. Provisoria por recomendación; la valida el humano al cierre de gestión.
- **O-67** Pagar una liquidación (revisión de seguridad GM5-13, hallazgo 1): el `Idempotency-Key` del pago se guarda por intento (hash de la clave y del cuerpo, como `Expense` y `CashTransfer`). La misma clave del intento vigente con el mismo cuerpo → 200 con el mismo resultado; con otro cuerpo → 409 como en el resto de la API; la clave de un intento ya revertido → 409 `ALREADY_REVERSED`, sin asiento. Solo una clave nueva abre el intento siguiente de O-57; si la liquidación ya está pagada con el mismo cuerpo, la clave nueva responde 200 y queda registrada contra el intento vigente (tras una reversa, también da `ALREADY_REVERSED`). Cierra la ventana en que un reintento tardío, posterior a la reversa, pagaba dos veces.
- **O-68** Los PDF que genera el sistema (`kind` `receipt` y `settlement`) no se borran por `DELETE /documents/:id` (422 `VALIDATION_ERROR`, como su subida manual). `POST /settlements/:id/resend-email` lleva un tope de 5 por hora por usuario y liquidación. Ambas son de la revisión GM5-13; provisorias por recomendación.
- **O-69** Importación (GM6-01): el CSV trae las siete hojas en un solo archivo, cada una precedida por una línea `#hoja,<nombre>` (un archivo, un SHA-256, como pide L20). Inmuebles y contratos llevan un `codigo` único dentro del archivo para referenciarse entre hojas; las personas se referencian por tipo y número de documento (del archivo o ya cargadas). Un contrato solo puede apuntar a un inmueble del mismo archivo.
- **O-70** Importación: los propietarios van en la fila del inmueble (hasta 4, con su porcentaje; O-27), y el error de «no suman 100 %» de L20-08 cae en esa fila. Los saldos de inquilinos se importan como cuotas adeudadas (una fila por cuota: contrato, período, vencimiento, monto, en la moneda del contrato) emitidas con el asiento A, sin tocar `3.1`. Los saldos de propietarios y de cajas van contra `3.1` como asientos de apertura.
- **O-71** Importación: el asiento de apertura se fecha en el día local de la confirmación (sin campo `openingOn`). Los cargos programados de los contratos no se importan (se cargan después en el contrato). El tipo de inmueble va como texto del catálogo (`PROPERTY_TYPE_UNKNOWN` si no existe); sin columna de localidad. Importes en la moneda con hasta 2 decimales y sin separador de miles (un valor ambiguo como `1.500` se rechaza); porcentajes sin `%`.
- **O-72** `ImportJob` guarda `failureCode` (columna en la migración 069) para el estado `failed` de L20. El resumen `/overview` informa las cuotas del mes como conteo por estado más facturado y cobrado por moneda, y «a liquidar» como la suma de los saldos positivos de `2.1` por moneda. Los conteos del backoffice incluyen `managedPropertiesCount` (modelo-datos), que faltaba en `arquitectura.md`.

- **O-73** Importación, retención y estados (GM6-02): `ImportJob` suma `createdBy`, `confirmedBy`, `confirmedAt` y `finishedAt`. El `data` de `ImportRow` se vacía al instante cuando la importación se cancela o vence (L20-17) y a los 7 días de `completed` o `failed`; `errors` solo guarda `{field, code}`, nunca el valor. Transiciones: `validated` → `confirmed`/`cancelled`/`expired`; `confirmed` → `running`/`completed`/`failed`; `running` → `completed`/`failed`; los terminales no cambian. Un mismo archivo (SHA-256) no se importa dos veces mientras haya otra importación confirmada, en curso o completada.

- **O-74** Alerta `owner_unsettled` (GM6-06, L21-07): los días sin liquidar se cuentan desde el primer crédito en la `2.1` del propietario posterior a su última liquidación emitida o pagada (una anulada no cuenta); sin créditos posteriores, desde esa liquidación; sin ninguna de las dos fechas no alerta. Así un propietario que cobra tras meses sin movimiento no alerta de inmediato.
- **O-75** La alerta `coverage_deficit` usa un solo criterio en todas sus vías (reversa del owner, gasto reconocido y job diario): el déficit de INV-07 de `computeCoverage` por moneda. Un saldo negativo de `2.1` o `2.7` de una persona no abre esa alerta por sí solo. Evita que el job resuelva una alerta que la reversa vuelve a abrir. La apertura de una importación (GM6-04) es otra vía con el mismo criterio.

- **O-76** Importación (GM6-04): los saldos de apertura se asientan en una transacción por moneda con la clave `import:<job>:opening:<moneda>` (L20-14). Confirmar una importación ya confirmada responde 409 `IMPORT_DUPLICATE_FILE` sin encolar otro job (L20-12); una cancelada o fallida, 409 `INVALID_TRANSITION`. La vista previa valida el teléfono igual que al aplicar (`INVALID_PHONE`), para que una fila válida no falle después.

- **O-77** Apertura de una importación con muchos saldos (BUG-GM609-1): como un asiento admite hasta 100 movimientos (O-22), la apertura de cada moneda se parte en varios asientos balanceados contra `3.1`, cada uno de hasta 100 movimientos, con la clave `import:<job>:opening:<moneda>:<n>`. Todos van en la misma transacción del job, así que la importación sigue siendo todo o nada. Corrige O-76, que decía un asiento por moneda.

- **O-78** Importación de volumen y trabajo largo (correcciones de GM6-09 y revisión GM6-11): (1) un handler del outbox puede declararse de trabajo largo con un tope duro (`maxRuntimeMs`); mientras corre, el runner renueva su reserva (`nextRunAt`) en una transacción corta aparte, sin consumir intentos, y si la renovación ve que la fila ya no es de ese intento aborta `job.signal`; `management_import` lo es, con tope de 15 min. La exclusión mutua de dos ejecuciones la da el `FOR UPDATE` de la fila del `ImportJob`, no la reserva, y esa espera tiene `lock_timeout` (10 s, error transitorio: el job se reintenta). La aplicación mira `signal` antes de cada fila y de cada asiento y, cancelada, hace rollback. (2) El barrido de gestión pasa a `failed` (`INTERNAL_ERROR`) las importaciones `confirmed` o `running` sin cambios hace más de 60 minutos (más que el tope de 15 min y los reintentos con backoff), saltando las que una transacción viva tiene bloqueadas; el archivo (SHA-256) puede volver a subirse. (3) Al aplicar se vuelve a leer el estado del tenant (`active`, `past_due` o `provisioning`, como el panel) y la feature `management`; si se perdieron, `failed` con `STATE_CHANGED` sin escribir nada. El rol de firma sigue siendo `admin` con el usuario que confirmó, sin revalidarlo (queda a criterio del humano). (4) Dentro de una transacción el libro recuerda la zona horaria, las sub-cuentas de persona, contrato o plan y la suma de débitos de cada moneda, que `lockCurrency` mantiene válida hasta el commit: no se repite por asiento una suma O(libro).

O-69 a O-78 son provisorias por recomendación del orquestador; las valida el humano al cierre de gestión.
