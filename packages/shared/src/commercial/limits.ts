/**
 * Límites y reglas de retención del contacto comercial de smartbusiness.ar (M10-02). Una sola definición para
 * la API, el sitio comercial y el backoffice. Es una tabla GLOBAL (sin tenant): consultas dirigidas a SmartProp.
 */

/** Mensaje de la consulta: de 10 a 2.000 caracteres (más corto no dice nada; más largo es abuso o spam). */
export const COMMERCIAL_MESSAGE_MIN = 10;
export const COMMERCIAL_MESSAGE_MAX = 2000;

/** Nota del superadmin al marcar, archivar o desarchivar una consulta (queda en el `AuditLog`). */
export const COMMERCIAL_NOTE_MIN = 5;
export const COMMERCIAL_NOTE_MAX = 500;

/**
 * Retención: a los 90 días de `createdAt` la consulta se anonimiza (D6, privacidad), sin importar si fue leída
 * o archivada. Es la regla de la decisión del hito M10; no depende de la actividad posterior.
 */
export const COMMERCIAL_INQUIRY_RETENTION_DAYS = 90;

/**
 * Límite de envíos recomendado (el backend lo aplica por clave de origen sin guardar la IP, igual que el
 * formulario de leads): 5 envíos por hora. Si se supera: 429 `RATE_LIMITED` con `Retry-After`.
 */
export const COMMERCIAL_INQUIRY_RATE_LIMIT = { max: 5, windowSeconds: 3600 } as const;
