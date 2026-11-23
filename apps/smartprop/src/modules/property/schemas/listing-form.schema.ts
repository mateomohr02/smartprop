import {
  LISTING_LOCALES,
  ListingOperationSchema,
  UpdateListingSchema,
  type ListingDetailDto,
  type ListingDto,
  type ListingLocale,
  type ListingOperation,
  type PriceCurrency,
} from "@smartprop/shared";
import { z } from "zod";
import { minorToInput, parseMoneyInput } from "../lib/money";

const TranslationFormSchema = z.object({
  title: z.string(),
  description: z.string(),
  /** Solo para idiomas distintos del español: la traduccion aprobada se muestra en el sitio (D1.4). */
  approved: z.boolean(),
});
export type TranslationFormValues = z.infer<typeof TranslationFormSchema>;

/**
 * Valores del formulario del paso 2 (publicacion). El precio y las expensas se escriben como texto
 * ("145.000,50") y se convierten a enteros en la unidad minima SIN `float` (`parseMoneyInput`).
 */
export const ListingFormSchema = z.object({
  operation: ListingOperationSchema,
  priceCurrency: z.enum(["ARS", "USD", "EUR", "BRL"]),
  priceText: z.string(),
  priceVisible: z.boolean(),
  expensesText: z.string(),
  /** D32 */
  financingAvailable: z.boolean(),
  financingDetail: z.string(),
  isFeatured: z.boolean(),
  agentId: z.string(),
  translations: z.object({
    es: TranslationFormSchema,
    en: TranslationFormSchema,
    pt: TranslationFormSchema,
  }),
});
export type ListingFormValues = z.infer<typeof ListingFormSchema>;

/** Idiomas que viajan: el español siempre; los otros solo si tienen texto. */
function translationsPayload(values: ListingFormValues, ctx: z.RefinementCtx) {
  const out: { locale: ListingLocale; title: string; description: string; status: string }[] = [];
  for (const locale of LISTING_LOCALES) {
    const t = values.translations[locale];
    const empty = t.title.trim() === "" && t.description.trim() === "";
    if (locale === "es") {
      if (t.title.trim() === "") {
        ctx.addIssue({
          code: "custom",
          path: ["translations", "es", "title"],
          message: "El título en español es obligatorio",
        });
      }
    } else if (empty) {
      continue;
    } else if (t.title.trim() === "") {
      ctx.addIssue({
        code: "custom",
        path: ["translations", locale, "title"],
        message: "Escribí el título de esta traducción o vaciá también la descripción",
      });
    }
    out.push({
      locale,
      title: t.title,
      description: t.description,
      status: locale === "es" || t.approved ? "approved" : "draft",
    });
  }
  return out;
}

/** Formulario -> cuerpo de `POST/PUT /listings` (sin `propertyId`, que agrega la accion). */
export function toListingPayload(values: ListingFormValues, ctx: z.RefinementCtx): unknown {
  const price = parseMoneyInput(values.priceText);
  if (!price.ok) ctx.addIssue({ code: "custom", path: ["priceText"], message: price.message });
  const expenses = parseMoneyInput(values.expensesText);
  if (!expenses.ok) {
    ctx.addIssue({ code: "custom", path: ["expensesText"], message: expenses.message });
  }
  return {
    operation: values.operation,
    priceAmount: price.ok ? price.minor : null,
    priceCurrency: values.priceCurrency,
    priceVisible: values.priceVisible,
    expensesAmountArs: expenses.ok ? expenses.minor : null,
    financingAvailable: values.financingAvailable,
    financingDetail: values.financingAvailable ? values.financingDetail : null,
    isFeatured: values.isFeatured,
    agentId: values.agentId === "" ? null : values.agentId,
    translations: translationsPayload(values, ctx),
  };
}

const ListingPayloadSchema = UpdateListingSchema.extend({ operation: ListingOperationSchema });

function samePath(a: readonly PropertyKey[] | undefined, b: readonly PropertyKey[]): boolean {
  return a !== undefined && a.length === b.length && a.every((part, index) => part === b[index]);
}

/**
 * Esquema de React Hook Form: arma el cuerpo y lo valida con `UpdateListingSchema` de `packages/shared`
 * (los mismos limites que aplica la API). `operation` solo se usa al crear: el PUT la ignora. Los errores del
 * texto y del schema compartido salen juntos.
 */
export const ListingFormResolverSchema = ListingFormSchema.transform((values, ctx) => {
  const before = ctx.issues.length;
  const payload = toListingPayload(values, ctx);
  const parsed = ListingPayloadSchema.safeParse(payload);
  if (parsed.success) return ctx.issues.length === before ? parsed.data : z.NEVER;
  for (const issue of parsed.error.issues) {
    const known = ctx.issues.some((added) => samePath(added.path, issue.path));
    if (!known) ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
  }
  return z.NEVER;
});

const emptyTranslation = (): TranslationFormValues => ({
  title: "",
  description: "",
  approved: false,
});

export function emptyListingForm(operation: ListingOperation = "sale"): ListingFormValues {
  return {
    operation,
    priceCurrency: "USD",
    priceText: "",
    priceVisible: true,
    expensesText: "",
    financingAvailable: false,
    financingDetail: "",
    isFeatured: false,
    agentId: "",
    translations: { es: emptyTranslation(), en: emptyTranslation(), pt: emptyTranslation() },
  };
}

/** `ListingDto` -> valores del formulario. */
export function listingToForm(
  listing: ListingDto | ListingDetailDto | null,
  operation?: ListingOperation,
) {
  if (listing === null) return emptyListingForm(operation);
  const base = emptyListingForm(listing.operation);
  const translations = { ...base.translations };
  for (const t of listing.translations) {
    translations[t.locale] = {
      title: t.title,
      description: t.description,
      approved: t.status === "approved",
    };
  }
  return {
    operation: listing.operation,
    priceCurrency: listing.priceCurrency as PriceCurrency,
    priceText: minorToInput(listing.priceAmount),
    priceVisible: listing.priceVisible,
    expensesText: minorToInput(listing.expensesAmountArs),
    financingAvailable: listing.financingAvailable ?? false,
    financingDetail: listing.financingDetail ?? "",
    isFeatured: listing.isFeatured,
    agentId: listing.agent?.id ?? "",
    translations,
  } satisfies ListingFormValues;
}

/**
 * Convierte un campo de error de la API (`priceAmount`, `translations.0.title`) al nombre del campo del
 * formulario. `locales` es el orden de `translations` que se envio (el indice de la API es de ese arreglo).
 */
export function listingFieldToForm(field: string, locales: readonly ListingLocale[]): string {
  if (field === "priceAmount") return "priceText";
  if (field === "expensesAmountArs") return "expensesText";
  const match = /^translations\.(\d+)\.(title|description)$/.exec(field);
  if (match) {
    const locale = locales[Number(match[1])];
    if (locale) return `translations.${locale}.${match[2]}`;
  }
  return field;
}

/** Idiomas que `toListingPayload` envia, en orden (para `listingFieldToForm`). */
export function sentLocales(values: ListingFormValues): ListingLocale[] {
  return LISTING_LOCALES.filter((locale) => {
    const t = values.translations[locale];
    return locale === "es" || t.title.trim() !== "" || t.description.trim() !== "";
  });
}
