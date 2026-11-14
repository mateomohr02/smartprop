# Demo del hito M4 · Sitio público

> Guion de cierre. M4 trae el sitio de cada inmobiliaria (pantallas S1–S4: home, listado con filtros y mapa, detalle, legales, 404/410), la API pública firmada y la revalidación al instante. Formulario de contacto y leads llegan en M5.

## Qué quedó construido

| Pieza | Qué hace |
|---|---|
| Contratos | `TenantSite`, secciones, tema (variables CSS, contraste AA), DTOs públicos, filtros en la URL (`packages/shared/src/site`). |
| API pública | `/public/site`, `/public/listings`, `/public/listings/map`, detalle (404 pausada, 410 cerrada), `/public/locations`, `/public/sitemap`. Firma HMAC por sitio, ubicación aproximada (grilla de 270 m), sin datos del agente, precio oculto fuera de filtros y orden, solo idiomas con traducción aprobada. |
| Sitio | Next.js con tema por tenant, secciones configurables, listado con filtros en la URL, mapa Leaflet diferido, detalle con schema.org, legales, sitemap, robots (bots de IA), `noindex` fuera de producción, 301 al dominio canónico. |
| Idiomas | `/<operación>/<slug>` en el idioma principal y `/<locale>/...` en los secundarios; `hreflang`. |
| Consentimiento | Banner solo si el tenant activa GA4/Pixel/GTM; ningún tercero antes de aceptar; sin cookies ni storage para analítica. |
| Revalidación | `/api/revalidate` del sitio (L08): un cambio de precio se ve en menos de un minuto. |
| Rendimiento | Lighthouse mobile: Performance 98–99, Accesibilidad 100, SEO 92–100, LCP 1,8–2,4 s, CLS 0. |

## Cómo ver la demo

Requisitos: Docker Desktop, Node y pnpm.

```bash
pnpm install
pnpm test:e2e
pnpm test:lighthouse
```

El E2E siembra tres inmobiliarias (A, B y Omega con sitio en modo producción y portugués), levanta API, worker y sitios, y recorre home, listado, detalle, 404/410, i18n, consentimiento y aislamiento visible entre A y B.

## Qué esperar

1. **Home y listado:** filtros por operación, tipo, precio, ambientes o dormitorios, ubicación; todo queda en la URL.
2. **Detalle:** sin datos del agente; contacto de la inmobiliaria; ubicación aproximada salvo que se active la exacta.
3. **Pausar / cerrar** una publicación en el panel: pausada responde 404, cerrada 410 con aviso (hasta 5 s de demora en la compuerta del 410).
4. **Cambio de precio** en el panel: se ve en el sitio en menos de 1 minuto.
5. **Aislamiento:** el sitio de A nunca muestra datos de B.
6. **Idioma:** `/pt/...` solo con traducción aprobada; sin ella, 404.
7. **Cookies:** el banner solo aparece si el tenant activó trackers.

## Qué NO existe todavía

- Formulario de contacto y leads (M5), beacon de métricas (M6), blog (M7), planes e idiomas reales por feature (M8), editor de `TenantSite` con vista previa (M9).
- Agrupación de marcadores en el mapa (el prototipo la tiene).
- `GET /public/property-types` (el filtro Tipo se arma con las primeras 100 publicaciones).
- INP en campo, teselas del proveedor real y límite por IP en el borde (M11).
