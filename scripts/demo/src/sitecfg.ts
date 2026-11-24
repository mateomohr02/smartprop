import {
  TenantSiteSaveSchema,
  type SiteTemplate,
  type TenantSite,
  type ThemeFont,
  type ThemeRadius,
} from "@smartprop/shared";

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
  /** D44: variante visual (`TenantSite.template`). Sin valor rige `classic`: los sitios anteriores no la llevan. */
  template?: SiteTemplate;
  /** D44: fondo, texto, tipografias y radio propios (por defecto los de la plantilla clasica: blanco, #1A1A1A, Plus Jakarta Sans). */
  background?: string;
  foreground?: string;
  fontHeading?: ThemeFont;
  fontBody?: ThemeFont;
  radius?: ThemeRadius;
  /** D44: titulos y textos de los servicios (por defecto los de SmartProp y Del Norte). */
  services?: readonly { title: string; description: string }[];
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
 * secciones, todos AA. El logo (isotipo PNG de SmartProp, D38, sobre la placa blanca del sitio; sin version oscura) lo sube la siembra.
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

/** Id publico (Cloudinary) del logo de SmartProp (isotipo PNG, D38): dentro de la carpeta del tenant (`smartprop/<id>/`). */
export const logoPublicId = (tenantId: string): string =>
  `smartprop/${tenantId.toLowerCase()}/brand/logo-isotipo`;

const es = (value: string): Record<string, string> => ({ es: value });

/** Id publico (Cloudinary) del logo SVG de las demos nuevas (D44), dentro de `smartprop/<tenantId>/`. */
export const brandLogoPublicId = (tenantId: string): string =>
  `smartprop/${tenantId.toLowerCase()}/brand/logo`;

export function demoSiteConfig(
  spec: DemoSiteSpec,
  logoTenantId?: string,
  logoId: (tenantId: string) => string = logoPublicId,
): TenantSite {
  return TenantSiteSaveSchema.parse({
    schemaVersion: 1,
    ...(spec.template === undefined ? {} : { template: spec.template }),
    brand: {
      name: spec.brand,
      ...(logoTenantId === undefined
        ? {}
        : {
            logo: {
              light: {
                cloudinaryId: logoId(logoTenantId),
                alt: es(`Logo de ${spec.brand}`),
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
        background: spec.background ?? "#FFFFFF",
        foreground: spec.foreground ?? "#1A1A1A",
        surface: spec.surface,
        tertiary: spec.tertiary,
        onTertiary: spec.onTertiary,
        contrast: spec.contrast,
        onContrast: spec.onContrast,
      },
      // D36: una sola familia moderna para titulares y texto (mejor LCP que dos familias).
      fontHeading: spec.fontHeading ?? "plus-jakarta-sans",
      fontBody: spec.fontBody ?? "plus-jakarta-sans",
      ...(spec.radius === undefined ? {} : { radius: spec.radius }),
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
                items: (
                  spec.services ?? [
                    {
                      title: "Compra y venta",
                      description: "Tasación, publicación y gestión completa.",
                    },
                    {
                      title: "Alquileres",
                      description: "Búsqueda de inquilinos y contratos.",
                    },
                  ]
                ).map((item) => ({ title: es(item.title), description: es(item.description) })),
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

/**
 * D44 · «Costa Norte Propiedades»: plantilla `editorial` (tipo revista: la foto manda, titulares en serif, tonos calidos).
 * Terracota profundo como primario (blanco encima), dorado arena de acento (negro encima), fondo crema, terciario verde
 * salvia (blanco encima) y contraste marron oscuro (blanco encima). Los pares los valida la prueba. El logo es un SVG
 * simple (circulo con olas) que sube la siembra.
 */
export const COSTA_SITE: DemoSiteSpec = {
  brand: "Costa Norte Propiedades",
  headline: "La vida sobre el río empieza acá",
  subtitle:
    "Casas, departamentos y quintas sobre la costa del Paraná y del Uruguay, en Entre Ríos y Santa Fe. Historias de lugares para quedarse.",
  primary: "#7B2D12",
  secondary: "#E0A458",
  surface: "#F1E6D6",
  tertiary: "#4F6F52",
  onTertiary: "#FFFFFF",
  contrast: "#2B1A12",
  onContrast: "#FFFFFF",
  background: "#FBF7F0",
  foreground: "#2A1B14",
  phone: "+5493446000800",
  whatsapp: "+5493446000888",
  address: "Av. Costanera 410, Gualeguaychú, Entre Ríos",
  hours: "Lunes a viernes de 9 a 19 · Sábados de 10 a 13",
  withServices: true,
  template: "editorial",
  fontHeading: "playfair-display",
  fontBody: "inter",
  radius: "sm",
  services: [
    {
      title: "Compra y venta",
      description: "Tasación, fotografía profesional y acompañamiento hasta la escritura.",
    },
    {
      title: "Alquileres y temporada",
      description: "Alquiler tradicional y turístico en toda la costa.",
    },
    {
      title: "Quintas y terrenos",
      description: "Propiedades con costa, parque y proyecto para construir.",
    },
  ],
};

/**
 * D44 · «Altos del Valle»: plantilla `essential` (minimalista y directa, alto contraste). Negro como primario (blanco
 * encima, 18:1), naranja de acento (negro encima), fondo blanco, texto casi negro, terciario verde profundo (blanco
 * encima) y contraste negro puro. El logo es un SVG simple (dos picos) que sube la siembra.
 */
export const ALTOS_SITE: DemoSiteSpec = {
  brand: "Altos del Valle",
  headline: "Propiedades en las sierras, sin vueltas",
  subtitle:
    "Casas, cabañas, departamentos y lotes en Punilla, Calamuchita y Traslasierra. Información clara y atención directa.",
  primary: "#111111",
  secondary: "#F26B2A",
  surface: "#F2F2F2",
  tertiary: "#0F6B5B",
  onTertiary: "#FFFFFF",
  contrast: "#000000",
  onContrast: "#FFFFFF",
  background: "#FFFFFF",
  foreground: "#111111",
  phone: "+5493541000900",
  whatsapp: "+5493541000999",
  address: "Av. San Martín 210, Cosquín, Córdoba",
  hours: "Lunes a viernes de 9 a 17",
  withServices: true,
  template: "essential",
  fontHeading: "manrope",
  fontBody: "manrope",
  radius: "none",
  services: [
    {
      title: "Venta",
      description: "Tasación y publicación de casas, cabañas y lotes.",
    },
    {
      title: "Alquiler",
      description: "Alquiler anual y temporario con contrato claro.",
    },
  ],
};
