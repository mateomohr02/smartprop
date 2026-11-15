import { CreateManualLeadSchema, type CreateManualLead } from "@smartprop/shared";
import { z } from "zod";

/** Campos del formulario de carga manual tal como los escribe la persona (todo texto; un select vacio es `""`). */
const ManualLeadFieldsSchema = z.object({
  name: z.string(),
  phone: z.string(),
  email: z.string(),
  source: z.string(),
  listingId: z.string(),
  assignedUserId: z.string(),
  message: z.string(),
});
export type ManualLeadFormValues = z.input<typeof ManualLeadFieldsSchema>;

/** Un select sin elegir manda `""`: para el schema compartido eso es "no vino" (el campo es opcional). */
function blankIdsToUndefined(value: ManualLeadFormValues): unknown {
  const next: Record<string, unknown> = { ...value };
  for (const key of ["listingId", "assignedUserId"]) {
    if (next[key] === "") delete next[key];
  }
  return next;
}

/** Resolver del formulario: el schema de `packages/shared` (la misma validacion que hace la API) tras limpiar los selects vacios. */
export const ManualLeadFormResolverSchema =
  ManualLeadFieldsSchema.transform(blankIdsToUndefined).pipe(CreateManualLeadSchema);

export type ManualLeadPayload = CreateManualLead;

export const EMPTY_MANUAL_LEAD: ManualLeadFormValues = {
  name: "",
  phone: "",
  email: "",
  source: "manual_whatsapp",
  listingId: "",
  assignedUserId: "",
  message: "",
};
