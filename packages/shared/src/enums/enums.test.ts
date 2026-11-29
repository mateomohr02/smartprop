import { describe, expect, it } from "vitest";
import {
  DB_ROLES,
  EMAIL_DOMAIN_STATUSES,
  EmailDomainStatusSchema,
  DbRoleSchema,
  FEATURE_KEYS,
  FeatureKeySchema,
  ERROR_CODES,
  ERROR_LOG_STATUSES,
  ERROR_SOURCES,
  ErrorLogStatusSchema,
  ErrorSourceSchema,
  ErrorCodeSchema,
  OUTBOX_JOB_STATUSES,
  OUTBOX_JOB_TYPES,
  OutboxJobStatusSchema,
  OutboxJobTypeSchema,
  SUBSCRIPTION_STATUSES,
  SubscriptionStatusSchema,
  TENANT_STATUSES,
  TenantStatusSchema,
  USER_ROLES,
  UserRoleSchema,
  AssignableRoleSchema,
  DEFAULT_LISTING_LOCALE,
  LISTING_CLOSED_REASONS,
  LISTING_LOCALES,
  LISTING_OPERATIONS,
  LISTING_STATUSES,
  LISTING_TRANSITION_TARGETS,
  ListingClosedReasonSchema,
  ListingStatusSchema,
  MEDIA_TYPES,
  PRICE_CURRENCIES,
  TRANSLATION_STATUSES,
} from "./index.js";

describe("enums de dominio", () => {
  it("roles: valores del diccionario (D10)", () => {
    expect([...USER_ROLES]).toEqual(["superadmin", "owner", "admin", "agent"]);
    expect(UserRoleSchema.safeParse("owner").success).toBe(true);
    const bad = UserRoleSchema.safeParse("root");
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues[0]?.message).toBe("El rol no es válido");
  });

  it("roles asignables: el dueño no se asigna", () => {
    expect(AssignableRoleSchema.safeParse("agent").success).toBe(true);
    expect(AssignableRoleSchema.safeParse("owner").success).toBe(false);
    expect(AssignableRoleSchema.safeParse("superadmin").success).toBe(false);
  });

  it("TenantStatus: ciclo de L11", () => {
    expect([...TENANT_STATUSES]).toEqual([
      "provisioning",
      "active",
      "past_due",
      "blocked",
      "site_suspended",
      "canceled",
      "purged",
    ]);
    expect(TenantStatusSchema.safeParse("blocked").success).toBe(true);
    expect(TenantStatusSchema.safeParse("suspended").success).toBe(false);
  });

  it("SubscriptionStatus", () => {
    expect([...SUBSCRIPTION_STATUSES]).toEqual(["active", "past_due", "canceled"]);
    expect(SubscriptionStatusSchema.safeParse("past_due").success).toBe(true);
    expect(SubscriptionStatusSchema.safeParse("blocked").success).toBe(false);
  });

  it("OutboxJobType y OutboxJobStatus", () => {
    expect([...OUTBOX_JOB_TYPES]).toEqual([
      "email",
      "revalidate",
      "admin_alert",
      "export",
      "management_import",
    ]);
    expect(OutboxJobTypeSchema.safeParse("management_import").success).toBe(true);
    expect([...OUTBOX_JOB_STATUSES]).toEqual(["pending", "done", "failed"]);
    expect(OutboxJobTypeSchema.safeParse("revalidate").success).toBe(true);
    expect(OutboxJobTypeSchema.safeParse("sms").success).toBe(false);
    expect(OutboxJobStatusSchema.safeParse("done").success).toBe(true);
    expect(OutboxJobStatusSchema.safeParse("running").success).toBe(false);
  });

  it("DbRole: solo superadmin y system; aggregator no existe en el MVP-A (D20)", () => {
    expect([...DB_ROLES]).toEqual(["superadmin", "system"]);
    expect(DbRoleSchema.safeParse("system").success).toBe(true);
    expect(DbRoleSchema.safeParse("aggregator").success).toBe(false);
  });

  it("ErrorCode: incluye los códigos del brief y ninguno que revele recursos de otro tenant", () => {
    for (const code of [
      "VALIDATION_ERROR",
      "UNAUTHORIZED",
      "FORBIDDEN",
      "NOT_FOUND",
      "SUBSCRIPTION_BLOCKED",
      "FEATURE_NOT_AVAILABLE",
      "RATE_LIMITED",
      "TWO_FACTOR_REQUIRED",
      "INTERNAL_ERROR",
    ]) {
      expect(ErrorCodeSchema.safeParse(code).success).toBe(true);
    }
    expect(ErrorCodeSchema.safeParse("OTHER_TENANT").success).toBe(false);
    expect(ERROR_CODES.some((c) => /TENANT/.test(c))).toBe(false);
  });

  it("enums del inventario: valores de L02 y del diccionario", () => {
    expect([...LISTING_STATUSES]).toEqual(["draft", "published", "paused", "closed"]);
    expect([...LISTING_CLOSED_REASONS]).toEqual(["sold", "rented"]);
    expect([...LISTING_TRANSITION_TARGETS]).toEqual(["published", "paused", "closed"]);
    expect([...LISTING_OPERATIONS]).toEqual(["sale", "rent", "temporary"]);
    expect([...PRICE_CURRENCIES]).toEqual(["ARS", "USD", "EUR", "BRL"]);
    expect([...MEDIA_TYPES]).toEqual(["image", "video", "floorplan", "tour"]);
    expect([...LISTING_LOCALES]).toEqual(["es", "en", "pt"]);
    expect(DEFAULT_LISTING_LOCALE).toBe("es");
    expect([...TRANSLATION_STATUSES]).toEqual(["draft", "approved"]);
    expect(ListingStatusSchema.safeParse("archived").success).toBe(false);
    const bad = ListingClosedReasonSchema.safeParse("donated");
    expect(bad.success).toBe(false);
    if (!bad.success) {
      expect(bad.error.issues[0]?.message).toBe("El motivo de cierre debe ser vendida o alquilada");
    }
  });

  it("ErrorCode: códigos de inventario", () => {
    for (const code of ["PUBLISH_VALIDATION_FAILED", "INVALID_TRANSITION", "LISTING_CLOSED"]) {
      expect(ErrorCodeSchema.safeParse(code).success).toBe(true);
    }
  });

  it("ErrorSource: api, site o panel", () => {
    expect([...ERROR_SOURCES]).toEqual(["api", "site", "panel"]);
    expect(ErrorSourceSchema.safeParse("site").success).toBe(true);
    const bad = ErrorSourceSchema.safeParse("worker");
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues[0]?.message).toBe("El origen del error no es válido");
  });

  it("ErrorLogStatus: open o resolved", () => {
    expect([...ERROR_LOG_STATUSES]).toEqual(["open", "resolved"]);
    expect(ErrorLogStatusSchema.safeParse("resolved").success).toBe(true);
    const bad = ErrorLogStatusSchema.safeParse("closed");
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues[0]?.message).toBe("El estado del error no es válido");
  });
});

describe("enums del sitio público (M4-01)", () => {
  it("FeatureKey: claves que el sitio necesita; `i18n` y `blog` válidas, una desconocida no", () => {
    expect([...FEATURE_KEYS]).toEqual([
      "blog",
      "i18n",
      "metrics.segmented",
      "metrics.funnel",
      "search.unmet.full",
      "management",
      "market.report",
      "visitor.alerts",
      "ai",
      "custom.priority",
    ]);
    expect(FeatureKeySchema.safeParse("i18n").success).toBe(true);
    const bad = FeatureKeySchema.safeParse("ia.traduccion");
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues[0]?.message).toBe("La funcionalidad no es válida");
  });

  it("ErrorCode: LISTING_GONE (410) es un código válido y no se confunde con NOT_FOUND", () => {
    expect(ErrorCodeSchema.safeParse("LISTING_GONE").success).toBe(true);
    expect(ErrorCodeSchema.safeParse("GONE").success).toBe(false);
    expect(ERROR_CODES).toContain("NOT_FOUND");
  });
});

describe("EmailDomainStatus", () => {
  it("unverified | verified", () => {
    expect([...EMAIL_DOMAIN_STATUSES]).toEqual(["unverified", "verified"]);
    expect(EmailDomainStatusSchema.safeParse("verified").success).toBe(true);
    expect(EmailDomainStatusSchema.safeParse("pending").success).toBe(false);
  });
});
