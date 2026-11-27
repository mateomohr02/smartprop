import { z } from "zod";
import { apiSuccessSchema } from "../http/api-response.schema.js";
import { TenantTimezoneSchema } from "../tenants/tenant-timezone.schema.js";
import { FeatureKeySchema } from "../enums/feature-key.enum.js";
import { UserRoleSchema } from "../enums/user-role.enum.js";
import { TenantDtoSchema } from "../tenants/tenant.dto.js";
import { UserDtoSchema } from "../users/user.dto.js";

/** Sesión actual: usuario, inmobiliaria (null para superadmin) y rol. */
export const SessionDtoSchema = z
  .object({
    user: UserDtoSchema,
    tenant: TenantDtoSchema.nullable(),
    role: UserRoleSchema,
  })
  .refine((s) => s.role === s.user.role, {
    message: "El rol de la sesión no coincide con el del usuario",
    path: ["role"],
  })
  .refine((s) => (s.tenant === null) === (s.user.role === "superadmin"), {
    message: "Solo el superadmin carece de inmobiliaria",
    path: ["tenant"],
  })
  .refine((s) => s.tenant === null || s.tenant.id === s.user.tenantId, {
    message: "La inmobiliaria de la sesión no coincide con la del usuario",
    path: ["tenant"],
  });
export type SessionDto = z.infer<typeof SessionDtoSchema>;

/**
 * `GET /session` (panel): lo mínimo para operar la UI, sin PII extra (nada de email ni nombre). `userId` sirve
 * para "Asignármelo"; `tenant.timezone` para formatear fechas y cortes de día. `tenantId` y `tenant` faltan o
 * son `null` solo para `superadmin`. `tenant.features` (opcional, expand/contract): features EFECTIVAS del tenant
 * (plan + add-ons + a medida, las mismas que evalua `requireFeature`) para que el panel muestre u oculte secciones.
 * Distinto de `SessionDto` (perfil completo de `/auth/me`).
 */
export const PanelSessionDtoSchema = z
  .object({
    userId: z.uuid(),
    role: UserRoleSchema,
    tenantId: z.uuid().optional(),
    tenant: z
      .object({
        timezone: TenantTimezoneSchema,
        features: z.array(FeatureKeySchema).optional(),
      })
      .nullable(),
  })
  .refine((s) => (s.role === "superadmin") === (s.tenant === null), {
    message: "Solo el superadmin carece de inmobiliaria",
    path: ["tenant"],
  })
  .refine((s) => (s.role === "superadmin") === (s.tenantId === undefined), {
    message: "Solo el superadmin carece de tenantId",
    path: ["tenantId"],
  });
export type PanelSessionDto = z.infer<typeof PanelSessionDtoSchema>;
export const PanelSessionResponseSchema = apiSuccessSchema(PanelSessionDtoSchema);
export type PanelSessionResponse = z.infer<typeof PanelSessionResponseSchema>;
