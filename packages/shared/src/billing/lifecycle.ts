import type { BlockReason } from "../enums/block-reason.enum.js";
import type { ErrorCode } from "../enums/error-code.enum.js";
import type { PaymentStatus } from "../enums/payment-status.enum.js";
import type { SubscriptionLifecycleEvent } from "../enums/subscription-lifecycle-event.enum.js";
import type { SubscriptionStatus } from "../enums/subscription-status.enum.js";
import type { TenantStatus } from "../enums/tenant-status.enum.js";
import { addDays, toDayKey, type DayKey } from "../metrics/day-key.js";

/**
 * Ciclo de vida del tenant por suscripción (L11, D11). Funciones puras: no leen el reloj ni la base; el
 * llamador pasa `now` (el `Clock` inyectado) y `timezone` (`Tenant.timezone`). Los días se cuentan en días
 * del calendario de esa zona (D18), no en bloques de 24 h.
 *
 * Eje de tiempo: el "día 0" es el primer día SIN cobertura, es decir `currentPeriodEnd + 1` (el período
 * pagado cubre hasta `currentPeriodEnd` inclusive). Mientras no haya un pago aprobado `currentPeriodEnd` no
 * cambia, así que todos los plazos salen de él y no hace falta guardar una fecha aparte.
 */

/** Plazos de D11, en días desde el día 0. El período de gracia (panel usable con aviso) es de 0 a 6. */
export const SUBSCRIPTION_DEADLINE_DAYS = {
  panelBlock: 7,
  siteSuspension: 15,
  cancellation: 30,
  purge: 180,
} as const;

/** Días de gracia: con el cobro vencido el panel sigue operativo hasta el día 7 (`blocked`). */
export const GRACE_PERIOD_DAYS = SUBSCRIPTION_DEADLINE_DAYS.panelBlock;

/* ---------------------------------------------------------------------------------------------------------
 * Aristas de L11.
 * ------------------------------------------------------------------------------------------------------- */

/**
 * Aristas permitidas, por estado y evento. `payment_registered` en `active` es una renovación normal
 * (se queda en `active`). Desde `canceled` solo se vuelve por `recontracted` (se corre `onboard`).
 */
export const LIFECYCLE_TRANSITIONS: Readonly<
  Record<TenantStatus, Partial<Record<SubscriptionLifecycleEvent, TenantStatus>>>
> = {
  provisioning: { onboarding_completed: "active" },
  active: { payment_overdue: "past_due", payment_registered: "active" },
  past_due: { payment_registered: "active", panel_block_due: "blocked" },
  blocked: { payment_registered: "active", site_suspension_due: "site_suspended" },
  site_suspended: { payment_registered: "active", cancellation_due: "canceled" },
  canceled: { recontracted: "active", purge_due: "purged" },
  purged: {},
};

export type SubscriptionTransitionCheck =
  | { ok: true; next: TenantStatus; changed: boolean }
  | { ok: false; code: Extract<ErrorCode, "INVALID_TRANSITION"> };

/**
 * Evalúa un evento sobre el estado actual del tenant: el nuevo estado, o `INVALID_TRANSITION` si L11 no tiene
 * esa arista (p. ej. `purged` no sale a ningún lado; `canceled` no vuelve por un simple pago).
 */
export function checkSubscriptionTransition(
  from: TenantStatus,
  event: SubscriptionLifecycleEvent,
): SubscriptionTransitionCheck {
  const next = LIFECYCLE_TRANSITIONS[from][event];
  if (next === undefined) return { ok: false, code: "INVALID_TRANSITION" };
  return { ok: true, next, changed: next !== from };
}

/**
 * Estado de `Subscription.status` (`active | past_due | canceled`) que le corresponde a un estado del tenant:
 * `blocked` y `site_suspended` siguen siendo una suscripción impaga (`past_due`); `purged` es `canceled`.
 */
export function subscriptionStatusFor(tenantStatus: TenantStatus): SubscriptionStatus {
  switch (tenantStatus) {
    case "provisioning":
    case "active":
      return "active";
    case "past_due":
    case "blocked":
    case "site_suspended":
      return "past_due";
    case "canceled":
    case "purged":
      return "canceled";
  }
}

/* ---------------------------------------------------------------------------------------------------------
 * Plazos por tiempo.
 * ------------------------------------------------------------------------------------------------------- */

export interface OverdueSchedule {
  /** Día 0: primer día sin cobertura (`currentPeriodEnd + 1`). */
  overdueSince: DayKey;
  panelBlockOn: DayKey;
  siteSuspensionOn: DayKey;
  cancellationOn: DayKey;
  purgeOn: DayKey;
}

/** Fechas de cada hito de D11 para un período que vence en `currentPeriodEnd`. */
export function overdueSchedule(currentPeriodEnd: DayKey): OverdueSchedule {
  const overdueSince = addDays(currentPeriodEnd, 1);
  return {
    overdueSince,
    panelBlockOn: addDays(overdueSince, SUBSCRIPTION_DEADLINE_DAYS.panelBlock),
    siteSuspensionOn: addDays(overdueSince, SUBSCRIPTION_DEADLINE_DAYS.siteSuspension),
    cancellationOn: addDays(overdueSince, SUBSCRIPTION_DEADLINE_DAYS.cancellation),
    purgeOn: addDays(overdueSince, SUBSCRIPTION_DEADLINE_DAYS.purge),
  };
}

const MS_PER_DAY = 86_400_000;

function dayNumber(day: DayKey): number {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return Math.round(Date.UTC(y, m - 1, d) / MS_PER_DAY);
}

/** Días del calendario (en `timezone`) desde el día 0. Negativo = todavía hay cobertura. */
export function daysSinceOverdue(currentPeriodEnd: DayKey, now: Date, timezone: string): number {
  return (
    dayNumber(toDayKey(now, timezone)) - dayNumber(overdueSchedule(currentPeriodEnd).overdueSince)
  );
}

/** Qué evento de plazo vence en cada estado y a partir de qué día. */
const DEADLINE_RULES: Readonly<
  Partial<Record<TenantStatus, { event: SubscriptionLifecycleEvent; fromDay: number }>>
> = {
  active: { event: "payment_overdue", fromDay: 0 },
  past_due: { event: "panel_block_due", fromDay: SUBSCRIPTION_DEADLINE_DAYS.panelBlock },
  blocked: { event: "site_suspension_due", fromDay: SUBSCRIPTION_DEADLINE_DAYS.siteSuspension },
  site_suspended: { event: "cancellation_due", fromDay: SUBSCRIPTION_DEADLINE_DAYS.cancellation },
  canceled: { event: "purge_due", fromDay: SUBSCRIPTION_DEADLINE_DAYS.purge },
};

export interface LifecycleStep {
  event: SubscriptionLifecycleEvent;
  from: TenantStatus;
  to: TenantStatus;
}

export interface LifecycleByTime {
  /** Transiciones a aplicar, en orden. Vacío si no vence ningún plazo. */
  steps: LifecycleStep[];
  /** Estado final tras aplicar todos los pasos (o el actual si no hay pasos). */
  final: TenantStatus;
}

/**
 * Qué plazos de L11 ya vencieron para un tenant a la fecha `now`. El job diario aplica los `steps` en orden,
 * uno por transacción, y encola los avisos de cada uno. Si el job estuvo caído varios días, devuelve todos los
 * pasos pendientes (`past_due -> blocked -> site_suspended`) para que ninguno se saltee (cada aviso tiene su
 * clave de idempotencia). `currentPeriodEnd = null` (piloto sin costo, D11) nunca vence.
 * `provisioning` y `purged` no tienen plazos.
 */
export function evaluateLifecycleByTime(input: {
  status: TenantStatus;
  currentPeriodEnd: DayKey | null;
  now: Date;
  timezone: string;
}): LifecycleByTime {
  const { status, currentPeriodEnd, now, timezone } = input;
  if (currentPeriodEnd === null) return { steps: [], final: status };
  const elapsed = daysSinceOverdue(currentPeriodEnd, now, timezone);
  const steps: LifecycleStep[] = [];
  let current = status;
  for (;;) {
    const rule = DEADLINE_RULES[current];
    if (rule === undefined || elapsed < rule.fromDay) break;
    const check = checkSubscriptionTransition(current, rule.event);
    if (!check.ok) break;
    steps.push({ event: rule.event, from: current, to: check.next });
    current = check.next;
  }
  return { steps, final: current };
}

/* ---------------------------------------------------------------------------------------------------------
 * Pagos y reactivación.
 * ------------------------------------------------------------------------------------------------------- */

/**
 * Qué evento provoca un pago ya CONSULTADO a la API de MP (`status` normalizado) sobre un tenant:
 *  - `approved` en `active`, `past_due`, `blocked` o `site_suspended` -> `payment_registered`;
 *  - todo lo demás -> `null`: un pago `rejected`, `pending`, `cancelled`, `refunded` o `charged_back` NO
 *    cambia ningún estado (SEC-03). Un pago aprobado sobre un tenant `canceled` tampoco reactiva por sí
 *    solo: la reactivación es `recontracted` y corre `onboard` (L11); la API lo deja para revisión.
 */
export function lifecycleEventForPayment(
  paymentStatus: PaymentStatus,
  tenantStatus: TenantStatus,
): SubscriptionLifecycleEvent | null {
  if (paymentStatus !== "approved") return null;
  return LIFECYCLE_TRANSITIONS[tenantStatus].payment_registered === undefined
    ? null
    : "payment_registered";
}

export type ReactivationCheck =
  | {
      ok: true;
      event: Extract<SubscriptionLifecycleEvent, "payment_registered" | "recontracted">;
      next: "active";
    }
  | {
      ok: false;
      code: Extract<ErrorCode, "INVALID_TRANSITION">;
      reason: "not_reactivable" | "window_expired";
    };

/**
 * ¿Puede un tenant volver a `active`? `past_due`, `blocked` y `site_suspended` por un pago registrado;
 * `canceled` por recontratación solo ANTES del día 180 (recupera datos y métricas, con hueco). `active`,
 * `provisioning` y `purged` no se "reactivan". Pasado el día 180 sin que el job haya corrido, la ventana ya
 * venció igual (`window_expired`).
 */
export function checkReactivation(input: {
  status: TenantStatus;
  currentPeriodEnd: DayKey | null;
  now: Date;
  timezone: string;
}): ReactivationCheck {
  const { status, currentPeriodEnd, now, timezone } = input;
  if (status === "past_due" || status === "blocked" || status === "site_suspended") {
    return { ok: true, event: "payment_registered", next: "active" };
  }
  if (status !== "canceled")
    return { ok: false, code: "INVALID_TRANSITION", reason: "not_reactivable" };
  if (
    currentPeriodEnd !== null &&
    daysSinceOverdue(currentPeriodEnd, now, timezone) >= SUBSCRIPTION_DEADLINE_DAYS.purge
  ) {
    return { ok: false, code: "INVALID_TRANSITION", reason: "window_expired" };
  }
  return { ok: true, event: "recontracted", next: "active" };
}

/* ---------------------------------------------------------------------------------------------------------
 * Bloqueo del tenant (D11, H1 de D21).
 * ------------------------------------------------------------------------------------------------------- */

/** `full`: todo el panel; `payment_only`: solo la pantalla de pago dentro de `/panel` (H1); `none`: sin acceso. */
export type PanelAccess = "full" | "payment_only" | "none";
/** `online`; `suspended`: 503 + `Retry-After` con el teléfono de la inmobiliaria; `not_live`: sin sitio. */
export type SiteAccess = "online" | "suspended" | "not_live";

export interface TenantAccess {
  panel: PanelAccess;
  site: SiteAccess;
  /** La carga de métricas sigue hasta que se suspende el sitio (día 15). */
  collectsMetrics: boolean;
  /** Los avisos de leads por email siguen hasta que se suspende el sitio (día 15). */
  notifiesLeads: boolean;
  /** Por qué el panel está limitado, o `null` si no lo está. */
  blockReason: BlockReason | null;
}

/**
 * Qué puede hacer un tenant en cada estado (D11, L11 y H1 de D21):
 *  - `blocked` (día 7): panel solo con pantalla de pago (403 `SUBSCRIPTION_BLOCKED` en el resto); sitio
 *    online, métricas y avisos de leads siguen.
 *  - `site_suspended` (día 15): además el sitio responde 503 y no hay métricas ni avisos.
 *  - `canceled` (día 30): sitio sin publicar (proyecto de Vercel eliminado); el panel muestra la pantalla de pago.
 *  - `purged`: sin acceso (usuarios anonimizados).
 */
export const TENANT_ACCESS: Readonly<Record<TenantStatus, TenantAccess>> = {
  provisioning: {
    panel: "full",
    site: "not_live",
    collectsMetrics: false,
    notifiesLeads: false,
    blockReason: null,
  },
  active: {
    panel: "full",
    site: "online",
    collectsMetrics: true,
    notifiesLeads: true,
    blockReason: null,
  },
  past_due: {
    panel: "full",
    site: "online",
    collectsMetrics: true,
    notifiesLeads: true,
    blockReason: null,
  },
  blocked: {
    panel: "payment_only",
    site: "online",
    collectsMetrics: true,
    notifiesLeads: true,
    blockReason: "payment_overdue",
  },
  site_suspended: {
    panel: "payment_only",
    site: "suspended",
    collectsMetrics: false,
    notifiesLeads: false,
    blockReason: "payment_overdue",
  },
  canceled: {
    panel: "payment_only",
    site: "not_live",
    collectsMetrics: false,
    notifiesLeads: false,
    blockReason: "subscription_canceled",
  },
  purged: {
    panel: "none",
    site: "not_live",
    collectsMetrics: false,
    notifiesLeads: false,
    blockReason: "subscription_canceled",
  },
};

export function tenantAccessFor(status: TenantStatus): TenantAccess {
  return TENANT_ACCESS[status];
}

/** `true` si el panel responde `SUBSCRIPTION_BLOCKED` a todo salvo a la pantalla de pago (`validateSubscription`). */
export function isPanelBlocked(status: TenantStatus): boolean {
  return TENANT_ACCESS[status].panel !== "full";
}
