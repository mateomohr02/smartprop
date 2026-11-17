# Sistema de diseño: SmartProp (panel y backoffice)

Fuente única de verdad de los tokens: `src/app/globals.css` (variables CSS + `@theme` de Tailwind v4). El sitio comercial reutiliza los mismos tokens. Mundo: **claro, cálido, sobrio**; sin modo oscuro automático (la paleta de marca es clara; el lienzo es gris cálido).

## Color

| Token                       | Valor                             | Uso                                                                     |
| --------------------------- | --------------------------------- | ----------------------------------------------------------------------- |
| `--primary`                 | `#004E98` (Polynesian blue)       | Acción primaria, enlaces, foco, dato destacado                          |
| `--secondary`               | `#3A6EA5` (Bice blue)             | Series secundarias de gráficos                                          |
| `--foreground`              | `#070707`                         | Texto principal                                                         |
| `--muted-foreground`        | `#474747` (Outer space)           | Texto secundario                                                        |
| `--background`              | `#F4F3F0`                         | Lienzo (gris cálido, derivado de Anti-flash white `#EBEBEB`)            |
| `--surface`                 | `#FFFFFF`                         | Tarjetas, tablas, campos                                                |
| `--muted`                   | `#EEEDEA`                         | Rellenos suaves, hover                                                  |
| `--border`                  | `#E2E0DB`                         | Bordes de 1 px de tarjetas y filas                                      |
| `--input-border`            | `#8F8C87`                         | Borde de controles (3:1 sobre blanco)                                   |
| `--sidebar`                 | `#070707`                         | Barra lateral; ítem activo en píldora `#EBEBEB`                         |
| `--ok` / `--warn` / `--err` | `#1E6B45` / `#8A5A00` / `#B3261E` | Texto de estado; fondos suaves `--ok-soft`, `--warn-soft`, `--err-soft` |

Prohibido: violeta, degradés decorativos, brillos azules. Un solo acento.

## Tipografía

Una sola familia sans (pila del sistema: Segoe UI / Inter / system-ui). Escala fija (Operate): 12, 14, 16, 20, 24 px. Cifras tabulares (`tabular-nums`) en todo número de datos (utilidad `.num`). Sin tracking negativo extremo (títulos -0.01em).

## Forma y elevación

- Radios: controles y tarjetas 12 px (`rounded-md` remapeado), contenedores grandes 16 px (`rounded-lg`), píldoras solo para estados y chips.
- Elevación: **borde de 1 px**, sombra casi nula (solo en el cajón y los diálogos). Nunca borde más sombra ancha.

## Componentes

- **Botón**: alto 44 px (40 px en escritorio para `sm`); primario sólido azul, secundario con borde, fantasma.
- **Estado**: píldora suave (fondo tintado + texto de contraste AA); el color nunca es el único dato.
- **KPI**: tarjeta blanca, cifra grande, etiqueta, variación vs período anterior en píldora.
- **Tabla**: en <1180 px se apila en tarjetas (`.stack-table` + `data-label` por celda).
- **Esqueletos**: `Skeleton` (pulso suave; sin animación con `prefers-reduced-motion`), con la forma final de cada pantalla.

## Navegación

- Escritorio (>=1024 px): sidebar oscura de 15 rem con ítem activo en píldora clara, usuario y cierre de sesión abajo.
- Móvil/tablet: barra superior con marca y botón de menú (cajón `<dialog>`), y navegación inferior con las 4 secciones principales.
- Backoffice: mismo sistema con etiqueta visible "Backoffice".

## Movimiento

150 a 250 ms, solo para estado (hover, apertura del cajón). Nada orquestado. `prefers-reduced-motion` anula animaciones.
