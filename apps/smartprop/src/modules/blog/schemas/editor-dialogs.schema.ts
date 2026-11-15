import { ALT_TEXT_MAX, normalizeLinkHref } from "@smartprop/shared";
import { z } from "zod";
import { MESSAGES } from "../messages";

/** Dialogo de enlace: solo http, https y mailto (el mismo chequeo que hace la API con `normalizeLinkHref`). */
export const LinkFormSchema = z.object({
  href: z
    .string()
    .trim()
    .refine((value) => normalizeLinkHref(value) !== null, MESSAGES.link.invalid),
});
export type LinkFormValues = z.input<typeof LinkFormSchema>;

/** Dialogo de imagen: archivo y texto alternativo obligatorio (como exige el contrato). */
export const ImageFormSchema = z.object({
  file: z.custom<FileList>(
    (value) => typeof FileList !== "undefined" && value instanceof FileList && value.length > 0,
    MESSAGES.image.fileRequired,
  ),
  alt: z
    .string()
    .trim()
    .min(1, MESSAGES.image.altRequired)
    .max(ALT_TEXT_MAX, `El texto alternativo no puede superar los ${ALT_TEXT_MAX} caracteres`),
});
export type ImageFormValues = z.input<typeof ImageFormSchema>;
