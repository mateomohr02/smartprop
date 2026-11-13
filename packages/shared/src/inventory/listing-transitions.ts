import type { ErrorCode } from "../enums/error-code.enum.js";
import type { ListingStatus, ListingTransitionTarget } from "../enums/listing-status.enum.js";
import type { UserRole } from "../enums/user-role.enum.js";

/**
 * Transiciones permitidas de una publicación (L02). Una sola fuente para la API y el panel.
 * `closed` no tiene salidas (D15 punto 2); `draft` solo sale publicando (o eliminándose, que no es transición).
 */
export const LISTING_TRANSITIONS: Readonly<
  Record<ListingStatus, readonly ListingTransitionTarget[]>
> = {
  draft: ["published"],
  published: ["paused", "closed"],
  paused: ["published", "closed"],
  closed: [],
};

/** Roles que pueden ejecutar cada transición (D10). Cerrar es baja definitiva: solo owner y admin. */
export const LISTING_TRANSITION_ROLES: Readonly<
  Record<ListingTransitionTarget, readonly UserRole[]>
> = {
  published: ["owner", "admin", "agent"],
  paused: ["owner", "admin", "agent"],
  closed: ["owner", "admin"],
};

/** Roles que pueden eliminar un borrador (D10: eliminar o archivar, solo owner y admin). */
export const LISTING_DELETE_ROLES: readonly UserRole[] = ["owner", "admin"];

/** Estado resultante de ir de `from` a `to`, o `null` si L02 no tiene esa arista (sin mirar roles). */
export function nextStatusAfter(
  from: ListingStatus,
  to: ListingTransitionTarget,
): ListingStatus | null {
  return LISTING_TRANSITIONS[from].includes(to) ? to : null;
}

export type TransitionCheck =
  | { ok: true; next: ListingStatus }
  | { ok: false; code: Extract<ErrorCode, "LISTING_CLOSED" | "INVALID_TRANSITION" | "FORBIDDEN"> };

/**
 * Evalúa una transición con su motivo de fallo, para que la API elija el código HTTP:
 * `LISTING_CLOSED` (409) desde `closed`, `INVALID_TRANSITION` (409) si no existe la arista y
 * `FORBIDDEN` (403) si el rol no alcanza. La existencia de la arista se evalúa antes que el rol.
 * El superadmin no opera sobre publicaciones de un tenant (D20): siempre `FORBIDDEN`.
 */
export function checkTransition(
  from: ListingStatus,
  to: ListingTransitionTarget,
  role: UserRole,
): TransitionCheck {
  if (from === "closed") return { ok: false, code: "LISTING_CLOSED" };
  const next = nextStatusAfter(from, to);
  if (next === null) return { ok: false, code: "INVALID_TRANSITION" };
  if (!LISTING_TRANSITION_ROLES[to].includes(role)) return { ok: false, code: "FORBIDDEN" };
  return { ok: true, next };
}

/** `true` si el rol puede llevar la publicación de `from` a `to`. */
export function canTransition(
  from: ListingStatus,
  to: ListingTransitionTarget,
  role: UserRole,
): boolean {
  return checkTransition(from, to, role).ok;
}

/** Solo un borrador se elimina (el resto conserva su historial) y solo owner o admin. */
export function canDeleteListing(status: ListingStatus, role: UserRole): boolean {
  return status === "draft" && LISTING_DELETE_ROLES.includes(role);
}
