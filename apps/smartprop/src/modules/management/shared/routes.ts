/** Rutas del panel de gestion (sin basePath). Pantallas G2 (personas) y G3 (inmuebles administrados). */
export const MANAGEMENT_ROUTES = {
  home: "/panel/gestion",
  people: "/panel/gestion/personas",
  personNew: "/panel/gestion/personas/nueva",
  properties: "/panel/gestion/inmuebles",
  contracts: "/panel/gestion/contratos",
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
