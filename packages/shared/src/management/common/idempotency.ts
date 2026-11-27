import { z } from "zod";

/**
 * Cabecera `Idempotency-Key` de los endpoints que escriben dinero (cobros, pagos de liquidación, gastos,
 * traspasos y depósitos; arquitectura «Gestión», principio 4): 8 a 100 caracteres ASCII visibles, única por
 * tenant y por operación. Una ruta que la exige y no la recibe responde 422 `VALIDATION_ERROR`; la misma clave
 * con otro cuerpo, 409 `IDEMPOTENCY_CONFLICT`; con el mismo cuerpo devuelve el resultado original.
 *
 * El nombre de la cabecera (`IDEMPOTENCY_KEY_HEADER`) ya lo define `site/revalidate.ts` y es el mismo: no se
 * redefine acá. Node entrega los nombres de cabecera en minúscula: el schema de cabeceras usa `idempotency-key`.
 */
export const IDEMPOTENCY_KEY_MIN = 8;
export const IDEMPOTENCY_KEY_MAX = 100;

const VISIBLE_ASCII = /^[\x21-\x7E]+$/;

export const IdempotencyKeyHeaderSchema = z
  .string("La cabecera Idempotency-Key es obligatoria")
  .min(
    IDEMPOTENCY_KEY_MIN,
    `La clave de idempotencia debe tener al menos ${IDEMPOTENCY_KEY_MIN} caracteres`,
  )
  .max(
    IDEMPOTENCY_KEY_MAX,
    `La clave de idempotencia no puede superar los ${IDEMPOTENCY_KEY_MAX} caracteres`,
  )
  .regex(VISIBLE_ASCII, "La clave de idempotencia solo admite caracteres ASCII visibles");

/** Cabeceras de una ruta que exige `Idempotency-Key` (`req.headers` ya viene en minúscula). */
export const IdempotencyHeadersSchema = z.object({
  "idempotency-key": IdempotencyKeyHeaderSchema,
});
export type IdempotencyHeaders = z.infer<typeof IdempotencyHeadersSchema>;
