import type { TemplateViews } from "../types";
import { EssentialBlogIndex, EssentialBlogPost } from "./blog";
import { EssentialBrand } from "./brand";
import { essentialFontClassName } from "./fonts";
import { EssentialFooter } from "./footer";
import { EssentialHeader } from "./header";
import { EssentialListingCard } from "./listing-card";
import { EssentialListingsLoading, EssentialListingsPage } from "./listings-page";
import { EssentialListingsResults } from "./listings-results";
import { EssentialGoneNotice, EssentialLegalPage, EssentialNotFound } from "./pages";
import { EssentialPropertyDetail } from "./property-detail";
import { EssentialQuickBar } from "./quick-bar";
import { essentialSectionViews } from "./sections";

/**
 * Variante `essential` (D44): minimalista, directa y funcional, tipo herramienta de busqueda. Busqueda y filtros
 * primero (hero compacto con el buscador dominante), grillas densas con cifras en fuente mono, filetes finos, jerarquia
 * por tipografia y espacio; colores solo con las variables del tema (D36). Cambia SOLO el diseno: el tracking, las
 * URLs, el formulario, el mapa y la galeria son los componentes de `../behavior.ts`.
 */
export const essentialTemplate: TemplateViews = {
  id: "essential",
  fontClassName: essentialFontClassName,
  Brand: EssentialBrand,
  Header: EssentialHeader,
  Footer: EssentialFooter,
  QuickBar: EssentialQuickBar,
  sections: essentialSectionViews,
  ListingCard: EssentialListingCard,
  ListingsPage: EssentialListingsPage,
  ListingsLoading: EssentialListingsLoading,
  ListingsResults: EssentialListingsResults,
  PropertyDetail: EssentialPropertyDetail,
  BlogIndex: EssentialBlogIndex,
  BlogPost: EssentialBlogPost,
  LegalPage: EssentialLegalPage,
  GoneNotice: EssentialGoneNotice,
  NotFound: EssentialNotFound,
};
