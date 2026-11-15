import { z } from "zod";
import { CONTROL_CHARS } from "../common/text.schema.js";
import { TenantSlugSchema } from "../tenants/tenant-slug.schema.js";

/**
 * Datos de identidad de un tenant que el superadmin carga en el alta (D1.5, bloque "Legal/fiscal").
 * Complementan a `TenantSlugSchema` y `TenantTimezoneSchema` (ya existentes y sin cambios).
 */

/**
 * Identificadores reservados: el slug nombra el proyecto de Vercel y aparece en comandos y URLs de
 * administración; un cliente no puede llamarse como un servicio de la plataforma.
 */
export const RESERVED_TENANT_SLUGS = [
  "admin",
  "api",
  "app",
  "assets",
  "health",
  "login",
  "mail",
  "panel",
  "preview",
  "smartprop",
  "staging",
  "static",
  "www",
] as const;

/**
 * Slug de un tenant NUEVO. Más estricto que `TenantSlugSchema` (que no cambia, *expand/contract*): sin guion
 * al principio ni al final (un slug que empieza con `-` se leería como opción del CLI en `onboard <slug>` y
 * Vercel no admite nombres así), sin guiones consecutivos y no reservado.
 */
export const NewTenantSlugSchema = TenantSlugSchema.refine(
  (s) => !s.startsWith("-") && !s.endsWith("-"),
  "El identificador no puede empezar ni terminar con guion",
)
  .refine((s) => !s.includes("--"), "El identificador no puede tener guiones consecutivos")
  .refine(
    (s) => !(RESERVED_TENANT_SLUGS as readonly string[]).includes(s),
    "Ese identificador está reservado",
  );

const CUIT_WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2] as const;
/** Prefijos de CUIT/CUIL vigentes: personas (20, 23, 24, 27) y empresas (30, 33, 34). */
const CUIT_PREFIXES = ["20", "23", "24", "27", "30", "33", "34"] as const;

/** Dígito verificador de los 10 primeros dígitos de un CUIT (módulo 11); `null` si no existe (resto 10). */
export function cuitCheckDigit(first10: string): number | null {
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += Number(first10[i]) * CUIT_WEIGHTS[i]!;
  const remainder = 11 - (sum % 11);
  if (remainder === 11) return 0;
  if (remainder === 10) return null;
  return remainder;
}

/**
 * CUIT con dígito verificador (`docs/modelo-datos.md` §4.1). Acepta `30-12345678-1` o `30123456781` y
 * devuelve los 11 dígitos sin guiones (la forma que se guarda).
 */
export const CuitSchema = z
  .string("El CUIT es obligatorio")
  .trim()
  .transform((v) => v.replace(/^(\d{2})-(\d{8})-(\d)$/, "$1$2$3"))
  .refine((v) => /^\d{11}$/.test(v), "El CUIT debe tener 11 dígitos (ej. 30-12345678-1)")
  .refine(
    (v) => (CUIT_PREFIXES as readonly string[]).includes(v.slice(0, 2)),
    "El CUIT no tiene un prefijo válido",
  )
  .refine((v) => cuitCheckDigit(v.slice(0, 10)) === Number(v[10]), "El CUIT no es válido");
export type Cuit = z.infer<typeof CuitSchema>;

/** Razón social. */
export const LegalNameSchema = z
  .string("La razón social es obligatoria")
  .trim()
  .min(2, "La razón social debe tener al menos 2 caracteres")
  .max(200, "La razón social no puede superar los 200 caracteres")
  .refine((v) => !CONTROL_CHARS.test(v), "La razón social contiene caracteres no permitidos");

/** Matrícula del corredor y colegio (texto libre: el formato cambia por colegio). */
export const BrokerLicenseSchema = z
  .string("La matrícula es obligatoria")
  .trim()
  .min(1, "La matrícula no puede estar vacía")
  .max(80, "La matrícula no puede superar los 80 caracteres")
  .refine((v) => !CONTROL_CHARS.test(v), "La matrícula contiene caracteres no permitidos");
