import { z } from "zod";

/**
 * Nombre de una numeración sin saltos (`ManagementSequence.name`, modelo-datos §8.3.1): recibos, liquidaciones y
 * contratos. Se incrementa dentro de la transacción que usa el número: si se revierte, el número no se consume.
 */
export const MANAGEMENT_SEQUENCE_NAMES = ["receipt", "settlement", "contract"] as const;
export const ManagementSequenceNameSchema = z.enum(
  MANAGEMENT_SEQUENCE_NAMES,
  "La numeración no es válida",
);
export type ManagementSequenceName = z.infer<typeof ManagementSequenceNameSchema>;
