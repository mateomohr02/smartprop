import {
  DocumentStorageError,
  STORAGE_NOT_CONFIGURED,
  type DocumentStorage,
} from "./document-storage.js";

/**
 * Almacen "no configurado": se usa cuando no hay credenciales de R2 y no es `NODE_ENV=test`. Existe para que la API
 * arranque igual; toda operacion falla con `DocumentStorageError` de codigo `not_configured` (mensaje
 * `STORAGE_NOT_CONFIGURED`), que las rutas de documentos traducen a 503 `STORAGE_NOT_CONFIGURED`.
 */
export class NotConfiguredDocumentStorage implements DocumentStorage {
  private fail<T>(): Promise<T> {
    return Promise.reject(new DocumentStorageError("not_configured", STORAGE_NOT_CONFIGURED));
  }
  put(): Promise<void> {
    return this.fail();
  }
  get(): Promise<Buffer> {
    return this.fail();
  }
  signedDownloadUrl(): Promise<string> {
    return this.fail();
  }
  delete(): Promise<void> {
    return this.fail();
  }
}
