import {
  TenantSiteSchema,
  buildChecklistDto,
  initialOnboardingSteps,
  type AdminTenantDetailDto,
  type AdminTenantListItemDto,
  type CatalogReviewItemDto,
  type ErrorLogDetailDto,
  type ErrorLogListItemDto,
  type OnboardingChecklistDto,
  type OnboardingRunDto,
  type OutboxFailedJobDto,
  type SiteDraftDto,
  type SiteVersionListDto,
  type TenantSite,
  type TenantSiteVersionDto,
} from "@smartprop/shared";

/**
 * Fabricas de DTOs del backoffice para las pruebas. Datos ficticios; ningun dato de personas (el backoffice no los ve).
 */
export const uuid = (n: number): string =>
  `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;

export const NOW = "2026-11-13T13:42:00.000Z";

export function tenantListItem(
  n: number,
  over: Partial<AdminTenantListItemDto> = {},
): AdminTenantListItemDto {
  return {
    id: uuid(n),
    slug: `inmo-${n}`,
    name: `Inmobiliaria ${n}`,
    status: "active",
    planSlug: "premium",
    domain: `inmo${n}.com.ar`,
    emailDomainStatus: "verified",
    siteVersion: 7,
    deployedVersion: "a1b2c3d",
    wave: 0,
    onboarding: null,
    healthLevel: "ok",
    createdAt: NOW,
    ...over,
  };
}

export function tenantDetail(over: Partial<AdminTenantDetailDto> = {}): AdminTenantDetailDto {
  return {
    id: uuid(1),
    slug: "inmo-1",
    name: "Inmobiliaria 1",
    timezone: "America/Argentina/Cordoba",
    status: "active",
    statusReason: null,
    access: { panel: "full", site: "online", blockReason: null },
    domain: "inmo1.com.ar",
    siteUrl: "https://inmo1.com.ar",
    vercelProjectId: "prj_123",
    wave: 0,
    branch: "main",
    legalName: "Inmobiliaria Uno SRL",
    cuit: "30123456781",
    brokerLicense: "CUCICBA 1234",
    emailSender: {
      fromAddress: "consultas@inmo1.com.ar",
      fromName: "Inmobiliaria 1",
      replyTo: null,
      domainStatus: "verified",
    },
    subscription: {
      planSlug: "premium",
      status: "active",
      billingCycle: "monthly",
      price: { amount: 1_500_000, currency: "ARS" },
      paymentProvider: "mercadopago",
      currentPeriodEnd: "2026-12-01",
    },
    notices: [],
    features: { fromPlan: ["blog", "i18n"], overrides: [], effective: ["blog", "i18n"] },
    site: {
      publishedVersion: 7,
      publishedAt: "2026-11-02T12:00:00.000Z",
      hasUnpublishedChanges: true,
      draftUpdatedAt: NOW,
    },
    health: {
      level: "ok",
      signals: [],
      openErrors: 0,
      failedJobs: 0,
      lastDeploymentStatus: "succeeded",
    },
    lastDeployment: {
      version: "a1b2c3d4e5f6",
      status: "succeeded",
      branch: "main",
      finishedAt: "2026-11-10T10:00:00.000Z",
    },
    onboarding: null,
    createdAt: "2026-10-01T10:00:00.000Z",
    updatedAt: NOW,
    ...over,
  };
}

export function onboardingRun(over: Partial<OnboardingRunDto> = {}): OnboardingRunDto {
  return {
    id: uuid(60),
    tenantId: uuid(1),
    status: "pending",
    steps: initialOnboardingSteps(),
    runs: 1,
    startedAt: NOW,
    finishedAt: null,
    updatedAt: NOW,
    ...over,
  };
}

export function checklist(
  rows: Parameters<typeof buildChecklistDto>[0] = [],
): OnboardingChecklistDto {
  return buildChecklistDto(rows);
}

/** Configuracion de sitio valida y completa (idiomas es + pt). */
export function siteConfig(): TenantSite {
  return TenantSiteSchema.parse({
    schemaVersion: 1,
    brand: { name: "Inmobiliaria Mohr", logo: { light: { cloudinaryId: "tenants/mohr/logo" } } },
    theme: {
      colors: {
        primary: "#0B3D5C",
        onPrimary: "#FFFFFF",
        secondary: "#E8A33D",
        onSecondary: "#1A1A1A",
        background: "#FFFFFF",
        foreground: "#1A1A1A",
        surface: "#F3F5F7",
        tertiary: "#5C7F8F",
        onTertiary: "#000000",
        contrast: "#102A3A",
        onContrast: "#FFFFFF",
      },
    },
    locales: { default: "es", enabled: ["es", "pt"] },
    contact: { phone: "+543434123456", social: {} },
    sections: [
      {
        type: "hero",
        enabled: true,
        props: { headline: { es: "Tu próxima casa en Crespo", pt: "Sua próxima casa" } },
      },
      {
        type: "services",
        enabled: true,
        props: {
          title: { es: "Servicios" },
          items: [{ title: { es: "Tasaciones" }, description: { es: "Valuamos tu propiedad." } }],
        },
      },
      { type: "blog_latest", enabled: false, props: { title: { es: "Del blog" }, maxItems: 3 } },
    ],
    legal: {
      terms: { version: 3, title: { es: "Términos" }, body: { es: "Texto de términos." } },
      privacy: { version: 3, title: { es: "Privacidad" }, body: { es: "Texto de privacidad." } },
    },
  });
}

export function siteDraft(over: Partial<SiteDraftDto> = {}): SiteDraftDto {
  return {
    config: siteConfig(),
    basedOnVersion: 7,
    publishedVersion: 7,
    updatedAt: NOW,
    updatedBy: null,
    hasUnpublishedChanges: true,
    featureIssues: [],
    ...over,
  };
}

export function siteVersion(
  version: number,
  over: Partial<TenantSiteVersionDto> = {},
): TenantSiteVersionDto {
  return {
    version,
    status: "published",
    isCurrent: false,
    restoredFromVersion: null,
    authorId: null,
    createdAt: NOW,
    publishedAt: NOW,
    note: null,
    ...over,
  };
}

export function siteVersions(items: TenantSiteVersionDto[]): SiteVersionListDto {
  return { items, page: 1, pageSize: 20, total: items.length, totalPages: 1 };
}

export function errorItem(n: number, over: Partial<ErrorLogListItemDto> = {}): ErrorLogListItemDto {
  return {
    id: uuid(n),
    fingerprint: `fp-${n}-abcdefgh`,
    source: "site",
    errorType: "TypeError",
    message: "Cannot read properties of undefined (listing.media)",
    route: "/propiedades/[slug]",
    method: "GET",
    release: "a1b2c3d",
    tenant: { id: uuid(2), slug: "piloto-2" },
    count: 37,
    countKnown: true,
    firstSeenAt: "2026-11-13T10:00:00.000Z",
    lastSeenAt: "2026-11-13T13:37:00.000Z",
    status: "open",
    ...over,
  };
}

export function errorDetail(n: number, over: Partial<ErrorLogDetailDto> = {}): ErrorLogDetailDto {
  return {
    ...errorItem(n),
    stack: "TypeError: Cannot read properties of undefined\n    at renderMedia (app.js:10:5)",
    browser: "Chrome 130",
    lastStatusChange: null,
    ...over,
  };
}

export function outboxJob(n: number, over: Partial<OutboxFailedJobDto> = {}): OutboxFailedJobDto {
  return {
    id: uuid(n),
    type: "revalidate",
    tenant: { id: uuid(2), slug: "piloto-2" },
    idempotencyKey: `site:${uuid(2)}:v7:revalidate`,
    attempts: 6,
    lastError: "timeout",
    createdAt: "2026-11-13T09:00:00.000Z",
    failedAt: "2026-11-13T13:00:00.000Z",
    ...over,
  };
}

export function reviewItem(
  n: number,
  over: Partial<CatalogReviewItemDto> = {},
): CatalogReviewItemDto {
  return {
    neighborhood: {
      id: uuid(n),
      name: "Barrio Las Acacias",
      slug: "barrio-las-acacias",
      locality: { id: uuid(80), name: "Crespo" },
      reviewStatus: "pending_review",
      aliasOfId: null,
    },
    path: ["Barrio Las Acacias", "Crespo", "Entre Ríos", "Argentina"],
    createdByTenant: { slug: "inmo-1" },
    createdAt: NOW,
    similar: [
      {
        id: uuid(n + 30),
        kind: "neighborhood",
        name: "Las Acacias",
        path: ["Las Acacias", "Crespo", "Entre Ríos", "Argentina"],
        reviewStatus: "approved",
        similarity: 0.92,
      },
    ],
    ...over,
  };
}
