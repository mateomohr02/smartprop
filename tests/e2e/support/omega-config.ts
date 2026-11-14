import { TenantSiteSchema, type TenantSite } from "@smartprop/shared";

/**
 * Tenant F, "Inmobiliaria Omega": el tenant de las pruebas que necesitan lo que la API real todavia no da (hasta M8
 * falla cerrado, sin features). Su sitio (`site-f`, puerto 4203) corre en MODO PRODUCCION (`VERCEL_ENV=production`,
 * origen canonico = su propia URL) y habla con la segunda API (`api-features`, 4101), que toma las features de un
 * archivo (`support/features.ts`). Tiene idioma secundario (pt), tracking de terceros (GA4, Pixel y GTM) y una
 * seccion que exige la feature `blog`. A y B no se tocan: siguen en la API real, sin features, no productivos.
 */
export const OMEGA = {
  key: "F" as const,
  slug: "omega",
  brand: "Inmobiliaria Omega",
  domain: "omega.example.com",
  headline: { es: "Tu hogar en el litoral, con Omega", pt: "O seu lar no litoral, com a Omega" },
  featuredTitle: { es: "Destacadas de Omega", pt: "Destaques da Omega" },
  aboutTitle: { es: "Quiénes somos", pt: "Quem somos" },
  /** Solo en español: el sitio en pt debe caer al texto del idioma principal (fallback). */
  aboutBody: "Somos Omega, una inmobiliaria del litoral entrerriano.",
  blogTitle: "Del blog de Omega",
  whatsapp: "+5493434333333",
  phone: "+5493434333300",
  primary: "#14532D",
  ga4: "G-OMEGA2026",
  pixel: "123456789012",
  gtm: "GTM-OMEGA1",
} as const;

const both = (es: string, pt: string): Record<string, string> => ({ es, pt });

export function omegaSiteConfig(): TenantSite {
  return TenantSiteSchema.parse({
    schemaVersion: 1,
    brand: { name: OMEGA.brand },
    theme: {
      colors: {
        primary: OMEGA.primary,
        onPrimary: "#FFFFFF",
        secondary: "#F4D58D",
        onSecondary: "#1A1A1A",
        background: "#FFFFFF",
        foreground: "#1A1A1A",
        surface: "#F2F6F3",
      },
      fontHeading: "poppins",
    },
    locales: { default: "es", enabled: ["es", "pt"] },
    contact: {
      phone: OMEGA.phone,
      whatsapp: OMEGA.whatsapp,
      address: "Calle Omega 123",
      hours: both("Lunes a viernes de 9 a 18", "Segunda a sexta, das 9 às 18"),
      social: {},
    },
    tracking: { ga4MeasurementId: OMEGA.ga4, metaPixelId: OMEGA.pixel, gtmContainerId: OMEGA.gtm },
    sections: [
      {
        type: "hero",
        enabled: true,
        props: { headline: OMEGA.headline, showSearch: true },
      },
      {
        type: "featured_listings",
        enabled: true,
        props: { title: OMEGA.featuredTitle, maxItems: 6 },
      },
      {
        type: "about",
        enabled: true,
        props: { title: OMEGA.aboutTitle, body: { es: OMEGA.aboutBody } },
      },
      // Exige la feature `blog` (SECTION_REGISTRY): sin ella la API no la entrega y el sitio no la dibuja.
      {
        type: "blog_latest",
        enabled: true,
        props: { title: { es: OMEGA.blogTitle }, maxItems: 3 },
      },
    ],
    legal: {
      terms: {
        version: 1,
        title: both("Términos y condiciones", "Termos e condições"),
        body: both("Términos de Omega: texto de prueba.", "Termos da Omega: texto de teste."),
      },
      privacy: {
        version: 1,
        title: both("Política de privacidad", "Política de privacidade"),
        body: both(
          "Privacidad de Omega: texto de prueba.",
          "Privacidade da Omega: texto de teste.",
        ),
      },
      cookies: {
        version: 1,
        title: both("Política de cookies", "Política de cookies"),
        body: both("Cookies de Omega: texto de prueba.", "Cookies da Omega: texto de teste."),
      },
    },
  });
}
