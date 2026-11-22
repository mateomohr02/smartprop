import { TenantSiteSchema, type TenantSite } from "@smartprop/shared";

/**
 * Configuracion del sitio de cada inmobiliaria de la demo (`TenantSite`): MISMA plantilla, distinto dato (tema,
 * titulares, secciones, contacto y legales). Datos ficticios: telefonos y direcciones inventados.
 */
export interface DemoSiteSpec {
  brand: string;
  headline: string;
  subtitle: string;
  primary: string;
  secondary: string;
  surface: string;
  phone: string;
  whatsapp: string;
  address: string;
  hours: string;
  withServices: boolean;
}

export const NORTE_SITE: DemoSiteSpec = {
  brand: "Inmobiliaria Del Norte",
  headline: "Tu próxima casa en Entre Ríos, con Del Norte",
  subtitle: "Casas, departamentos y terrenos en Crespo y Paraná. Te acompañamos en cada paso.",
  primary: "#0B3D5C",
  secondary: "#E8A33D",
  surface: "#F3F5F7",
  phone: "+5493434000100",
  whatsapp: "+5493434000111",
  address: "San Martín 120, Crespo, Entre Ríos",
  hours: "Lunes a viernes de 9 a 18 · Sábados de 9 a 13",
  withServices: true,
};

export const SUR_SITE: DemoSiteSpec = {
  brand: "Costa Sur Propiedades",
  headline: "Vivir cerca del río empieza acá",
  subtitle: "Propiedades seleccionadas en Santa Fe y Córdoba, con atención personalizada.",
  primary: "#7A1F2B",
  secondary: "#2F8F83",
  surface: "#F7F1F1",
  phone: "+5493410000200",
  whatsapp: "+5493410000222",
  address: "Bulevar Oroño 850, Rosario, Santa Fe",
  hours: "Lunes a viernes de 10 a 19",
  withServices: false,
};

/** D30: inmobiliaria real de prueba (sus usuarios invitados reciben emails reales). Datos ficticios como los demas. */
export const REAL_SITE: DemoSiteSpec = {
  brand: "Inmobiliaria Prueba Real",
  headline: "Probamos los emails y las fotos de verdad",
  subtitle:
    "Una inmobiliaria de ejemplo para ver el envio real de invitaciones y las fotos en Cloudinary.",
  primary: "#2D5A27",
  secondary: "#C9A227",
  surface: "#F4F7F2",
  phone: "+5493510000300",
  whatsapp: "+5493510000333",
  address: "Bulevar Oroño 100, Rosario, Santa Fe",
  hours: "Lunes a viernes de 9 a 17",
  withServices: false,
};

const es = (value: string): Record<string, string> => ({ es: value });

export function demoSiteConfig(spec: DemoSiteSpec): TenantSite {
  return TenantSiteSchema.parse({
    schemaVersion: 1,
    brand: { name: spec.brand },
    theme: {
      colors: {
        primary: spec.primary,
        onPrimary: "#FFFFFF",
        secondary: spec.secondary,
        onSecondary: "#000000",
        background: "#FFFFFF",
        foreground: "#1A1A1A",
        surface: spec.surface,
      },
      fontHeading: "montserrat",
    },
    locales: { default: "es", enabled: ["es"] },
    contact: {
      phone: spec.phone,
      whatsapp: spec.whatsapp,
      address: spec.address,
      hours: es(spec.hours),
      social: {},
    },
    tracking: {},
    sections: [
      {
        type: "hero",
        enabled: true,
        props: { headline: es(spec.headline), subheadline: es(spec.subtitle) },
      },
      { type: "featured_listings", enabled: true, props: { title: es("Destacadas"), maxItems: 6 } },
      ...(spec.withServices
        ? [
            {
              type: "services",
              enabled: true,
              props: {
                title: es(`Servicios de ${spec.brand}`),
                items: [
                  {
                    title: es("Compra y venta"),
                    description: es("Tasación, publicación y gestión completa."),
                  },
                  {
                    title: es("Alquileres"),
                    description: es("Búsqueda de inquilinos y contratos."),
                  },
                ],
              },
            },
          ]
        : []),
    ],
    legal: {
      terms: {
        version: 1,
        title: es("Términos y condiciones"),
        body: es(`Términos de ${spec.brand}: texto de demostración.`),
      },
      privacy: {
        version: 1,
        title: es("Política de privacidad"),
        body: es(`Política de privacidad de ${spec.brand}: texto de demostración (Ley 25.326).`),
      },
    },
  });
}
