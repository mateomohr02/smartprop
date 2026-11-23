import { TenantSiteSaveSchema, type TenantSite } from "@smartprop/shared";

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
  /** D36: terciario y contraste con su texto encima (blanco o negro, el que da AA). */
  tertiary: string;
  onTertiary: string;
  contrast: string;
  onContrast: string;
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
  tertiary: "#2A7F8E",
  onTertiary: "#FFFFFF",
  contrast: "#082433",
  onContrast: "#FFFFFF",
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
  tertiary: "#C8553D",
  onTertiary: "#000000",
  contrast: "#3D0F16",
  onContrast: "#FFFFFF",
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
  tertiary: "#6B8E23",
  onTertiary: "#000000",
  contrast: "#173314",
  onContrast: "#FFFFFF",
  phone: "+5493510000300",
  whatsapp: "+5493510000333",
  address: "Bulevar Oroño 100, Rosario, Santa Fe",
  hours: "Lunes a viernes de 9 a 17",
  withServices: false,
};

/**
 * D37: inmobiliaria de prueba «SmartProp» (la propia marca). Azul base #0046CE (blanco encima: 7,6:1) y un ambar de
 * acento coherente con el azul (negro encima: 11,8:1); texto casi negro azulado sobre blanco y sobre el fondo de
 * secciones, todos AA. El logo (SVG azul sobre la placa blanca del sitio, y su version blanca) lo sube la siembra.
 * Terciario cian (negro encima) y contraste azul noche (blanco encima), D36; los pares los valida la prueba.
 */
export const SMARTPROP_SITE: DemoSiteSpec = {
  brand: "SmartProp",
  headline: "Encontrá tu lugar, con la tecnología de SmartProp",
  subtitle:
    "Departamentos, casas, PH, locales y terrenos en Córdoba, Santa Fe y Entre Ríos. Acompañamiento de punta a punta.",
  primary: "#0046CE",
  secondary: "#FFB400",
  surface: "#EEF3FD",
  tertiary: "#00A6D6",
  onTertiary: "#000000",
  contrast: "#001F5C",
  onContrast: "#FFFFFF",
  phone: "+5493514000700",
  whatsapp: "+5493514000777",
  address: "Av. Colón 350, Córdoba, Córdoba",
  hours: "Lunes a viernes de 9 a 18 · Sábados de 10 a 13",
  withServices: true,
};

/** Id publico (Cloudinary) de cada variante del logo de SmartProp: dentro de la carpeta del tenant (`smartprop/<id>/`). */
export const logoPublicId = (tenantId: string, variant: "azul" | "blanco"): string =>
  `smartprop/${tenantId.toLowerCase()}/brand/logo-${variant}`;

const es = (value: string): Record<string, string> => ({ es: value });

export function demoSiteConfig(spec: DemoSiteSpec, logoTenantId?: string): TenantSite {
  return TenantSiteSaveSchema.parse({
    schemaVersion: 1,
    brand: {
      name: spec.brand,
      ...(logoTenantId === undefined
        ? {}
        : {
            logo: {
              light: {
                cloudinaryId: logoPublicId(logoTenantId, "azul"),
                alt: es(`Logo de ${spec.brand}`),
              },
              dark: {
                cloudinaryId: logoPublicId(logoTenantId, "blanco"),
                alt: es(`Logo de ${spec.brand} (versión clara)`),
              },
            },
          }),
    },
    theme: {
      colors: {
        primary: spec.primary,
        onPrimary: "#FFFFFF",
        secondary: spec.secondary,
        onSecondary: "#000000",
        background: "#FFFFFF",
        foreground: "#1A1A1A",
        surface: spec.surface,
        tertiary: spec.tertiary,
        onTertiary: spec.onTertiary,
        contrast: spec.contrast,
        onContrast: spec.onContrast,
      },
      // D36: una sola familia moderna para titulares y texto (mejor LCP que dos familias).
      fontHeading: "plus-jakarta-sans",
      fontBody: "plus-jakarta-sans",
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
