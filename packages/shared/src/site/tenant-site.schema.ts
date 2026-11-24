import { z } from "zod";
import {
  DEFAULT_SITE_TEMPLATE,
  SiteTemplateSchema,
  type SiteTemplate,
} from "../enums/site-template.enum.js";
import type { FeatureSet } from "./features.js";
import { LOCALES, SiteLocalesSchema, effectiveLocales } from "./locale.js";
import { localizedTextSchema } from "./localized-text.schema.js";
import {
  SECTION_REGISTRY,
  SECTION_TYPES,
  SectionSchema,
  SiteImageSchema,
  isSectionAvailable,
} from "./sections.schema.js";
import { ThemeSaveSchema, ThemeSchema, type Theme } from "./theme.schema.js";

/**
 * `TenantSite.draftConfig` / `publishedConfig` (docs/modelo-datos.md §4.1, D1, D1.1, D1.4, L07).
 * La edita solo el superadmin (D1.7); la API la valida con este schema al guardar el borrador y de nuevo al
 * publicar. NO contiene secretos ni datos personales: los emails que reciben los leads y el remitente de los
 * emails NO viven acá (M5, ver el reporte de M4-01). El dominio y la matrícula viven en `Tenant`.
 *
 * Compatibilidad (D4, *expand/contract*): la config es un JSON guardado y versionado. `schemaVersion` permite
 * migrar versiones viejas; agregar campos opcionales o tipos de sección no la rompe. Los campos con
 * `.default()` hacen que una config anterior (sin el campo) siga siendo válida.
 */
export const TENANT_SITE_SCHEMA_VERSION = 1;

const PHONE_E164 = /^\+[1-9]\d{7,14}$/;
const phone = (label: string) =>
  z
    .string(`${label} debe ser texto`)
    .regex(PHONE_E164, `${label} debe estar en formato internacional (ej. +5493434123456)`);

/** URL `https` de una red social, restringida a los dominios de esa red (un enlace en el footer no es un redirect libre). */
const socialUrl = (label: string, host: RegExp) =>
  z
    .url({
      protocol: /^https$/,
      hostname: host,
      error: `${label}: ingresá una dirección https de la red`,
    })
    .max(200, `${label}: la dirección es demasiado larga`)
    // Sin `URL` (el paquete no asume DOM): el `@` antes de la primera `/`, `?` o `#` es usuario o contraseña.
    .refine(
      (v) => !/^https:\/\/[^/?#]*@/i.test(v),
      `${label}: la dirección no puede llevar usuario ni contraseña`,
    );

export const SiteContactSchema = z.object({
  /** Teléfono (botón "Llamar", S3). */
  phone: phone("El teléfono").optional(),
  /** WhatsApp (botón de S3 y fallback del formulario, D15 punto 8). */
  whatsapp: phone("El WhatsApp").optional(),
  address: z
    .string("La dirección debe ser texto")
    .trim()
    .min(3, "La dirección debe tener al menos 3 caracteres")
    .max(200, "La dirección no puede superar los 200 caracteres")
    .optional(),
  /** Horarios de atención, texto libre por idioma (ej. "Lunes a viernes de 9 a 18"). */
  hours: localizedTextSchema(200).optional(),
  social: z
    .object({
      instagram: socialUrl("Instagram", /^(www\.)?instagram\.com$/).optional(),
      facebook: socialUrl("Facebook", /^(www\.)?facebook\.com$/).optional(),
      tiktok: socialUrl("TikTok", /^(www\.)?tiktok\.com$/).optional(),
      youtube: socialUrl("YouTube", /^(www\.)?youtube\.com$/).optional(),
      linkedin: socialUrl("LinkedIn", /^(www\.)?linkedin\.com$/).optional(),
    })
    .default({}),
});
export type SiteContact = z.infer<typeof SiteContactSchema>;

/**
 * Tracking de terceros (D3, RT-07). Los identificadores son públicos (van en el HTML de la página). Si hay
 * al menos uno, el sitio muestra el banner de cookies y NO carga esos scripts hasta que el visitante acepta.
 */
export const SiteTrackingSchema = z.object({
  ga4MeasurementId: z
    .string("El ID de GA4 debe ser texto")
    .regex(/^G-[A-Z0-9]{4,14}$/, "El ID de GA4 debe tener el formato G-XXXXXXXXXX")
    .optional(),
  metaPixelId: z
    .string("El ID de Meta Pixel debe ser texto")
    .regex(/^\d{8,20}$/, "El ID de Meta Pixel debe tener entre 8 y 20 dígitos")
    .optional(),
  gtmContainerId: z
    .string("El ID de GTM debe ser texto")
    .regex(/^GTM-[A-Z0-9]{4,10}$/, "El ID de GTM debe tener el formato GTM-XXXXXXX")
    .optional(),
});
export type SiteTracking = z.infer<typeof SiteTrackingSchema>;

/** `true` si el tenant activa GA4, Meta Pixel o GTM: el banner de cookies solo aparece en ese caso (RT-07). */
export function requiresCookieConsent(tracking: SiteTracking | undefined): boolean {
  return Boolean(
    tracking && (tracking.ga4MeasurementId || tracking.metaPixelId || tracking.gtmContainerId),
  );
}

/**
 * Documento legal (términos, privacidad Ley 25.326, cookies; D1.5). Texto plano con párrafos separados por
 * una línea en blanco. `version` es la que se guarda como `Consent.textVersion` al aceptar el formulario (D6).
 */
export const LegalDocSchema = z.object({
  version: z
    .number("La versión debe ser un número")
    .int("La versión debe ser un número entero")
    .min(1, "La versión mínima es 1")
    .max(9999, "La versión es demasiado alta"),
  title: localizedTextSchema(120),
  body: localizedTextSchema(20_000),
});
export type LegalDoc = z.infer<typeof LegalDocSchema>;

export const SiteLegalSchema = z.object({
  terms: LegalDocSchema,
  privacy: LegalDocSchema,
  cookies: LegalDocSchema.optional(),
});
export type SiteLegal = z.infer<typeof SiteLegalSchema>;

export const SiteBrandSchema = z.object({
  /** Nombre comercial que se muestra (header, título, schema.org). */
  name: z
    .string("El nombre es obligatorio")
    .trim()
    .min(1, "El nombre no puede estar vacío")
    .max(120, "El nombre no puede superar los 120 caracteres"),
  /** Logo SVG claro y, opcional, oscuro (D1.5). Sin logo el sitio muestra el nombre. */
  logo: z.object({ light: SiteImageSchema, dark: SiteImageSchema.optional() }).optional(),
  favicon: SiteImageSchema.optional(),
});
export type SiteBrand = z.infer<typeof SiteBrandSchema>;

function isLocalizedShape(value: unknown): value is Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return (
    entries.length > 0 &&
    entries.every(([k, v]) => (LOCALES as readonly string[]).includes(k) && typeof v === "string")
  );
}

/** Recorre la config y llama a `visit` con cada texto por idioma (objeto cuyas claves son solo idiomas). */
function forEachLocalizedText(
  value: unknown,
  path: Array<string | number>,
  visit: (text: Record<string, string>, path: Array<string | number>) => void,
): void {
  if (isLocalizedShape(value)) {
    visit(value, path);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => forEachLocalizedText(item, [...path, i], visit));
  } else if (typeof value === "object" && value !== null) {
    for (const [k, v] of Object.entries(value)) forEachLocalizedText(v, [...path, k], visit);
  }
}

function buildTenantSiteSchema<T extends z.ZodType<Theme>>(themeSchema: T) {
  return z
    .object({
      schemaVersion: z.literal(
        TENANT_SITE_SCHEMA_VERSION,
        "La versión de la configuración no es válida",
      ),
      brand: SiteBrandSchema,
      /**
       * D44: variante visual. Expand (D4): opcional al leer y al guardar; si falta rige `classic`
       * (`resolveSiteTemplate`). Solo la fija el superadmin (D1.7); el tenant no edita esta config.
       */
      template: SiteTemplateSchema.optional(),
      theme: themeSchema,
      locales: SiteLocalesSchema,
      contact: SiteContactSchema,
      tracking: SiteTrackingSchema.default({}),
      /** Orden de la home = orden del array. Un tipo aparece una sola vez. */
      sections: z.array(SectionSchema).max(SECTION_TYPES.length, "Hay demasiadas secciones"),
      legal: SiteLegalSchema,
    })
    .superRefine((site, ctx) => {
      const seen = new Set<string>();
      site.sections.forEach((s, i) => {
        if (seen.has(s.type)) {
          ctx.addIssue({
            code: "custom",
            path: ["sections", i, "type"],
            message: `La sección «${SECTION_REGISTRY[s.type].label}» está repetida`,
          });
        }
        seen.add(s.type);
      });

      // Todo texto por idioma que se cargue debe incluir el idioma principal (es el respaldo de los demás).
      forEachLocalizedText(
        { brand: site.brand, contact: site.contact, sections: site.sections, legal: site.legal },
        [],
        (text, path) => {
          if (!(site.locales.default in text)) {
            ctx.addIssue({
              code: "custom",
              path,
              message: `Falta el texto en el idioma principal (${site.locales.default})`,
            });
          }
        },
      );
    });
}

/**
 * Configuración AL LEER (BD, DTO): tolera un tema anterior a D36 (sin terciario ni contraste) y lo completa.
 */
export const TenantSiteSchema = buildTenantSiteSchema(ThemeSchema);
export type TenantSite = z.infer<typeof TenantSiteSchema>;

/**
 * Configuración AL GUARDAR desde el panel o el onboarding (D36): igual que `TenantSiteSchema` pero el tema exige
 * los once colores. Misma salida (`TenantSite`).
 */
export const TenantSiteSaveSchema = buildTenantSiteSchema(ThemeSaveSchema);

/** Plantilla efectiva del sitio: la elegida o `classic` si falta (configs anteriores a D44). */
export function resolveSiteTemplate(site: { template?: SiteTemplate | undefined }): SiteTemplate {
  return site.template ?? DEFAULT_SITE_TEMPLATE;
}

/** Error de validación por campo, compatible con `FieldError` del sobre de la API. */
export interface SiteConfigIssue {
  field: string;
  code: "FEATURE_NOT_AVAILABLE";
  message: string;
}

/**
 * L07 "secciones permitidas por el plan": qué de lo que se quiere dejar ACTIVO no está habilitado por las
 * features del tenant. La API lo ejecuta al guardar el borrador y al publicar (422 con esta lista). Un
 * downgrade posterior NO pasa por acá: oculta sin borrar (`visibleSections`, `effectiveLocales`).
 */
export function checkTenantSiteFeatures(site: TenantSite, features: FeatureSet): SiteConfigIssue[] {
  const issues: SiteConfigIssue[] = [];
  site.sections.forEach((section, i) => {
    if (section.enabled && !isSectionAvailable(section.type, features)) {
      issues.push({
        field: `sections.${i}.enabled`,
        code: "FEATURE_NOT_AVAILABLE",
        message: `La sección «${SECTION_REGISTRY[section.type].label}» no está incluida en el plan del cliente`,
      });
    }
  });
  const usable = effectiveLocales(site.locales, features);
  if (site.locales.enabled.length > usable.enabled.length) {
    issues.push({
      field: "locales.enabled",
      code: "FEATURE_NOT_AVAILABLE",
      message: "El segundo idioma no está incluido en el plan del cliente",
    });
  }
  return issues;
}
