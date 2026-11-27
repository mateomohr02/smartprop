import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { SystemClock, type Clock } from "../../shared/clock/index.js";
import { DocumentStorageError, type DocumentStorage } from "./document-storage.js";
import {
  assertDownloadOpts,
  assertKeyOfTenant,
  assertPutInput,
  attachmentDisposition,
  ttlSecondsFor,
} from "./guards.js";

export const FAKE_DOCUMENT_STORAGE_ORIGIN = "https://fake-r2.test";

export interface FakeDownload {
  body: Buffer;
  contentType: string;
  /** Siempre `attachment; ...` (SEC-24). */
  contentDisposition: string;
}

/**
 * Almacen de documentos FALSO en memoria (pruebas y E2E). Aplica las mismas validaciones que la real (clave del tenant,
 * tipo, tamano, vencimiento maximo). Las URLs que firma se verifican con `fetch` (el "servidor de descarga" de las
 * pruebas): firma HMAC con una clave aleatoria sobre clave, vencimiento, nombre y tipo, que respeta el `Clock` inyectado
 * (con `FakeClock` se prueba el vencimiento sin esperar).
 */
export class FakeDocumentStorage implements DocumentStorage {
  readonly files = new Map<string, { body: Buffer; contentType: string }>();
  readonly calls: Array<{ method: "put" | "get" | "signedDownloadUrl" | "delete"; key: string }> =
    [];
  /** Si es `true`, toda llamada falla como una caida transitoria. */
  unavailable = false;
  /** Solo pruebas: se espera antes de guardar (p. ej. para tener subidas en vuelo a la vez). Corre tras registrar la llamada. */
  beforePut: (() => Promise<void>) | undefined;
  private readonly secret = randomBytes(24);

  constructor(private readonly clock: Clock = new SystemClock()) {}

  private guard(): void {
    if (this.unavailable) throw new DocumentStorageError("unavailable", "almacen no disponible");
  }

  private sign(key: string, expires: number, fileName: string, contentType: string): string {
    return createHmac("sha256", this.secret)
      .update(JSON.stringify([key, expires, fileName, contentType]))
      .digest("hex");
  }

  async put(
    tenantId: string,
    input: { key: string; body: Buffer; contentType: string },
  ): Promise<void> {
    this.calls.push({ method: "put", key: input.key });
    if (this.beforePut) await this.beforePut();
    this.putNow(tenantId, input);
  }

  private putNow(
    tenantId: string,
    input: { key: string; body: Buffer; contentType: string },
  ): void {
    this.guard();
    assertKeyOfTenant(tenantId, input.key);
    assertPutInput(input);
    this.files.set(input.key, { body: Buffer.from(input.body), contentType: input.contentType });
  }

  get(tenantId: string, key: string): Promise<Buffer> {
    this.calls.push({ method: "get", key });
    try {
      this.guard();
      assertKeyOfTenant(tenantId, key);
      const file = this.files.get(key);
      if (!file) throw new DocumentStorageError("not_found", "documento no encontrado");
      return Promise.resolve(Buffer.from(file.body));
    } catch (error) {
      return Promise.reject(error as Error);
    }
  }

  signedDownloadUrl(
    tenantId: string,
    key: string,
    expiresAt: Date,
    opts: { fileName: string; contentType: string },
  ): Promise<string> {
    this.calls.push({ method: "signedDownloadUrl", key });
    try {
      this.guard();
      assertKeyOfTenant(tenantId, key);
      const { fileName, contentType } = assertDownloadOpts(opts);
      const now = this.clock.now();
      const expires = Math.floor(now.getTime() / 1000) + ttlSecondsFor(now, expiresAt);
      const params = new URLSearchParams({
        expires: String(expires),
        name: fileName,
        type: contentType,
        signature: this.sign(key, expires, fileName, contentType),
      });
      return Promise.resolve(`${FAKE_DOCUMENT_STORAGE_ORIGIN}/${key}?${params.toString()}`);
    } catch (error) {
      return Promise.reject(error as Error);
    }
  }

  delete(tenantId: string, key: string): Promise<void> {
    this.calls.push({ method: "delete", key });
    try {
      this.guard();
      assertKeyOfTenant(tenantId, key);
    } catch (error) {
      return Promise.reject(error as Error);
    }
    this.files.delete(key);
    return Promise.resolve();
  }

  /**
   * "Descarga" de la prueba: el objeto si la URL esta firmada por este almacen, no esta alterada y no vencio segun el
   * reloj inyectado (o `now`); `null` si no.
   */
  fetch(url: string, now: Date = this.clock.now()): FakeDownload | null {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (parsed.origin !== FAKE_DOCUMENT_STORAGE_ORIGIN) return null;
    const key = parsed.pathname.replace(/^\//, "");
    const expires = Number(parsed.searchParams.get("expires"));
    const fileName = parsed.searchParams.get("name") ?? "";
    const contentType = parsed.searchParams.get("type") ?? "";
    const signature = parsed.searchParams.get("signature") ?? "";
    if (!Number.isInteger(expires) || expires * 1000 < now.getTime()) return null;
    const expected = Buffer.from(this.sign(key, expires, fileName, contentType), "hex");
    const received = Buffer.from(signature, "hex");
    if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
    const file = this.files.get(key);
    if (!file) return null;
    return {
      body: Buffer.from(file.body),
      contentType,
      contentDisposition: attachmentDisposition(fileName),
    };
  }

  reset(): void {
    this.files.clear();
    this.calls.length = 0;
    this.unavailable = false;
    this.beforePut = undefined;
  }
}
