# Variante `editorial` (D44)

## Qué es esto

`editorial` es una de las tres variantes de plantilla del sitio (D44: `classic`, `editorial`, `essential`). Una variante
cambia **solo el diseño**: mismas secciones de `TenantSite`, mismos datos y endpoints, mismo tracking de métricas
(que se ve en el mismo panel), mismos filtros en la URL, i18n, SEO, consentimiento y accesibilidad. La elige el dato
`TenantSite.template` (lo fija el superadmin); el código de cada cliente nunca se bifurca.

**Estado: implementada y rediseñada (segunda pasada de diseño).** Todas las vistas son propias (nada reutiliza
`classic`); fuentes autoalojadas en `fonts/` (OFL, ver `fonts/README.md`). Hoy el tema del tenant aporta colores y no
tipografía ni radio: esta variante fija sus propias fuentes (Newsreader + Hanken Grotesk) y un radio casi recto.

## Dirección de diseño: publicación impresa de alta gama

Idea: el sitio se lee como el número de una revista de propiedades, no como un catálogo con adornos. Papel (el fondo
del tema), tinta (el primer plano), láminas (las fotos) y una sola firma gráfica: el **filete doble** que abre cada
bloque. Distinta de `classic` (profesional y moderna, tarjetas y sombras) y de `essential` (mínima, sans y cifras mono).

Decisiones (y qué se descartó de la primera versión):

- **Portada sin velo.** El titular va sobre el papel, en serif liviana de hasta 6 rem, y su contraste es el del tema
  (texto sobre fondo), no el de un degradado sobre una foto. Con foto de portada: la foto a sangre debajo y la búsqueda
  como una muesca del color del fondo en su borde inferior izquierdo (en pantallas chicas va debajo). Sin foto (el caso
  común: la foto es opcional): portada tipográfica, titular a la izquierda y, a la derecha, la bajada y la búsqueda bajo
  un filete doble. La foto asienta su escala una sola vez al cargar (CSS, apagado con `prefers-reduced-motion`).
- **Sin rótulos sobre los titulares ni numeración decorativa.** Se quitaron los rótulos en versalitas encima de títulos
  (operación y ubicación pasan a una línea mate bajo el título; fecha y lectura, bajo el titular de la nota) y la
  numeración 01/02 de tarjetas y servicios (el orden no lleva información). Las versalitas quedan solo para acciones y
  navegación.
- **Láminas.** La tarjeta abre con la foto y el título en serif; el precio y los datos cierran entre filetes. En
  «Destacadas» la grilla es asimétrica (7/5/12 columnas) y la lámina vertical baja un poco, como en una doble página; el
  tamaño del título sale de `--ed-title` (más grande en las láminas anchas).
- **Ficha como artículo con títulos en el margen.** Descripción, comodidades, ambientes y mapa llevan su título en serif
  en el margen izquierdo y el contenido a la derecha (se apilan en pantallas chicas). Los datos (ficha técnica y
  ambientes) llevan línea de puntos entre el dato y el valor (pseudo-elemento, sin tocar la lista de definiciones).
- **«Quiénes somos» rompe el contenedor:** la foto sale a sangre por el borde izquierdo y el texto va sobre el color de
  contraste del tema, con capitular. Sin foto, el panel ocupa todo el ancho. Es el cambio de ritmo de la home.
- **Pie de impreso:** filete doble, razón social, navegación y contacto. Se quitó la firma gigante semitransparente.
- **Estados vacíos como láminas en blanco:** el listado y el blog sin notas muestran el marco vacío de una foto junto al
  mensaje; el 404 y el 410 mantienen el filete doble y la serif grande.
- **Cabecera** sin transparencias (el desenfoque era decoración): fondo del tema y filete fino.
- **Detalles de superficie del navegador:** selección de texto con los colores del tema (invertida sobre superficies de
  contraste), `accent-color` del tema, barra de desplazamiento tintada, `font-synthesis: none`, `text-wrap: balance` en
  titulares, cifras tabulares.
- **Movimiento:** la entrada única de la portada es la del sitio (`data-enter`, solo `transform`), más el asentado de la
  foto; zoom de 3 % de las fotos al pasar el puntero, subrayado que se dibuja en los enlaces, flecha que avanza, botones
  que se hunden 1 px. Todo con CSS y apagado con `prefers-reduced-motion`.
- **Tema del tenant:** nada fijo. Se probó con el tema cálido de Costa Norte, con el blanco y negro con naranja de
  Altos del Valle y con un tema oscuro (fondo `#14110F`). Los bloques de contraste (quiénes somos, pie) usan
  `contrast` / `on-contrast`.

### Verificación del rediseño (demo local, build de producción)

- **Lighthouse mobile** (versión fija de `tests/e2e/tools/lighthouse`, red 4G y CPU 4x simuladas, fotos servidas por un
  servidor local con el tamaño y la compresión de Cloudinary, mediana de 3 corridas tras una de calentamiento): home
  (con foto de portada) rendimiento 95, accesibilidad 100, buenas prácticas 96; detalle 93, 100, 96; listado 95, 100, 96. SEO 61 a 69 por el `noindex` de los entornos no productivos (esperado). CLS 0 a 0,003 y TBT < 50 ms.
- **LCP de laboratorio (BUG-M4-05-1):** antes 3,3 s en la home (2,7 a 3,5 s) y 2,4 s en la ficha (1,9 a 2,9 s, CLS 0,082
  por el cambio de fuente); despues 2,5 s en la home (2,2 a 2,8 s, rendimiento 97) y 2,5 s en la ficha (2,0 a 2,8 s, CLS
  0, rendimiento 97), mediana de 9 corridas, Lighthouse 12.8.2 mobile con la misma configuracion. Causa: con
  `font-display: swap` las dos fuentes (54 KB) se pedian antes del primer pintado y entraban en la cuenta del LCP
  simulado junto con la foto; ahora son `optional` (ver `fonts.ts`). El LCP sigue en el borde del umbral: lo que queda
  (unos 170 KB de JavaScript y 1 CSS que bloquea el render, comunes a las tres variantes) esta fuera de esta variante.
- **axe-core** (wcag2a, wcag2aa, wcag21a, wcag21aa y best-practice) a 1440 y a 335 px sobre home, listado, listado
  vacío, ficha, blog, nota, 404 y legales con el tema cálido, y sobre home, listado y blog con un tema oscuro: 0
  violaciones y 0 px de desborde horizontal.

Presupuesto de CSS propio: `styles.css` (~4 KB) más el de `essential` (~2,3 KB) quedan bajo 8 KB; lo verifica
`editorial.test.tsx`. Todo lo demás son utilidades de Tailwind.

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
se estiliza con CSS acotado a `[data-template="editorial"] [data-slot="error-state"]`.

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

- **Aislamiento:** el layout pone `data-template="editorial"` en `<html>`. Todo CSS propio va en `styles.css` acotado por
  `[data-template="editorial"]`; nunca selectores globales sueltos. Las reglas fuera de `@layer` ganan a las utilidades
  de Tailwind.
- **Importante (medido):** Next agrega el CSS de **todas** las variantes alcanzables por `import()` a las páginas de
  todos los sitios, así que importar `./styles.css` desde `index.ts` hace que `classic` también lo descargue. Mantené
  ese CSS mínimo y poné el diseño en utilidades de Tailwind (que ya es un único CSS global). Si el CSS propio crece,
  avisá: hay que cambiar el mecanismo de carga (inyección inline por variante) antes de integrar. `styles.css` ya está importado en `src/app/globals.css`.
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
   `{ ...classicTemplate, id: "editorial", Header: MiHeader, ... }`.
2. Podés reutilizar cualquier vista de `classic` que no quieras rediseñar (`classicTemplate.Footer`, etc.).
3. Corré `pnpm --filter @smartprop/site test` (incluye la comparación de firmas), `typecheck` y `lint`.
4. Para ver la variante con datos reales: `TenantSite.template = "editorial"` (seed o backoffice).
5. Antes de integrar: Lighthouse mobile en home y detalle, axe y revisión a 335 px.

## Si necesitás más

Una prop nueva o un cambio en un componente de comportamiento (`../behavior.ts`, `src/modules/**`) afecta a las tres
variantes: se pide al dueño de la plantilla base con su prueba, no se copia el componente a este directorio. Un tipo
nuevo en `types.ts` también es un cambio común.
