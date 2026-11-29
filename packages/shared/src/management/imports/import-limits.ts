/**
 * Límites de la importación desde planilla (I15, L20, modelo-datos §8.3.8, arquitectura «Límites»). Constantes
 * puras: la API, el panel y las pruebas usan las mismas.
 */

/** Tope del archivo: 5 MB (5.242.880 bytes). Se procesa en memoria y **no se guarda**. */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

/** Tope de filas de datos de todo el archivo (suma de las hojas, sin contar los encabezados): 5.000. */
export const MAX_IMPORT_ROWS = 5_000;

/** Una importación sin confirmar vence a los 7 días de creada (`ImportJob.expiresAt`). */
export const IMPORT_EXPIRES_AFTER_DAYS = 7;

/** `ImportRow.data` (con datos personales) se vacía a los 7 días de terminar o expirar el trabajo. */
export const IMPORT_ROW_DATA_RETENTION_DAYS = 7;

/** La fila (`ImportRow`) se borra a los 30 días de terminar o expirar el trabajo. */
export const IMPORT_ROW_DELETE_AFTER_DAYS = 30;

/** Importaciones por hora y tenant (límite de frecuencia sobre Postgres, D17.8). */
export const IMPORT_RATE_LIMIT_PER_HOUR = 10;

/** Cuántas filas con error trae la vista previa (`ImportPreviewDto.errorSample`); el resto, por `GET /imports/:id/rows`. */
export const IMPORT_PREVIEW_ERROR_SAMPLE_SIZE = 20;

/** Propietarios que admite una fila de la hoja de inmuebles (columnas `propietario1` a `propietario4`). */
export const IMPORT_MAX_OWNERS_PER_PROPERTY_ROW = 4;

/** Largo máximo de un código de referencia (`codigo` de un inmueble o de un contrato). */
export const IMPORT_REF_MAX = 40;

/** Largo máximo del tipo de inmueble (nombre o identificador del catálogo). */
export const IMPORT_PROPERTY_TYPE_MAX = 120;

/** Marca de sección de un CSV: una línea cuya primera celda es `#hoja` y la segunda el nombre de la hoja. */
export const IMPORT_CSV_SHEET_MARKER = "#hoja";
