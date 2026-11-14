import { TenantSiteSchema, type TenantSite } from "@smartprop/shared";
import { TENANT_A, TENANT_B } from "@smartprop/test-seed";

/**
 * Configuracion PUBLICADA del sitio de cada tenant de la corrida (`TenantSite`), sembrada con `seedTenantSite` (el
 * mismo codigo que `db:seed:site`). A y B tienen sitios DISTINTOS (marca, colores, titulares, secciones, contacto y
 * legales) para que el aislamiento sea visible: la plantilla es una sola y lo que cambia es dato.
 *
 * Los idiomas quedan en espanol: hasta M8 (`Subscription`/`TenantFeature`) la API falla cerrado y sirve solo el
 * idioma principal (ver `SiteFeatureSource`), asi que el segundo idioma de A no puede probarse de punta a punta.
 * Se prueba en la humo del sitio (`apps/site/smoke`) con una API falsa.
 */
export interface SiteExpectations {
  brand: string;
  headline: string;
  primary: string;
  whatsapp: string;
  phone: string;
  servicesTitle: string | null;
  termsBody: string;
}

export const SITE_EXPECTATIONS = {
  A: {
    brand: TENANT_A.name,
    headline: "Tu próxima casa en Crespo, con Alfa",
    primary: "#0B3D5C",
    whatsapp: "+5493434111111",
    phone: "+5493434111100",
    servicesTitle: "Servicios de Alfa",
    termsBody: "Términos de Alfa: texto de prueba.",
  },
  B: {
    brand: TENANT_B.name,
    headline: "Las mejores propiedades de la costa, por Beta",
    primary: "#7A1F2B",
    whatsapp: "+5511988222222",
    phone: "+5511322222200",
    servicesTitle: null,
    termsBody: "Términos de Beta: texto de prueba.",
  },
} as const satisfies Record<"A" | "B", SiteExpectations>;

const text = (value: string): Record<string, string> => ({ es: value });

function colors(primary: string, secondary: string, surface: string) {
  return {
    primary,
    onPrimary: "#FFFFFF",
    secondary,
    onSecondary: "#1A1A1A",
    background: "#FFFFFF",
    foreground: "#1A1A1A",
    surface,
  };
}

export function siteConfigFor(key: "A" | "B"): TenantSite {
  const expected = SITE_EXPECTATIONS[key];
  const tenant = key === "A" ? TENANT_A : TENANT_B;
  const palette =
    key === "A" ? colors("#0B3D5C", "#E8A33D", "#F3F5F7") : colors("#7A1F2B", "#F4D58D", "#F5F1EA");
  return TenantSiteSchema.parse({
    schemaVersion: 1,
    brand: { name: expected.brand },
    theme: { colors: palette, fontHeading: key === "A" ? "montserrat" : "lora" },
    locales: { default: "es", enabled: key === "A" ? ["es", "pt"] : ["es"] },
    contact: {
      phone: expected.phone,
      whatsapp: expected.whatsapp,
      address: `Calle ${tenant.slug} 123`,
      hours: text("Lunes a viernes de 9 a 18"),
      social: {},
    },
    tracking: {},
    sections: [
      {
        type: "hero",
        enabled: true,
        props: { headline: text(expected.headline), showSearch: true },
      },
      {
        type: "featured_listings",
        enabled: true,
        props: { title: text(`Destacadas de ${expected.brand}`), maxItems: key === "A" ? 6 : 3 },
      },
      ...(expected.servicesTitle
        ? [
            {
              type: "services",
              enabled: true,
              props: {
                title: text(expected.servicesTitle),
                items: [
                  { title: text("Tasaciones"), description: text("Valuamos tu propiedad") },
                  { title: text("Alquileres"), description: text("Administramos tu alquiler") },
                ],
              },
            },
            {
              type: "about",
              enabled: true,
              props: {
                title: text("Quiénes somos"),
                body: text("Somos Alfa, una inmobiliaria de Crespo.\n\nTrabajamos desde 2010."),
              },
            },
          ]
        : []),
    ],
    legal: {
      terms: { version: 1, title: text("Términos y condiciones"), body: text(expected.termsBody) },
      privacy: {
        version: 1,
        title: text("Política de privacidad"),
        body: text(`Privacidad de ${expected.brand}: texto de prueba.`),
      },
    },
  });
}
