import { z } from "zod";

/** `Tenant.slug`: `^[a-z0-9-]{3,40}$`, único. */
export const TENANT_SLUG_REGEX = /^[a-z0-9-]{3,40}$/;

export const TenantSlugSchema = z
  .string("El identificador es obligatorio")
  .regex(
    TENANT_SLUG_REGEX,
    "El identificador debe tener de 3 a 40 caracteres: minúsculas, números o guiones",
  );
export type TenantSlug = z.infer<typeof TenantSlugSchema>;
