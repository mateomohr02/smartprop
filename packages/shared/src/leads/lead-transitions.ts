import type { ErrorCode } from "../enums/error-code.enum.js";
import type { LeadLostReason } from "../enums/lead-lost-reason.enum.js";
import type { LeadStatus, LeadTransitionTarget } from "../enums/lead-status.enum.js";
import type { UserRole } from "../enums/user-role.enum.js";

/**
 * Pipeline de leads (L04, D6). Una sola fuente para la API y el panel. Funciones puras: no leen el reloj ni
 * la base. `won` es terminal; `lost` solo se reabre hacia `contacted`.
 */
export const LEAD_TRANSITIONS: Readonly<Record<LeadStatus, readonly LeadTransitionTarget[]>> = {
  new: ["contacted", "lost"],
  contacted: ["visit_scheduled", "negotiating", "lost"],
  visit_scheduled: ["visited", "contacted", "lost"],
  visited: ["negotiating", "visit_scheduled", "lost"],
  negotiating: ["won", "lost"],
  won: [],
  lost: ["contacted"],
};

/** Todos los usuarios de la inmobiliaria mueven cualquier lead (D6, RN-07). El superadmin no opera leads (D20). */
export const LEAD_TRANSITION_ROLES: readonly UserRole[] = ["owner", "admin", "agent"];

/** Estados "abiertos": el lead sigue en curso. Una consulta nueva sobre la misma publicación se suma a uno abierto. */
export const LEAD_OPEN_STATUSES: readonly LeadStatus[] = [
  "new",
  "contacted",
  "visit_scheduled",
  "visited",
  "negotiating",
];

export function isLeadOpen(status: LeadStatus): boolean {
  return LEAD_OPEN_STATUSES.includes(status);
}

/** Estado resultante de ir de `from` a `to`, o `null` si L04 no tiene esa arista (sin mirar roles ni motivo). */
export function nextLeadStatusAfter(from: LeadStatus, to: LeadTransitionTarget): LeadStatus | null {
  return LEAD_TRANSITIONS[from].includes(to) ? to : null;
}

/** Destinos que L04 permite desde `from` (los que el panel ofrece en el selector de estado). */
export function leadTransitionTargets(from: LeadStatus): readonly LeadTransitionTarget[] {
  return LEAD_TRANSITIONS[from];
}

export type LeadTransitionCheck =
  | {
      ok: true;
      next: LeadStatus;
      /** Motivo a guardar en `Lead.lostReason`: el recibido al pasar a `lost`, `null` en cualquier otro destino. */
      lostReason: LeadLostReason | null;
      /**
       * `true` si la salida es la primera de `new`: la API fija `Lead.firstResponseAt` (si todavía es nulo).
       * Rige D3/modelo-datos: "primer cambio de estado", sea a `contacted` o a `lost` (ver el informe).
       */
      setsFirstResponse: boolean;
    }
  | {
      ok: false;
      code: Extract<ErrorCode, "INVALID_TRANSITION" | "FORBIDDEN" | "VALIDATION_ERROR">;
    };

/**
 * Evalúa una transición con su motivo de fallo, para que la API elija el código HTTP:
 * `INVALID_TRANSITION` (409) si no existe la arista (incluye salir de `won`), `FORBIDDEN` (403) si el rol no
 * alcanza y `VALIDATION_ERROR` (400) si `lost` no trae motivo o un destino distinto lo trae.
 * La existencia de la arista se evalúa antes que el rol, y el rol antes que el motivo.
 */
export function checkLeadTransition(
  from: LeadStatus,
  to: LeadTransitionTarget,
  role: UserRole,
  lostReason?: LeadLostReason | null,
): LeadTransitionCheck {
  const next = nextLeadStatusAfter(from, to);
  if (next === null) return { ok: false, code: "INVALID_TRANSITION" };
  if (!LEAD_TRANSITION_ROLES.includes(role)) return { ok: false, code: "FORBIDDEN" };
  const hasReason = lostReason !== undefined && lostReason !== null;
  if (to === "lost" && !hasReason) return { ok: false, code: "VALIDATION_ERROR" };
  if (to !== "lost" && hasReason) return { ok: false, code: "VALIDATION_ERROR" };
  return {
    ok: true,
    next,
    lostReason: to === "lost" ? (lostReason ?? null) : null,
    setsFirstResponse: from === "new",
  };
}

/** `true` si el rol puede llevar el lead de `from` a `to` (sin mirar el motivo). */
export function canTransitionLead(
  from: LeadStatus,
  to: LeadTransitionTarget,
  role: UserRole,
): boolean {
  const check = checkLeadTransition(from, to, role, to === "lost" ? "other" : null);
  return check.ok;
}
