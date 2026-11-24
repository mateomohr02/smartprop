import type { TemplateViews } from "../types";
import { EditorialBlogIndex, EditorialBlogPost } from "./blog";
import { EditorialBrand } from "./brand";
import { EditorialFooter } from "./footer";
import { EditorialHeader } from "./header";
import { EditorialListingCard } from "./listing-card";
import { EditorialListingsLoading, EditorialListingsPage } from "./listings-page";
import { EditorialListingsResults } from "./listings-results";
import { EditorialGoneNotice, EditorialLegalPage, EditorialNotFound } from "./pages";
import { EditorialPropertyDetail } from "./property-detail";
import { EditorialQuickBar } from "./quick-bar";
import { editorialSectionViews } from "./sections";

/**
 * Las fuentes propias se cargan con `next/font/local` (`fonts.ts`), que solo funciona dentro del compilador de Next:
 * en las pruebas unitarias (Vitest, sin ese plugin) la llamada lanza. Un `import()` con captura deja la clase vacia
 * ahi y, en el build, nunca falla (el compilador resuelve las fuentes o corta el build).
 */
const fontClassName = await import("./fonts")
  .then((fonts) => fonts.editorialFontClassName)
  .catch(() => "");

/**
 * Variante `editorial` (D44): estilo de revista inmobiliaria de alta gama. Misma estructura de datos, mismo tracking,
 * mismos filtros e i18n que `classic`; cambia solo el diseno (foto protagonista, serif de titulares, filetes y
 * numeracion, ficha de propiedad como articulo). Los estilos propios estan en `styles.css`, que importa el CSS global.
 */
export const editorialTemplate: TemplateViews = {
  id: "editorial",
  fontClassName,
  Brand: EditorialBrand,
  Header: EditorialHeader,
  Footer: EditorialFooter,
  QuickBar: EditorialQuickBar,
  sections: editorialSectionViews,
  ListingCard: EditorialListingCard,
  ListingsPage: EditorialListingsPage,
  ListingsLoading: EditorialListingsLoading,
  ListingsResults: EditorialListingsResults,
  PropertyDetail: EditorialPropertyDetail,
  BlogIndex: EditorialBlogIndex,
  BlogPost: EditorialBlogPost,
  LegalPage: EditorialLegalPage,
  GoneNotice: EditorialGoneNotice,
  NotFound: EditorialNotFound,
};
