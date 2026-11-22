import { TransferOwnershipSchema } from "@smartprop/shared";
import { z } from "zod";

/**
 * Formulario de transferencia de titularidad: el contrato (`TransferOwnershipSchema`) viene de `@smartprop/shared`;
 * aca solo se agrega la confirmacion explicita de que la persona entiende las consecuencias (dato de UI, no de la API).
 */
export const TransferOwnershipFormSchema = TransferOwnershipSchema.extend({
  confirm: z.boolean().refine((value) => value, "Confirmá que entendés lo que va a pasar"),
});
export type TransferOwnershipFormValues = {
  userId: string;
  password: string;
  confirm: boolean;
};
