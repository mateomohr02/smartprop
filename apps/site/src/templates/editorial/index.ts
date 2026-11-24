import { classicTemplate } from "../classic";
import type { TemplateViews } from "../types";

/**
 * Variante `editorial` (D44). ESQUELETO: hoy reusa las vistas de `classic` para que el sitio funcione desde ya; el
 * diseno se construye reemplazando, una por una, las vistas de este objeto por componentes propios de este
 * directorio (ver `README.md`). Nada fuera de `src/templates/editorial/` debe tocarse para eso.
 */
export const editorialTemplate: TemplateViews = {
  ...classicTemplate,
  id: "editorial",
  // Estilos propios: al sumar reglas reales a `styles.css`, importarlo aca arriba (`import "./styles.css";`).
  // Cuidado: Next agrega el CSS de TODA variante alcanzable por `import()` a las paginas de todos los sitios
  // (medido), asi que el CSS propio se mantiene minimo; el grueso del diseno va en utilidades de Tailwind.
  // Sumar fuentes propias con `next/font/local` (archivos en este directorio) y poner aca `font.variable`.
  fontClassName: "",
};
