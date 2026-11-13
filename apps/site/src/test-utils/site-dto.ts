import { PublicSiteDtoSchema, type PublicSiteDto } from "@smartprop/shared/site";

/** DTO publico valido para pruebas (ficticio). Se valida con el schema de `shared`: si el contrato cambia, falla aca. */
export function makePublicSite(overrides: Record<string, unknown> = {}): PublicSiteDto {
  const text = (value: string) => ({ es: value, pt: `${value} (pt)` });
  return PublicSiteDtoSchema.parse({
    version: 3,
    canonicalHost: "inmobiliaria-ejemplo.com.ar",
    brand: { name: "Inmobiliaria Ejemplo" },
    broker: { legalName: "Ejemplo S.R.L.", licenseNumber: "CUCICBA 1234" },
    locales: { default: "es", enabled: ["es", "pt"] },
    theme: {
      colors: {
        primary: "#1D4ED8",
        onPrimary: "#FFFFFF",
        secondary: "#FDE68A",
        onSecondary: "#111827",
        background: "#FFFFFF",
        foreground: "#111827",
        surface: "#F3F4F6",
      },
      fontHeading: "playfair-display",
      fontBody: "inter",
      radius: "md",
    },
    contact: { phone: "+5493434123456", social: {} },
    tracking: {},
    capabilities: { blog: false },
    sections: [
      { type: "hero", props: { headline: text("Tu proxima casa"), showSearch: true } },
      {
        type: "services",
        props: {
          title: text("Servicios"),
          items: [{ title: text("Venta"), description: text("Acompanamos la venta") }],
        },
      },
    ],
    legal: {
      terms: { version: 1, title: text("Terminos"), body: text("Texto de los terminos") },
      privacy: { version: 1, title: text("Privacidad"), body: text("Texto de privacidad") },
    },
    ...overrides,
  });
}
