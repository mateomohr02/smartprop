# apps/site

Plantilla del sitio de cada inmobiliaria (Next.js, un proyecto de Vercel por tenant, mismo codigo). Lo que cambia entre
inmobiliarias es dato (`PublicSiteDto` de `packages/shared`), no codigo.

## Como esta armado (M4-03 y M4-04)

| Tema                   | Donde                                             | Notas                                                                                                                                                |
| ---------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Proxy firmado a la API | `src/lib/api/{client,signer,errors,public}.ts`    | Firma `SP-HMAC-V1` por request (timestamp + nonce). El tenant sale de `TENANT_ID`; tags `PUBLIC_RESOURCE_TAGS`; timeout; errores tipados; 404/410.   |
| ISR bajo demanda       | `src/lib/api/public.ts`, `src/app/api/revalidate` | El build no consulta la API. Las paginas se generan en el primer pedido (`generateStaticParams` vacio) y se invalidan por tag.                       |
| Idiomas                | `src/i18n/*`, `src/app/[locale]`                  | Principal sin prefijo, secundarios con `/<locale>/`. El principal es dato: `next.config.ts` reescribe lo no prefijado a `/_default/...` (ver abajo). |
| Tema                   | `src/lib/theme/*`, `src/app/globals.css`          | `themeToCssVariables` inyectado en `:root`; Tailwind lee las variables. Fuentes: lista cerrada con `next/font` (sin precarga, ver `fonts.ts`).       |
| Secciones              | `src/sections/*`                                  | Un componente por tipo de `SECTION_REGISTRY` (el tipo mapeado obliga a tenerlo). `featured_listings` es real (M4-04); `blog_latest` queda para M7.   |
| Paginas (M4-04)        | `src/app/[locale]/*`, `src/modules/*`             | Home, listado (S2), detalle (S3), legales y aviso 410 (S4). Rutas, filtros, mapa, galeria y SEO: ver "Paginas y rutas" mas abajo.                    |
| Consentimiento (RT-07) | `src/modules/consent/*`                           | Solo existe si el tenant activa GA4/Pixel/GTM. Nada de terceros carga antes de aceptar. Cookie tecnica `sp_consent`. Sin storage.                    |
| 301, noindex, robots   | `src/proxy.ts`, `src/config/*`                    | 301 al dominio canonico solo en produccion; `X-Robots-Tag` y `Disallow: /` fuera de produccion; politica de bots de IA de D1.2; CSP y cabeceras.     |

## Paginas y rutas (M4-04)

| URL (idioma principal / secundario)                  | Pagina                                 | Render                                                                                    |
| ---------------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------- |
| `/` y `/pt`                                          | Home (S1): secciones del registro      | ISR bajo demanda, tags `tenant:<id>:site` y `:listings`                                   |
| `/propiedades` y `/pt/imoveis`                       | Listado + mapa (S2), filtros en la URL | Por pedido (lee `searchParams`); los datos salen de `cachedApiCall` con la query canonica |
| `/<operacion>/<slug>` y `/pt/<operacion>/<slug>`     | Detalle (S3)                           | ISR bajo demanda, tag `tenant:<id>:listings`; 404 y 410 son resultados cacheados          |
| `/terminos`, `/privacidad`, `/cookies` (y su idioma) | Legales (texto plano de `TenantSite`)  | Por pedido                                                                                |
| `/no-disponible`                                     | Aviso de propiedad no disponible (S4)  | Lo usa el 410; no se indexa                                                               |
| `/sitemap.xml`                                       | Sitemap con `hreflang`                 | Dinamico (el build no consulta la API); cache por tag `:sitemap`                          |

- **Tabla de rutas** (`src/lib/routes/site-routes.ts`): el segmento de listado, de operacion y de los legales se traduce por
  idioma (`venta`/`venda`/`sale`...). Todo valor de la URL se valida con Zod ANTES de armar una ruta de la API; un segmento
  desconocido o un slug mal formado es 404 **sin llamar a la API**.
- **Filtros**: `parseListingFilters`/`serializeListingFilters` de `packages/shared`. El 301 a la URL canonica (valores por
  defecto, vacios del formulario, mayusculas, repetidos) lo da el `proxy` (`listing-query-redirect.ts`); los parametros que no
  son filtros (`utm_*`, `vista`) se conservan. Con filtros o en la vista de mapa (`?vista=mapa`) la pagina no se indexa.
  Los precios viajan en unidades enteras en la URL y en la unidad minima a la API (`toPublicListingsQuery`).
- **Mapa**: Leaflet en un chunk aparte (`next/dynamic`, `ssr: false`) que recien se descarga al entrar al viewport (o al elegir la
  vista de mapa). Una ubicacion `approximate` se dibuja SOLO como circulo del radio de la API (el centro ya viene desplazado);
  el pin existe solo con `showExactLocation`. Sin `MAP_TILES_ORIGIN` el sitio no ofrece mapa.
- **Fotos**: `next/image` con un loader propio (`src/lib/images`) que solo acepta URLs de `res.cloudinary.com`; el servidor arma
  la URL base con `CLOUDINARY_CLOUD_NAME` (lectura en runtime). Las imagenes llevan `fill` dentro de un contenedor con proporcion
  fija: sin salto de layout. Solo la primera foto del detalle y la portada del hero se precargan.
- **410** (D1.3): Next no deja que una pagina elija su codigo HTTP (solo 404; con streaming ya enviado es 200) y
  `NextResponse.rewrite(url, { status: 410 })` se probo: Next ignora el `status` del rewrite. Lo da el `proxy` (`gone-gate.ts`):
  para rutas con forma de detalle consulta el detalle por la API firmada. Cache local: 5 s "no cerrada" y 1 h "cerrada" en
  **dos mapas separados** y acotados (un barrido de slugs no desaloja a las cerradas), con consultas en vuelo deduplicadas por
  clave. La pagina del aviso se pide UNA vez por idioma a `NEXT_PUBLIC_SITE_URL` (nunca al `Host`) y se memoriza 60 s (cuerpo y
  cabeceras); la subpeticion lleva una marca con un valor secreto del proceso (`x-sp-internal`). Falla abierto.
- **Caches por URLs inventables**: la lectura del detalle (incluidos 404 y 410, con el tag de listados para que una
  reactivacion invalide la pagina) vence a los 60 s y la pagina tiene `revalidate = 300`: una URL inventada no vive mas de un
  minuto en la cache de datos. (Se probo no guardar el 404 lanzando desde la carga: la pagina 404 pierde su tag y una
  reactivacion dejaba de verse; hay prueba de humo "pausar y reactivar".) Las consultas con `min`/`max` o pagina >= 4 vencen a los
  2 minutos (el resto, red de seguridad de 1 h).
- **Filtro "Tipo" (interino)**: se arma con los tipos de las primeras 100 publicaciones (`getPropertyTypeOptions`). Falta
  `GET /public/property-types` (tarea aparte, shared + api); al existir solo cambia esa funcion.
- **JSON-LD** (`RealEstateListing` + `Offer` en el detalle, `Organization` en la home): lo arma `serializeJsonLd`, que escapa `<`, `>`
  y `&`. Sin precio visible no hay `Offer`; con ubicacion aproximada no hay direccion ni coordenadas.
- **Contacto**: es el de la inmobiliaria (`TenantSite.contact`); el sitio no muestra al agente. El formulario de consulta
  (M5-04) vive en `data-slot="inquiry-form"`: ver "Formulario de consulta y metricas" mas abajo.
- **Idiomas**: `next-intl` para la interfaz (`src/messages/{es,pt,en}.json`); el contenido del tenant sale de `TenantSite` y de las
  traducciones de la API (una publicacion sin traduccion aprobada no existe en ese idioma: lo garantiza la API).

## Formulario de consulta y metricas (M5-04, M6-04)

Ambos hablan SOLO con el servidor del propio sitio (mismo origen); el servidor firma con HMAC y reenvia a la API. El
`tenantId` sale de `TENANT_ID`; el navegador nunca lo decide ni lo manda.

| Ruta (`app/api/*`) | Handler                        | Reenvia a                                  | Respuesta al navegador                                                         |
| ------------------ | ------------------------------ | ------------------------------------------ | ------------------------------------------------------------------------------ |
| `POST /api/leads`  | `lib/leads/handle-lead.ts`     | `POST /public/leads` (IP y UA firmados)    | `{ state }` = un `ContactFormState` de shared: 200 exito, 422 campos, 429, 503 |
| `POST /api/e`      | `lib/metrics/handle-beacon.ts` | `POST /public/events` (IP firmada)         | **204 siempre** (valido, descartado o con la API caida)                        |
| `POST /api/e/s`    | idem (`handleSearchBeacon`)    | `POST /public/searches` (IP y UA firmados) | 204 siempre                                                                    |

- **IP y user-agent del visitante** (`lib/visitor/request-info.ts`): salen del REQUEST REAL, nunca del cuerpo. IP: la
  cabecera que fija la plataforma (`x-vercel-forwarded-for`, o `x-real-ip` con `CLIENT_IP_HEADER`); `cf-connecting-ip` solo si
  el request trae el secreto de origen de Cloudflare (`CF_ORIGIN_SECRET` + `x-sp-cf-secret`). **Nunca `x-forwarded-for`**
  (`privacy-and-boundaries.test.ts` lo verifica). Sin IP no se firma ni se envia (el formulario cae al respaldo; el beacon
  descarta). Una cabecera con **coma** (lista) es invalida y falla cerrado: no se elige "el primero". `x-real-ip` solo es
  valido detras de un proxy que **sobrescribe** la cabecera (Vercel); en un servidor expuesto la escribe el visitante.
  Si `CF_ORIGIN_SECRET` existe pero tiene < 32 caracteres se ignora y el arranque lo avisa (`src/instrumentation.ts`, sin
  el valor). Los cuerpos se leen del stream con corte al superar el tope (32 KiB `/api/leads`, 16 KiB `/api/e*`), aunque
  no haya `Content-Length`. El user-agent se normaliza a ASCII imprimible para que la cabecera y la firma coincidan.
- **Firma**: `signer.ts` agrega `client-ip:<ip>` y `user-agent:<ua>` a la cadena (en ese orden, solo si estan); vectores de la
  API en `signer.test.ts`. `apiFetch.send` (y `apiSend`) devuelve el estado HTTP sin lanzar (el 429 trae `Retry-After`).
- **Formulario** (`modules/inquiry`): cinco estados de `ContactFormState` (reposo, enviando, exito, error por campo o API
  caida con el respaldo de WhatsApp/telefono, limitado). Honeypot `website`; consentimiento con `consentTextVersion` =
  `TenantSite.legal.privacy.version`; atribucion de la pagina de entrada (`readEntrySignals`: URL y referrer de la carga, sin
  storage). Validacion nativa en el navegador (sin React Hook Form ni Zod: pesan ~40 KiB y el LCP manda, BUG-M4-05-1) y
  autoritativa en el servidor con el schema compartido. Sin `TURNSTILE_SITE_KEY` no hay formulario (queda el respaldo).
- **Turnstile**: el script de Cloudflare se descarga al **primer toque del formulario** (o al enviar), nunca con la pagina;
  modo `execute` (el desafio corre al enviar). Exige ajustar la CSP: `challenges.cloudflare.com` en `script-src`,
  `frame-src` y `connect-src` (unico origen de frames permitido; `security-headers.test.ts`). No crea cookies propias ni
  requiere banner (es un control de seguridad, no analitica). No se pudo verificar contra el widget real (el entorno de
  pruebas no sale a internet): confirmar la CSP en staging con la clave real.
- **Beacon** (`modules/metrics`): solo **produccion** y fuera del modo borrador (`metricsBeaconEnabled()` de
  `config/metrics-beacon.ts` al renderizar y de nuevo en `/api/e`). Excepcion SOLO local: `SITE_METRICS_BEACON=local` (la demo)
  lo habilita sin `VERCEL_ENV`; con `VERCEL_ENV` definido el sitio no arranca (`instrumentation.ts`) y en ese modo, sin
  cabecera de IP de plataforma se usa `127.0.0.1` tambien en el formulario de consulta (`resolveVisitorIp`: solo ante
  ausencia; una cabecera invalida no se reemplaza; sin el modo local, sin IP sigue siendo descarte/503). Efecto: todas las
  visitas y consultas locales comparten una IP (la demo sube el cupo por IP de leads de la API solo en su entorno) y el
  arranque avisa por consola. El codigo es un chunk aparte que baja DESPUES de la carga y con el navegador ocioso (`whenIdle`): no toca LCP
  ni TBT. `page_view` tras 1 s visible (+ `property_view` en el detalle), `section_view` por bloque (`[data-section]`, una
  vez por visita), clicks por `data-track` (`whatsapp_click`, `phone_click`, `instagram_click`, `contact_click`),
  `lead_submit` desde el formulario. Lotes de hasta 20, `sendBeacon` con `fetch keepalive` de respaldo,
  `credentials: omit`; sin cookies ni storage. Las senales de entrada (UTM, tipo de click id, host del referrer) viajan
  solo en el primer `page_view` de la carga. Un fallo en cualquier punto se ignora. El servidor valida el lote con
  `BeaconBatchSchema` (estricto: un `context`, IP o `tenantId` declarados por el navegador lo invalidan), agrega `context`
  (user-agent y pais/region de Vercel) y reenvia DESPUES de responder (`after`).
- **Busquedas**: el listado con filtros (pagina 1) informa `resultCount` y los filtros como slugs (`toSearchEvent`).

## Peso del JavaScript y LCP (NF-02, BUG-M4-05-1)

Con la red y la CPU simuladas de Lighthouse el LCP lo fija el peso de lo que se descarga antes del primer dibujo, no un recurso
lento. Reglas que lo sostienen (las dos primeras las verifica `privacy-and-boundaries.test.ts`):

- **El navegador no importa valores de `@smartprop/shared`** (solo tipos): el barril arrastra Zod (~40 KiB gzip). Lo que necesita
  un schema se valida en el servidor y llega como dato (p. ej. `validatedTrackers` → `ConsentManager`).
- **El navegador no carga `next-intl`** (~14 KiB gzip): no hay `NextIntlClientProvider`. Los Server Components traducen
  (`useTranslations` / `getTranslations`) y pasan los textos a los componentes de cliente como props (`labels`); los marcadores
  `{x}` se rellenan con `fillMessage`. La pagina de error (`error.tsx`, sin props) lee sus textos de `ErrorLabelsProvider`.
- **Radix (Dialog) y Leaflet se descargan al usarlos**: el menu movil (`mobile-menu-sheet.tsx`), la galeria ampliada
  (`gallery-lightbox.tsx`) y el mapa (`lazy-map.tsx`, que ademas espera a que la pagina termine de cargar).
- **El banner de cookies viene en el HTML del servidor** (es ISR: igual para todos) para no depender de hidratar; si la cookie
  `sp_consent` ya tiene eleccion, un script de una linea en el `<head>` marca `<html data-consent-set>` y el CSS lo oculta antes
  del primer dibujo. El mismo script atiende los botones Aceptar y Rechazar si se pulsan antes de que la pagina hidrate (guarda la
  misma cookie `sp_consent`; al hidratar, el almacen la lee y carga o no los terceros). Sin JavaScript el banner se ve pero no se
  puede responder (no se carga ningun tercero: RT-07 se mantiene).
- `preconnect` a Cloudinary en el layout: la primera foto no paga la apertura de la conexion.
- No se usa `experimental.inlineCss` (experimental en Next 16.4).

## Despliegue (pendiente de M11)

- **Reglas de rate limit del WAF de Vercel (recomendadas)** para las rutas que reenvian a la API: `/api/leads` (p. ej. 10
  pedidos/min por IP, accion "denegar" o "challenge"), `/api/e` y `/api/e/s` (p. ej. 60 pedidos/min por IP). El limite
  por visitante de la API protege los datos, pero el pedido ya consumio una invocacion del sitio; el WAF lo corta antes.

- **No poner una CDN de HTML delante del sitio sin respetar `Vary`** (`rsc`, `next-router-*`, `Accept-Encoding`) y la clave de
  cache por `Host`: las respuestas RSC y HTML comparten URL, y el 410 y el 301 dependen de la ruta y la query.
- **Falta un rate limit por IP en el borde** (WAF de Vercel o Cloudflare) sobre el detalle (`/<operacion>/<slug>`) y los listados
  (`/propiedades`): la API limita por tenant, no por visitante, y las URLs inventadas llegan hasta la API (una vez cada una).

## Por que `/_default`

El `proxy` no puede saber el idioma principal del tenant sin consultar la API, y una pagina en cache no debe depender de
ella. Toda ruta sin prefijo se reescribe (en `rewrites().beforeFiles`, no en el `proxy`: ver `locale-rewrites.ts`) a
`/_default/...`; el layout resuelve ese segmento al idioma principal. `/_default/...` pedido a mano es 404. Los canonicos
y `hreflang` se arman siempre con `localizedPath` (el principal no lleva prefijo).

## Cache: por que `unstable_cache` y no el Data Cache de `fetch`

Cada request firmado lleva `x-sp-nonce`, `x-sp-timestamp` y `x-sp-signature` distintos, y Next incluye los headers en la
clave del Data Cache: un `fetch` etiquetado nunca acierta. Una pagina ya cacheada (ISR) no vuelve a llamar a la API, pero
cada URL **nueva** (en especial las desconocidas, que un bot genera sin fin) hacia una llamada firmada. Medido con la
prueba de humo: 8 URLs desconocidas nuevas produjeron 16 llamadas a la API antes del arreglo y 0 despues.

`cachedApiCall` (`src/lib/api/public.ts`) guarda el **resultado** con `unstable_cache` (clave propia, tags
`PUBLIC_RESOURCE_TAGS`, red de seguridad de 1 h). Toda lectura de datos publicos del sitio, incluidas las de M4-04
(listado, detalle, mapa), debe pasar por ahi y no por un `fetch` etiquetado. Para el detalle, pasar tambien
`PUBLIC_RESOURCE_TAGS.listings` (cubre 404/410: una reactivacion invalida la pagina cacheada); los tags de
`X-Cache-Tags` llegan en `ApiError.cacheTags` y por `onCacheTags`.

## `POST /api/revalidate`

- Sin `Authorization: Bearer` es 401 siempre; con Bearer y sin `REVALIDATE_SECRET` configurado, 500 generico.
- `Idempotency-Key` es la `idempotencyKey` del `OutboxJob` que dispara la revalidacion (por ejemplo
  `t1:revalidate:listing.updated:<id>`), **no** un hash de tags. El sitio recuerda 15 min (en memoria de cada instancia)
  la clave junto con el conjunto de tags: la misma clave con los mismos tags responde 200 sin volver a invalidar; la
  misma clave con otros tags si invalida. Del lado del worker, `revalidate.test.ts` (header = `request.idempotencyKey`)
  y `revalidation.int.test.ts` (el handler pasa `job.idempotencyKey`) ya cubren que viaja esa clave.
- **Carrera "render en curso" vs invalidacion.** `revalidateTag` vence los tags en el instante T, pero Next da por fresca
  toda entrada escrita despues de T aunque sus datos se hayan leido antes (un listado que empezo a renderizarse antes de
  publicar y termina despues se servia viejo hasta su `revalidate`, hasta 1 h). Dos defensas:
  1. **Generacion en la clave** (`cachedApiCall`, `lib/api/public.ts`): cada lectura de datos lleva en su clave la
     generacion de sus tags (una entrada centinela que Next regenera tras cada invalidacion). Un render que empezo antes
     de T guarda bajo la generacion vieja, que nadie vuelve a leer. Exacto para datos y paginas por pedido (listado).
  2. **Segunda invalidacion diferida** (`REVALIDATE_FOLLOW_UP_MS`, 15 s por defecto, en `after`): descarta una pagina de ISR
     (home, detalle) cuyo render empezo antes de T. Mejor esfuerzo; sin ella el desfase llega hasta el `revalidate` de la pagina.
     Prueba: `tests/e2e/specs/e2e-02-sitio-carrera-isr.spec.ts` (provoca la carrera a proposito con `support/api-gate.mjs`).

## Vista previa protegida (M9-05, L07)

El backoffice pide un token (`POST /admin/tenants/:id/site/preview`, 300 s, `jti` de un solo uso) y abre
`https://<siteUrl>/api/preview?token=...`.

- **`GET /api/preview`** (`lib/preview/handle-preview.ts`): valida la forma del token (sin llamar a la API si no cumple),
  lo canjea con `POST /public/site/preview` firmado con la HMAC del sitio (`lib/api/public-preview.ts`; el token viaja en el
  cuerpo firmado, nunca en la URL de la API ni en logs) y SOLO con el canje hecho activa el draft mode de Next, deja la cookie
  `sp_preview` (httpOnly, SameSite=Lax, vida = lo que le queda a la sesion, tope 900 s, `Secure` si `NEXT_PUBLIC_SITE_URL` es https)
  con SOLO el `sessionId` que devolvio la API, y redirige a `/` (303). Cualquier fallo es 401 con el mismo cuerpo (503 si la
  API no responde). Toda respuesta: `Cache-Control: private, no-store`, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`.
- **`GET /api/preview/exit`**: revoca la sesion con `DELETE /public/site/preview/:sessionId` (firmado, `revokePreviewSession`),
  apaga el draft mode, borra la cookie y vuelve a `/`. Si la revocacion falla (404, red) igual limpia y sigue, sin error visible.
- **Que se dibuja** (`lib/preview/request-site.ts`, usado por `loadRouteSite` y `not-found`): con draft mode Y un `sessionId` con
  forma valida, el borrador de `GET /public/site/preview/:sessionId` (firmado, `cache: "no-store"`, sin `unstable_cache` ni
  tags, una lectura por render); si la API responde 404 (vencida, inexistente, de otro tenant) o falla, lo publicado con una barra
  que avisa; sin draft mode, lo publicado por el camino ISR de siempre (no se toca `cookies()` ni la API de sesiones). El
  borrador nunca pasa por `unstable_cache`, `fetch` con tags ni la ISR (Next no cachea una respuesta con draft mode).
- **Barra** (`modules/preview`): componente de servidor, solo con vista previa; la salida es un `<a>` comun (no `next/link`:
  un prefetch cerraria la sesion). Los beacons de metricas no se montan con vista previa, y `/api/e*` ya descarta el draft mode.
- **Cabeceras** (`next.config.ts` + `config/preview-headers.ts`): con la cookie `__prerender_bypass`, `no-store` y `noindex`; en
  `/api/preview/*`, `no-referrer` (la regla general de seguridad pisa a la del handler).
- **Limites conocidos**: embeber el sitio en un iframe del backoffice no funciona hoy (`frame-ancestors 'none'` y cookie
  `SameSite=Lax`): hay que abrirlo en una pestana, o decidir lo contrario.

## Comandos

- `pnpm --filter @smartprop/site test` — unitarias (Vitest).
- `pnpm --filter @smartprop/site build && pnpm --filter @smartprop/site test:smoke` — humo contra el sitio compilado y una API
  falsa que verifica la firma HMAC (ISR, revalidate, idiomas, 404, 301, sin scripts de terceros).

## Variables de entorno

Ver `.env.example`. `SITE_API_KEY`, `REVALIDATE_SECRET` y `CF_ORIGIN_SECRET` solo en servidor, nunca `NEXT_PUBLIC_`. `TURNSTILE_SITE_KEY` es publica (va al navegador) y `CLIENT_IP_HEADER` elige la cabecera de la IP del visitante; ambas de lectura en runtime. `CLOUDINARY_CLOUD_NAME` (nombre publico de la
cuenta; sin el no se dibujan fotos) y `MAP_TILES_ORIGIN` (+ `MAP_TILES_PATH`, `MAP_TILES_ATTRIBUTION`; sin el no hay mapa) se leen en
runtime; ademas `MAP_TILES_ORIGIN` agrega el origen de las teselas a `img-src` de la CSP **en runtime** (lo hace `src/proxy.ts`; `next.config.ts` solo fija la CSP base). Las cabeceras de `next.config.ts` se fijan en el **build**
(`VERCEL_ENV` debe estar disponible al compilar, como en Vercel).
