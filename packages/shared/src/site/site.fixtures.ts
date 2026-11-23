/**
 * Datos de prueba del sitio público. No se exporta por el índice ni se compila a `dist`
 * (`tsconfig.build.json` excluye `*.fixtures.ts`).
 */

export const TENANT_ID = "3f2b8c1e-5d4a-4b6e-9a7c-1d2e3f4a5b6c";
export const OTHER_TENANT_ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
export const LISTING_ID = "4a3c9d2f-6e5b-4c7f-8b8d-2e3f4a5b6c7d";
export const LISTING_ID_2 = "5b4d0e3a-7f6c-4d8a-9c9e-3f4a5b6c7d8e";
export const NOW = "2026-11-12T15:00:00.000Z";

const legalDoc = (version: number, title: string) => ({
  version,
  title: { es: title, pt: `${title} (pt)` },
  body: { es: "Primer párrafo.\n\nSegundo párrafo.", pt: "Primeiro parágrafo." },
});

/** Un `TenantSite` válido (entrada cruda, tal como se guarda en JSON). Cada llamada devuelve una copia nueva. */
export function validSiteInput() {
  return {
    schemaVersion: 1,
    brand: {
      name: "Inmobiliaria Mohr",
      logo: { light: { cloudinaryId: "tenants/mohr/logo-claro" } },
      favicon: { cloudinaryId: "tenants/mohr/favicon" },
    },
    theme: {
      colors: {
        primary: "#0B3D5C",
        onPrimary: "#FFFFFF",
        secondary: "#E8A33D",
        onSecondary: "#1A1A1A",
        background: "#FFFFFF",
        foreground: "#1A1A1A",
        surface: "#F3F5F7",
        tertiary: "#4F6B5E",
        onTertiary: "#FFFFFF",
        contrast: "#0A1F2D",
        onContrast: "#FFFFFF",
      },
      fontHeading: "montserrat",
    },
    locales: { default: "es", enabled: ["es", "pt"] },
    contact: {
      phone: "+543434123456",
      whatsapp: "+5493434123456",
      address: "San Martín 123, Crespo",
      hours: { es: "Lunes a viernes de 9 a 18", pt: "Segunda a sexta, das 9h às 18h" },
      social: { instagram: "https://www.instagram.com/inmobiliariamohr" },
    },
    tracking: {},
    sections: [
      {
        type: "hero",
        enabled: true,
        props: {
          headline: { es: "Tu próxima casa en Crespo", pt: "Sua próxima casa em Crespo" },
          backgroundImage: { cloudinaryId: "tenants/mohr/hero", alt: { es: "Calle de Crespo" } },
        },
      },
      {
        type: "featured_listings",
        enabled: true,
        props: { title: { es: "Destacadas" }, maxItems: 6 },
      },
      {
        type: "services",
        enabled: true,
        props: {
          title: { es: "Servicios" },
          items: [{ title: { es: "Tasaciones" }, description: { es: "Valuamos tu propiedad." } }],
        },
      },
      {
        type: "about",
        enabled: false,
        props: { title: { es: "Nosotros" }, body: { es: "Somos de Crespo." } },
      },
      {
        type: "blog_latest",
        enabled: true,
        props: { title: { es: "Del blog" }, maxItems: 3 },
      },
    ],
    legal: {
      terms: legalDoc(3, "Términos y condiciones"),
      privacy: legalDoc(3, "Política de privacidad"),
    },
  };
}

/** Traducciones de una publicación: español (principal), inglés aprobado, portugués en borrador. */
export const translations = [
  { locale: "es", status: "draft", title: "Casa 3 dormitorios con pileta", slug: "casa-3-dorm" },
  { locale: "en", status: "approved", title: "3-bedroom house with pool", slug: "house-3-bed" },
  { locale: "pt", status: "draft", title: "Casa com piscina", slug: "casa-com-piscina" },
] as const;

export function validDetailInput() {
  return {
    id: LISTING_ID,
    operation: "sale",
    locale: "es",
    slug: "casa-3-dorm",
    title: "Casa 3 dormitorios con pileta",
    description: "Hermosa casa en el centro.",
    price: { visible: true, amount: 14_500_000, currency: "USD" },
    expensesAmountArs: null,
    propertyType: { name: "Casa", slug: "casa" },
    location: {
      precision: "exact",
      locality: { name: "Crespo", slug: "crespo" },
      neighborhood: { name: "Centro", slug: "centro" },
      address: "San Martín 123",
      geo: { lat: -32.03, lng: -60.31 },
    },
    coveredM2: 180,
    totalM2: 300,
    rooms: 5,
    bedrooms: 3,
    bathrooms: 2,
    ageYears: 10,
    condition: "good",
    amenities: [{ name: "Pileta", slug: "pileta" }],
    roomDetails: [{ name: "Dormitorio", slug: "dormitorio", quantity: 3 }],
    media: [
      {
        type: "image",
        cloudinaryId: "smartprop/t/properties/p/foto-1",
        alt: "Frente",
        position: 0,
      },
    ],
    alternates: [{ locale: "es", slug: "casa-3-dorm" }],
    isFeatured: false,
    publishedAt: NOW,
    updatedAt: NOW,
  };
}
