import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { collectKeys } from "../collect-keys.fixtures.js";
import * as shared from "../index.js";
import {
  OutboxFailedJobDtoSchema,
  OutboxFailedListDtoSchema,
  ADMIN_AUDIT_ACTIONS,
  ADMIN_AUDIT_ENTITIES,
  AdminTenantDetailDtoSchema,
  AdminTenantFeaturesDtoSchema,
  AdminTenantListDtoSchema,
  AdminTenantListItemDtoSchema,
  ApiFailSchema,
  ChecklistItemDtoSchema,
  ErrorLogDetailDtoSchema,
  ErrorLogListDtoSchema,
  CreateAdminTenantResultDtoSchema,
  DeployTargetDtoSchema,
  DeploymentDtoSchema,
  ERROR_CODES,
  ErrorCodeSchema,
  OnboardingChecklistDtoSchema,
  OnboardingResultDtoSchema,
  OnboardingRunDtoSchema,
  OnboardingSummaryDtoSchema,
  PublicSitePreviewDtoSchema,
  ReleaseDtoSchema,
  SiteDraftDtoSchema,
  SitePreviewDtoSchema,
  SitePublishResultDtoSchema,
  SiteVersionListDtoSchema,
  SmokeResultSchema,
  TENANT_SITE_SCHEMA_VERSION,
  TENANT_STATUSES,
  TenantDtoSchema,
  TenantEmailSenderDtoSchema,
  TenantHealthDtoSchema,
  TenantSiteSchema,
  TenantSiteVersionDetailDtoSchema,
  TenantSiteVersionDtoSchema,
  UpdateTenantFeaturesSchema,
  SiteHostSchema,
  buildSiteRevalidationTags,
} from "../index.js";
import { validSiteInput } from "../site/site.fixtures.js";
import { validTenantDetail } from "./admin.fixtures.js";

/**
 * D20 / SEC-11 / SEC-15: el superadmin NUNCA ve contactos, leads, actividades, visitas ni consentimientos, ni
 * usuarios, invitaciones o tokens. Los DTOs del backoffice no pueden declarar ninguno de estos campos.
 */
const FORBIDDEN_FOR_SUPERADMIN = [
  // Personas y CRM (D20).
  "lead",
  "leads",
  "leadId",
  "contactId",
  "contacts",
  "consent",
  "consents",
  "consentId",
  "visit",
  "visits",
  "activity",
  "activities",
  "leadActivity",
  "visitorDayHash",
  // Usuarios y credenciales (SEC-15).
  "user",
  "users",
  "owner",
  "ownerEmail",
  "ownerName",
  "invitation",
  "invitations",
  "email",
  "password",
  "passwordHash",
  "totpSecretEnc",
  "refreshToken",
  "accessToken",
  "tokenHash",
  // Secretos del tenant.
  "revalidateSecretEnc",
  "revalidateSecret",
  "siteApiKeyEnc",
  "siteApiKey",
  "apiKey",
  "secret",
  "vercelToken",
  // Outbox: nunca el payload ni destinatarios.
  "payload",
  "recipient",
  "recipients",
  "html",
  "subject",
];

const BACKOFFICE_DTOS: ReadonlyArray<readonly [string, z.ZodType]> = [
  ["AdminTenantListItemDto", AdminTenantListItemDtoSchema],
  ["AdminTenantListDto", AdminTenantListDtoSchema],
  ["AdminTenantDetailDto", AdminTenantDetailDtoSchema],
  ["AdminTenantFeaturesDto", AdminTenantFeaturesDtoSchema],
  ["CreateAdminTenantResultDto", CreateAdminTenantResultDtoSchema],
  ["TenantEmailSenderDto", TenantEmailSenderDtoSchema],
  ["TenantHealthDto", TenantHealthDtoSchema],
  ["TenantSiteVersionDto", TenantSiteVersionDtoSchema],
  ["TenantSiteVersionDetailDto", TenantSiteVersionDetailDtoSchema],
  ["SiteVersionListDto", SiteVersionListDtoSchema],
  ["SiteDraftDto", SiteDraftDtoSchema],
  ["SitePublishResultDto", SitePublishResultDtoSchema],
  ["SitePreviewDto", SitePreviewDtoSchema],
  ["PublicSitePreviewDto", PublicSitePreviewDtoSchema],
  ["OnboardingRunDto", OnboardingRunDtoSchema],
  ["OnboardingSummaryDto", OnboardingSummaryDtoSchema],
  ["OnboardingResultDto", OnboardingResultDtoSchema],
  ["OnboardingChecklistDto", OnboardingChecklistDtoSchema],
  ["ChecklistItemDto", ChecklistItemDtoSchema],
  ["DeploymentDto", DeploymentDtoSchema],
  ["DeployTargetDto", DeployTargetDtoSchema],
  ["ReleaseDto", ReleaseDtoSchema],
  ["SmokeResult", SmokeResultSchema],
  ["OutboxFailedJobDto", OutboxFailedJobDtoSchema],
  ["OutboxFailedListDto", OutboxFailedListDtoSchema],
  ["ErrorLogListDto", ErrorLogListDtoSchema],
  ["ErrorLogDetailDto", ErrorLogDetailDtoSchema],
];

describe("D20: el backoffice no ve personas ni secretos", () => {
  it.each(BACKOFFICE_DTOS)(
    "%s no declara campos de leads, usuarios ni secretos",
    (_name, schema) => {
      const keys = collectKeys(schema);
      expect(keys.length).toBeGreaterThan(0);
      for (const forbidden of FORBIDDEN_FOR_SUPERADMIN) {
        expect(keys, `${_name} declara «${forbidden}»`).not.toContain(forbidden);
      }
    },
  );

  it("ningún DTO del backoffice lleva tenantId en el body de salida del detalle de versiones, borrador o vista previa", () => {
    for (const schema of [
      SiteDraftDtoSchema,
      TenantSiteVersionDtoSchema,
      SitePublishResultDtoSchema,
      SitePreviewDtoSchema,
    ]) {
      expect(collectKeys(schema)).not.toContain("tenantId");
    }
  });

  it("el detalle del tenant descarta lo que no declara (lista blanca)", () => {
    const parsed = AdminTenantDetailDtoSchema.parse({
      ...validTenantDetail(),
      owner: { name: "Ana", email: "ana@mohr.com.ar" },
      users: [{ id: "x" }],
      leads: [{ id: "y" }],
      consents: [{ id: "z" }],
      totpSecretEnc: "s",
    });
    for (const k of ["owner", "users", "leads", "consents", "totpSecretEnc"]) {
      expect(parsed).not.toHaveProperty(k);
    }
  });

  it("la auditoría nombra solo entidades que el superadmin puede escribir (D20)", () => {
    expect([...ADMIN_AUDIT_ENTITIES]).toEqual([
      "Tenant",
      "TenantSite",
      "TenantSiteVersion",
      "TenantFeature",
      "OnboardingRun",
      "Deployment",
      "ErrorLog",
      "OutboxJob",
      "Charge", // D43: el superadmin genera y bonifica el cobro de configuración.
    ]);
    const actions = Object.values(ADMIN_AUDIT_ACTIONS);
    expect(new Set(actions).size).toBe(actions.length);
    for (const a of actions) expect(a).toMatch(/^admin\.[a-z_]+\.[a-z_]+$/);
  });
});

describe("compatibilidad hacia atrás (expand/contract, D4)", () => {
  it("TenantDto no cambia: las mismas 4 propiedades", () => {
    expect(Object.keys(TenantDtoSchema.shape).sort()).toEqual(["id", "slug", "status", "timezone"]);
  });

  it("los estados del tenant y los códigos de error existentes siguen ahí, en el mismo orden", () => {
    expect([...TENANT_STATUSES]).toEqual([
      "provisioning",
      "active",
      "past_due",
      "blocked",
      "site_suspended",
      "canceled",
      "purged",
    ]);
    const previous = [
      "VALIDATION_ERROR",
      "UNAUTHORIZED",
      "FORBIDDEN",
      "NOT_FOUND",
      "CONFLICT",
      "ALREADY_REVIEWED",
      "MERGE_CONFLICT",
      "PUBLISH_VALIDATION_FAILED",
      "INVALID_TRANSITION",
      "LISTING_CLOSED",
      "LISTING_GONE",
      "SUBSCRIPTION_BLOCKED",
      "FEATURE_NOT_AVAILABLE",
      "ACCOUNT_DISABLED",
      "RATE_LIMITED",
      "TWO_FACTOR_REQUIRED",
      "SERVICE_UNAVAILABLE",
      "INTERNAL_ERROR",
    ];
    expect(ERROR_CODES.filter((c) => previous.includes(c))).toEqual(previous);
    expect(ERROR_CODES).toContain("ACTIVATION_BLOCKED");
    for (const code of [
      "SITE_DOMAIN_MISSING",
      "LISTING_NOT_PUBLISHED",
      "SITE_NOT_PUBLISHED",
      "LISTING_NOT_PUBLIC",
    ]) {
      expect(ERROR_CODES).toContain(code);
    }
    // D29: reenvío de invitación (expand) suma INVITATION_ALREADY_ACCEPTED e INVITATION_EXPIRED.
    expect(ERROR_CODES).toContain("INVITATION_ALREADY_ACCEPTED");
    expect(ERROR_CODES).toContain("INVITATION_EXPIRED");
    // D43: cobro de configuración (expand) suma SETUP_REQUIRED.
    expect(ERROR_CODES).toContain("SETUP_REQUIRED");
    // D43.5: un cambio por vez (expand) suma PENDING_CHANGE_EXISTS.
    expect(ERROR_CODES).toContain("PENDING_CHANGE_EXISTS");
    // D45: no se bonifica una suscripcion confirmada (expand) suma SUBSCRIPTION_ACTIVE.
    expect(ERROR_CODES).toContain("SUBSCRIPTION_ACTIVE");
    // D47 (GM1-01, expand): suma los 6 códigos del libro (IDEMPOTENCY_CONFLICT ... INSUFFICIENT_THIRD_PARTY_FUNDS).
    // Revisión de seguridad de GM1 (expand): suma ACCOUNT_INACTIVE y AMOUNT_LIMIT_EXCEEDED.
    // D47 (GM2-01, expand): suma 10 códigos de personas, contratos y documentos (OWNERS_REQUIRED ... STORAGE_NOT_CONFIGURED).
    // D47 (GM3-01, expand): suma 6 códigos de cuotas, índices y ajustes (INSTALLMENT_HAS_PAYMENTS ... ADJUSTMENT_PERIOD_ISSUED).
    // D47 (GM4-01, expand): suma 3 códigos de cobranzas (PAYMENT_EXCEEDS_DEBT, NOTHING_TO_ALLOCATE, IN_ISSUED_SETTLEMENT).
    // D47 (GM5-01, expand): suma 4 códigos de gastos y liquidaciones (EXPENSE_CUSTODY_MISMATCH, NOTHING_TO_LIQUIDATE, SETTLEMENT_ITEMS_TAKEN, SETTLEMENT_NOT_PAYABLE).
    // D47 (GM6-01, expand): suma 5 códigos de importación (IMPORT_FILE_TOO_LARGE ... IMPORT_EXPIRED).
    expect(ERROR_CODES.length).toBe(previous.length + 50);
  });

  it("el código nuevo viaja en el sobre de error", () => {
    expect(ErrorCodeSchema.safeParse("ACTIVATION_BLOCKED").success).toBe(true);
    expect(
      ApiFailSchema.safeParse({
        status: "fail",
        message: "Falta el dominio propio",
        code: "ACTIVATION_BLOCKED",
        errors: [{ field: "status", message: "Falta el dominio propio", code: "domain_missing" }],
      }).success,
    ).toBe(true);
  });

  it("una configuración del sitio guardada antes de M9 sigue siendo válida", () => {
    const stored = JSON.parse(JSON.stringify(validSiteInput())) as Record<string, unknown>;
    expect(stored.schemaVersion).toBe(TENANT_SITE_SCHEMA_VERSION);
    expect(TenantSiteSchema.safeParse(stored).success).toBe(true);
  });

  it("SiteHostSchema (y Tenant.domain existente) no cambió: el nuevo dominio es más estricto, no distinto", () => {
    expect(SiteHostSchema.safeParse("inmobiliariamohr.com.ar").success).toBe(true);
    expect(SiteHostSchema.safeParse("https://x.com").success).toBe(false);
    // Lo que SiteHostSchema acepta y el alta rechaza: el resto del sistema sigue leyendo estos datos.
    expect(SiteHostSchema.safeParse("piloto.vercel.app").success).toBe(true);
    expect(shared.TenantDomainSchema.safeParse("piloto.vercel.app").success).toBe(false);
  });

  it("el DTO de salida tolera datos viejos: dominio, vercel y email ausentes", () => {
    const legacy = validTenantDetail({
      domain: null,
      siteUrl: null,
      vercelProjectId: null,
      legalName: null,
      cuit: null,
      brokerLicense: null,
      subscription: null,
      lastDeployment: null,
      onboarding: null,
      emailSender: { fromAddress: null, fromName: null, replyTo: null, domainStatus: "unverified" },
      site: {
        publishedVersion: null,
        publishedAt: null,
        hasUnpublishedChanges: false,
        draftUpdatedAt: null,
      },
    });
    expect(AdminTenantDetailDtoSchema.safeParse(legacy).success).toBe(true);
  });

  it("los contratos existentes que M9 reutiliza siguen iguales", () => {
    const tags = buildSiteRevalidationTags("550e8400-e29b-41d4-a716-446655440001");
    expect(tags).toHaveLength(4);
    expect(UpdateTenantFeaturesSchema.safeParse({ features: [] }).success).toBe(true);
    expect(UpdateTenantFeaturesSchema.safeParse({ features: [], tenantId: "x" }).success).toBe(
      false,
    );
  });

  it("el contrato nuevo se exporta desde la raíz y desde ./admin sin pisar nombres existentes", () => {
    for (const name of [
      "CreateAdminTenantSchema",
      "UpdateAdminTenantSchema",
      "AdminTenantListQuerySchema",
      "SaveSiteDraftSchema",
      "PublishSiteRequestSchema",
      "RollbackSiteRequestSchema",
      "PreviewTokenClaimsSchema",
      "DeploymentDtoSchema",
      "OnboardingStepsSchema",
      "OnboardingChecklistDtoSchema",
      "TenantDomainSchema",
      "UpdateTenantEmailSenderSchema",
      "SetEmailDomainStatusSchema",
      "AdminChangeTenantStatusSchema",
      "SITE_VERSION_STATUSES",
      "DEPLOYMENT_STATUSES",
      "ONBOARDING_STEPS",
      "ONBOARDING_CHECKLIST_ITEMS",
    ]) {
      expect((shared as Record<string, unknown>)[name], name).toBeDefined();
    }
  });
});
