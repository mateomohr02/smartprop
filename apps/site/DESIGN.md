# Diseño: plantilla del sitio de cada inmobiliaria

Sistema visual (rediseño 2026-11-16). Referencias: `docs/desarrollo/diseno-ui.md` y las pantallas 5 a 11 del humano.

## Tokens (todo sale del tema del tenant)

Variables que inyecta el layout en `:root` (`THEME_CSS_VARIABLES`): `--color-primary`, `--color-on-primary`, `--color-secondary`, `--color-on-secondary`, `--color-background`, `--color-foreground`, `--color-surface`, `--radius`; y las fuentes `--site-font-heading` / `--site-font-body`.

Derivados (en `globals.css`, `@theme`, calculados con `color-mix` sobre las variables del tema; así siguen al tenant):

| Token          | Fórmula                          | Uso                             |
| -------------- | -------------------------------- | ------------------------------- |
| `muted`        | 68 % foreground sobre background | texto secundario                |
| `line`         | 16 % foreground sobre background | bordes de 1 px                  |
| `primary-soft` | 10 % primary sobre background    | fondos tintados (chips, iconos) |

Tema por defecto (sin personalizar): fondo `#FFFFFF`, texto `#070707`, superficie `#F4F4F2`, primario `#004E98` (Polynesian blue), secundario `#EBEBEB`.

Radios: `--radius` (0 / 4 / 8 / 16 px según el tenant). Tarjetas y paneles `rounded-lg` (2x), controles `rounded-md` (1x), chips `rounded-full`. Con radio `none` todo queda recto.

## Tipografía

Familias del tema (lista cerrada, `next/font`). Titulares con `tracking-tight` (-0.02em) y `text-balance`; cuerpo 16 px con interlineado 1.6; cifras tabulares en precios y datos. Escala móvil: h1 32 px, h2 24 px, h3 18 px; desde 768 px: h1 48 px, h2 32 px.

## Superficies y profundidad

Borde de 1 px (`line`) y sin sombra en tarjetas; una sola sombra suave (`shadow-sm` con offset y desenfoque) solo en el buscador que flota sobre la portada y en el menú. Sin degradés decorativos. El único scrim es el de la foto de portada, para que el texto cumpla contraste.

## Componentes

- **Cabecera**: pegajosa, 64 px, logo a la izquierda, menú (icono hamburguesa de 44 px) a la derecha; desde 768 px navegación en línea e idiomas. El menú móvil es una hoja a pantalla completa con enlaces grandes.
- **Portada**: foto grande con titular corto; el buscador es una tarjeta que se superpone al borde inferior de la foto (selects en dos columnas, un botón primario).
- **Tarjeta de propiedad**: foto 4:3, chip "Destacada", precio grande, título, ubicación y tres datos con icono. Un solo enlace cubre la tarjeta.
- **Servicios**: tarjetas sobre fondo `surface` con icono en círculo tintado.
- **Blog**: tarjeta con foto 16:9, fecha, título y extracto recortado.
- **Pie**: oscuro (foreground/background invertidos), contacto con iconos, navegación y enlaces legales.
- **Filtros**: en mobile, hoja a pantalla completa con cabecera, campos con scroll y pie fijo con "Limpiar" y "Aplicar"; desde 768 px, panel lateral pegajoso. Los filtros viven en la URL (`<form method="get">`).
- **Detalle**: galería (principal + miniaturas; en escritorio mosaico), precio, datos con icono, descripción, comodidades, mapa con esqueleto de carga, panel de contacto con WhatsApp como acción primaria.
- **Carga**: esqueletos con la forma final (`.sp-skeleton`), animación solo si no hay `prefers-reduced-motion`.

## Iconos

SVG propios en un solo trazo de 1.75 px (`modules/ui/icons.tsx`), `currentColor`. Sin emojis ni glifos Unicode como iconos.

## Movimiento

Solo transiciones de color/borde de 150 ms en controles y un leve zoom de la foto de la tarjeta al pasar el mouse (desde puntero fino). Todo se apaga con `prefers-reduced-motion`.
