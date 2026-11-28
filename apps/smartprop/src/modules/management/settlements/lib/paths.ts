/** Rutas de las liquidaciones (G8), sin el basePath: Next lo agrega solo. */
export const SETTLEMENTS_PATH = "/panel/gestion/liquidaciones";
export const SETTLEMENT_NEW_PATH = `${SETTLEMENTS_PATH}/nueva`;

/** Detalle de una liquidación. */
export function settlementPath(settlementId: string): string {
  return `${SETTLEMENTS_PATH}/${settlementId}`;
}

/** Lista filtrada por propietario. */
export function settlementsOfOwnerPath(personId: string): string {
  return `${SETTLEMENTS_PATH}?propietario=${encodeURIComponent(personId)}`;
}

/** Nueva liquidación con el propietario ya elegido (acceso desde su ficha). */
export function newSettlementForOwnerPath(personId: string): string {
  return `${SETTLEMENT_NEW_PATH}?propietario=${encodeURIComponent(personId)}`;
}
