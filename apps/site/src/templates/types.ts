import type { PublicPostCardDto, PublicPostDetailDto } from "@smartprop/shared/blog";
import type { SiteTemplate } from "@smartprop/shared/enums";
import type {
  HeroProps,
  LegalDoc,
  ListingFilters,
  Locale,
  PublicListingCardDto,
  PublicListingDetailDto,
  PublicRef,
  PublicSection,
  PublicSiteDto,
  SectionType,
} from "@smartprop/shared/site";
import type { ComponentType, ReactNode } from "react";
import type { Messages } from "@/i18n/messages";
import type { InquiryConfig } from "@/modules/property/components/contact-panel";
import type { GalleryImage } from "@/modules/property/components/property-gallery";
import type { MapPoint } from "@/modules/property/lib/view";
import type { ListingView, LocationOption } from "@/modules/search/lib/filter-ui";
import type {
  MenuContact,
  MenuLabels,
  MenuLink,
} from "@/modules/site-shell/components/mobile-menu";
import type { NavItem } from "@/modules/site-shell/lib/nav";

/**
 * CONTRATO DE PRESENTACION DE UNA VARIANTE DE PLANTILLA (D44).
 *
 * Una variante (`classic`, `editorial`, `essential`) es un objeto `TemplateViews`: un componente por cada pieza de
 * presentacion del sitio. Todos reciben datos YA CARGADOS y ya resueltos (URLs, textos, estados); ninguno llama a la
 * API, decide un `tenantId`, arma una URL de filtros ni emite metricas por su cuenta. Eso es COMPORTAMIENTO y vive
 * fuera de las variantes: paginas (`src/app`), cargadores (`src/lib`), contenedores de seccion (`src/sections`),
 * beacon, consentimiento, JSON-LD, metadata y los componentes de `src/templates/behavior.ts` (formulario de consulta,
 * buscador, mapa, galeria...). Una variante los COMPONE; no los reimplementa.
 *
 * Reglas comunes (el detalle por variante esta en su `README.md`):
 *  - Server Components por defecto; `'use client'` solo en lo interactivo.
 *  - Los textos salen de `useTranslations` (mismas claves de `src/messages`, no se renombran) o de las props.
 *  - Colores solo con las variables CSS del tema del tenant (`--color-*`, D36): nada de colores fijos por cliente.
 *  - Se conservan los atributos que usan el tracking, las pruebas E2E y la accesibilidad (ver `TRACKING_ATTRIBUTES`).
 */

/** Datos que todas las piezas de pagina reciben. */
export interface PageContext {
  site: PublicSiteDto;
  /** Idioma efectivo de la pagina (nunca `_default`). */
  locale: Locale;
  defaultLocale: Locale;
}

// --- Marca y cascaron del sitio -------------------------------------------------------------------------------

/** Marca: logo o nombre; enlace a la home. `plate` = sobre una superficie oscura (pie, hoja del menu). */
export interface BrandViewProps {
  site: PublicSiteDto;
  locale: Locale;
  plate?: boolean;
  className?: string;
}

/** Cabecera. Los enlaces, idiomas y el destino del boton de contacto ya vienen resueltos. */
export interface HeaderViewProps extends PageContext {
  nav: MenuLink[];
  /** Vacio si el tenant tiene un solo idioma. */
  languages: MenuLink[];
  /** Boton de contacto (WhatsApp, telefono o `#contacto`), o `null` sin canal. */
  cta: { href: string; external: boolean; label: string } | null;
  menuContact: MenuContact | undefined;
  menuLabels: MenuLabels;
  /** `aria-label` de la navegacion principal y de la de idiomas. */
  labels: { mainNavigation: string; languageNav: string };
}

/** Pie. `cookiePreferences` solo existe si el tenant activa GA4/Pixel/GTM: se dibuja tal cual, sin envolverlo. */
export interface FooterViewProps extends PageContext {
  nav: NavItem[];
  legalLinks: Array<{ href: string; label: string }>;
  hours: string | null;
  cookiePreferences?: ReactNode;
}

/** Barra de dos acciones de la home en pantallas chicas: «Ver mapa» y «Filtrar» (D41). */
export interface QuickBarViewProps {
  label: string;
  mapLabel: string;
  filterLabel: string;
  pendingLabel: string;
  mapHref: string;
  /** `FiltersDisclosure variant="home"` con el `SearchForm` (comportamiento ya armado). */
  filters: ReactNode;
}

// --- Secciones de la home ------------------------------------------------------------------------------------

export type SectionOf<T extends SectionType> = Extract<PublicSection, { type: T }>["props"];

/** Seccion sin datos externos: recibe las props validadas de `shared` y el idioma. */
export interface PlainSectionViewProps<T extends SectionType> {
  props: SectionOf<T>;
  locale: Locale;
  defaultLocale: Locale;
}

export interface HeroViewProps {
  props: HeroProps;
  locale: Locale;
  defaultLocale: Locale;
  /** URL base de la imagen de fondo (Cloudinary), o `null`. */
  imageSrc: string | null;
  /** `SearchForm variant="hero"` ya armado (comportamiento), o `null` si `showSearch` es falso. */
  search: ReactNode;
}

export interface FeaturedListingsViewProps {
  title: string;
  items: readonly PublicListingCardDto[];
  locale: Locale;
  defaultLocale: Locale;
  /** Enlace «Ver todas» al listado. */
  viewAllHref: string;
  viewAllLabel: string;
}

export interface BlogLatestViewProps {
  title: string;
  posts: readonly PublicPostCardDto[];
  locale: Locale;
  defaultLocale: Locale;
  viewAllHref: string;
  viewAllLabel: string;
}

/** Un componente por tipo de `SECTION_REGISTRY`: si `shared` suma un tipo, cada variante debe sumarlo (no compila). */
export interface SectionViewProps {
  hero: HeroViewProps;
  featured_listings: FeaturedListingsViewProps;
  services: PlainSectionViewProps<"services">;
  about: PlainSectionViewProps<"about">;
  blog_latest: BlogLatestViewProps;
}
export type SectionViews = { [K in SectionType]: ComponentType<SectionViewProps[K]> };

// --- Tarjeta de propiedad (tambien dentro de las notas del blog) ---------------------------------------------

export interface ListingCardViewProps {
  item: PublicListingCardDto;
  /** URL base de la portada (ya armada con el cloud name del servidor), o `null`. */
  imageSrc: string | null;
  locale: Locale;
  defaultLocale: Locale;
  heading: "h2" | "h3";
  /** La portada es el LCP de la pagina: se precarga. */
  preload?: boolean;
}

// --- Listado (S2) ----------------------------------------------------------------------------------------------

/** Franja de titulo del listado; `children` es el resultado (o su `Suspense`) que arma la pagina. */
export interface ListingsPageViewProps {
  title: string;
  children: ReactNode;
}

/** Esqueleto mientras llegan los resultados (misma forma final: sin salto de layout). */
export interface ListingsLoadingViewProps {
  loadingLabel: string;
  mapView: boolean;
}

export interface ListingsResultsViewProps extends PageContext {
  /** Filtros validados de la URL: la unica fuente de los enlaces de orden, vista y paginas. */
  filters: ListingFilters;
  view: ListingView;
  /** `view === "map"` y hay proveedor de teselas configurado. */
  showMap: boolean;
  /** Filtros activos (sin orden ni pagina). */
  activeFilterCount: number;
  results: {
    items: readonly PublicListingCardDto[];
    total: number;
    page: number;
    totalPages: number;
  };
  filterOptions: {
    locationOptions: LocationOption[];
    types: readonly PublicRef[];
    amenities: readonly PublicRef[];
  };
  sort: {
    action: string;
    name: string;
    value: string;
    options: ReadonlyArray<{ value: string; label: string }>;
    /** Parametros que deben conservarse al cambiar el orden. */
    keptParams: ReadonlyArray<readonly [string, string]>;
  };
  /** Proveedor de teselas (`null`: no se ofrece el selector lista/mapa). */
  mapConfig: { tileUrl: string; attribution: string } | null;
  /** Solo con `showMap`. */
  map: { points: MapPoint[]; truncated: boolean } | null;
  /** Textos de los componentes de comportamiento (cliente), ya traducidos. */
  ui: Messages;
}

// --- Detalle de una publicacion (S3) -------------------------------------------------------------------------

export interface PropertyDetailViewProps extends PageContext {
  listing: PublicListingDetailDto;
  /** URL absoluta de esta pagina (mensaje de WhatsApp, compartir). */
  pageUrl: string;
  backHref: string;
  images: GalleryImage[];
  /** Precio formateado, o `null` si no es publico («Consultar»). */
  priceText: string | null;
  /** Ubicacion publica (localidad, barrio...), o `null`. */
  where: string | null;
  /** Solo con ubicacion exacta. */
  address: string | null;
  /** Mapa del detalle (`null` sin proveedor de teselas o sin punto publico). */
  map: { tileUrl: string; attribution: string; point: MapPoint } | null;
  /** Mismas publicaciones en otros idiomas: enlace por idioma. */
  otherLanguages: Array<{ locale: Locale; href: string }>;
  /** Configuracion del formulario de consulta (`ContactPanel`). */
  inquiry: InquiryConfig;
  ui: Messages;
}

// --- Blog (S5) -----------------------------------------------------------------------------------------------

export interface BlogIndexViewProps {
  posts: readonly PublicPostCardDto[];
  locale: Locale;
  defaultLocale: Locale;
  page: number;
  totalPages: number;
  /** Enlaces de la paginacion (`?pagina=N`), `null` si no hay pagina anterior/siguiente. */
  prevHref: string | null;
  nextHref: string | null;
}

export interface BlogPostViewProps extends PageContext {
  post: PublicPostDetailDto;
  pageUrl: string;
  backHref: string;
  listingsHref: string;
  /** URL base de la portada, o `null`. */
  coverSrc: string | null;
  /** Host del sitio (un enlace a otro host abre en otra pestana). */
  siteHost: string;
  otherLanguages: Array<{ locale: Locale; href: string }>;
  /** Tarjeta de una publicacion mencionada en la nota (ya envuelta en `data-track="post_interaction"`). */
  renderListing: (listingId: string) => ReactNode;
}

// --- Paginas fijas y estados ---------------------------------------------------------------------------------

export interface LegalPageViewProps {
  doc: LegalDoc;
  locale: Locale;
  defaultLocale: Locale;
}

/** 404 dentro del layout del tenant. */
export interface NotFoundViewProps {
  homeHref: string;
}

/**
 * Atributos que el tracking, las pruebas E2E o la accesibilidad leen: una variante los conserva donde esten.
 * (Fuente unica; la prueba `variants.test.tsx` verifica que las tres variantes los emitan igual.)
 */
export const TRACKING_ATTRIBUTES = [
  'data-track="whatsapp_click"',
  'data-track="phone_click"',
  'data-slot="inquiry-form"',
  "data-listing-card",
  "data-post-card",
  'data-section="',
] as const;

/** La variante completa. */
export interface TemplateViews {
  id: SiteTemplate;
  /**
   * `className` del `<html>` con las variables `--font-*` de las fuentes PROPIAS de la variante (`next/font/local`,
   * autoalojadas: sin pedidos a terceros). Vacio si solo usa las fuentes del tema.
   */
  fontClassName: string;

  Brand: ComponentType<BrandViewProps>;
  Header: ComponentType<HeaderViewProps>;
  Footer: ComponentType<FooterViewProps>;
  QuickBar: ComponentType<QuickBarViewProps>;

  sections: SectionViews;

  ListingCard: ComponentType<ListingCardViewProps>;
  ListingsPage: ComponentType<ListingsPageViewProps>;
  ListingsLoading: ComponentType<ListingsLoadingViewProps>;
  ListingsResults: ComponentType<ListingsResultsViewProps>;
  PropertyDetail: ComponentType<PropertyDetailViewProps>;

  BlogIndex: ComponentType<BlogIndexViewProps>;
  BlogPost: ComponentType<BlogPostViewProps>;

  LegalPage: ComponentType<LegalPageViewProps>;
  GoneNotice: ComponentType<Record<string, never>>;
  NotFound: ComponentType<NotFoundViewProps>;
}
