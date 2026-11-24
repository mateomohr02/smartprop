import type { Locale, PublicSection, SectionType } from "@smartprop/shared/site";
import type { ComponentType } from "react";
import { AboutSection } from "./about/about-section";
import { BlogLatestSection } from "./blog-latest/blog-latest-section";
import { FeaturedListingsSection } from "./featured-listings/featured-listings-section";
import { HeroSection } from "./hero/hero-section";
import type { SectionViews } from "@/templates/types";
import type { SectionComponentProps } from "./section-props";
import { ServicesSection } from "./services/services-section";

/**
 * Registro de CONTENEDORES de seccion del sitio (cargan datos; la presentacion es de la plantilla): uno por tipo de `SECTION_REGISTRY` (packages/shared). El tipo
 * mapeado obliga a que cada tipo nuevo de shared tenga su componente: si falta, no compila.
 */
export const SECTION_COMPONENTS: { [K in SectionType]: ComponentType<SectionComponentProps<K>> } = {
  hero: HeroSection,
  featured_listings: FeaturedListingsSection,
  services: ServicesSection,
  about: AboutSection,
  blog_latest: BlogLatestSection,
};

function renderSection(
  section: PublicSection,
  locale: Locale,
  defaultLocale: Locale,
  index: number,
  views: SectionViews | undefined,
) {
  // TypeScript no correlaciona `section.type` con su componente a traves del indice: el cast es seguro
  // porque `SECTION_COMPONENTS` esta tipado por clave y `PublicSection` es una union discriminada por `type`.
  const Component = SECTION_COMPONENTS[section.type] as ComponentType<
    SectionComponentProps<typeof section.type>
  >;
  return (
    <Component
      key={`${section.type}-${String(index)}`}
      props={section.props}
      locale={locale}
      defaultLocale={defaultLocale}
      views={views}
    />
  );
}

/**
 * Dibuja las secciones VISIBLES (`PublicSiteDto.sections`: la API ya aplico "el plan habilita Y el tenant
 * activa", D1.1) en el orden en que vienen. `views` son las vistas de seccion de la plantilla del tenant (D44);
 * sin ellas rige `classic`.
 */
export function SectionRenderer({
  sections,
  locale,
  defaultLocale,
  views,
}: {
  sections: readonly PublicSection[];
  locale: Locale;
  defaultLocale: Locale;
  views?: SectionViews | undefined;
}) {
  return <>{sections.map((s, i) => renderSection(s, locale, defaultLocale, i, views))}</>;
}
