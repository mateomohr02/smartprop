import { z } from "zod";
import { CONTROL_CHARS } from "../common/text.schema.js";
import type { BlockReason } from "../enums/block-reason.enum.js";
import type { EmailDomainStatus } from "../enums/email-domain-status.enum.js";
import type { ErrorCode } from "../enums/error-code.enum.js";
import type { FieldError } from "../http/api-response.schema.js";
import type { TenantStatus } from "../enums/tenant-status.enum.js";
import { pendingChecklistItems } from "./checklist.js";
import type { OnboardingChecklistItem, ChecklistItemStatus } from "../enums/onboarding.enum.js";
import { summarizeOnboarding, type OnboardingSteps } from "./onboarding.js";
import type { SmokeResult } from "./smoke.js";

/**
 * Cambio de estado MANUAL del tenant por el superadmin (arquitectura `PUT /admin/tenants/:id`; diccionario:
 * `Tenant.status` "lo cambia solo el job de suscripciones o el superadmin"). El motivo es siempre
 * `admin_action` (`BlockReason`) más una nota obligatoria que queda en el `AuditLog`.
 *
 * Los estados que mueven el pago (`past_due`) o la retención (`purged`) y el inicial (`provisioning`) NO se
 * pueden fijar a mano. `canceled` no vuelve por acá: se recontrata (`recontracted` + `onboard`, L11).
 * La matriz es una PROPUESTA (ver informe de M9-01).
 */
export const ADMIN_SETTABLE_STATUSES = ["active", "blocked", "site_suspended", "canceled"] as const;
export type AdminSettableStatus = (typeof ADMIN_SETTABLE_STATUSES)[number];

export const ADMIN_STATUS_CHANGES: Readonly<Record<TenantStatus, readonly AdminSettableStatus[]>> =
  {
    provisioning: ["active", "canceled"],
    active: ["blocked", "site_suspended", "canceled"],
    past_due: ["active", "blocked", "site_suspended", "canceled"],
    blocked: ["active", "site_suspended", "canceled"],
    site_suspended: ["active", "blocked", "canceled"],
    canceled: [],
    purged: [],
  };

export const STATUS_CHANGE_NOTE_MIN = 10;
export const STATUS_CHANGE_NOTE_MAX = 500;

/** `POST /admin/tenants/:id/status`. Estricto: sin `tenantId` (sale de la ruta). */
export const AdminChangeTenantStatusSchema = z.strictObject({
  to: z.enum(ADMIN_SETTABLE_STATUSES, "El estado de destino no es válido"),
  reason: z.literal("admin_action", "El motivo debe ser admin_action").default("admin_action"),
  note: z
    .string("Indicá el motivo del cambio")
    .trim()
    .min(STATUS_CHANGE_NOTE_MIN, `Explicá el motivo (mínimo ${STATUS_CHANGE_NOTE_MIN} caracteres)`)
    .max(
      STATUS_CHANGE_NOTE_MAX,
      `El motivo no puede superar los ${STATUS_CHANGE_NOTE_MAX} caracteres`,
    )
    .refine(
      (v) => !CONTROL_CHARS.test(v.replace(/[\r\n\t]/g, " ")),
      "El motivo contiene caracteres no permitidos",
    ),
});
export type AdminChangeTenantStatus = z.infer<typeof AdminChangeTenantStatusSchema>;

/* ---------------------------------------------------------------------------------------------------------
 * Compuerta de activación: `provisioning` -> `active` (D1.5, L09, NF-06).
 * ------------------------------------------------------------------------------------------------------- */

/**
 * Qué falta para activar un tenant nuevo (L09): dominio propio cargado, los pasos de `onboard` terminados, la
 * checklist guiada resuelta, el dominio de email verificado (salvo que se marque "no aplica") y el smoke test de
 * onboarding verde.
 */
export const ACTIVATION_BLOCKERS = [
  "domain_missing",
  "onboarding_incomplete",
  "checklist_incomplete",
  "email_domain_unverified",
  "smoke_not_passed",
] as const;
export type ActivationBlocker = (typeof ACTIVATION_BLOCKERS)[number];

const BLOCKER_MESSAGES: Readonly<Record<ActivationBlocker, string>> = {
  domain_missing: "Falta el dominio propio de la inmobiliaria",
  onboarding_incomplete: "El script onboard no terminó todos sus pasos",
  checklist_incomplete: "Quedan ítems pendientes en la checklist de DNS, email y Search Console",
  email_domain_unverified: "El dominio de email todavía no está verificado",
  smoke_not_passed: "El smoke test de onboarding no está en verde",
};

export interface ActivationInput {
  domain: string | null;
  onboardingSteps: OnboardingSteps;
  checklist: readonly { item: OnboardingChecklistItem; status: ChecklistItemStatus }[];
  emailDomainStatus: EmailDomainStatus;
  smoke: SmokeResult | null;
}

export type ActivationCheck = { ok: true } | { ok: false; blockers: ActivationBlocker[] };

/** ¿Se puede pasar de `provisioning` a `active`? Devuelve TODOS los bloqueos (no solo el primero). */
export function checkTenantActivation(input: ActivationInput): ActivationCheck {
  const blockers: ActivationBlocker[] = [];
  if (input.domain === null || input.domain.trim() === "") blockers.push("domain_missing");
  if (summarizeOnboarding(input.onboardingSteps).status !== "succeeded") {
    blockers.push("onboarding_incomplete");
  }
  if (pendingChecklistItems(input.checklist).length > 0) blockers.push("checklist_incomplete");
  const emailItem = input.checklist.find((r) => r.item === "email_domain_verified");
  const emailNotApplicable = emailItem?.status === "not_applicable";
  if (input.emailDomainStatus !== "verified" && !emailNotApplicable) {
    blockers.push("email_domain_unverified");
  }
  if (!(input.smoke !== null && input.smoke.profile === "onboarding" && input.smoke.passed)) {
    blockers.push("smoke_not_passed");
  }
  return blockers.length === 0 ? { ok: true } : { ok: false, blockers };
}

/** Errores de campo del 409 `ACTIVATION_BLOCKED`: uno por bloqueo. */
export function activationBlockersToFieldErrors(
  blockers: readonly ActivationBlocker[],
): FieldError[] {
  return blockers.map((code) => ({ field: "status", message: BLOCKER_MESSAGES[code], code }));
}

/* ---------------------------------------------------------------------------------------------------------
 * Chequeo del cambio manual.
 * ------------------------------------------------------------------------------------------------------- */

export type AdminStatusChangeCheck =
  | { ok: true; next: AdminSettableStatus; changed: boolean }
  | { ok: false; code: Extract<ErrorCode, "INVALID_TRANSITION"> }
  | { ok: false; code: Extract<ErrorCode, "ACTIVATION_BLOCKED">; blockers: ActivationBlocker[] };

/**
 * Evalúa el cambio manual de `from` a `to`. Si el estado de origen es `provisioning` y el destino `active`, la
 * compuerta de activación debe pasar (`activation` es obligatoria en ese caso: si falta, se trata como
 * bloqueado). Repetir el estado actual no es una arista (`INVALID_TRANSITION`).
 */
export function checkAdminStatusChange(input: {
  from: TenantStatus;
  to: AdminSettableStatus;
  activation?: ActivationCheck;
}): AdminStatusChangeCheck {
  const { from, to } = input;
  if (!ADMIN_STATUS_CHANGES[from].includes(to)) return { ok: false, code: "INVALID_TRANSITION" };
  if (from === "provisioning" && to === "active") {
    const activation = input.activation ?? {
      ok: false as const,
      blockers: [...ACTIVATION_BLOCKERS],
    };
    if (!activation.ok) {
      return { ok: false, code: "ACTIVATION_BLOCKED", blockers: activation.blockers };
    }
  }
  return { ok: true, next: to, changed: true };
}

/**
 * Motivo (`BlockReason`) que se persiste con un cambio manual hacia un estado que limita el panel; `null` al
 * volver a `active` (se limpia). Hoy `TENANT_ACCESS` no distingue el bloqueo por admin del de pago: ver informe.
 */
export function reasonForAdminStatus(to: AdminSettableStatus): BlockReason | null {
  return to === "active" ? null : "admin_action";
}
