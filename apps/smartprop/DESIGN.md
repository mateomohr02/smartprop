---
name: SmartProp
description: Panel, backoffice y sitio comercial de SmartProp. El azul del logo en metal con degradé leve como chasis, sobre un lienzo claro de tinte azul con tarjetas blancas.
colors:
  brand-950: "#04102e"
  brand-900: "#071a4a"
  brand-800: "#0a2c7a"
  brand-700: "#0046ce"
  brand-600: "#0b5be0"
  brand-500: "#1c7ef2"
  brand-400: "#22b8f5"
  brand-300: "#7fd8ff"
  brand-100: "#dbe8ff"
  brand-50: "#eef4ff"
  primary: "#0046ce"
  primary-soft: "#e8f0fe"
  primary-foreground: "#ffffff"
  secondary: "#22b8f5"
  background: "#f3f6fb"
  surface: "#ffffff"
  foreground: "#0c1630"
  muted: "#ebf0f8"
  muted-foreground: "#4a5670"
  border: "#dde4ef"
  input-border: "#8590a6"
  ring: "#0b5be0"
  sidebar: "#0a47c2"
  sidebar-foreground: "#f2f7ff"
  sidebar-muted: "#c9dafb"
  sidebar-border: "#3a6fd6"
  sidebar-active: "#ffffff"
  sidebar-active-foreground: "#0046ce"
  ok: "#1e6b45"
  ok-soft: "#e4f2ea"
  warn: "#8a5a00"
  warn-soft: "#fbf0d9"
  err: "#b3261e"
  err-soft: "#fbe7e5"
typography:
  display:
    fontFamily: "Plus Jakarta Sans Variable, Inter Variable, Segoe UI, system-ui, sans-serif"
    fontSize: "3.5rem"
    fontWeight: 800
    lineHeight: 1.06
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Plus Jakarta Sans Variable, Inter Variable, Segoe UI, system-ui, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 700
    lineHeight: 1.12
    letterSpacing: "-0.015em"
  title:
    fontFamily: "Plus Jakarta Sans Variable, Inter Variable, Segoe UI, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.015em"
  figure:
    fontFamily: "Plus Jakarta Sans Variable, Inter Variable, Segoe UI, system-ui, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Inter Variable, Segoe UI, system-ui, -apple-system, Helvetica Neue, Arial, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Inter Variable, Segoe UI, system-ui, -apple-system, Helvetica Neue, Arial, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.4
  caption:
    fontFamily: "Inter Variable, Segoe UI, system-ui, -apple-system, Helvetica Neue, Arial, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.4
rounded:
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "40px"
  touch: "44px"
components:
  button-primary:
    backgroundColor: "{colors.brand-700}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.pill}"
    typography: "{typography.label}"
    height: "44px"
    padding: "8px 16px"
  button-outline:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.pill}"
    typography: "{typography.label}"
    height: "44px"
    padding: "8px 16px"
  button-outline-hover:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.primary}"
  button-ghost-hover:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.primary}"
  pill-landing:
    backgroundColor: "{colors.brand-700}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.pill}"
    typography: "{typography.label}"
    height: "44px"
    padding: "0 24px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
    typography: "{typography.body}"
    height: "44px"
    padding: "0 12px"
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "20px"
  chip:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.muted-foreground}"
    rounded: "{rounded.pill}"
    typography: "{typography.label}"
    height: "36px"
    padding: "0 16px"
  chip-active:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.primary}"
  badge-ok:
    backgroundColor: "{colors.ok-soft}"
    textColor: "{colors.ok}"
    rounded: "{rounded.pill}"
    typography: "{typography.caption}"
  badge-warn:
    backgroundColor: "{colors.warn-soft}"
    textColor: "{colors.warn}"
    rounded: "{rounded.pill}"
    typography: "{typography.caption}"
  badge-err:
    backgroundColor: "{colors.err-soft}"
    textColor: "{colors.err}"
    rounded: "{rounded.pill}"
    typography: "{typography.caption}"
  nav-sidebar-item:
    textColor: "{colors.sidebar-foreground}"
    rounded: "{rounded.pill}"
    typography: "{typography.label}"
    height: "44px"
    padding: "8px 16px"
  nav-sidebar-item-active:
    backgroundColor: "{colors.sidebar-active}"
    textColor: "{colors.sidebar-active-foreground}"
  modal:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.xl}"
    padding: "24px"
  alert-error:
    backgroundColor: "{colors.err-soft}"
    textColor: "{colors.err}"
    rounded: "{rounded.md}"
    padding: "12px 16px"
---

# Design System: SmartProp

## Overview

**Creative North Star: "El chasis metálico"**

SmartProp lleva el azul del logo, en símil metal con un degradé leve, como la estructura de la interfaz y no como un acento perdido sobre gris. La marca aparece donde hay función: la barra lateral y la superior, la acción primaria, el dato destacado y el período actual de un gráfico. Todo lo demás es calma: un lienzo claro de tinte azul (#F3F6FB) con tarjetas blancas que flotan sobre él solo por sombra.

El mismo lenguaje sirve a tres superficies. El panel de la inmobiliaria y el backoffice de superadmin son la misma interfaz (cambia quién entra y qué secciones ve; el backoffice suma una marca "Backoffice" en la cabecera). El sitio comercial y las pantallas de acceso lo llevan a un registro más aireado: blanco, un halo suave del azul detrás del hero y una banda oscura (#071A4A) para el producto. Se usa a pleno día y desde el celular, por eso no hay modo oscuro, los objetivos táctiles miden 44 px y el texto blanco sobre metal sostiene 4.5:1 en todo el degradé.

**Key Characteristics:**

- Metal solo como fondo (barra, acción primaria, tarjeta destacada, chip de ícono, barra del gráfico); nunca en texto.
- Píldoras (radio 999 px) para acciones, chips, ítems de navegación y badges; 12 a 16 px para tarjetas y campos.
- Profundidad por sombra con desplazamiento, sin borde adicional en las tarjetas.
- Cifras destacadas en Plus Jakarta Sans con números tabulares.
- Íconos SVG de trazo uniforme, sin emojis.

## Colors

Un azul de marca de cuatro usos (metal profundo, azul vivo, cian de realce, azul pálido) sobre neutros fríos con tinte azul.

### Primary

- **Azul SmartProp** (`primary`, `brand-700`): enlaces, foco, texto de acento, base de las superficies metal y texto de la píldora del ítem activo.
- **Azul vivo** (`brand-600`, `ring`): anillo de foco y punto medio del metal.
- **Azul pálido** (`primary-soft`, `brand-100`): fondo de chip activo, badge neutro, hover de acciones secundarias y barras de gráfico fuera del período actual.

### Secondary

- **Cian de realce** (`secondary`, `brand-400`): final del degradé del logo y halo del hero; no se usa como texto.

### Neutral

- **Lienzo azulado** (`background`): fondo de pantalla del panel y de secciones claras del sitio.
- **Tarjeta blanca** (`surface`): tarjetas, campos, modales y el cuerpo de las tablas.
- **Tinta marina** (`foreground`): texto principal. Los títulos del sitio comercial usan `brand-950` y las cifras de precio `brand-900`.
- **Gris azulado** (`muted-foreground`): texto secundario y rótulos.
- **Borde de campo** (`input-border`): contorno de campos de formulario, con contraste de componente de 3:1; **línea suave** (`border`) para separadores.
- **Superficie apagada** (`muted`): esqueletos y badge apagado.

### Semantic

- **Correcto** (`ok` sobre `ok-soft`), **Atención** (`warn` sobre `warn-soft`), **Error** (`err` sobre `err-soft`): badges, alertas y tarjetas de estado. El color nunca es el único dato: siempre acompaña un texto.

### Shell

- **Barra metálica** (`sidebar` de respaldo; degradé vertical #0B3FB2, #0A4CC8, #0D5FDA, #093FAE): barra lateral y cajón. Texto `sidebar-foreground`, secundario `sidebar-muted`, divisoria `sidebar-border`.

### Named Rules

**The Metal Is Chassis Rule.** El metal es estructura y acción: barra, píldora primaria, tarjeta destacada y una barra del gráfico. Si aparece en una superficie de lectura larga o en texto, está mal.

**The Diagonal Sheen Rule.** El degradé es leve y lleva un brillo interior de 1 px arriba (`inset 0 1px 0 rgb(255 255 255 / 0.28)`) y una sombra interior oscura abajo. Sin ese filo no es metal, es un degradé plano.

**The Contrast Floor Rule.** Cualquier fondo metal con texto blanco usa la variante oscura (`shell-metal-bar`, `bg-metal-deep`, `cm-pill-metal`), no el degradé claro de `--metal`.

## Typography

**Display Font:** Plus Jakarta Sans Variable (con Inter Variable, Segoe UI, system-ui)
**Body Font:** Inter Variable (con Segoe UI, system-ui, Helvetica Neue, Arial)

**Character:** Plus Jakarta trae calidez geométrica a títulos y cifras; Inter mantiene el texto de trabajo neutro y legible. Los h1 a h3 llevan tracking -0.015em y espacio entre palabras de +0.08em para que no se peguen, y `text-wrap: balance`.

### Hierarchy

- **Display** (800, 2.25rem a 390 px, 3rem en sm, 3.5rem en lg; line-height 1.06 a 1.08; -0.02em): h1 del hero y de las páginas comerciales.
- **Headline** (700 a 800, 1.875rem a 2.25rem, 1.12; -0.015em): títulos de sección del sitio comercial.
- **Page title** (700, 1.5rem y 1.875rem desde md): h1 de cada pantalla del panel y del acceso.
- **Title** (600, 1.125rem): títulos de tarjeta y de estados vacíos o de error.
- **Figure** (700, 1.5rem y 1.875rem desde sm, line-height 1, -0.02em, cifras tabulares): números grandes del panel (`num-display`). Los precios del sitio suben a 800 y 2.25rem.
- **Body** (400, 1rem, 1.5): texto corrido. Las líneas de lectura larga van en `max-w-prose`.
- **Label** (500 a 600, 0.875rem): botones, chips, ítems de navegación, rótulos de campo.
- **Caption** (400 a 600, 0.75rem): badges, rótulos de columna en tarjetas apiladas, texto de apoyo.

### Named Rules

**The Tabular Figures Rule.** Toda cifra que se compara (KPI, tabla, precio) usa números tabulares (`.num`, `.num-display`) para que las columnas alineen.

**The Title Speaks Alone Rule.** Los títulos no llevan etiquetas pequeñas arriba. La jerarquía se hace con tamaño y peso.

## Layout

Mobile first con 390 px de referencia. El panel es una grilla de 16rem de barra lateral y contenido desde 1024 px; en el celular, una barra superior metal de 3.5rem y una navegación fija inferior de 4 secciones con un cajón para el resto. El contenido se centra a 75rem como máximo, con 16 px de margen en el celular, 32 px en md y 40 px en lg, y deja 7rem abajo para la navegación fija. El sitio comercial usa un contenedor de 72rem (`max-w-6xl`) con 20 px de margen en el celular y 32 px desde sm.

El ritmo se apoya en una escala de 4 px (4, 8, 12, 16, 24, 40). Las tablas pasan a tarjetas apiladas por debajo de 1180 px: nunca hay scroll horizontal de página. Los objetivos táctiles miden 44 px en el celular y bajan a 36 px en escritorio, donde el puntero es fino (chips, botones pequeños).

### Named Rules

**The Stack-Don't-Scroll Rule.** Debajo de 1180 px una tabla se vuelve una lista de tarjetas con el rótulo de cada columna en la celda; la celda título va sin rótulo y las secundarias se omiten.

## Elevation & Depth

Una sola familia de sombras con desplazamiento vertical; las tarjetas no llevan borde además. La profundidad dice dos cosas: reposo (tarjeta) y tapa (modal, maqueta sobre el hero). El azul se reserva a la sombra de marca bajo el metal.

### Shadow Vocabulary

- **Card** (`box-shadow: 0 1px 2px rgb(12 32 80 / 0.06), 0 8px 24px -6px rgb(12 32 80 / 0.1)`): tarjetas, chips, filas apiladas, alertas informativas.
- **Raised** (`box-shadow: 0 2px 4px rgb(12 32 80 / 0.08), 0 18px 40px -12px rgb(12 32 80 / 0.22)`): modales.
- **Brand** (`box-shadow: 0 6px 16px -4px rgb(0 70 206 / 0.45)`): bajo la píldora metal, la tarjeta destacada y el chip de ícono.
- **Sheen** (`inset 0 1px 0 rgb(255 255 255 / 0.28), inset 0 -1px 0 rgb(4 16 46 / 0.22)`): filo interior del metal.
- **Bottom bar** (`0 -8px 24px -10px rgb(12 32 80 / 0.2)`): navegación inferior del celular.

### Named Rules

**The Shadow-Not-Border Rule.** Una tarjeta se separa del lienzo por sombra y no lleva borde. Los contornos de 1 px son para campos, separadores y botón secundario.

## Shapes

Familia redondeada y blanda. Píldora (999 px) para todo lo que se toca como acción o filtro: botones, chips, badges, ítem activo de la barra. Tarjetas y contenedores grandes a 16 px; campos, alertas y tarjetas apiladas a 12 px; el modal a 20 px; los chips de ícono del sitio a 14 px. Los avatares son círculos. El foco es un anillo de 3 px (`ring`) con 2 px de separación, blanco sobre fondos oscuros.

## Components

### Buttons

- **Shape:** píldora completa (999 px), 44 px de alto (48 px en grande; el pequeño baja a 36 px en escritorio).
- **Primary:** metal diagonal sobre `brand-700`, texto blanco, sombra de marca y filo interior. Hover: más brillo y saturación (`brightness(1.08) saturate(1.05)`); activo: baja 1 px y quita la sombra de marca.
- **Outline:** fondo blanco, sombra de tarjeta y anillo interior `brand-100`; hover azul pálido con texto azul.
- **Ghost:** sin fondo; hover azul pálido con texto azul.
- **Píldora del sitio:** Plus Jakarta 700, 44 px (52 px en grande), metal más oscuro con fondo de 160% que se desliza en hover y sube 1 px. Secundario: blanco con contorno de 1.5 px #B4C7EA que pasa a `brand-600`; sobre la banda oscura, contorno blanco translúcido.

### Chips

- Píldora blanca con sombra de tarjeta y texto gris azulado; 44 px en celular y 36 px desde md. Activo: azul pálido, texto azul, peso 600 (se marca con `aria-current`, `aria-selected` o `aria-pressed`).

### Cards / Containers

- **Corner Style:** 16 px. **Background:** blanca. **Shadow:** Card. **Border:** ninguno. **Padding:** 16 a 24 px.
- **Tarjeta destacada** (`bg-metal-deep`): azul metálico profundo con texto blanco, para el dato que la persona tiene que ver primero.
- **Estado** (`StateCard`): tarjeta centrada con un ícono en un círculo tintado de 56 px, título, texto y acción; tonos neutro, error y atención.

### Inputs / Fields

- **Style:** blancos, 44 px de alto, radio 12 px, borde de 1 px `input-border`, texto de 1rem (evita el zoom en iOS).
- **Focus:** anillo global de 3 px `ring` con 2 px de separación.
- **Error / Disabled:** borde y mensaje en rojo de error, siempre con texto; deshabilitado al 50% de opacidad. El botón nativo del selector de archivo toma forma de píldora azul pálido.

### Navigation

- **Barra lateral (escritorio y cajón):** metal vertical, 16rem de ancho. Ítems en píldora de 44 px con ícono; reposo en `sidebar-foreground` y hover blanco al 12%; el activo es una píldora blanca con texto `sidebar-active-foreground`, peso 600 y una sombra suave. Lo que aún no existe o está bloqueado se muestra deshabilitado en `sidebar-muted`.
- **Barra superior del celular:** 56 px, metal horizontal más oscuro, con el logo, el nombre de la inmobiliaria y el avatar (círculo de 36 px, blanco al 18% con anillo). En escritorio se oculta y la cabecera de 80 px muestra el contexto de marca (en el backoffice, una píldora metal "Backoffice").
- **Navegación inferior (celular):** fija, blanca, 4 secciones primarias; la activa lleva un óvalo de metal de 56 por 32 px con el ícono blanco y el rótulo en azul.
- **Sitio comercial:** cabecera blanca al 90% con desenfoque y línea inferior, 64 a 72 px; logo SMART en Plus Jakarta 800; enlaces de texto con subrayado que aparece en hover.

### Badges

- Píldora de 0.75rem y peso 600, con fondo suave y texto del mismo matiz (neutro, correcto, atención, error, apagado). Siempre lleva texto.

### Gráficos y maquetas

- Barras azules: la del período actual en metal vertical, el resto en `brand-100`. Barras de progreso: pista `brand-100`, relleno azul.

### Modal

- `<dialog>` nativo, blanco, radio 20 px, sombra Raised, ancho `min(32rem, 100vw - 2rem)` y velo `brand-950` al 55%. El foco queda atrapado y vuelve a quien abrió.

## Motion

Movimiento mínimo y de estado. Transiciones de 150 ms (color, filtro, sombra) en controles; los botones del sitio usan 180 ms con `cubic-bezier(0.16, 1, 0.3, 1)` y el fondo del metal se desliza en 320 ms. El único movimiento orquestado es la entrada del hero (`cm-rise`, 620 ms, 18 px y escala 0.985, solo transforma: el contenido siempre es visible). Los esqueletos pulsan cada 1.4 s en cada pantalla. Con `prefers-reduced-motion` todo se anula.

## Do's and Don'ts

### Do:

- **Do** usar el metal como fondo de barra, acción primaria, tarjeta destacada o barra del gráfico, con el filo interior de 1 px.
- **Do** separar las tarjetas del lienzo por sombra (`shadow-card`) y radio 16.
- **Do** poner cifras tabulares en Plus Jakarta Sans para todo número que se compare.
- **Do** mantener objetivos táctiles de 44 px y texto de campo de 1rem en el celular.
- **Do** acompañar cada color de estado con texto, y usar la variante oscura del metal bajo texto blanco.
- **Do** definir los colores nuevos en `globals.css` y consumirlos como token; el sitio comercial solo agrega clases con prefijo `cm-`.

### Don't:

- **Don't** usar el metal en texto, ni degradés fuera de la familia azul del logo.
- **Don't** agregar borde a una tarjeta que ya tiene sombra.
- **Don't** hacer un modo oscuro del panel: se usa a pleno día.
- **Don't** usar emojis ni íconos de relleno; los íconos son SVG de trazo uniforme.
- **Don't** colocar etiquetas pequeñas sobre los títulos.
- **Don't** dejar scroll horizontal de página: las tablas se apilan por debajo de 1180 px.
