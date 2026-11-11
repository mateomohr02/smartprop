import { z } from "zod";

const IANA_SHAPE = /^[A-Z][A-Za-z_]*(\/[A-Za-z0-9_+-]+)+$/;

function isIanaTimeZone(value: string): boolean {
  if (!IANA_SHAPE.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** `Tenant.timezone`: zona IANA con forma `Area/Ciudad` (ej. `America/Argentina/Cordoba`), obligatoria. */
export const TenantTimezoneSchema = z
  .string("La zona horaria es obligatoria")
  .refine(isIanaTimeZone, "La zona horaria no es válida (ej. America/Argentina/Cordoba)");
export type TenantTimezone = z.infer<typeof TenantTimezoneSchema>;
