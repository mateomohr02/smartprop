import { z } from "zod";
import { ListingOperationSchema } from "../enums/listing-operation.enum.js";
import {
  DEFAULT_LISTING_LOCALE,
  ListingLocaleSchema,
  TranslationStatusSchema,
} from "../enums/listing-locale.enum.js";
import { PriceCurrencySchema } from "../enums/price-currency.enum.js";
import { multilineText } from "../common/text.schema.js";
import { DESCRIPTION_MAX, FINANCING_DETAIL_MAX, MAX_AMOUNT, TITLE_MAX } from "./limits.js";
import { slugifyTitle } from "./slug.js";

/**
 * Traducción de una publicación (`ListingTranslation`). No se acepta `slug`: la API lo genera del título
 * (único por tenant + idioma). El borrador admite descripción vacía; para publicar rige `validatePublishable`.
 * Sin traducción automática en el MVP-A (D1.4): todo el texto lo carga una persona.
 */
export const ListingTranslationInputSchema = z.object({
  locale: ListingLocaleSchema,
  title: z
    .string("El título es obligatorio")
    .trim()
    .min(1, "El título no puede estar vacío")
    .max(TITLE_MAX, `El título no puede superar los ${TITLE_MAX} caracteres`)
    .refine((t) => slugifyTitle(t) !== "", "El título debe incluir letras o números"),
  description: z
    .string("La descripción es obligatoria")
    .trim()
    .max(DESCRIPTION_MAX, `La descripción no puede superar los ${DESCRIPTION_MAX} caracteres`),
  status: TranslationStatusSchema.default("draft"),
});
export type ListingTranslationInput = z.infer<typeof ListingTranslationInputSchema>;

const translationsList = z
  .array(ListingTranslationInputSchema)
  .min(1, "Cargá al menos una traducción")
  .max(3, "Hay demasiadas traducciones")
  .refine(
    (list) => new Set(list.map((t) => t.locale)).size === list.length,
    "Hay idiomas repetidos",
  );

/** Precio entero > 0 en la unidad mínima. */
const amount = (label: string) =>
  z
    .number(`${label} debe ser un número`)
    .int(`${label} debe ser un número entero (sin decimales)`)
    .positive(`${label} debe ser mayor que 0`)
    .max(MAX_AMOUNT, `${label} es demasiado grande`);

/**
 * Datos comerciales de la publicación, compartidos por el alta y la edición.
 * `priceAmount` es `null` solo en un borrador (guardado automático): publicar lo exige, aunque
 * `priceVisible` sea `false` (lo usan las métricas y el dataset de mercado). `expensesAmountArs` es en ARS.
 */
const listingCommon = {
  priceAmount: amount("El precio").nullish(),
  priceCurrency: PriceCurrencySchema,
  priceVisible: z.boolean("Indicá si se muestra el precio").default(true),
  expensesAmountArs: z
    .number("Las expensas deben ser un número")
    .int("Las expensas deben ser un número entero (sin decimales)")
    .min(0, "Las expensas no pueden ser negativas")
    .max(MAX_AMOUNT, "Las expensas son demasiado grandes")
    .nullish(),
  isFeatured: z.boolean("Indicá si es destacada").default(false),
  agentId: z.uuid("El agente no es válido").nullish(),
};

/**
 * D32: detalle de la financiación. Texto plano, sin espacios en los bordes, hasta `FINANCING_DETAIL_MAX`, sin
 * caracteres de control (salvo saltos de línea y tabulaciones). Un texto vacío equivale a `null` (sin detalle).
 * Solo en español en el MVP-A. Solo tiene sentido con `financingAvailable = true`: si es `false`, la API lo guarda
 * como `null`.
 */
export const FinancingDetailSchema = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  multilineText("El detalle de la financiación", FINANCING_DETAIL_MAX).nullish(),
);

/**
 * `POST /listings`. La publicación nace `draft`. Exige la traducción en el idioma por defecto (`es`):
 * de ella sale el slug.
 */
export const CreateListingSchema = z.object({
  propertyId: z.uuid("El inmueble no es válido"),
  operation: ListingOperationSchema,
  ...listingCommon,
  /** D32 (expand): ausente = sin financiación. */
  financingAvailable: z.boolean("Indicá si hay financiación").default(false),
  financingDetail: FinancingDetailSchema,
  translations: translationsList.refine(
    (list) => list.some((t) => t.locale === DEFAULT_LISTING_LOCALE),
    "Falta la traducción en español",
  ),
});
export type CreateListingInput = z.infer<typeof CreateListingSchema>;

/**
 * `PUT /listings/:id`. El inmueble y la operación no se cambian (una publicación por operación, D12) y el
 * estado solo cambia con `POST /listings/:id/transition`. `translations` hace upsert por idioma: un idioma
 * que no viaja se conserva; el slug de una traducción ya publicada no cambia al editar el título.
 */
export const UpdateListingSchema = z.object({
  ...listingCommon,
  /**
   * D32 (expand): a diferencia del alta, ausente = SIN CAMBIOS (un panel anterior no manda el campo y no debe
   * apagar una financiación cargada). `financingDetail`: ausente = sin cambios, `null` o vacío = borrar.
   */
  financingAvailable: z.boolean("Indicá si hay financiación").optional(),
  financingDetail: FinancingDetailSchema,
  translations: translationsList.optional(),
});
export type UpdateListingInput = z.infer<typeof UpdateListingSchema>;
