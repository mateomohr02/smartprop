import { z } from "zod";
import { EmailSchema } from "../common/email.schema.js";
import { CONTROL_CHARS } from "../common/text.schema.js";
import {
  EmailDomainStatusSchema,
  type EmailDomainStatus,
} from "../enums/email-domain-status.enum.js";
import { tenantEmailBaseDomain } from "./tenant-domain.js";

/**
 * Remitente de los emails de un tenant (D17, D23 punto 4, L03): columnas `Tenant.emailFromAddress`,
 * `emailFromName`, `emailReplyTo` y `emailDomainStatus`. Las escribe SOLO el superadmin (el tenant no las
 * edita: el rol `app` no tiene UPDATE sobre ellas). El dominio propio solo se usa con `verified`; mientras sea
 * `unverified` los emails salen del dominio de respaldo de SmartProp con el nombre de la inmobiliaria.
 */

/** Nombre visible del remitente. Sin saltos de línea ni caracteres de cabecera: va dentro de `From:`. */
export const EmailFromNameSchema = z
  .string("El nombre del remitente es obligatorio")
  .trim()
  .min(1, "El nombre del remitente no puede estar vacío")
  .max(100, "El nombre del remitente no puede superar los 100 caracteres")
  .refine(
    (v) => !CONTROL_CHARS.test(v),
    "El nombre del remitente contiene caracteres no permitidos",
  )
  .refine(
    (v) => !/[<>"\\;,@]/.test(v),
    'El nombre del remitente no puede contener < > " \\ ; , ni @',
  );

/** Dominio de una dirección de email ya validada (en minúsculas), o `null`. */
export function emailDomainOf(address: string): string | null {
  const at = address.lastIndexOf("@");
  return at > 0 ? address.slice(at + 1).toLowerCase() : null;
}

/**
 * ¿La dirección está en el dominio de la inmobiliaria? Igual al dominio (sin `www.`) o un subdominio
 * (`consultas@mail.inmobiliariamohr.com.ar`). Un dominio parecido NO sirve (`evilmohr.com.ar`).
 */
export function isEmailInTenantDomain(address: string, tenantDomain: string): boolean {
  const domain = emailDomainOf(address);
  if (domain === null) return false;
  const base = tenantEmailBaseDomain(tenantDomain);
  return domain === base || domain.endsWith(`.${base}`);
}

export const TenantEmailSenderSchema = z.strictObject({
  /** Remitente en el dominio de la inmobiliaria (D17). */
  fromAddress: EmailSchema,
  fromName: EmailFromNameSchema,
  /** Dirección de respuesta; `null` = sin Reply-To. Puede estar fuera del dominio (ver informe de M9-01). */
  replyTo: EmailSchema.nullable().default(null),
});
export type TenantEmailSender = z.infer<typeof TenantEmailSenderSchema>;

/** Error de campo del chequeo cruzado remitente-dominio. */
export const EMAIL_SENDER_OUTSIDE_DOMAIN_CODE = "EMAIL_OUTSIDE_DOMAIN";

/** Mensaje de error si el remitente no está en el dominio del tenant; `null` si está bien. */
export function checkEmailSenderDomain(
  sender: Pick<TenantEmailSender, "fromAddress">,
  tenantDomain: string,
): string | null {
  return isEmailInTenantDomain(sender.fromAddress, tenantDomain)
    ? null
    : "El remitente debe ser una dirección del dominio de la inmobiliaria";
}

/**
 * `PUT /admin/tenants/:id/email-sender`: define el remitente. Estricto (sin `tenantId`; el tenant sale de la
 * ruta). NO acepta `domainStatus`: cambiar la dirección a otro dominio vuelve el estado a `unverified`
 * (`emailStatusAfterSenderChange`) y verificarlo es una acción aparte (`SetEmailDomainStatusSchema`).
 * La validación contra el dominio del tenant la hace la API con `checkEmailSenderDomain` (el dominio no viaja
 * en este body).
 */
export const UpdateTenantEmailSenderSchema = TenantEmailSenderSchema;
export type UpdateTenantEmailSender = z.infer<typeof UpdateTenantEmailSenderSchema>;

/**
 * `PUT /admin/tenants/:id/email-domain-status`: el superadmin marca el dominio como verificado (o lo vuelve a
 * no verificado). En el MVP-A es manual (RT-18: checklist guiada); más adelante lo puede escribir un webhook
 * del proveedor con el mismo contrato.
 */
export const SetEmailDomainStatusSchema = z.strictObject({
  status: EmailDomainStatusSchema,
});
export type SetEmailDomainStatus = z.infer<typeof SetEmailDomainStatusSchema>;

/**
 * Estado del dominio tras cambiar la dirección remitente: si el dominio de la dirección cambia, la
 * verificación anterior ya no vale y vuelve a `unverified`; si no cambia, se conserva. Sin remitente previo,
 * siempre `unverified`.
 */
export function emailStatusAfterSenderChange(input: {
  previousAddress: string | null;
  nextAddress: string;
  previousStatus: EmailDomainStatus;
}): EmailDomainStatus {
  const { previousAddress, nextAddress, previousStatus } = input;
  if (previousAddress === null) return "unverified";
  return emailDomainOf(previousAddress) === emailDomainOf(nextAddress)
    ? previousStatus
    : "unverified";
}

/** `GET` de salida: el remitente tal como está guardado, más el estado del dominio. */
export const TenantEmailSenderDtoSchema = z.object({
  fromAddress: z.string().nullable(),
  fromName: z.string().nullable(),
  replyTo: z.string().nullable(),
  domainStatus: EmailDomainStatusSchema,
});
export type TenantEmailSenderDto = z.infer<typeof TenantEmailSenderDtoSchema>;
