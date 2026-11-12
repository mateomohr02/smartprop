import { z } from "zod";

/** Caracteres de control (C0, DEL y C1): no tienen lugar en el nombre de una ubicación. */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/;

/**
 * Caracteres de formato Unicode (ancho cero, controles bidireccionales), separadores de linea/parrafo y `<` `>`:
 * permitirian nombres que se ven iguales pero normalizan distinto (duplicados que evaden la unicidad) o que se
 * muestran al reves en la bandeja del superadmin.
 */
const FORMAT_CHARS = /[\p{Cf}\p{Zl}\p{Zp}<>]/u;

/** Nombre de un barrio propuesto o corregido: sin espacios en los bordes, 2 a 80 caracteres, sin caracteres de control. */
export const CatalogNameSchema = z
  .string("El nombre es obligatorio")
  .trim()
  .min(2, "El nombre debe tener al menos 2 caracteres")
  .max(80, "El nombre no puede superar los 80 caracteres")
  .refine(
    (v) => !CONTROL_CHARS.test(v) && !FORMAT_CHARS.test(v),
    "El nombre contiene caracteres no permitidos",
  );
export type CatalogName = z.infer<typeof CatalogNameSchema>;

/** Identificador de URL de un elemento del catálogo: minúsculas, números y guiones. */
export const CATALOG_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const CatalogSlugSchema = z
  .string("El identificador es obligatorio")
  .max(120, "El identificador no puede superar los 120 caracteres")
  .regex(CATALOG_SLUG_REGEX, "El identificador solo admite minúsculas, números y guiones");
export type CatalogSlug = z.infer<typeof CatalogSlugSchema>;
