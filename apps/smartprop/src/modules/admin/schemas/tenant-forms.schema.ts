import {
  AdminChangeTenantStatusSchema,
  CreateAdminTenantSchema,
  TenantEmailSenderSchema,
  UpdateAdminTenantSchema,
} from "@smartprop/shared";
import { z } from "zod";

/**
 * Formularios de B1. Los campos son texto tal como los escribe la persona (un select o un input vacio es `""`);
 * los resolvers limpian los vacios y entregan el valor al schema de `packages/shared`, que es la misma validacion
 * que hace la API. El alta NO tiene campos de personas (SEC-15).
 */

/** Un campo opcional vacio es "no vino" para el schema compartido. */
function dropBlank(
  values: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...values };
  for (const key of keys) {
    if (typeof next[key] === "string" && next[key].trim() === "") delete next[key];
  }
  return next;
}

/* --------------------------------------------------------------------------------------------------- alta */

const CreateFieldsSchema = z.object({
  slug: z.string(),
  domain: z.string(),
  timezone: z.string(),
  wave: z.string(),
  legalName: z.string(),
  cuit: z.string(),
  brokerLicense: z.string(),
});
export type CreateTenantFormValues = z.input<typeof CreateFieldsSchema>;

export const CreateTenantFormResolverSchema = CreateFieldsSchema.transform((values) => {
  const next = dropBlank(values, ["legalName", "cuit", "brokerLicense"]);
  next.wave = values.wave === "" ? undefined : Number(values.wave);
  return next;
}).pipe(CreateAdminTenantSchema);

export const DEFAULT_TIMEZONE = "America/Argentina/Cordoba";

export const EMPTY_CREATE_TENANT: CreateTenantFormValues = {
  slug: "",
  domain: "",
  timezone: DEFAULT_TIMEZONE,
  wave: "1",
  legalName: "",
  cuit: "",
  brokerLicense: "",
};

/** Zonas horarias de Argentina (unica region del MVP-A) para sugerir en el campo. */
export const AR_TIMEZONES = [
  "America/Argentina/Buenos_Aires",
  "America/Argentina/Cordoba",
  "America/Argentina/Salta",
  "America/Argentina/Jujuy",
  "America/Argentina/Tucuman",
  "America/Argentina/Catamarca",
  "America/Argentina/La_Rioja",
  "America/Argentina/San_Juan",
  "America/Argentina/Mendoza",
  "America/Argentina/San_Luis",
  "America/Argentina/Rio_Gallegos",
  "America/Argentina/Ushuaia",
] as const;

/* ----------------------------------------------------------------------------------------------- edicion */

const UpdateFieldsSchema = z.object({
  domain: z.string(),
  timezone: z.string(),
  wave: z.string(),
  legalName: z.string(),
  cuit: z.string(),
  brokerLicense: z.string(),
});
export type UpdateTenantFormValues = z.input<typeof UpdateFieldsSchema>;

/** Los datos legales vacios se mandan como `null`: la API los borra. */
function toUpdatePayload(values: UpdateTenantFormValues): Record<string, unknown> {
  return {
    domain: values.domain,
    timezone: values.timezone,
    wave: values.wave === "" ? undefined : Number(values.wave),
    legalName: values.legalName.trim() === "" ? null : values.legalName,
    cuit: values.cuit.trim() === "" ? null : values.cuit,
    brokerLicense: values.brokerLicense.trim() === "" ? null : values.brokerLicense,
  };
}

export const UpdateTenantFormResolverSchema =
  UpdateFieldsSchema.transform(toUpdatePayload).pipe(UpdateAdminTenantSchema);

/**
 * Solo viajan los datos que cambiaron: cambiar el dominio o la zona horaria tiene efectos y la API decide cuando
 * permitirlo; mandar lo que no cambio no corresponde. Los dos lados pasan por el mismo schema (el CUIT con guiones
 * y sin guiones es el mismo dato).
 */
export function changedFields(
  next: Record<string, unknown>,
  initial: UpdateTenantFormValues,
): Record<string, unknown> {
  const before = UpdateTenantFormResolverSchema.safeParse(initial);
  if (!before.success) return next;
  const previous = before.data as Record<string, unknown>;
  const diff: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(next)) {
    if (value !== previous[key]) diff[key] = value;
  }
  return diff;
}

/* ------------------------------------------------------------------------------------- cambio de estado */

const StatusFieldsSchema = z.object({ to: z.string(), note: z.string() });
export type StatusFormValues = z.input<typeof StatusFieldsSchema>;

export const StatusFormResolverSchema = StatusFieldsSchema.pipe(AdminChangeTenantStatusSchema);

export const EMPTY_STATUS_FORM: StatusFormValues = { to: "", note: "" };

/* -------------------------------------------------------------------------------------------- remitente */

const SenderFieldsSchema = z.object({
  fromAddress: z.string(),
  fromName: z.string(),
  replyTo: z.string(),
});
export type SenderFormValues = z.input<typeof SenderFieldsSchema>;

export const SenderFormResolverSchema = SenderFieldsSchema.transform(
  (values): z.input<typeof TenantEmailSenderSchema> => ({
    ...values,
    replyTo: values.replyTo.trim() === "" ? null : values.replyTo,
  }),
).pipe(TenantEmailSenderSchema);

/* ----------------------------------------------------------------------------------------- funcionalidades */

export const FeatureRowsSchema = z.object({
  rows: z.array(
    z.object({
      featureKey: z.string(),
      enabled: z.boolean(),
      source: z.string(),
    }),
  ),
});
export type FeatureRowsValues = z.input<typeof FeatureRowsSchema>;

/** Nota obligatoria (acciones con auditoria): el texto es el unico campo del formulario. */
export const NoteFieldsSchema = z.object({ note: z.string() });
export type NoteFormValues = z.input<typeof NoteFieldsSchema>;
