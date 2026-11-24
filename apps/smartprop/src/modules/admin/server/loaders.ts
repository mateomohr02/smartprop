import "server-only";
import {
  AdminPlanListDtoSchema,
  AdminTenantDetailDtoSchema,
  AdminTenantListDtoSchema,
  CatalogReviewListDtoSchema,
  ChargeListDtoSchema,
  ErrorLogDetailDtoSchema,
  ErrorLogListDtoSchema,
  ExportListDtoSchema,
  OnboardingChecklistDtoSchema,
  OnboardingRunDtoSchema,
  OutboxFailedListDtoSchema,
  SiteDraftDtoSchema,
  SiteVersionListDtoSchema,
  type AdminPlanListDto,
  type AdminTenantDetailDto,
  type AdminTenantListDto,
  type CatalogReviewListDto,
  type ChargeListDto,
  type ErrorLogDetailDto,
  type ErrorLogListDto,
  type ExportListDto,
  type OnboardingChecklistDto,
  type OnboardingRunDto,
  type OutboxFailedListDto,
  type SiteDraftDto,
  type SiteVersionListDto,
} from "@smartprop/shared";
import { ApiError } from "@/lib/api/errors";
import { authedRequest } from "@/lib/api/server/authed";

/**
 * Lecturas del backoffice (Server Components) por el cliente autenticado. La sesion del superadmin vive en cookies
 * httpOnly; la API decide el rol y el 2FA en cada pedido. El superadmin NUNCA pide contactos, leads ni usuarios:
 * ninguna de estas rutas los devuelve (SEC-15), y aca no se agrega ninguna que lo haga.
 */

export type Loaded<T> = { ok: true; data: T } | { ok: false; statusCode: number };

/** Atrapa solo los errores de la API: un redirect (sesion, 2FA) tiene que seguir de largo. */
async function load<T>(read: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, data: await read() };
  } catch (error) {
    if (error instanceof ApiError) return { ok: false, statusCode: error.statusCode };
    throw error;
  }
}

export function loadTenants(
  queryString: string,
  returnTo: string,
): Promise<Loaded<AdminTenantListDto>> {
  return load(() =>
    authedRequest(`/admin/tenants${queryString}`, {
      schema: AdminTenantListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadTenant(id: string, returnTo: string): Promise<Loaded<AdminTenantDetailDto>> {
  return load(() =>
    authedRequest(`/admin/tenants/${id}`, {
      schema: AdminTenantDetailDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadOnboardingRun(
  id: string,
  returnTo: string,
): Promise<Loaded<OnboardingRunDto | null>> {
  return load(() =>
    authedRequest(`/admin/tenants/${id}/onboarding`, {
      schema: OnboardingRunDtoSchema.nullable(),
      context: "render",
      returnTo,
    }),
  );
}

export function loadChecklist(
  id: string,
  returnTo: string,
): Promise<Loaded<OnboardingChecklistDto>> {
  return load(() =>
    authedRequest(`/admin/tenants/${id}/checklist`, {
      schema: OnboardingChecklistDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadSiteDraft(id: string, returnTo: string): Promise<Loaded<SiteDraftDto>> {
  return load(() =>
    authedRequest(`/admin/tenants/${id}/site/draft`, {
      schema: SiteDraftDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadSiteVersions(
  id: string,
  queryString: string,
  returnTo: string,
): Promise<Loaded<SiteVersionListDto>> {
  return load(() =>
    authedRequest(`/admin/tenants/${id}/site/versions${queryString}`, {
      schema: SiteVersionListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadCatalogReviews(
  queryString: string,
  returnTo: string,
): Promise<Loaded<CatalogReviewListDto>> {
  return load(() =>
    authedRequest(`/admin/catalog/reviews${queryString}`, {
      schema: CatalogReviewListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadErrors(
  queryString: string,
  returnTo: string,
): Promise<Loaded<ErrorLogListDto>> {
  return load(() =>
    authedRequest(`/admin/errors${queryString}`, {
      schema: ErrorLogListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadError(id: string, returnTo: string): Promise<Loaded<ErrorLogDetailDto>> {
  return load(() =>
    authedRequest(`/admin/errors/${id}`, {
      schema: ErrorLogDetailDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadFailedJobs(
  queryString: string,
  returnTo: string,
): Promise<Loaded<OutboxFailedListDto>> {
  return load(() =>
    authedRequest(`/admin/outbox${queryString}`, {
      schema: OutboxFailedListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

/** `GET /admin/tenants/:id/charges`: cobros de la inmobiliaria (configuracion y prorrateos), el mas nuevo primero. */
export function loadTenantCharges(
  tenantId: string,
  returnTo: string,
): Promise<Loaded<ChargeListDto>> {
  return load(() =>
    authedRequest(`/admin/tenants/${tenantId}/charges`, {
      schema: ChargeListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

/** `GET /admin/plans`: planes con su `id` y los dos aranceles de configuracion (solo el superadmin los recibe). */
export function loadAdminPlans(returnTo: string): Promise<Loaded<AdminPlanListDto>> {
  return load(() =>
    authedRequest("/admin/plans", { schema: AdminPlanListDtoSchema, context: "render", returnTo }),
  );
}

/** `GET /admin/tenants/:id/exports`: los 20 pedidos mas recientes (sin URL firmada ni contenido). */
export function loadExports(tenantId: string, returnTo: string): Promise<Loaded<ExportListDto>> {
  return load(() =>
    authedRequest(`/admin/tenants/${tenantId}/exports`, {
      schema: ExportListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}
