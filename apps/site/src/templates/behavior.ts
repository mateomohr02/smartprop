/**
 * COMPORTAMIENTO que toda variante de plantilla COMPONE y no reimplementa (D44). Reexporta, en un solo lugar, los
 * componentes y utilidades que llevan el tracking de metricas, los filtros en la URL, el formulario de consulta
 * (honeypot, Turnstile, consentimiento, envio a `/api/leads`), el mapa, la galeria, el menu movil y el contenido de
 * las notas. Una variante cambia como se ven y se acomodan; los atributos `data-*`, los `name` de los campos y las
 * URLs que estos componentes emiten no se tocan.
 *
 * Si una variante necesita una apariencia que estos componentes no permiten, se pide una prop o una ranura nueva
 * en el componente de comportamiento (cambio comun a las tres variantes, con su prueba), nunca una copia.
 */

// Filtros, orden y paginacion (URL = fuente de verdad).
export { FiltersDisclosure } from "@/modules/search/components/filters-disclosure";
export { SearchForm } from "@/modules/search/components/search-form";
export { SortSelect } from "@/modules/search/components/sort-select";
export { Pagination } from "@/modules/search/components/pagination";
export { listingsHref, VIEW_PARAM, buildLocationOptions } from "@/modules/search/lib/filter-ui";
export { PendingLink } from "@/modules/ui/components/pending-link";

// Propiedad: galeria, contacto (data-track de WhatsApp y telefono, formulario) y mapa.
export { PropertyGallery, type GalleryImage } from "@/modules/property/components/property-gallery";
export { ContactPanel, type InquiryConfig } from "@/modules/property/components/contact-panel";
export { ContactBar } from "@/modules/property/components/contact-bar";
export { PropertyFacts } from "@/modules/property/components/property-facts";
export { LazyMap } from "@/modules/map/components/lazy-map";
export { locationLabel, contactChannels, whatsappHref, telHref } from "@/modules/property/lib/view";

// Blog: contenido con lista blanca y compartir (data-track="post_share").
export { TiptapContent } from "@/modules/blog/components/tiptap-content";
export { ShareButtons } from "@/modules/blog/components/share-buttons";
export { formatPostDate } from "@/modules/blog/lib/format-date";

// Cascaron: menu movil (Dialog de Radix) y util de textos por idioma de las secciones.
export { MobileMenu } from "@/modules/site-shell/components/mobile-menu";
export { sectionText } from "@/sections/section-props";

// Formato y fotos.
export { formatPublicPrice, formatExpenses } from "@/lib/format/price";
export { ListingImage } from "@/modules/property/components/listing-image";
export { PriceLabel } from "@/modules/property/components/price-label";
