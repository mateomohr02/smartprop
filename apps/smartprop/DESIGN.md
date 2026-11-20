# Sistema de diseño: SmartProp (panel y backoffice)

Fuente única de verdad de los tokens: `src/app/globals.css` (variables CSS + `@theme` de Tailwind v4). Mundo (fijado por el humano, 2026-11-20): **el azul SmartProp del logo, símil metálico, con un degradé leve**. La marca es el chasis del panel (barra lateral y superior, acción primaria, dato destacado), no un acento perdido sobre gris. El lienzo es azulado claro (`#F3F6FB`) y las tarjetas, blancas. Sin modo oscuro: se usa a pleno día y desde el celular.

## Color

| Token                              | Valor                                         | Uso                                                                     |
| ---------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------- |
| `--primary`                        | `#0046CE`                                     | Enlaces, foco, texto de acento, píldora del ítem activo                 |
| `--metal`, `.btn-metal`            | `#0A3DB5` → `#0B5BE0` → `#2A8DF2` → `#0B54D2` | Acción primaria (píldora en metal diagonal con `--shadow-brand`)        |
| `--metal-vertical`, `.shell-metal` | `#0B3FB2` → `#0D5FDA` → `#093FAE`             | Barra lateral y cajón del celular                                       |
| `.shell-metal-bar`                 | degradé más oscuro que `--metal`              | Barra superior del celular (texto blanco con 4.5:1 en todo el ancho)    |
| `.bg-metal-deep`                   | `#0A3DB5` → `#0B5BE0`                         | Tarjeta destacada (visitas, plan): texto blanco AA en todo el degradé   |
| `--background` / `--surface`       | `#F3F6FB` / `#FFFFFF`                         | Lienzo / tarjetas, tablas, campos                                       |
| `--brand-100` / `--primary-soft`   | `#DBE8FF` / `#E8F0FE`                         | Barras que no son el período actual, chips activos, círculos de ícono   |
| `--input-border`                   | `#8590A6`                                     | Borde de controles (3:1 sobre blanco)                                   |
| `--ok` / `--warn` / `--err`        | `#1E6B45` / `#8A5A00` / `#B3261E`             | Texto de estado; fondos suaves `--ok-soft`, `--warn-soft`, `--err-soft` |

El metal es solo fondo (nunca texto) y siempre con degradé leve. Prohibido: violeta, texto con degradé, brillos de neón.

## Tipografía

Plus Jakarta Sans (`font-display`) en títulos y en las cifras destacadas (`.num-display`, cifras tabulares); Inter en el resto. Escala fija (Operate): 12, 14, 16, 20, 24, 30 px. Cifras tabulares (`.num`) en todo número de datos.

## Forma y elevación

- Tarjeta (`.card`): blanca, radio 16 px, **solo sombra** (`--shadow-card`), sin borde. Nunca borde más sombra.
- Botones, chips y estados son píldoras; controles de formulario, radio 12 px con borde `--input-border`.
- Diálogos y cajón: `--shadow-raised`, fondo `--brand-950` al 55 %.

## Componentes

- **Botón**: píldora de 44 px; primario `btn-metal`, secundario blanco con anillo azul claro, fantasma con texto azul.
- **KPI** (`KpiCard`): ícono dibujado en círculo tintado, cifra grande, etiqueta y variación en píldora. El dato principal va `featured` (metal profundo, texto blanco).
- **Chip** (`.chip`): filtro o selector; activo en azul suave y con peso. En el celular los filtros quedan detrás de un chip «Filtros» (`FilterDisclosure`).
- **Tabla**: sin fondo de cabecera, filas separadas por una línea fina; bajo 1180 px cada fila es una tarjeta con sombra (`.stack-table`).
- **Estados** (`StateCard`): ícono en círculo tintado, título, texto y acción. Sirve para vacío, error, plan bloqueado y pago vencido; el color nunca es el único dato.
- **Gráficos**: barras; el período actual en metal, el resto en `--brand-100`; siempre con la tabla alternativa.
- **Esqueletos**: `Skeleton` con la forma final de cada pantalla (`loading.tsx`).

## Navegación

- Escritorio (>=1024 px): barra lateral de metal vertical de 16 rem; ítem activo en píldora blanca con texto `#0046CE`; usuario arriba a la derecha.
- Celular y tablet: barra superior metal (logo, nombre de la inmobiliaria, avatar y menú), cajón metal con `<dialog>` y navegación inferior de 4 secciones (activa en píldora metal).
- Backoffice: la misma interfaz con la etiqueta visible «Backoffice» en la barra lateral, la barra superior y el encabezado de escritorio.
- Panel bloqueado por falta de pago: solo queda disponible la pantalla de pago.

## Movimiento

150 a 250 ms, solo para estado (hover, apertura del cajón). `prefers-reduced-motion` anula animaciones.

---

# Sitio comercial y pantallas previas a la sesión (Persuade)

Mismos tokens que el panel; sin paleta nueva. Claro y sobrio: una idea por sección, titulares concretos, **un solo botón primario por pantalla**, mucho aire, sin degradés ni brillos.

- **Marca:** los SVG reales de Smart Business en `public/brand` (`smartprop-azul.svg` sobre fondo claro, `smartprop-blanco.svg` sobre el pie oscuro; `src/app/icon.svg` es el favicon). Componente `BrandMark`; con `unoptimized` Next no antepone el basePath, por eso se suma `BASE_PATH` al `src`.
- **Columna:** `Container` (`max-w-6xl`, margen de 20 px en móvil y 32 px desde 640). Todas las secciones comparten los bordes.
- **Ritmo de fondos:** hero blanco, funciones alternando lienzo cálido y blanco, **una** banda oscura (`--sidebar`) para "Por qué existimos", cierre blanco, pie oscuro.
- **Producto real:** `modules/commercial/components/mocks.tsx` tiene maquetas HTML vivas (inicio del panel, sitio de la inmobiliaria, CRM, métricas) con los tokens del panel, marcadas "Datos de ejemplo" y `aria-hidden`. Las fachadas son SVG de formas simples (stand-in de fotos); no hay fotos de stock, clientes ni cifras reales.
- **Tipografía:** pila del sistema; título de hero 36 px en móvil y 48 px desde 640; de sección 30/36 px. Cifras tabulares (`.num`).
- **Botones y enlaces:** objetivo táctil mínimo de 44 px; el enlace secundario es texto azul que se subraya al pasar el mouse.
- **Navegación:** en móvil, botón de menú con `aria-expanded`; desde 768 px, enlaces en línea. La demo del encabezado es secundaria (contorno); el primario vive en la página.
- **Auth:** marca arriba y una tarjeta blanca de 28 rem sobre el lienzo, sin sombra.
