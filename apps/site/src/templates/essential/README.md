# Variante `essential` (D44)

## Estado: implementada y rediseñada (segunda pasada de diseño)

Todas las vistas del contrato son propias de este directorio (nada reutiliza `classic`); fuentes autoalojadas en `fonts/`
(OFL, ver `fonts/README.md`). Hoy el tema del tenant aporta colores y no tipografía ni radio: esta variante fija sus
propias fuentes (Schibsted Grotesk + Geist Mono) y esquinas rectas (`--radius: 0`).

## Dirección de diseño: la ficha técnica acotada

Idea: el sitio se lee como una **ficha técnica con cotas**, no como un catálogo con tarjetas. Tinta sobre papel (el
primer plano sobre el fondo del tema), todo recto, la cifra manda (precios y superficies en mono grande) y **una sola
firma gráfica: la cota**, la línea de medida de los planos (un filete con una marca en cada extremo y un rótulo con una
cifra real). Distinta de `classic` (profesional y moderna, tarjetas y sombras) y de `editorial` (publicación impresa en
serif, filete doble).

Dónde aparece la cota:

- **Bajo la foto de cada propiedad**, rotulada con su superficie («95 m² cub.»): es el dato que más se compara y no se
  repite en la lista de datos. Sin superficie no hay cota. Al pasar el puntero se vuelve a dibujar desde el rótulo hacia
  los extremos (CSS, apagado con `prefers-reduced-motion`).
- **En la cabecera de cada sección** (título, la línea de medida que se estira y «Ver todas» al final), en el título de
  las páginas interiores y como remate de la foto de portada, de «Quiénes somos», de la galería de la ficha, de la
  portada de una nota y del pie. En las pantallas chicas se omite en los títulos para no apretar.
- **404:** la cifra «404» enorme (decorativa, `aria-hidden`) y su línea de medida. Los estados vacíos del listado y del
  blog usan el mismo recurso con un «0» enorme.

Decisiones (y qué se descartó de la primera versión):

- **Portada tipográfica.** Titular de hasta 6 rem, negrita apretada (−0.04 em), y el buscador a todo el ancho debajo en
  un marco de tinta de 2 px. Cuando el marco mide 64 rem o más (container query) el selector de operación, el tipo, la
  ubicación y el botón quedan en **una sola línea**; si no (con foto de portada, por ejemplo) se apilan en dos. El
  titular baja de escalón según su largo (hasta 120 caracteres entran en pocas líneas). Se descartó el fondo gris con
  la foto como cuadro chico: la foto de portada es opcional y, cuando está, es una columna a la derecha desde 1024 px y
  **después del buscador** en pantallas chicas (perezosa: el LCP de mobile sigue siendo el titular).
- **Fichas sin caja.** Se quitaron los bordes, el fondo y el radio de las tarjetas: foto, cota, precio y datos sobre el
  papel. La tarjeta se adapta a su lugar con **container queries**: fila compacta en pantallas chicas, ficha vertical en
  grilla y **fila ancha** (foto, datos y precio a la derecha) en el listado de escritorio, que pasa a ser un índice de una
  columna. Las destacadas reparten las columnas según la cantidad (1 y 2: fila ancha; 3: tres columnas; 4: cuatro; 5 y 6:
  tres; más: cuatro), para que nunca quede media fila vacía como con 2 destacadas en una grilla fija de 4.
- **«Destacada» con el secundario.** Un único color con relleno sobre la foto (`secondary` con su `on-secondary`); el resto
  es tinta. La operación («Venta», «Alquiler») es una etiqueta con filete de tinta. Ningún estado depende solo del color
  (el idioma actual va subrayado, la vista activa invertida, el selector de operación marcado con relleno).
- **Servicios como columnas de especificación** (regla de tinta de 2 px, nombre en negrita, descripción), en 2, 3 o 4
  columnas según la cantidad. **«Quiénes somos»** es una franja de `surface` entre dos filetes: el primer párrafo va grande
  (la frase que resume) y el resto como texto corrido; con foto, una columna a la derecha con su cota. **Blog** como índice
  de filas (fecha y lectura en mono, título grande, extracto y miniatura).
- **Ficha como tablero de cifras.** Precio en mono de hasta 4,5 rem entre dos reglas gruesas; los datos (superficies,
  dormitorios, ambientes, baños, antigüedad, estado) como celdas con la cifra grande y el rótulo debajo; comodidades
  como etiquetas con filete; ambientes con línea fina; mapa con marco de tinta. El panel de contacto (comportamiento
  compartido) sigue pegajoso, con marco de 2 px y sin sombra.
- **Pie con el contacto adelante:** el teléfono en cifras grandes, WhatsApp, dirección y horario; al lado la navegación y
  la marca con su razón social y matrícula. Sigue habiendo un solo enlace `tel:` y uno de WhatsApp (la firma de
  `../variants.test.tsx`).
- **Marca y tema oscuro.** Con un fondo oscuro la marca usa la variante oscura del logo si el panel la cargó; si no,
  apoya el logo claro en una placa clara. Se probó con el tema blanco y negro con naranja de Altos del Valle, con un
  tema oscuro (fondo `#14110F`, primario amarillo) y con uno claro con el pie en un tono claro. Los bloques de contraste
  (pie) usan `contrast` / `on-contrast`; la selección de texto invierte tinta y papel; el foco se dibuja con la tinta
  (`on-contrast` sobre el pie).
- **Descartado:** numeración de secciones, rótulos sobre los titulares, sombras, degradados, bordes de color y un
  carrusel de destacadas. El mono se reserva para cifras (precios, superficies, fechas, conteos, matrícula), nunca para
  texto corrido ni títulos.
- **Movimiento:** la entrada única de la portada es la del sitio (`data-enter`, solo `transform`), el subrayado que se
  dibuja en los enlaces y en el título de una ficha al pasar el puntero, el zoom de 2 % de las fotos, la flecha de
  «Ver todas» que avanza y la cota que se redibuja. Todo con CSS y apagado con `prefers-reduced-motion`.

Todo lo configurable en el panel se probó con valores reales y extremos (ver «Verificación»): sin foto de portada y con
ella, titular de 120 caracteres y bajada de 240, nombre de marca de 93 caracteres sin logo, 8 servicios de 400
caracteres, «Quiénes somos» de 12 párrafos, 12 destacadas con títulos largos, 1, 2, 3 y 5 destacadas, sin publicaciones
ni notas, secciones en otro orden, tres idiomas, colores claros y oscuros.

Presupuesto de CSS propio: `styles.css` (~2,4 KB) más el de `editorial` (~4 KB) quedan bajo 8 KB; lo verifica
`essential.test.tsx` (y `editorial.test.tsx`). Todo lo demás son utilidades de Tailwind.

**Fuentes** (`fonts.ts`; licencias en `fonts/`): Schibsted Grotesk (OFL 1.1, variable `wght` 400-700, latin-1, 34 KB) para
títulos y texto, y Geist Mono (OFL 1.1, variable `wght` 400-700, latin-1, 14 KB) solo para cifras (clase `.ess-num`).
`styles.css` pisa `--site-font-*` y `--radius` solo bajo `html[data-template="essential"]`.

**Pruebas:** `essential.test.tsx` (vistas, estados, escape de texto, sin colores fijos, CSS acotado y ≤ 8 KB, fuentes, la
cota, columnas por cantidad, titular largo y logo oscuro) y la firma común de `../variants.test.tsx`.
`next/font/local` se simula en Vitest (`src/test-utils/next-font-local-stub.ts`).

### Verificación del rediseño (demo local `DEMO_PORT_BASE=7500`, build de producción)

Arnés (el mismo antes y después): Lighthouse 12.8.2 de `tests/e2e/tools/lighthouse` en mobile (red 4G y CPU 4x
simuladas), contra el sitio de Altos del Valle con su API de la demo; fotos servidas por el navegador de la prueba con el
ancho de Cloudinary (`w_N`, WebP calidad 70) y teselas reales de OpenStreetMap; una corrida de calentamiento y la mediana
de 5 corridas (antes) y de 7 (después). Los escenarios con valores extremos del panel se probaron poniendo un proxy
delante de la API de la demo que pisa `GET /public/site` y los listados (cada escenario valida contra el contrato).

| Página  | Antes: perf / LCP / CLS | Después: perf / LCP / CLS | Accesibilidad / buenas prácticas / TBT |
| ------- | ----------------------- | ------------------------- | -------------------------------------- |
| Home    | 97 / 2,50 s / 0         | 96 / 2,65 s / 0,032       | 100 / 100 / 22 ms                      |
| Ficha   | 91 / 3,26 s / 0         | 93 / 3,11 s / 0,005       | 100 / 100 / 21 ms                      |
| Listado | 93 / 3,19 s / 0         | 91 / 3,34 s / 0           | 100 / 100 / 23 ms                      |

SEO 61 (home y listado) y 69 (ficha) por el `noindex` de los entornos no productivos, igual que antes.

- **LCP.** Con este arnés el LCP simulado de la ficha y del listado ya estaba por encima de 2,5 s antes del cambio (la foto
  de la galería y de la primera tarjeta, más unos 170 KB de JavaScript y un CSS que bloquea el render, comunes a las tres
  variantes); el de la home pasa de 2,50 a 2,65 s (2,28 a 2,95 s entre corridas). En la home de mobile el LCP es el titular.
  La diferencia con la versión anterior es que ahora **sí se carga la fuente propia**: en las corridas de la base no se
  pidió el archivo de Schibsted Grotesk (la versión anterior se veía en Arial) y cargar 48 KB de fuentes cuesta unos 150 a
  300 ms de FCP simulado. El LCP observado (sin simulación) es de unos 160 ms en la home y la ficha y de 470 ms en el listado.
  No se pudo bajar de 2,5 s sin sacrificar la tipografía propia: se reporta.
- **`font-display`: swap, medido contra optional** (home, 7 corridas): swap LCP 2,50 s, FCP 1,51 s, CLS 0,032 (bueno);
  optional LCP 2,95 s, FCP 1,81 s, CLS 0. En un servidor local las fuentes llegan antes del primer pintado, entran en la
  cadena crítica y `optional` la alarga, así que se eligió `swap`: el titular se pinta enseguida con el respaldo de métricas
  ajustadas (Arial) y el desplazamiento al llegar la fuente es de 0,032. (Con `optional` la primera visita usaría la fuente de
  respaldo; no es el caso.) Se descartó precargar las fuentes: agregaría `<link rel=preload>` a los sitios de las otras
  variantes.
- **Fuentes:** 48 KB en total (antes 70 KB), latin-1 y solo los pesos 400-700.
- **axe-core** (wcag2a, wcag2aa, wcag21a, wcag21aa y best-practice) a 1440 y a 335 px sobre home, listado, listado vacío,
  mapa, ficha, blog, nota, términos y 404, con los datos de la demo y con 10 escenarios del panel (todas las secciones con
  foto de portada y de «Quiénes somos», tema oscuro, tema claro con el pie en un tono claro, textos y marca en el máximo
  permitido con 12 destacadas, sin publicaciones ni notas, 1, 3 y 5 destacadas, otro orden de secciones y tres idiomas):
  0 violaciones y 0 px de desborde horizontal en todos.
- **Capturas** (`screenshots/`, 1440 y 375 px, datos de la demo Altos del Valle, fotos de Unsplash de la demo y teselas
  reales de OpenStreetMap con su atribución): home, home completa (todas las secciones y foto de portada), ficha, listado,
  mapa, listado vacío, blog, nota, 404 y home con tema oscuro. En las capturas se fuerzan las fuentes propias con `swap`.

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
