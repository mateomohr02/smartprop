/**
 * Rutas de cobranzas (G6) y de la pestaña «Cobros» del contrato (G5). Viven aca y no en `shared/routes.ts` para no
 * pisar el trabajo en paralelo de otras pantallas de gestion; sin el basePath: Next lo agrega solo.
 */
export const COLLECTIONS_PATH = "/panel/gestion/cobranzas";
export const COLLECTION_NEW_PATH = `${COLLECTIONS_PATH}/nuevo`;

/** Detalle de un cobro (recibo y reversa). */
export function paymentPath(paymentId: string): string {
  return `${COLLECTIONS_PATH}/${paymentId}`;
}

/** Registro de un cobro de un contrato (G6), con el contrato ya elegido. */
export function newPaymentPath(leaseId: string): string {
  return `${COLLECTION_NEW_PATH}?contrato=${encodeURIComponent(leaseId)}`;
}

/** Pestaña «Cobros» de la ficha del contrato (G5). */
export function leasePaymentsPath(leaseId: string): string {
  return `/panel/gestion/contratos/${leaseId}/cobros`;
}
