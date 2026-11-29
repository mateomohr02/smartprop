/**
 * Rutas del panel de gestion (sin basePath). Pantallas G2 (personas), G3 (inmuebles), G4 (contratos), G7 (ajustes),
 * G10 (caja), G11 (cuenta corriente) y G12 (alertas).
 */
export const MANAGEMENT_ROUTES = {
  home: "/panel/gestion",
  people: "/panel/gestion/personas",
  personNew: "/panel/gestion/personas/nueva",
  properties: "/panel/gestion/inmuebles",
  contracts: "/panel/gestion/contratos",
  adjustments: "/panel/gestion/ajustes",
  alerts: "/panel/gestion/alertas",
  cashBox: "/panel/gestion/caja",
  statements: "/panel/gestion/cuenta-corriente",
} as const;

/** Ficha de una persona (G2). */
export function personPath(personId: string): string {
  return `${MANAGEMENT_ROUTES.people}/${personId}`;
}

/** Edicion de una persona (G2). */
export function personEditPath(personId: string): string {
  return `${personPath(personId)}/editar`;
}

/** Alta de una persona a partir de un contacto (`POST /people/from-contact/:contactId`). */
export function personFromContactPath(contactId: string): string {
  return `${MANAGEMENT_ROUTES.personNew}?contacto=${encodeURIComponent(contactId)}`;
}

/** Contratos de una persona como inquilino (G4 filtrada por `lesseeId`; la API no filtra por propietario ni garante). */
export function leasesOfLesseePath(personId: string): string {
  return `${MANAGEMENT_ROUTES.contracts}?inquilino=${encodeURIComponent(personId)}`;
}

/** Inmueble administrado y sus titulares (G3). */
export function managedPropertyPath(propertyId: string): string {
  return `${MANAGEMENT_ROUTES.properties}/${propertyId}`;
}

/** Cuotas de un contrato (pestaña «Cuotas» de G5). */
export function leaseInstallmentsPath(leaseId: string): string {
  return `${MANAGEMENT_ROUTES.contracts}/${leaseId}/cuotas`;
}

/** Detalle de una cuota (G5 · Cuotas). */
export function installmentPath(leaseId: string, installmentId: string): string {
  return `${leaseInstallmentsPath(leaseId)}/${installmentId}`;
}

/** Ajuste de alquiler con su vista previa (G7). */
export function adjustmentPath(adjustmentId: string): string {
  return `${MANAGEMENT_ROUTES.adjustments}/${adjustmentId}`;
}

/** Ajustes de un contrato (G7 filtrada por contrato). */
export function adjustmentsOfLeasePath(leaseId: string): string {
  return `${MANAGEMENT_ROUTES.adjustments}?contrato=${encodeURIComponent(leaseId)}`;
}

/** Movimientos de una caja o banco (G10). */
export function cashAccountPath(accountId: string): string {
  return `${MANAGEMENT_ROUTES.cashBox}/${accountId}`;
}

/** Cuenta corriente del inquilino de un contrato (G11). */
export function lesseeStatementPath(contractId: string): string {
  return `${MANAGEMENT_ROUTES.statements}/inquilino/${contractId}`;
}

/** Cuenta corriente de un propietario (G11). */
export function ownerStatementPath(personId: string): string {
  return `${MANAGEMENT_ROUTES.statements}/propietario/${personId}`;
}
