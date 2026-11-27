/**
 * Rutas de contratos de locacion (G4 y G5). Viven aca y no en `config/routes.ts` para no pisar la integracion del
 * menu «Gestion» (GM2-07); sin el basePath: Next lo agrega solo.
 */
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";

export const LEASES_PATH = "/panel/gestion/contratos";
export const LEASE_NEW_PATH = `${LEASES_PATH}/nuevo`;

export function leasePath(leaseId: string): string {
  return `${LEASES_PATH}/${leaseId}`;
}

/** Alta guiada de un borrador existente; `step` es 1 a 6. */
export function leaseEditPath(leaseId: string, step?: number): string {
  return `${LEASES_PATH}/${leaseId}/editar${step ? `?paso=${step}` : ""}`;
}

/** Alta de una persona (G2): la pantalla de GM2-07 (`/panel/gestion/personas/nueva`). */
export const CREATE_PERSON_PATH = MANAGEMENT_ROUTES.personNew;
