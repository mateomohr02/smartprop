# Variante `essential` (D44)

## Estado: implementada

Todas las vistas del contrato son propias de este directorio (no queda ninguna de `classic`). Dirección de diseño:
**minimalista, directa y funcional, tipo herramienta de búsqueda.**

- **Layout:** hero compacto con el buscador como pieza dominante (borde fuerte, sin foto gigante: la imagen del tenant
  va como cuadro chico solo desde 1024 px y no se precarga, así en mobile el LCP es el titular); grillas densas (en
  mobile la tarjeta es una fila foto + datos; desde 640 px es vertical, hasta 4 columnas); filetes de 1 px, jerarquía por
  tipografía y espacio; servicios como tabla; blog como filas; ficha con datos tabulares y panel de contacto pegajoso;
  pie sobre `--color-contrast`.
- **Color:** solo variables del tema (`bg-primary`, `bg-surface`, `bg-contrast`, `border-line`, `text-muted`...). El
  primario marca la acción y «Destacada»; el resto es tinta (`foreground`) sobre fondo. Ningún estado depende solo del
  color (el idioma actual va subrayado, la vista activa invertida).
- **Tipografía** (autoalojada con `next/font/local`, `fonts.ts`; licencias en `fonts/`): Schibsted Grotesk (OFL 1.1,
  variable 400-800, latin, 47 KB) para títulos y texto, y Geist Mono (OFL 1.1, variable, latin, 23 KB) solo para cifras
  (clase `.ess-num`: precios, superficies, ambientes, conteos, fechas). `styles.css` pisa `--site-font-*` y `--radius`
  (4 px) solo bajo `html[data-template="essential"]`.
- **Pruebas:** `essential.test.tsx` (vistas, estados, escape de texto, sin colores fijos, CSS acotado y ≤ 8 KB) y la
  firma común de `../variants.test.tsx`. `next/font/local` se simula en Vitest (`src/test-utils/next-font-local-stub.ts`).

## Qué es esto (contexto del brief original)

`essential` es una de las tres variantes de plantilla del sitio (D44: `classic`, `editorial`, `essential`). Una variante
cambia **solo el diseño**: mismas secciones de `TenantSite`, mismos datos y endpoints, mismo tracking de métricas
(que se ve en el mismo panel), mismos filtros en la URL, i18n, SEO, consentimiento y accesibilidad. La elige el dato
`TenantSite.template` (lo fija el superadmin); el código de cada cliente nunca se bifurca.

Antes `index.ts` era un **esqueleto**: `{ ...classicTemplate, id: "essential" }`. El sitio funciona ya, idéntico a `classic`.
Tu trabajo es reemplazar, una por una, las vistas de ese objeto por componentes propios **dentro de este directorio**
(`src/templates/essential/`). No hace falta tocar nada fuera de él (ver «Si necesitás más»).

Contrato de tipos (fuente de verdad): [`../types.ts`](../types.ts). Referencia visual y funcional: `../classic/`.
Panorama general: [`../README.md`](../README.md).

## Lo que implementás: las vistas de `TemplateViews`

Todas reciben datos **ya cargados** y ya resueltos (URLs, textos, estados). Ninguna llama a la API, arma una URL de
filtros ni emite métricas por su cuenta. Son Server Components por defecto; `'use client'` solo en lo interactivo
(y para eso preferí los componentes de comportamiento de `../behavior.ts`).

| Vista (`TemplateViews`)      | Props (`types.ts`)                  | Qué dibuja                                                                                                       | Referencia en `classic/`                       |
| ---------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `Brand`                      | `BrandViewProps`                    | logo o nombre de la marca, enlace a la home; `plate` = sobre superficie oscura                                   | `modules/site-shell/components/brand-mark.tsx` |
| `Header`                     | `HeaderViewProps`                   | cabecera: marca, `nav`, `languages`, botón `cta`, menú móvil                                                     | `header.tsx`                                   |
| `Footer`                     | `FooterViewProps`                   | pie: marca, razón social y matrícula, `nav`, contacto (`id="contacto"`), `legalLinks`, `cookiePreferences`       | `footer.tsx`                                   |
| `QuickBar`                   | `QuickBarViewProps`                 | barra móvil de la home: «Ver mapa» y `filters` (D41)                                                             | `quick-bar.tsx`                                |
| `sections.hero`              | `HeroViewProps`                     | hero; es el único `h1` de la home; `search` es el buscador ya armado                                             | `sections/hero.tsx`                            |
| `sections.featured_listings` | `FeaturedListingsViewProps`         | título, «Ver todas» y tarjetas                                                                                   | `sections/featured-listings.tsx`               |
| `sections.services`          | `PlainSectionViewProps<"services">` | servicios                                                                                                        | `sections/services.tsx`                        |
| `sections.about`             | `PlainSectionViewProps<"about">`    | quiénes somos (texto plano, foto opcional)                                                                       | `sections/about.tsx`                           |
| `sections.blog_latest`       | `BlogLatestViewProps`               | título, «Ver todas» y últimas notas                                                                              | `sections/blog-latest.tsx`                     |
| `ListingCard`                | `ListingCardViewProps`              | tarjeta de propiedad (también dentro de las notas del blog)                                                      | `modules/property/components/listing-card.tsx` |
| `ListingsPage`               | `ListingsPageViewProps`             | franja con el `h1` del listado y `children`                                                                      | `listings-page.tsx`                            |
| `ListingsLoading`            | `ListingsLoadingViewProps`          | esqueleto del listado (misma forma final, sin salto de layout)                                                   | `listings-page.tsx`                            |
| `ListingsResults`            | `ListingsResultsViewProps`          | filtros, conteo, orden, lista/mapa, grilla, **estado vacío**, paginación                                         | `listings-results.tsx`                         |
| `PropertyDetail`             | `PropertyDetailViewProps`           | ficha: galería, encabezado, características, descripción, comodidades, ambientes, mapa, otros idiomas y contacto | `property-detail.tsx`                          |
| `BlogIndex`                  | `BlogIndexViewProps`                | lista del blog, **estado vacío**, paginación                                                                     | `blog.tsx`                                     |
| `BlogPost`                   | `BlogPostViewProps`                 | nota: portada, título, fecha, cuerpo, compartir, otros idiomas                                                   | `blog.tsx`                                     |
| `LegalPage`                  | `LegalPageViewProps`                | términos, privacidad, cookies (texto plano en párrafos)                                                          | `modules/legal/components/legal-page.tsx`      |
| `GoneNotice`                 | sin props                           | aviso de publicación cerrada (410): **solo el aviso**                                                            | `modules/property/components/gone-notice.tsx`  |
| `NotFound`                   | `NotFoundViewProps`                 | 404 dentro del layout del tenant                                                                                 | `not-found.tsx`                                |
| `fontClassName`              | `string`                            | `className` con las variables `--font-*` de tus fuentes propias (`""` si no sumás ninguna)                       | —                                              |

Estados que tu variante también diseña (dentro de las vistas de arriba): vacío del listado (`ListingsResults` con
`results.items = []`), mapa sin puntos y mapa truncado, vacío del blog (`BlogIndex` con `posts = []`), sin precio
público (`priceText = null`), sin foto (`imageSrc = null`), un solo idioma (`languages = []`) y sin canal de contacto
(`cta = null`). El **error de carga** (`error.tsx`) es un componente de cliente compartido y no se elige por variante:
se estiliza con CSS acotado a `[data-template="essential"] [data-slot="error-state"]`.

## Lo que NO podés cambiar

Tracking, URLs/filtros, identificadores, accesibilidad y metadata son **comportamiento**, común a las tres variantes.
Una prueba (`../variants.test.tsx`) renderiza las mismas páginas con cada variante y compara esta «firma»; si la
rompés, falla.

1. **Atributos de tracking y de pruebas.** Se conservan donde estén, con el mismo valor:
   `data-track="whatsapp_click" | "phone_click" | "post_share" | "post_interaction"` (y los demás que lee
   `modules/metrics/lib/runtime.ts`), `data-slot="inquiry-form"` (y todo `data-slot`), `data-listing-card`,
   `data-post-card`, `data-section="<tipo>"` (cada sección lo lleva en su elemento raíz), `data-has-search`,
   `data-consent-banner`, `data-consent-choice`, `data-pending`, `data-preview-bar`. Los componentes de
   `../behavior.ts` ya los emiten: usalos y no los copies.
2. **URLs y filtros.** Los filtros viven en la URL y los arman `listingsHref`, `SearchForm`, `SortSelect`,
   `Pagination` y `PendingLink` (de `behavior.ts`) con los nombres de parámetro de `packages/shared`
   (`LISTING_URL_PARAMS`). No inventes parámetros, no los renombres, no armes URLs a mano, no los pases por estado
   ni por storage. Los enlaces de detalle, blog, legales e idiomas llegan como props (`href`, `backHref`,
   `viewAllHref`, `prevHref`...): usalos tal cual.
3. **Formulario de consulta y contacto.** `ContactPanel` y `ContactBar` (WhatsApp, teléfono, formulario con honeypot,
   Turnstile, consentimiento y envío a `/api/leads`) se componen, no se reescriben. El `tenantId` no sale nunca del
   navegador ni de tu componente.
4. **Mapa, galería y contenido de notas:** `LazyMap`, `PropertyGallery`, `TiptapContent` (lista blanca de nodos) y
   `ShareButtons`. No cargues otra librería de mapas ni uses HTML crudo (`dangerouslySetInnerHTML`) con texto del
   tenant: todo texto del tenant se pinta como texto de React (T5).
5. **Accesibilidad.** Un solo `h1` por página y la jerarquía de títulos (`heading="h2" | "h3"` de las tarjetas);
   landmarks (`<main id="contenido">` lo pone el layout), `aria-label` de las navegaciones, `aria-current`,
   `aria-live` del conteo, `role="status"` de los estados, texto alternativo de las fotos (`alt` por idioma o vacío
   si es decorativa), foco visible, objetivos táctiles de al menos 44 px (`min-h-11`) y contraste AA con los colores
   del tema.
6. **Metadata y SEO:** título, `description`, canónico, `hreflang`, `robots`, Open Graph y JSON-LD los emiten las
   páginas (`src/app`), no las vistas. Las vistas no tocan `<head>`.
7. **i18n:** los textos salen de `useTranslations` con las **mismas claves** de `src/messages/{es,pt,en}.json` (no se
   renombran) o llegan por props. Si necesitás un texto nuevo, agregalo en los tres idiomas. Una publicación sin
   traducción aprobada no llega a la vista: no la «rellenes».
8. **Consentimiento y terceros:** ningún script ni fuente de terceros, ningún `<script>` propio, ninguna cookie ni
   storage para analítica. Fuentes autoalojadas (abajo).
9. **Plan y datos:** una sección o un dato que el plan no habilita no llega a la vista; no lo muestres por tu cuenta.
   Sin datos del agente: el contacto es el de la inmobiliaria.

## Estilos, colores y fuentes

- **Aislamiento:** el layout pone `data-template="essential"` en `<html>`. Todo CSS propio va en `styles.css` acotado por
  `[data-template="essential"]`; nunca selectores globales sueltos. Las reglas fuera de `@layer` ganan a las utilidades
  de Tailwind.
- **Importante (medido):** Next agrega el CSS de **todas** las variantes alcanzables por `import()` a las páginas de
  todos los sitios, así que importar `./styles.css` desde `index.ts` hace que `classic` también lo descargue. Mantené
  ese CSS mínimo y poné el diseño en utilidades de Tailwind (que ya es un único CSS global). Si el CSS propio crece,
  avisá: hay que cambiar el mecanismo de carga (inyección inline por variante) antes de integrar. `styles.css` ya
  está importado.
- **Colores:** solo las variables CSS del tema del tenant (D36): `--color-primary`, `--color-secondary`,
  `--color-tertiary`, `--color-contrast`, `--color-background`, `--color-foreground`, `--color-surface`, sus pares
  `on-*` y las derivadas (`*-soft`, `line`, `muted`). En Tailwind: `bg-primary`, `text-on-primary`, `bg-contrast`,
  `text-on-contrast`, `border-line`, `bg-surface`... (ver `src/app/globals.css` y `src/lib/theme/theme-css.ts`). Nada
  de colores fijos ni por cliente: debe verse bien con cualquier tema válido.
- **Fuentes:** autoalojadas con `next/font/local` (archivos `.woff2` en este directorio, `preload: false`,
  `display: "swap"`, `variable: "--font-<nombre>"`); exportá la clase `font.variable` por `fontClassName`. Sin pedidos
  a terceros (la CSP no los permite). Una sola familia para títulos y texto cuando se pueda: cada archivo extra pesa
  en el LCP. Las fuentes del tema del tenant (`fontHeading`, `fontBody`) siguen disponibles.
- **Sin** Redux, `framer-motion` ni librerías de UI nuevas. shadcn solo para primitivos interactivos. Animaciones solo
  con CSS y respetando `prefers-reduced-motion`.

## Presupuestos (D8, Calidad)

Core Web Vitals «bueno» en mobile, Lighthouse ≥ 90 en home y detalle, axe sin errores y sin desborde horizontal a
335 px de ancho. La portada del hero y la primera tarjeta son el LCP: mantené `preload` / `preloadFirst` donde
`classic` lo usa, y reservá siempre el espacio de las imágenes (`aspect-*`) para no mover el layout.

## Cómo trabajar

1. Reemplazá una vista por vez en `index.ts`:
   `{ ...classicTemplate, id: "essential", Header: MiHeader, ... }`.
2. Podés reutilizar cualquier vista de `classic` que no quieras rediseñar (`classicTemplate.Footer`, etc.).
3. Corré `pnpm --filter @smartprop/site test` (incluye la comparación de firmas), `typecheck` y `lint`.
4. Para ver la variante con datos reales: `TenantSite.template = "essential"` (seed o backoffice).
5. Antes de integrar: Lighthouse mobile en home y detalle, axe y revisión a 335 px.

## Si necesitás más

Una prop nueva o un cambio en un componente de comportamiento (`../behavior.ts`, `src/modules/**`) afecta a las tres
variantes: se pide al dueño de la plantilla base con su prueba, no se copia el componente a este directorio. Un tipo
nuevo en `types.ts` también es un cambio común.
