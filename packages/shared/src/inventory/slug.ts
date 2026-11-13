import { z } from "zod";
import { SLUG_MAX } from "./limits.js";

export const LISTING_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Slug de una traducción: minúsculas, números y guiones. La unicidad por tenant + idioma la resuelve la API. */
export const ListingSlugSchema = z
  .string("El slug es obligatorio")
  .min(1, "El slug no puede estar vacío")
  .max(SLUG_MAX, `El slug no puede superar los ${SLUG_MAX} caracteres`)
  .regex(LISTING_SLUG_REGEX, "El slug solo admite minúsculas, números y guiones");
export type ListingSlug = z.infer<typeof ListingSlugSchema>;

/**
 * Genera el slug a partir del título (docs/modelo-datos.md §4.2): sin acentos, minúsculas, guiones.
 * Devuelve `""` si el título no tiene letras ni números. No agrega sufijo de unicidad: eso lo hace la API.
 */
export function slugifyTitle(title: string): string {
  const base = title
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base.slice(0, SLUG_MAX).replace(/-+$/g, "");
}
