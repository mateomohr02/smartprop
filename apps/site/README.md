# apps/site

Plantilla del sitio de cada inmobiliaria (Next.js, un proyecto de Vercel por tenant, mismo codigo). Lo que cambia entre
inmobiliarias es dato (`PublicSiteDto` de `packages/shared`), no codigo.

## Como esta armado (M4-03)

| Tema                   | Donde                                             | Notas                                                                                                                                                |
| ---------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Proxy firmado a la API | `src/lib/api/{client,signer,errors,public}.ts`    | Firma `SP-HMAC-V1` por request (timestamp + nonce). El tenant sale de `TENANT_ID`; tags `PUBLIC_RESOURCE_TAGS`; timeout; errores tipados; 404/410.   |
| ISR bajo demanda       | `src/lib/api/public.ts`, `src/app/api/revalidate` | El build no consulta la API. Las paginas se generan en el primer pedido (`generateStaticParams` vacio) y se invalidan por tag.                       |
| Idiomas                | `src/i18n/*`, `src/app/[locale]`                  | Principal sin prefijo, secundarios con `/<locale>/`. El principal es dato: `next.config.ts` reescribe lo no prefijado a `/_default/...` (ver abajo). |
| Tema                   | `src/lib/theme/*`, `src/app/globals.css`          | `themeToCssVariables` inyectado en `:root`; Tailwind lee las variables. Fuentes: lista cerrada con `next/font` (sin precarga, ver `fonts.ts`).       |
| Secciones              | `src/sections/*`                                  | Un componente por tipo de `SECTION_REGISTRY` (el tipo mapeado obliga a tenerlo). `featured_listings` y `blog_latest` quedan para M4-04 y M7.         |
| Consentimiento (RT-07) | `src/modules/consent/*`                           | Solo existe si el tenant activa GA4/Pixel/GTM. Nada de terceros carga antes de aceptar. Cookie tecnica `sp_consent`. Sin storage.                    |
| 301, noindex, robots   | `src/proxy.ts`, `src/config/*`                    | 301 al dominio canonico solo en produccion; `X-Robots-Tag` y `Disallow: /` fuera de produccion; politica de bots de IA de D1.2; CSP y cabeceras.     |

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

## Comandos

- `pnpm --filter @smartprop/site test` — unitarias (Vitest).
- `pnpm --filter @smartprop/site build && pnpm --filter @smartprop/site test:smoke` — humo contra el sitio compilado y una API
  falsa que verifica la firma HMAC (ISR, revalidate, idiomas, 404, 301, sin scripts de terceros).

## Variables de entorno

Ver `.env.example`. `SITE_API_KEY` y `REVALIDATE_SECRET` solo en servidor, nunca `NEXT_PUBLIC_`. `MAP_TILES_ORIGIN` (opcional)
agrega el origen de las teselas del mapa a `img-src` de la CSP. Las cabeceras de `next.config.ts` se fijan en el **build**
(`VERCEL_ENV` debe estar disponible al compilar, como en Vercel).
