import { z } from "zod";
import { TenantStatusSchema } from "../enums/tenant-status.enum.js";
import { TenantSlugSchema } from "./tenant-slug.schema.js";
import { TenantTimezoneSchema } from "./tenant-timezone.schema.js";

/**
 * Tenant tal como sale de la API. Whitelist: nunca incluye `revalidateSecretEnc`
 * ni otros secretos; el schema descarta cualquier campo no declarado.
 */
export const TenantDtoSchema = z.object({
  id: z.uuid(),
  slug: TenantSlugSchema,
  timezone: TenantTimezoneSchema,
  status: TenantStatusSchema,
});
export type TenantDto = z.infer<typeof TenantDtoSchema>;
