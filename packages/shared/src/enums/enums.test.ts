import { describe, expect, it } from "vitest";
import {
  DB_ROLES,
  DbRoleSchema,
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
    expect([...OUTBOX_JOB_TYPES]).toEqual(["email", "revalidate", "admin_alert"]);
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
