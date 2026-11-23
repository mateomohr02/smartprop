# Diseño: plantilla del sitio de cada inmobiliaria

Sistema visual (rediseño D36, 2026-11-22). Una sola plantilla: lo que cambia entre inmobiliarias es dato del tema (`TenantSite.theme`), nunca código. Modo: **Persuade**, mobile first (390 px, luego 768 y 1440). Referencias: `docs/desarrollo/diseno-ui.md` y las pantallas S1 a S5 del prototipo.

## Los cuatro colores (variables del tema)

Variables que inyecta el layout en `:root` (`THEME_CSS_VARIABLES`): `--color-primary`, `--color-secondary`, `--color-tertiary`, `--color-contrast`, cada una con su `--color-on-*`, más `--color-background`, `--color-foreground`, `--color-surface` y `--radius`. `globals.css` define valores por defecto (para una página sin tema o un tema anterior a D36): terciario = mitad primario y mitad secundario; contraste = el primario oscurecido.

| Color      | Rol                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------- |
| primario   | La acción principal (Buscar, WhatsApp, Aplicar), enlaces, iconos de datos, estado activo, foco del formulario                   |
| secundario | El acento cálido: botón «Contactar» de la cabecera, «Destacada», sellos numerados de Servicios, filo del pie                    |
| terciario  | La identidad de la operación (chip «Venta» / «Alquiler»), el bloque de financiación y el bloque tras la foto de «Quiénes somos» |
| contraste  | Las superficies oscuras: portada (velo sobre la foto, o fondo si no hay foto) y pie                                             |

Derivados (`@theme`, `color-mix` sobre las variables): `muted` (texto secundario), `line` (bordes de 1 px), `primary-soft`, `secondary-soft`, `tertiary-soft` (fondos tintados). Secundario, terciario y contraste son colores de relleno: el texto que va encima es siempre su `on-*` (el contrato valida AA de cada par).

## Tipografía

Familias del tema (lista cerrada, `next/font`, autoalojadas: el navegador no le pide nada a Google). Titulares con la fuente de títulos, `tracking` negativo y `text-wrap: balance`; cuerpo 16 px con interlineado 1.6; cifras tabulares en precios y datos. Escala fluida (`globals.css`): `sp-display` (h1 de la portada, 36 a 68 px), `sp-title` (h2, 28 a 42 px), h3 de tarjeta 18 a 20 px, `sp-eyebrow` reservado. Controles de 15 px.

## Componentes

- **Cabecera**: clara, pegajosa, con desenfoque; marca (logo o nombre), navegación en línea (desde 768 px), idiomas en una píldora, botón «Contactar» (WhatsApp, o teléfono, o el pie) y, en móvil, el botón de menú. El menú móvil es una hoja a pantalla completa (Dialog de Radix) con enlaces grandes, el contacto del tenant y los idiomas.
- **Portada**: superficie de contraste, titular a la izquierda y la **búsqueda rápida** (operación en control segmentado, tipo y ubicación) en una tarjeta que se apoya en el borde inferior. Es un `<form method="get">` al listado con los nombres de parámetro de `packages/shared` (funciona sin JavaScript; el proxy lleva la URL a su forma canónica).
- **Tarjeta de propiedad**: foto 4:3 con la operación y «Destacada», precio, expensas, título, ubicación, distintivo de financiación y datos con icono. Un solo enlace cubre la tarjeta. Sube 2 px y la foto hace un zoom leve al pasar el puntero.
- **Listado**: banda de título, panel de filtros en grupos (`sp-filter-group`: ubicación, precio, características, expensas y financiación, comodidades, orden). Un filtro nuevo es un grupo más. En móvil el panel es una hoja a pantalla completa con «Limpiar / Aplicar» fijos. Los filtros viven en la URL.
- **Detalle**: galería que se adapta a la cantidad de fotos, precio grande con expensas, bloque de financiación, datos con icono, descripción, comodidades, mapa y panel de contacto pegajoso (barra inferior en móvil).
- **Pie**: superficie de contraste con filo secundario; marca, razón social y matrícula, navegación, contacto y legales.

## Movimiento

Entrada única de la portada (solo `transform`, 640 ms), hojas de menú y filtros que se despliegan desde arriba, botones que suben 1 px y se hunden al apretar, subrayado de enlaces que se dibuja, tarjetas que suben 2 px. Todo se apaga con `prefers-reduced-motion`. Sin `framer-motion`, sin animaciones atadas al scroll.

## Iconos

SVG propios en un solo trazo de 1.75 px (`modules/ui/icons.tsx`), `currentColor`. Sin emojis ni glifos Unicode como iconos.
