import { z } from "zod";
import type { FeatureKey } from "../enums/feature-key.enum.js";
import { hasFeature, type FeatureSet } from "./features.js";
import { CLOUDINARY_ID_REGEX, AltByLocaleSchema } from "../inventory/media.schema.js";
import { localizedTextSchema } from "./localized-text.schema.js";

/**
 * Secciones configurables de la home (D1.1, S1). Una sección = un tipo, su orden (posición en el array),
 * si el tenant la muestra (`enabled`) y sus `props` validadas POR TIPO. Visible = el plan la habilita
 * (`requiredFeature`) Y el tenant la tiene activa. Cada tipo es un componente del sitio
 * (`apps/site/src/sections/<type>/`) y su `type` es la clave `section` del evento `section_view` (D3).
 *
 * Todo texto es plano (se escapa al renderizar, T5); las imágenes se referencian por `cloudinaryId`.
 */

/** Imagen de marca o de sección. `alt` opcional: vacío = imagen decorativa. */
export const SiteImageSchema = z.object({
  cloudinaryId: z
    .string("El identificador de la imagen es obligatorio")
    .max(255, "El identificador de la imagen es demasiado largo")
    .regex(CLOUDINARY_ID_REGEX, "El identificador de la imagen no es válido"),
  alt: AltByLocaleSchema.optional(),
});
export type SiteImage = z.infer<typeof SiteImageSchema>;

export const SECTION_TEXT_LIMITS = {
  title: 80,
  headline: 120,
  subheadline: 240,
  serviceDescription: 400,
  aboutBody: 3000,
} as const;
export const SERVICES_MAX_ITEMS = 8;

export const HeroPropsSchema = z.object({
  headline: localizedTextSchema(SECTION_TEXT_LIMITS.headline),
  subheadline: localizedTextSchema(SECTION_TEXT_LIMITS.subheadline).optional(),
  /** Fondo (≥ 1920 px, D1.5). Sin imagen se usa el color primario del tema. */
  backgroundImage: SiteImageSchema.optional(),
  /** Muestra el buscador de propiedades sobre el hero (prototipo S1). */
  showSearch: z.boolean("Indicá si el hero muestra el buscador").default(true),
});
export type HeroProps = z.infer<typeof HeroPropsSchema>;

/** "Destacadas": publicaciones con `isFeatured`. La cantidad la acota el contrato, no la base. */
export const FeaturedListingsPropsSchema = z.object({
  title: localizedTextSchema(SECTION_TEXT_LIMITS.title),
  maxItems: z
    .number("La cantidad debe ser un número")
    .int("La cantidad debe ser un número entero")
    .min(3, "Mostrá al menos 3 propiedades")
    .max(12, "No se pueden mostrar más de 12 propiedades")
    .default(6),
});
export type FeaturedListingsProps = z.infer<typeof FeaturedListingsPropsSchema>;

export const ServicesPropsSchema = z.object({
  title: localizedTextSchema(SECTION_TEXT_LIMITS.title),
  items: z
    .array(
      z.object({
        title: localizedTextSchema(SECTION_TEXT_LIMITS.title),
        description: localizedTextSchema(SECTION_TEXT_LIMITS.serviceDescription),
      }),
    )
    .min(1, "Cargá al menos un servicio")
    .max(SERVICES_MAX_ITEMS, `No se pueden cargar más de ${SERVICES_MAX_ITEMS} servicios`),
});
export type ServicesProps = z.infer<typeof ServicesPropsSchema>;

/** "Quiénes somos". Texto único por inmobiliaria (D1.2: nunca el texto por defecto de la plantilla). */
export const AboutPropsSchema = z.object({
  title: localizedTextSchema(SECTION_TEXT_LIMITS.title),
  body: localizedTextSchema(SECTION_TEXT_LIMITS.aboutBody),
  image: SiteImageSchema.optional(),
});
export type AboutProps = z.infer<typeof AboutPropsSchema>;

/** "Del blog": últimas notas publicadas. Requiere la feature `blog`. */
export const BlogLatestPropsSchema = z.object({
  title: localizedTextSchema(SECTION_TEXT_LIMITS.title),
  maxItems: z
    .number("La cantidad debe ser un número")
    .int("La cantidad debe ser un número entero")
    .min(2, "Mostrá al menos 2 notas")
    .max(6, "No se pueden mostrar más de 6 notas")
    .default(3),
});
export type BlogLatestProps = z.infer<typeof BlogLatestPropsSchema>;

/** Tipos de sección del MVP-A, en el orden de la plantilla por defecto del onboarding. Agregar uno = *expand*. */
export const SECTION_TYPES = [
  "hero",
  "featured_listings",
  "services",
  "about",
  "blog_latest",
] as const;
export const SectionTypeSchema = z.enum(SECTION_TYPES, "El tipo de sección no es válido");
export type SectionType = z.infer<typeof SectionTypeSchema>;

export interface SectionDefinition {
  /** Nombre en el editor del backoffice (B2). */
  label: string;
  propsSchema: z.ZodType;
  /** Feature que habilita la sección; `null` = incluida en todos los planes. */
  requiredFeature: FeatureKey | null;
}

/**
 * Registro de secciones: la única tabla que dice qué tipos existen, con qué props y qué feature los
 * habilita. El plan se resuelve vía features (`Plan.features` / `TenantFeature`, M8): el registro no
 * conoce nombres de plan.
 */
export const SECTION_REGISTRY = {
  hero: { label: "Hero", propsSchema: HeroPropsSchema, requiredFeature: null },
  featured_listings: {
    label: "Destacadas",
    propsSchema: FeaturedListingsPropsSchema,
    requiredFeature: null,
  },
  services: { label: "Servicios", propsSchema: ServicesPropsSchema, requiredFeature: null },
  about: { label: "Quiénes somos", propsSchema: AboutPropsSchema, requiredFeature: null },
  blog_latest: { label: "Del blog", propsSchema: BlogLatestPropsSchema, requiredFeature: "blog" },
} as const satisfies Record<SectionType, SectionDefinition>;

const section = <T extends SectionType, P extends z.ZodType>(type: T, props: P) =>
  z.object({
    type: z.literal(type),
    enabled: z.boolean("Indicá si la sección está activa"),
    props,
  });

/** Una sección del `TenantSite`: unión discriminada por `type`, con sus props validadas por tipo. */
export const SectionSchema = z.discriminatedUnion("type", [
  section("hero", HeroPropsSchema),
  section("featured_listings", FeaturedListingsPropsSchema),
  section("services", ServicesPropsSchema),
  section("about", AboutPropsSchema),
  section("blog_latest", BlogLatestPropsSchema),
]);
export type Section = z.infer<typeof SectionSchema>;

const publicSection = <T extends SectionType, P extends z.ZodType>(type: T, props: P) =>
  z.object({ type: z.literal(type), props });

/** Sección tal como la recibe el sitio: solo las visibles, sin `enabled`. */
export const PublicSectionSchema = z.discriminatedUnion("type", [
  publicSection("hero", HeroPropsSchema),
  publicSection("featured_listings", FeaturedListingsPropsSchema),
  publicSection("services", ServicesPropsSchema),
  publicSection("about", AboutPropsSchema),
  publicSection("blog_latest", BlogLatestPropsSchema),
]);
export type PublicSection = z.infer<typeof PublicSectionSchema>;

/** `true` si la sección está disponible con esas features (el plan la habilita). */
export function isSectionAvailable(type: SectionType, features: FeatureSet): boolean {
  const required = SECTION_REGISTRY[type].requiredFeature;
  if (required === null) return true;
  return hasFeature(features, required);
}

/**
 * Secciones que el sitio muestra, en orden: `enabled` Y habilitadas por el plan (D1.1: "visible = plan
 * habilita AND tenant enabled"). Un downgrade oculta, no borra: la sección sigue guardada.
 */
export function visibleSections(
  sections: readonly Section[],
  features: FeatureSet,
): PublicSection[] {
  return sections
    .filter((s) => s.enabled && isSectionAvailable(s.type, features))
    .map(({ type, props }) => ({ type, props }) as PublicSection);
}
