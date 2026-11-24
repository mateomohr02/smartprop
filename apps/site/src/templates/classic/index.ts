import { LegalPage } from "@/modules/legal/components/legal-page";
import { GoneNotice } from "@/modules/property/components/gone-notice";
import { ListingCard } from "@/modules/property/components/listing-card";
import { BrandMark } from "@/modules/site-shell/components/brand-mark";
import type { TemplateViews } from "../types";
import { ClassicBlogIndex, ClassicBlogPost } from "./blog";
import { ClassicFooter } from "./footer";
import { ClassicHeader } from "./header";
import { ClassicListingsLoading, ClassicListingsPage } from "./listings-page";
import { ClassicListingsResults } from "./listings-results";
import { ClassicNotFound } from "./not-found";
import { ClassicPropertyDetail } from "./property-detail";
import { ClassicQuickBar } from "./quick-bar";
import { classicSectionViews } from "./sections";

/**
 * Plantilla `classic` (D36): la del sitio de SmartProp. Es la referencia visual y funcional: las demas variantes
 * (D44) se miden contra ella. Reusa los componentes de `src/modules` tal cual (tarjetas, legales, aviso) y suma las
 * vistas de pagina extraidas de las rutas, sin cambios de diseno.
 */
export const classicTemplate: TemplateViews = {
  id: "classic",
  fontClassName: "",
  Brand: BrandMark,
  Header: ClassicHeader,
  Footer: ClassicFooter,
  QuickBar: ClassicQuickBar,
  sections: classicSectionViews,
  ListingCard,
  ListingsPage: ClassicListingsPage,
  ListingsLoading: ClassicListingsLoading,
  ListingsResults: ClassicListingsResults,
  PropertyDetail: ClassicPropertyDetail,
  BlogIndex: ClassicBlogIndex,
  BlogPost: ClassicBlogPost,
  LegalPage,
  GoneNotice,
  NotFound: ClassicNotFound,
};
