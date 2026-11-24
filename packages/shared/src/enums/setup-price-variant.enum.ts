import { z } from "zod";

/**
 * Variante del precio de configuración (D14, D43.2): `call` = precio «en llamada» (el link vence a las 48 h),
 * `list` = precio de lista (vence a los 7 días). El monto lo decide siempre el servidor.
 */
export const SETUP_PRICE_VARIANTS = ["list", "call"] as const;
export const SetupPriceVariantSchema = z.enum(
  SETUP_PRICE_VARIANTS,
  "La variante de precio no es válida",
);
export type SetupPriceVariant = z.infer<typeof SetupPriceVariantSchema>;
