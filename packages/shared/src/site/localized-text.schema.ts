import { z } from "zod";
import { LocaleSchema } from "./locale.js";

/** Caracteres de control salvo salto de línea y tabulación (los textos largos llevan párrafos). */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;
/** Controles bidireccionales: harían que un texto se vea al revés o distinto de lo que dice. */
const BIDI_CONTROLS = /[‪-‮⁦-⁩]/;

/**
 * Texto plano por idioma (D1.4: "campos por locale en `TenantSite`"). NUNCA es HTML ni Markdown: el sitio
 * lo escapa siempre al renderizar (T5). Los idiomas sin cargar no figuran; exigir el idioma principal lo
 * hace `TenantSiteSchema`, que es quien conoce cuál es.
 */
export const localizedTextSchema = (max: number) =>
  z
    .partialRecord(
      LocaleSchema,
      z
        .string("El texto debe ser texto")
        .trim()
        .min(1, "El texto no puede estar vacío")
        .max(max, `El texto no puede superar los ${max} caracteres`)
        .refine(
          (v) => !CONTROL_CHARS.test(v) && !BIDI_CONTROLS.test(v),
          "El texto contiene caracteres no permitidos",
        ),
    )
    .refine((v) => Object.keys(v).length > 0, "Cargá el texto en al menos un idioma");

export type LocalizedText = z.infer<ReturnType<typeof localizedTextSchema>>;
