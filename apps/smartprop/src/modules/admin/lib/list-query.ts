import {
  AdminTenantListQuerySchema,
  EMAIL_DOMAIN_STATUSES,
  ERROR_LOG_STATUSES,
  ERROR_SOURCES,
  ErrorLogListQuerySchema,
  OUTBOX_JOB_TYPES,
  OutboxFailedListQuerySchema,
  PLAN_SLUGS,
  TENANT_STATUSES,
  type AdminTenantListQuery,
  type EmailDomainStatus,
  type ErrorLogListQuery,
  type ErrorLogStatus,
  type ErrorSource,
  type OutboxFailedListQuery,
  type OutboxJobType,
  type PlanSlug,
  type TenantStatus,
} from "@smartprop/shared";

/**
 * Filtros de las listas del backoffice tal como viajan en la URL (se pueden compartir y el boton "atras" funciona).
 * La URL es entrada no confiable: un valor invalido se ignora y no rompe la pantalla.
 */

type RawSearch = Record<string, string | string[] | undefined>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Argentina no tiene horario de verano: el dia local empieza a las 03:00 UTC (unica region del MVP-A). */
const AR_OFFSET_HOURS = 3;

function dayStartUtc(day: string): string | null {
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isNaN(ms) ? null : new Date(ms + AR_OFFSET_HOURS * 3_600_000).toISOString();
}

function dayEndUtc(day: string): string | null {
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isNaN(ms)
    ? null
    : new Date(ms + (24 + AR_OFFSET_HOURS) * 3_600_000 - 1).toISOString();
}

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

function pageOf(raw: string): string | null {
  return /^\d{1,6}$/.test(raw) && Number(raw) >= 1 ? raw : null;
}

function queryText(params: URLSearchParams): string {
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

/* ------------------------------------------------------------------------------------------------------------
 * B1 · Inmobiliarias.
 * ---------------------------------------------------------------------------------------------------------- */

export interface TenantFilters {
  q: string;
  status: TenantStatus | "";
  plan: PlanSlug | "";
  wave: "0" | "1" | "";
  email: EmailDomainStatus | "";
}

const EMPTY_TENANT_FILTERS: TenantFilters = { q: "", status: "", plan: "", wave: "", email: "" };

export interface ParsedTenantSearch {
  filters: TenantFilters;
  page: number;
  query: AdminTenantListQuery;
  /** Algun parametro de la URL no era valido y se ignoro. */
  ignored: boolean;
}

export function parseTenantSearch(raw: RawSearch): ParsedTenantSearch {
  const filters: TenantFilters = { ...EMPTY_TENANT_FILTERS };
  const input: Record<string, string> = {};
  let ignored = false;

  const q = first(raw.q);
  if (q !== "" && q.length <= 80) {
    filters.q = q;
    input.search = q;
  } else if (q !== "") ignored = true;

  const status = first(raw.estado);
  if ((TENANT_STATUSES as readonly string[]).includes(status)) {
    filters.status = status as TenantStatus;
    input.status = status;
  } else if (status !== "") ignored = true;

  const plan = first(raw.plan);
  if ((PLAN_SLUGS as readonly string[]).includes(plan)) {
    filters.plan = plan as PlanSlug;
    input.planSlug = plan;
  } else if (plan !== "") ignored = true;

  const wave = first(raw.tanda);
  if (wave === "0" || wave === "1") {
    filters.wave = wave;
    input.wave = wave;
  } else if (wave !== "") ignored = true;

  const email = first(raw.email);
  if ((EMAIL_DOMAIN_STATUSES as readonly string[]).includes(email)) {
    filters.email = email as EmailDomainStatus;
    input.emailDomainStatus = email;
  } else if (email !== "") ignored = true;

  const page = pageOf(first(raw.pagina));
  if (page) input.page = page;
  else if (first(raw.pagina) !== "") ignored = true;

  const parsed = AdminTenantListQuerySchema.safeParse(input);
  const query = parsed.success ? parsed.data : AdminTenantListQuerySchema.parse({});
  return {
    filters: parsed.success ? filters : { ...EMPTY_TENANT_FILTERS },
    page: query.page,
    query,
    ignored: ignored || !parsed.success,
  };
}

export function apiTenantQuery(query: AdminTenantListQuery): string {
  const params = new URLSearchParams();
  if (query.search) params.set("search", query.search);
  if (query.status) params.set("status", query.status);
  if (query.planSlug) params.set("planSlug", query.planSlug);
  if (query.wave !== undefined) params.set("wave", String(query.wave));
  if (query.emailDomainStatus) params.set("emailDomainStatus", query.emailDomainStatus);
  if (query.page > 1) params.set("page", String(query.page));
  return queryText(params);
}

export function tenantsHref(filters: Partial<TenantFilters>, page = 1): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.status) params.set("estado", filters.status);
  if (filters.plan) params.set("plan", filters.plan);
  if (filters.wave) params.set("tanda", filters.wave);
  if (filters.email) params.set("email", filters.email);
  if (page > 1) params.set("pagina", String(page));
  return queryText(params);
}

export function hasTenantFilters(filters: TenantFilters): boolean {
  return Object.values(filters).some((value) => value !== "");
}

/* ------------------------------------------------------------------------------------------------------------
 * B3 · Revision: tres secciones en una pantalla, cada una con su pagina y sus filtros en la URL.
 * ---------------------------------------------------------------------------------------------------------- */

export interface ReviewFilters {
  /** Pagina de ubicaciones pendientes. */
  locationsPage: number;
  /** Errores. */
  errorQ: string;
  errorStatus: ErrorLogStatus;
  errorSource: ErrorSource | "";
  /** `sin` = errores sin inmobiliaria; si no, el id de una inmobiliaria. */
  errorTenant: string;
  /** Dias `AAAA-MM-DD` (zona de Argentina) que acotan la ultima vez del error. */
  errorFrom: string;
  errorTo: string;
  errorsPage: number;
  /** Envios fallidos. */
  outboxType: OutboxJobType | "";
  outboxPage: number;
}

export interface ParsedReviewSearch {
  filters: ReviewFilters;
  errorQuery: ErrorLogListQuery;
  outboxQuery: OutboxFailedListQuery;
}

function pageNumber(raw: string): number {
  const page = pageOf(raw);
  return page ? Number(page) : 1;
}

export function parseReviewSearch(raw: RawSearch): ParsedReviewSearch {
  const filters: ReviewFilters = {
    locationsPage: pageNumber(first(raw.ub_pagina)),
    errorQ: "",
    errorStatus: "open",
    errorSource: "",
    errorTenant: "",
    errorFrom: "",
    errorTo: "",
    errorsPage: pageNumber(first(raw.pagina)),
    outboxType: "",
    outboxPage: pageNumber(first(raw.env_pagina)),
  };
  const errorInput: Record<string, string> = {};
  const outboxInput: Record<string, string> = {};

  const q = first(raw.q);
  if (q !== "" && q.length <= 80) {
    filters.errorQ = q;
    errorInput.search = q;
  }
  const status = first(raw.estado);
  if ((ERROR_LOG_STATUSES as readonly string[]).includes(status)) {
    filters.errorStatus = status as ErrorLogStatus;
  }
  errorInput.status = filters.errorStatus;
  const source = first(raw.app);
  if ((ERROR_SOURCES as readonly string[]).includes(source)) {
    filters.errorSource = source as ErrorSource;
    errorInput.source = source;
  }
  const tenant = first(raw.inmobiliaria);
  if (tenant === "sin") {
    filters.errorTenant = "sin";
    errorInput.withoutTenant = "true";
  } else if (UUID.test(tenant)) {
    filters.errorTenant = tenant;
    errorInput.tenantId = tenant;
  }
  const from = first(raw.desde);
  const to = first(raw.hasta);
  if (DAY.test(from) && dayStartUtc(from) !== null) {
    filters.errorFrom = from;
    errorInput.from = dayStartUtc(from) as string;
  }
  if (DAY.test(to) && dayEndUtc(to) !== null) {
    filters.errorTo = to;
    errorInput.to = dayEndUtc(to) as string;
  }
  if (filters.errorsPage > 1) errorInput.page = String(filters.errorsPage);

  const type = first(raw.env_tipo);
  if ((OUTBOX_JOB_TYPES as readonly string[]).includes(type)) {
    filters.outboxType = type as OutboxJobType;
    outboxInput.type = type;
  }
  if (filters.outboxPage > 1) outboxInput.page = String(filters.outboxPage);

  let errorParsed = ErrorLogListQuerySchema.safeParse(errorInput);
  if (!errorParsed.success && (errorInput.from || errorInput.to)) {
    // Rango invertido o de mas de 90 dias: se descartan las fechas y se muestran los errores sin acotar.
    delete errorInput.from;
    delete errorInput.to;
    filters.errorFrom = "";
    filters.errorTo = "";
    errorParsed = ErrorLogListQuerySchema.safeParse(errorInput);
  }
  const outboxParsed = OutboxFailedListQuerySchema.safeParse(outboxInput);
  return {
    filters,
    errorQuery: errorParsed.success ? errorParsed.data : ErrorLogListQuerySchema.parse({}),
    outboxQuery: outboxParsed.success ? outboxParsed.data : OutboxFailedListQuerySchema.parse({}),
  };
}

export function apiErrorQuery(query: ErrorLogListQuery): string {
  const params = new URLSearchParams();
  params.set("status", query.status);
  if (query.search) params.set("search", query.search);
  if (query.source) params.set("source", query.source);
  if (query.tenantId) params.set("tenantId", query.tenantId);
  if (query.withoutTenant === true) params.set("withoutTenant", "true");
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  if (query.page > 1) params.set("page", String(query.page));
  return queryText(params);
}

export function apiOutboxQuery(query: OutboxFailedListQuery): string {
  const params = new URLSearchParams();
  params.set("status", "failed");
  if (query.type) params.set("type", query.type);
  if (query.page > 1) params.set("page", String(query.page));
  return queryText(params);
}

export function apiLocationsQuery(page: number): string {
  return page > 1 ? `?page=${page}` : "";
}

/** Enlace de B3 con los filtros y paginas pedidos (todas las secciones conservan su estado). */
export function reviewHref(filters: Partial<ReviewFilters>): string {
  const params = new URLSearchParams();
  if (filters.locationsPage && filters.locationsPage > 1) {
    params.set("ub_pagina", String(filters.locationsPage));
  }
  if (filters.errorQ) params.set("q", filters.errorQ);
  if (filters.errorStatus && filters.errorStatus !== "open") {
    params.set("estado", filters.errorStatus);
  }
  if (filters.errorSource) params.set("app", filters.errorSource);
  if (filters.errorTenant) params.set("inmobiliaria", filters.errorTenant);
  if (filters.errorFrom) params.set("desde", filters.errorFrom);
  if (filters.errorTo) params.set("hasta", filters.errorTo);
  if (filters.errorsPage && filters.errorsPage > 1)
    params.set("pagina", String(filters.errorsPage));
  if (filters.outboxType) params.set("env_tipo", filters.outboxType);
  if (filters.outboxPage && filters.outboxPage > 1) {
    params.set("env_pagina", String(filters.outboxPage));
  }
  return queryText(params);
}

export function hasErrorFilters(filters: ReviewFilters): boolean {
  return (
    filters.errorQ !== "" ||
    filters.errorStatus !== "open" ||
    filters.errorSource !== "" ||
    filters.errorTenant !== "" ||
    filters.errorFrom !== "" ||
    filters.errorTo !== ""
  );
}

export function isUuid(value: string): boolean {
  return UUID.test(value);
}
