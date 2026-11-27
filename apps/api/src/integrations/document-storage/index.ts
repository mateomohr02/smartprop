import type { Clock } from "../../shared/clock/index.js";
import type { DocumentStorage } from "./document-storage.js";
import { FakeDocumentStorage } from "./fake-document-storage.js";
import { NotConfiguredDocumentStorage } from "./not-configured-document-storage.js";
import { R2DocumentStorage, type R2DocumentStorageOptions } from "./r2-document-storage.js";

export {
  DocumentStorageError,
  STORAGE_NOT_CONFIGURED,
  type DocumentStorage,
  type DocumentStorageErrorCode,
} from "./document-storage.js";
export {
  FAKE_DOCUMENT_STORAGE_ORIGIN,
  FakeDocumentStorage,
  type FakeDownload,
} from "./fake-document-storage.js";
export { NotConfiguredDocumentStorage } from "./not-configured-document-storage.js";
export { R2DocumentStorage, type R2DocumentStorageOptions } from "./r2-document-storage.js";

export type R2Credentials = Pick<
  R2DocumentStorageOptions,
  "accountId" | "accessKeyId" | "secretAccessKey" | "bucket"
>;

/**
 * Con las cuatro credenciales de R2: la real. Sin ellas: el falso en memoria si es `NODE_ENV=test` (pruebas y E2E) y,
 * en cualquier otro entorno, el "no configurado" (la API arranca y las rutas de documentos responden 503
 * `STORAGE_NOT_CONFIGURED`). `loadEnv` ya exige que las cuatro variables vayan juntas.
 */
export function createDocumentStorage(
  credentials: R2Credentials | undefined,
  options: { nodeEnv: "development" | "production" | "test"; clock?: Clock },
): DocumentStorage {
  if (credentials) {
    return new R2DocumentStorage({
      ...credentials,
      ...(options.clock ? { clock: options.clock } : {}),
    });
  }
  return options.nodeEnv === "test"
    ? new FakeDocumentStorage(options.clock)
    : new NotConfiguredDocumentStorage();
}
