import { MAX_DOCUMENT_BYTES } from "@smartprop/shared";
import { SystemClock, type Clock } from "../../shared/clock/index.js";
import { DocumentStorageError, type DocumentStorage } from "./document-storage.js";
import {
  assertDownloadOpts,
  assertKeyOfTenant,
  assertPutInput,
  attachmentDisposition,
  ttlSecondsFor,
} from "./guards.js";
import { amzDates, authorizationHeader, presignQuery, sha256Hex } from "./sigv4.js";

export interface R2DocumentStorageOptions {
  accountId: string;
  accessKeyId: string;
  /** Nunca se registra ni viaja en un error. */
  secretAccessKey: string;
  bucket: string;
  /** Por defecto `https://<accountId>.r2.cloudflarestorage.com`. Solo para apuntar al servidor de fakes. */
  endpoint?: string;
  clock?: Clock;
  timeoutMs?: number;
  /** Solo pruebas. */
  fetchImpl?: typeof fetch;
}

const REGION = "auto";
const SERVICE = "s3";

/**
 * Implementacion REAL sobre la API S3 de Cloudflare R2 (endpoint `https://<cuenta>.r2.cloudflarestorage.com`, region
 * `auto`, rutas con el bucket en el path). Firma con SigV4 propia (`sigv4.ts`, sin el SDK de AWS). El bucket es
 * privado: la unica entrega es la URL prefirmada de GET de pocos minutos, con `response-content-disposition`
 * `attachment` y el tipo guardado firmados (el navegador nunca interpreta el archivo).
 *
 * Solo se construye con credenciales y NUNCA corre en las pruebas (ahi va `fetchImpl` simulado o el falso). La forma de los
 * pedidos sigue la documentacion publica de R2; hay que confirmarla contra el bucket real (ver el informe de GM2-03).
 * Ningun error lleva el cuerpo de la respuesta, la URL, la clave del objeto ni las credenciales.
 */
export class R2DocumentStorage implements DocumentStorage {
  private readonly credentials: { accessKeyId: string; secretAccessKey: string };
  private readonly bucket: string;
  private readonly origin: string;
  private readonly host: string;
  private readonly clock: Clock;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: R2DocumentStorageOptions) {
    if (!/^[0-9a-zA-Z]{8,64}$/.test(options.accountId)) {
      throw new DocumentStorageError("rejected", "id de cuenta de R2 invalido");
    }
    if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(options.bucket)) {
      throw new DocumentStorageError("rejected", "nombre de bucket invalido");
    }
    const endpoint = new URL(
      options.endpoint ?? `https://${options.accountId}.r2.cloudflarestorage.com`,
    );
    this.origin = endpoint.origin;
    this.host = endpoint.host;
    this.credentials = {
      accessKeyId: options.accessKeyId,
      secretAccessKey: options.secretAccessKey,
    };
    this.bucket = options.bucket;
    this.clock = options.clock ?? new SystemClock();
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private path(key: string): string {
    return `/${this.bucket}/${key}`;
  }

  private encodedPath(key: string): string {
    return `/${this.bucket}/${key
      .split("/")
      .map((s) => encodeURIComponent(s))
      .join("/")}`;
  }

  /** Pedido firmado con cabecera `Authorization`. */
  private async send(
    method: "GET" | "PUT" | "DELETE",
    key: string,
    body?: { bytes: Buffer; contentType: string },
  ): Promise<Response> {
    const date = this.clock.now();
    const { amzDate } = amzDates(date);
    const payloadHash = sha256Hex(body?.bytes ?? "");
    const headers: Record<string, string> = {
      host: this.host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      ...(body ? { "content-type": body.contentType } : {}),
    };
    const authorization = authorizationHeader({
      method,
      path: this.path(key),
      headers,
      payloadHash,
      region: REGION,
      service: SERVICE,
      credentials: this.credentials,
      date,
    });
    const { host: _host, ...sendHeaders } = headers;
    try {
      return await this.fetchImpl(`${this.origin}${this.encodedPath(key)}`, {
        method,
        headers: { ...sendHeaders, authorization },
        ...(body ? { body: new Uint8Array(body.bytes) } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new DocumentStorageError("unavailable", "almacen de documentos no disponible");
    }
  }

  /** Descarta el cuerpo (puede traer datos) y mapea el estado a un error sin detalle. */
  private async fail(response: Response, notFoundIsError: boolean): Promise<never> {
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 404 && notFoundIsError) {
      throw new DocumentStorageError("not_found", "documento no encontrado");
    }
    if (response.status === 429 || response.status >= 500) {
      throw new DocumentStorageError("unavailable", "almacen de documentos no disponible");
    }
    throw new DocumentStorageError("rejected", "el almacen rechazo el pedido");
  }

  async put(
    tenantId: string,
    input: { key: string; body: Buffer; contentType: string },
  ): Promise<void> {
    assertKeyOfTenant(tenantId, input.key);
    assertPutInput(input);
    const response = await this.send("PUT", input.key, {
      bytes: input.body,
      contentType: input.contentType,
    });
    if (!response.ok) return this.fail(response, false);
    await response.body?.cancel().catch(() => undefined);
  }

  async get(tenantId: string, key: string): Promise<Buffer> {
    assertKeyOfTenant(tenantId, key);
    const response = await this.send("GET", key);
    if (!response.ok) return this.fail(response, true);
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (declared > MAX_DOCUMENT_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      throw new DocumentStorageError("rejected", "el objeto supera el tamano maximo");
    }
    let bytes: Buffer;
    try {
      bytes = Buffer.from(await response.arrayBuffer());
    } catch {
      throw new DocumentStorageError("unavailable", "almacen de documentos no disponible");
    }
    if (bytes.length > MAX_DOCUMENT_BYTES) {
      throw new DocumentStorageError("rejected", "el objeto supera el tamano maximo");
    }
    return bytes;
  }

  signedDownloadUrl(
    tenantId: string,
    key: string,
    expiresAt: Date,
    opts: { fileName: string; contentType: string },
  ): Promise<string> {
    try {
      assertKeyOfTenant(tenantId, key);
      const { fileName, contentType } = assertDownloadOpts(opts);
      const date = this.clock.now();
      const query = presignQuery({
        method: "GET",
        host: this.host,
        path: this.path(key),
        query: [
          ["response-content-disposition", attachmentDisposition(fileName)],
          ["response-content-type", contentType],
        ],
        expiresInSeconds: ttlSecondsFor(date, expiresAt),
        region: REGION,
        service: SERVICE,
        credentials: this.credentials,
        date,
      });
      return Promise.resolve(`${this.origin}${this.encodedPath(key)}?${query}`);
    } catch (error) {
      return Promise.reject(error as Error);
    }
  }

  async delete(tenantId: string, key: string): Promise<void> {
    assertKeyOfTenant(tenantId, key);
    const response = await this.send("DELETE", key);
    // S3 responde 204 (y R2 tambien) aun si no existia; un 404 es igual de bueno.
    if (response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      return;
    }
    if (!response.ok) return this.fail(response, false);
    await response.body?.cancel().catch(() => undefined);
  }
}
