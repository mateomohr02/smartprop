import { z } from "zod";

/** Caracteres de control (C0, DEL y C1). */
// eslint-disable-next-line no-control-regex
export const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/;

/** Caracteres de control salvo el salto de línea, el retorno y el tabulador (texto de varias líneas). */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_EXCEPT_WHITESPACE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;

/**
 * Convierte un texto vacío (o solo espacios) en `undefined`: un formulario manda `""` en los campos
 * opcionales que el usuario no completó, y eso no debe contar como un valor inválido.
 */
export function blankToUndefined(value: unknown): unknown {
  return typeof value === "string" && value.trim() === "" ? undefined : value;
}

/**
 * Texto libre de varias líneas (mensaje de una consulta, nota, llamada): sin espacios en los bordes,
 * 1 a `max` caracteres, sin caracteres de control (salvo saltos de línea y tabulaciones). Puede contener
 * datos personales escritos por el visitante o el agente: solo se devuelve en el panel.
 */
export function multilineText(label: string, max: number) {
  return z
    .string(`${label} debe ser un texto`)
    .trim()
    .min(1, `${label} es obligatorio`)
    .max(max, `${label} no puede superar los ${max.toLocaleString("es-AR")} caracteres`)
    .refine(
      (v) => !CONTROL_CHARS_EXCEPT_WHITESPACE.test(v),
      `${label} contiene caracteres no permitidos`,
    );
}
