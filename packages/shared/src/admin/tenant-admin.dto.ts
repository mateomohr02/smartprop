import { z } from "zod";
import { paginationShape, searchTextSchema } from "../common/pagination.schema.js";
import { CONTROL_CHARS } from "../common/text.schema.js";
import { BillingAccessDtoSchema, BillingNoticeDtoSchema } from "../billing/billing.dto.js";
import {
  featuresFromSnapshot,
  resolveEffectiveFeatures,
  TenantFeatureDtoSchema,
  type TenantFeature,
} from "../billing/features-snapshot.js";
import { BillingPriceSchema } from "../billing/money.js";
import { BillingCycleSchema } from "../enums/billing-cycle.enum.js";
import { BlockReasonSchema } from "../enums/block-reason.enum.js";
import { DeploymentStatusSchema, ReleaseBranchSchema } from "../enums/deployment.enum.js";
import { EmailDomainStatusSchema } from "../enums/email-domain-status.enum.js";
import { FeatureKeySchema } from "../enums/feature-key.enum.js";
import { HealthLevelSchema } from "../enums/health-level.enum.js";
import { PaymentProviderSchema } from "../enums/payment-provider.enum.js";
import { PlanSlugSchema } from "../enums/plan-slug.enum.js";
import { SubscriptionStatusSchema } from "../enums/subscription-status.enum.js";
import { TenantStatusSchema } from "../enums/tenant-status.enum.js";
import { apiSuccessSchema } from "../http/api-response.schema.js";
import { paginatedSchema } from "../inventory/paginated.dto.js";
import { DayKeySchema } from "../metrics/day-key.js";
import { TenantSlugSchema } from "../tenants/tenant-slug.schema.js";
import { TenantTimezoneSchema } from "../tenants/tenant-timezone.schema.js";
import { GitCommitSchema, WaveSchema } from "./deployment.js";
import {
  TenantEmailSenderDtoSchema,
  TenantEmailSenderSchema,
  checkEmailSenderDomain,
} from "./email-sender.js";
import { TenantHealthDtoSchema } from "./health.js";
import { OnboardingSummaryDtoSchema } from "./onboarding.js";
import { TenantDomainSchema } from "./tenant-domain.js";
import {
  BrokerLicenseSchema,
  CuitSchema,
  LegalNameSchema,
  NewTenantSlugSchema,
} from "./tenant-identity.js";

/**
 * Backoffice del superadmin: lista de inmobiliarias (B1), detalle (B2) y alta/edición (B3).
 *
 * D20: el superadmin lee y escribe `Tenant`, `TenantSite`, `TenantFeature` y lee `Subscription`, `Payment`,
 * `Deployment`, `OnboardingRun`, `ErrorLog`, `OutboxJob` y `AuditLog`. NUNCA `Contact`, `Lead`, `LeadActivity`,
 * `Visit` ni `Consent`, y tampoco `User`, `Invitation` ni tokens (SEC-11 y SEC-15): estos DTOs no declaran
 * ningún campo de personas (ni el dueño de la inmobiliaria). Una prueba (`admin.test.ts`) recorre todos los
 * schemas y falla si aparece uno.
 * Todo lo que escribe va por rutas con el tenant en la URL; ningún body admite `tenantId`.
 */

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/* ---------------------------------------------------------------------------------------------------------
 * Features del tenant (plan + add-ons + a medida).
 * ------------------------------------------------------------------------------------------------------- */

/**
 * Features de un tenant vistas por el superadmin: las que trae el plan (snapshot), las filas `TenantFeature`
 * (add-ons y a medida) y el resultado efectivo (lo que ve `requireFeature`).
 */
export const AdminTenantFeaturesDtoSchema = z.object({
  fromPlan: z.array(FeatureKeySchema),
  overrides: z.array(TenantFeatureDtoSchema),
  effective: z.array(FeatureKeySchema),
});
export type AdminTenantFeaturesDto = z.infer<typeof AdminTenantFeaturesDtoSchema>;
export const AdminTenantFeaturesResponseSchema = apiSuccessSchema(AdminTenantFeaturesDtoSchema);
export type AdminTenantFeaturesResponse = z.infer<typeof AdminTenantFeaturesResponseSchema>;

/** Arma el DTO desde el `featuresSnapshot` de la suscripción (o `null` si no hay: piloto exento) y las filas. */
export function buildAdminTenantFeaturesDto(
  snapshot: unknown,
  rows: readonly Pick<TenantFeature, "featureKey" | "enabled" | "source" | "config">[],
): AdminTenantFeaturesDto {
  return {
    fromPlan: featuresFromSnapshot(snapshot),
    overrides: rows.map((r) => ({
      featureKey: r.featureKey,
      enabled: r.enabled,
      source: r.source,
      config: r.config,
    })),
    effective: resolveEffectiveFeatures(snapshot, rows),
  };
}

/* ---------------------------------------------------------------------------------------------------------
 * B1 · Lista.
 * ------------------------------------------------------------------------------------------------------- */

export const ADMIN_TENANT_SORT_FIELDS = ["createdAt", "slug", "status"] as const;

/** `GET /admin/tenants?search&status&planSlug&wave&emailDomainStatus&sort&page&pageSize&order`. */
export const AdminTenantListQuerySchema = z.object({
  /** Busca en slug, nombre comercial, razón social y dominio. */
  search: searchTextSchema,
  status: TenantStatusSchema.optional(),
  planSlug: PlanSlugSchema.optional(),
  wave: z.coerce.number("La tanda debe ser un número").pipe(WaveSchema).optional(),
  emailDomainStatus: EmailDomainStatusSchema.optional(),
  sort: z.enum(ADMIN_TENANT_SORT_FIELDS, "El orden no es válido").default("createdAt"),
  page: paginationShape.page,
  pageSize: paginationShape.pageSize,
  order: paginationShape.order,
});
export type AdminTenantListQuery = z.infer<typeof AdminTenantListQuerySchema>;

/** Una fila de B1 (prototipo: Inmobiliaria, Plan, Estado, Dominio, Email verificado, Versión, Tanda). */
export const AdminTenantListItemDtoSchema = z.object({
  id: z.uuid(),
  slug: TenantSlugSchema,
  /** Nombre comercial (`TenantSite.brand.name`) si ya hay sitio. */
  name: z.string().nullable(),
  status: TenantStatusSchema,
  /** `null` = sin suscripción (piloto exento, D24). */
  planSlug: PlanSlugSchema.nullable(),
  domain: z.string().nullable(),
  emailDomainStatus: EmailDomainStatusSchema,
  /** Versión de la configuración publicada (`TenantSite.publishedVersion`). */
  siteVersion: z.number().int().min(1).nullable(),
  /** Commit de la plantilla que corre hoy (último despliegue exitoso). */
  deployedVersion: GitCommitSchema.nullable(),
  wave: WaveSchema,
  /** Solo mientras el tenant está en `provisioning`: "Ver onboarding". */
  onboarding: OnboardingSummaryDtoSchema.nullable(),
  healthLevel: HealthLevelSchema,
  createdAt: UtcInstantSchema,
});
export type AdminTenantListItemDto = z.infer<typeof AdminTenantListItemDtoSchema>;
export const AdminTenantListDtoSchema = paginatedSchema(AdminTenantListItemDtoSchema);
export type AdminTenantListDto = z.infer<typeof AdminTenantListDtoSchema>;
export const AdminTenantListResponseSchema = apiSuccessSchema(AdminTenantListDtoSchema);
export type AdminTenantListResponse = z.infer<typeof AdminTenantListResponseSchema>;

/* ---------------------------------------------------------------------------------------------------------
 * B2 · Detalle.
 * ------------------------------------------------------------------------------------------------------- */

/** Resumen de la suscripción para el superadmin. Sin ids de Mercado Pago ni datos de pago. */
export const AdminSubscriptionSummaryDtoSchema = z.object({
  planSlug: PlanSlugSchema,
  /** `Subscription.status`; el de la inmobiliaria (L11) es `AdminTenantDetailDto.status`. */
  status: SubscriptionStatusSchema,
  billingCycle: BillingCycleSchema,
  price: BillingPriceSchema,
  paymentProvider: PaymentProviderSchema,
  /** Último día cubierto; `null` = sin ciclo. */
  currentPeriodEnd: DayKeySchema.nullable(),
});
export type AdminSubscriptionSummaryDto = z.infer<typeof AdminSubscriptionSummaryDtoSchema>;

export const LastDeploymentDtoSchema = z.object({
  version: GitCommitSchema,
  status: DeploymentStatusSchema,
  branch: ReleaseBranchSchema,
  finishedAt: UtcInstantSchema.nullable(),
});
export type LastDeploymentDto = z.infer<typeof LastDeploymentDtoSchema>;

/**
 * D45: marca de inmobiliaria bonificada, que solo pone o quita el superadmin. El motivo es texto libre del superadmin (3 a 200
 * caracteres) y vive solo aca (no en el `AuditLog`). `null` = sin marca.
 */
export const AdminComplimentaryDtoSchema = z.object({
  reason: z.string().min(3).max(200),
  /** Cuando se puso la marca (UTC). */
  since: UtcInstantSchema,
});
export type AdminComplimentaryDto = z.infer<typeof AdminComplimentaryDtoSchema>;

/** `PUT /admin/tenants/:id/complimentary`: pone la marca (o cambia el motivo si ya estaba). Estricto: sin `tenantId`. */
export const SetTenantComplimentaryRequestSchema = z.strictObject({
  reason: z
    .string("El motivo debe ser un texto")
    .trim()
    .min(3, "El motivo debe tener al menos 3 caracteres")
    .max(200, "El motivo no puede superar los 200 caracteres")
    .refine((v) => !CONTROL_CHARS.test(v), "El motivo contiene caracteres no permitidos")
    // `\p{Cf}` (formato: U+200B, U+200E/F, U+202A-E, U+2066-9, U+FEFF...): invisibles que ocultan o invierten texto en B2.
    .refine((v) => !/\p{Cf}/u.test(v), "El motivo contiene caracteres no permitidos"),
});
export type SetTenantComplimentaryRequest = z.infer<typeof SetTenantComplimentaryRequestSchema>;

export const AdminTenantDetailDtoSchema = z.object({
  id: z.uuid(),
  slug: TenantSlugSchema,
  name: z.string().nullable(),
  timezone: TenantTimezoneSchema,
  /** Estado de L11 (`Tenant.status`). */
  status: TenantStatusSchema,
  /** Si lo limitó el superadmin: `admin_action` (ver informe: requiere persistir el motivo). */
  statusReason: BlockReasonSchema.nullable(),
  /** Qué ve el cliente en cada estado (panel y sitio). */
  access: BillingAccessDtoSchema,
  domain: z.string().nullable(),
  siteUrl: z.string().nullable(),
  /** Id del proyecto de Vercel (dato operativo, no secreto: lo usa el script de liberación). */
  vercelProjectId: z.string().nullable(),
  wave: WaveSchema,
  branch: ReleaseBranchSchema,
  legalName: z.string().nullable(),
  cuit: z.string().nullable(),
  brokerLicense: z.string().nullable(),
  emailSender: TenantEmailSenderDtoSchema,
  /** `null` = piloto exento: no tiene `Subscription` (D24). */
  subscription: AdminSubscriptionSummaryDtoSchema.nullable(),
  /** D45 (expand): marca de bonificada; `null` = sin marca. Ausente en una API anterior. */
  complimentary: AdminComplimentaryDtoSchema.nullable().optional(),
  notices: z.array(BillingNoticeDtoSchema),
  features: AdminTenantFeaturesDtoSchema,
  site: z.object({
    publishedVersion: z.number().int().min(1).nullable(),
    publishedAt: UtcInstantSchema.nullable(),
    hasUnpublishedChanges: z.boolean(),
    draftUpdatedAt: UtcInstantSchema.nullable(),
  }),
  health: TenantHealthDtoSchema,
  lastDeployment: LastDeploymentDtoSchema.nullable(),
  /** Avance de `onboard` y de la checklist (siempre presente; en un tenant activo está completo). */
  onboarding: z
    .object({
      steps: OnboardingSummaryDtoSchema,
      checklistDone: z.number().int().min(0),
      checklistTotal: z.number().int().min(1),
    })
    .nullable(),
  createdAt: UtcInstantSchema,
  updatedAt: UtcInstantSchema,
});
export type AdminTenantDetailDto = z.infer<typeof AdminTenantDetailDtoSchema>;
export const AdminTenantDetailResponseSchema = apiSuccessSchema(AdminTenantDetailDtoSchema);
export type AdminTenantDetailResponse = z.infer<typeof AdminTenantDetailResponseSchema>;

/* ---------------------------------------------------------------------------------------------------------
 * B3 · Alta y edición.
 * ------------------------------------------------------------------------------------------------------- */

function checkSenderAgainstDomain(
  value: { domain?: string | undefined; emailSender?: { fromAddress: string } | undefined },
  ctx: z.RefinementCtx,
): void {
  if (value.domain !== undefined && value.emailSender !== undefined) {
    const message = checkEmailSenderDomain(value.emailSender, value.domain);
    if (message !== null) {
      ctx.addIssue({ code: "custom", path: ["emailSender", "fromAddress"], message });
    }
  }
}

/**
 * `POST /admin/tenants` (alta, B3). Crea el `Tenant` en `provisioning` y devuelve el comando `onboard` (el
 * script hace el resto, D1.5). Estricto: el `status` nace `provisioning` y NO se acepta; tampoco `tenantId` ni
 * secretos. NO lleva datos del dueño (nombre ni email): son personales y el superadmin no los lee ni los escribe
 * (SEC-15); el dueño se invita desde el script `onboard` (ver informe de M9-01). El dominio es obligatorio.
 * El remitente de email, si viene, nace `unverified`.
 */
export const CreateAdminTenantSchema = z
  .strictObject({
    slug: NewTenantSlugSchema,
    timezone: TenantTimezoneSchema,
    domain: TenantDomainSchema,
    legalName: LegalNameSchema.optional(),
    cuit: CuitSchema.optional(),
    brokerLicense: BrokerLicenseSchema.optional(),
    /** 0 = piloto (sigue `main`), 1 = resto (sigue `release`). */
    wave: WaveSchema.default(1),
    emailSender: TenantEmailSenderSchema.optional(),
  })
  .superRefine(checkSenderAgainstDomain);
export type CreateAdminTenant = z.infer<typeof CreateAdminTenantSchema>;

export const CreateAdminTenantResultDtoSchema = z.object({
  id: z.uuid(),
  slug: TenantSlugSchema,
  status: z.literal("provisioning"),
  /** Comando para correr el script (ej. `pnpm onboard mohr`). */
  onboardCommand: z.string().regex(/^pnpm onboard [a-z0-9][a-z0-9-]*$/),
});
export type CreateAdminTenantResultDto = z.infer<typeof CreateAdminTenantResultDtoSchema>;
export const CreateAdminTenantResponseSchema = apiSuccessSchema(CreateAdminTenantResultDtoSchema);
export type CreateAdminTenantResponse = z.infer<typeof CreateAdminTenantResponseSchema>;

/**
 * `PUT /admin/tenants/:id` (edición, B3). Parcial y estricto: el `slug` no se edita (nombra el proyecto de
 * Vercel), el estado tiene su acción (`AdminChangeTenantStatusSchema`), las features su endpoint
 * (`UpdateTenantFeaturesSchema`) y los secretos nunca. Los datos legales aceptan `null` para borrarlos.
 * Hay que mandar al menos un campo. Cambiar `domain` o `timezone` tiene efectos (canónico del sitio, corte de
 * los días de métricas): la API decide cuándo permitirlo (ver informe).
 */
export const UpdateAdminTenantSchema = z
  .strictObject({
    timezone: TenantTimezoneSchema.optional(),
    domain: TenantDomainSchema.optional(),
    legalName: LegalNameSchema.nullable().optional(),
    cuit: CuitSchema.nullable().optional(),
    brokerLicense: BrokerLicenseSchema.nullable().optional(),
    wave: WaveSchema.optional(),
    emailSender: TenantEmailSenderSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Indicá al menos un dato para actualizar")
  .superRefine(checkSenderAgainstDomain);
export type UpdateAdminTenant = z.infer<typeof UpdateAdminTenantSchema>;
