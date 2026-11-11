import { z } from "zod";

/**
 * Segundo paso del login de superadmin (L12). El desafío pendiente viaja en una cookie httpOnly
 * de vida corta; el body solo lleva el código de 6 dígitos.
 */
export const TotpVerifySchema = z.object({
  code: z.string("El código es obligatorio").regex(/^\d{6}$/, "El código debe tener 6 dígitos"),
});
export type TotpVerifyInput = z.infer<typeof TotpVerifySchema>;
