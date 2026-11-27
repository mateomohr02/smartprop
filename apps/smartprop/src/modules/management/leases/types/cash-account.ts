import {
  CashAccountKindSchema,
  CashCustodySchema,
  ManagementCurrencySchema,
} from "@smartprop/shared";
import { z } from "zod";

/**
 * Caja o banco, solo lo que el deposito necesita (`GET /management/cash-accounts`, modulo de caja de GM5: todavia no
 * existe en la API; mientras tanto la lectura falla y la pantalla lo avisa en lugar de dejar elegir a ciegas).
 */
export const CashAccountOptionSchema = z.looseObject({
  id: z.uuid(),
  name: z.string(),
  kind: CashAccountKindSchema.optional(),
  currency: ManagementCurrencySchema,
  custody: CashCustodySchema,
  isActive: z.boolean().default(true),
});
export type CashAccountOption = z.infer<typeof CashAccountOptionSchema>;
