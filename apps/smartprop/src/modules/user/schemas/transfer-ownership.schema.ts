import { PASSWORD_MAX_LENGTH, UserDtoSchema } from "@smartprop/shared";
import { z } from "zod";

/**
 * `POST /tenant/transfer-ownership`: el contrato vive hoy en la API (`user.schemas.ts`), no en `packages/shared`.
 * Este schema es su espejo en el panel (pide la contraseña del titular); la API vuelve a validar. Si shared lo
 * publica, se reemplaza por el importado.
 */
export const TransferOwnershipBodySchema = z.object({
  userId: z.uuid("Elegí a quién le pasás la titularidad"),
  password: z
    .string("La contraseña es obligatoria")
    .min(1, "La contraseña es obligatoria")
    .max(PASSWORD_MAX_LENGTH, "La contraseña no es válida"),
});
export type TransferOwnershipBody = z.infer<typeof TransferOwnershipBodySchema>;

/** Formulario: el cuerpo mas la confirmacion explicita de que entiende las consecuencias. */
export const TransferOwnershipFormSchema = TransferOwnershipBodySchema.extend({
  confirm: z.boolean().refine((value) => value, "Confirmá que entendés lo que va a pasar"),
});
export type TransferOwnershipFormValues = {
  userId: string;
  password: string;
  confirm: boolean;
};

/** Respuesta: los dos usuarios con su rol nuevo. */
export const TransferOwnershipResultSchema = z.object({
  owner: UserDtoSchema,
  previousOwner: UserDtoSchema,
});
export type TransferOwnershipResult = z.infer<typeof TransferOwnershipResultSchema>;
