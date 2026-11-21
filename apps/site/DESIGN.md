# Diseño: plantilla del sitio de cada inmobiliaria

Sistema visual (rediseño 2026-11-21: chasis de color del tenant, dirección fijada por los wireframes del humano). Referencias: `docs/desarrollo/diseno-ui.md` y las pantallas 5 a 11 del humano.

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

El color primario del tenant es el chasis: cabecera, banda de "Destacadas" (continua con la parte baja del hero) y pie. El pie usa un tono más profundo del primario (`primary-deep`, 80 % primario sobre negro) con un filo de 1 px, para no fundirse con la banda. Texto siempre `on-primary`. El lienzo es blanco; las tarjetas de propiedad, servicios y blog son blancas con borde de 1 px (`line`) y sin sombra. Una sola sombra (`shadow-lg`) en la tarjeta del buscador, que se apoya sobre el borde inferior de la foto. La acción de buscar y aplicar es oscura y sólida (`foreground` sobre `background`). Sin degradés decorativos; el único scrim es el de la foto de portada.

## Componentes

- **Cabecera**: primario, 72 px, marca en una placa del color de fondo (logo o nombre) a la izquierda, hamburguesa de 44 px a la derecha; desde 768 px navegación en línea e idiomas. El menú móvil es una hoja a pantalla completa: repite la cabecera de color con la X y debajo una hoja blanca con enlaces centrados separados por líneas, el botón de WhatsApp del tenant y su teléfono y horario.
- **Barra «Ver mapa / Filtrar»** (solo home, solo móvil): dos enlaces partidos al medio. «Ver mapa» lleva a `/propiedades?vista=mapa`; «Filtrar» lleva a `/propiedades` (los filtros no se abren por URL).
- **Portada**: con foto, foto a todo el ancho con scrim y titular blanco; sin foto, fondo claro (primario al 7 % sobre el fondo) con titular en el color de texto, para que el color sea el chasis y no el lienzo. Titular centrado; el buscador es una tarjeta blanca: operación segmentada (radios), tipo y dormitorios en dos columnas, ubicación y Buscar a todo el ancho. En escritorio es una barra horizontal.
- **Tarjeta de propiedad**: foto 4:3, chip "Destacada", precio grande, título, ubicación y datos con icono. Un solo enlace cubre la tarjeta.
- **Destacadas**: banda primaria, título centrado, tarjetas blancas de ancho de columna, centradas cuando hay menos que columnas (`flex-wrap justify-center`), botón "Ver todas" con aire antes del pie.
- **Servicios**: columnas sin caja sobre `surface` (regla fina arriba, título y texto), centradas si hay pocas; sin icono, porque el dato no lo trae.
- **Blog**: tarjeta con foto 16:9, fecha, título y extracto, sobre `surface`.
- **Pie**: primario; marca, razón social y matrícula, navegación (la misma del menú), contacto con iconos y legales.
- **Filtros**: en móvil, hoja a pantalla completa con la cabecera de color, campos en dos columnas (operación y tipo; dormitorios y ambientes) y pie fijo con "Limpiar" (contorno) y "Aplicar" (oscuro); desde 768 px, panel lateral pegajoso. Los filtros viven en la URL (`<form method="get">`).
- **Detalle**: galería, precio con la operación al lado, datos con icono, descripción, comodidades, mapa con esqueleto de carga, panel de contacto con WhatsApp como acción primaria; en móvil/tablet (< 1024 px) una barra inferior pegajosa con WhatsApp (primario) y Llamar, al final del artículo para no tapar el pie, que se oculta mientras el banner de cookies está visible.
- **Carga y vacíos**: esqueletos con la forma final (`.sp-skeleton`); 404, aviso de propiedad no disponible, error y "sin resultados" llevan un icono en círculo primario.

## Iconos

SVG propios en un solo trazo de 1.75 px (`modules/ui/icons.tsx`), `currentColor`. Sin emojis ni glifos Unicode como iconos.

## Movimiento

Un solo momento: las hojas de menú y filtros se despliegan desde arriba (280 ms, ease-out exponencial). Además, transiciones de color/borde de 150 ms en controles y un leve zoom de la foto de la tarjeta al pasar el mouse (desde puntero fino). Todo se apaga con `prefers-reduced-motion`.
