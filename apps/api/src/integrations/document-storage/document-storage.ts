/**
 * Almacen de los archivos de documentos de gestion (GM2-03, D47.3) detras de una interfaz: ni la API ni el worker
 * tocan el proveedor desde otro lugar. Hay una implementacion real (`R2DocumentStorage`, Cloudflare R2 por su API S3,
 * bucket PRIVADO), una falsa en memoria (`FakeDocumentStorage`) y una "no configurada" que falla con
 * `STORAGE_NOT_CONFIGURED` sin impedir que la API arranque. Las pruebas NUNCA llaman a R2.
 *
 * Clave del objeto: `tenants/<tenantId>/documents/<documentId>` (`documentStorageKey` de `@smartprop/shared`). Toda
 * operacion recibe el `tenantId` del contexto y rechaza, dentro de la integracion misma, una clave de otro tenant
 * (SEC-25). El archivo solo se entrega por una URL firmada de vida corta que fuerza la descarga (SEC-24, SEC-39).
 *
 * Ningun error ni log lleva la URL firmada, la clave del objeto, el nombre del archivo ni el cuerpo.
 */
export interface DocumentStorage {
  /** Guarda el objeto (privado). `rejected` si la clave no es del tenant, el tipo no es admitido o supera el tope. */
  put(tenantId: string, input: { key: string; body: Buffer; contentType: string }): Promise<void>;
  /** Lee el objeto completo (adjuntar un PDF a un email). `not_found` si no existe. */
  get(tenantId: string, key: string): Promise<Buffer>;
  /**
   * URL https firmada de GET que vence en `expiresAt` (a lo sumo `DOCUMENT_LINK_TTL_SECONDS` desde ahora). Fuerza
   * `Content-Disposition: attachment` con `opts.fileName` y el `Content-Type` indicado. No lee el contenido.
   */
  signedDownloadUrl(
    tenantId: string,
    key: string,
    expiresAt: Date,
    opts: { fileName: string; contentType: string },
  ): Promise<string>;
  /** Borra el objeto; borrar uno que ya no existe no es un error. */
  delete(tenantId: string, key: string): Promise<void>;
}

export type DocumentStorageErrorCode = "unavailable" | "rejected" | "not_found" | "not_configured";

/** Codigo de error (503) de las rutas de documentos cuando no hay almacen configurado. */
export const STORAGE_NOT_CONFIGURED = "STORAGE_NOT_CONFIGURED";

export class DocumentStorageError extends Error {
  readonly code: DocumentStorageErrorCode;
  constructor(code: DocumentStorageErrorCode, message: string) {
    super(message);
    this.name = "DocumentStorageError";
    this.code = code;
  }
}
