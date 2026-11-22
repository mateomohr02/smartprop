import { z } from "zod";
import { PASSWORD_MAX_LENGTH } from "../common/password.schema.js";
import { UserDtoSchema } from "./user.dto.js";

/**
 * `POST /tenant/transfer-ownership` (solo el titular). Pide la contraseña del titular: transferir la titularidad es la
 * acción más delicada del panel y no debe bastar con un access token robado. El destino debe ser un usuario activo del
 * mismo tenant con rol `admin` o `agent`; si no, la API responde 404 (otro tenant o inexistente) o 409.
 */
export const TransferOwnershipSchema = z.object({
  userId: z.uuid("Elegí a quién le pasás la titularidad"),
  password: z
    .string("La contraseña es obligatoria")
    .min(1, "La contraseña es obligatoria")
    .max(PASSWORD_MAX_LENGTH, "La contraseña no es válida"),
});
export type TransferOwnershipInput = z.infer<typeof TransferOwnershipSchema>;

/** `POST /tenant/transfer-ownership` (200): los dos usuarios con su rol nuevo. */
export const TransferOwnershipResponseSchema = z.object({
  owner: UserDtoSchema,
  previousOwner: UserDtoSchema,
});
export type TransferOwnershipResponse = z.infer<typeof TransferOwnershipResponseSchema>;
