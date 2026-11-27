import { z } from "zod";
import { BASIS_POINTS_TOTAL, ShareBpSchema } from "../money/split.js";

/**
 * Tope de propietarios de un inmueble o de un contrato. No lo fija el modelo de datos: sale del tope de 100
 * movimientos de un asiento (`MAX_LEDGER_ENTRIES`), porque un cobro reparte entre todos los propietarios y deja
 * dos o más movimientos por cada uno. 20 copropietarios está muy por encima de lo real.
 */
export const MAX_OWNERS_PER_PROPERTY = 20;

/** Un propietario con su porcentaje, en basis points (`PropertyOwner` y `LeaseContractOwner`). */
export const OwnerShareInputSchema = z.object({
  personId: z.uuid("La persona no es válida"),
  shareBp: ShareBpSchema,
});
export type OwnerShareInput = z.infer<typeof OwnerShareInputSchema>;

export type OwnerSharesIssue = "empty" | "too_many" | "duplicate_person" | "sum_mismatch";

const OWNER_SHARES_MESSAGES: Record<OwnerSharesIssue, string> = {
  empty: "Indicá al menos un propietario",
  too_many: `Un inmueble no puede tener más de ${MAX_OWNERS_PER_PROPERTY} propietarios`,
  duplicate_person: "Un propietario no puede repetirse",
  sum_mismatch: "Los porcentajes de los propietarios deben sumar exactamente 100 %",
};

/** Mensaje en español de un problema de porcentajes. */
export function ownerSharesMessage(issue: OwnerSharesIssue): string {
  return OWNER_SHARES_MESSAGES[issue];
}

/** Suma de los porcentajes (basis points). */
export function sumShareBp(shares: readonly { shareBp: number }[]): number {
  return shares.reduce((acc, s) => acc + s.shareBp, 0);
}

/**
 * Regla de los propietarios de un inmueble o de un contrato (INV-08, modelo-datos §8.3.2): al menos uno, sin
 * repetir persona y con porcentajes que suman **exactamente** 10000 bp. Devuelve el primer problema o `null`.
 * La base lo vuelve a verificar al confirmar (trigger diferido): servicio y base no discrepan.
 */
export function checkOwnerShares(
  shares: readonly { personId: string; shareBp: number }[],
): OwnerSharesIssue | null {
  if (shares.length === 0) return "empty";
  if (shares.length > MAX_OWNERS_PER_PROPERTY) return "too_many";
  if (new Set(shares.map((s) => s.personId)).size !== shares.length) return "duplicate_person";
  if (sumShareBp(shares) !== BASIS_POINTS_TOTAL) return "sum_mismatch";
  return null;
}

/**
 * Conjunto de propietarios que reemplaza al actual (`PUT /properties/:id/owners` y `PUT /contracts/:id/owners`).
 * El problema de la regla viaja como un issue con `params.code = 'OWNER_SHARES_INVALID'` (422), para que la API
 * lo responda con ese código y no como un `VALIDATION_ERROR` genérico.
 */
export const OwnerSharesSchema = z
  .array(OwnerShareInputSchema, "Los propietarios deben ser una lista")
  .superRefine((shares, ctx) => {
    const issue = checkOwnerShares(shares);
    if (issue) {
      ctx.addIssue({
        code: "custom",
        message: ownerSharesMessage(issue),
        params: { code: "OWNER_SHARES_INVALID", reason: issue },
      });
    }
  });

/** `PUT /properties/:propertyId/owners`. */
export const PropertyOwnersReplaceSchema = z.object({ owners: OwnerSharesSchema });
export type PropertyOwnersReplace = z.infer<typeof PropertyOwnersReplaceSchema>;

export const PropertyIdParamSchema = z.object({
  propertyId: z.uuid("El inmueble no es válido"),
});
