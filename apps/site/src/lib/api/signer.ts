import "server-only";
import { createHash, createHmac, randomBytes } from "node:crypto";

/**
 * Firma sitio -> API (docs/arquitectura.md, limite 2). Implementa el protocolo `SP-HMAC-V1` que verifica
 * `validateSiteSignature` en la API (apps/api/src/shared/middlewares/validateSiteSignature.protocol.ts):
 *
 *   HMAC-SHA256(SITE_API_KEY, "SP-HMAC-V1 \n METODO \n URL \n TIMESTAMP \n NONCE \n TENANT_ID \n SHA256(cuerpo)")
 *
 * La clave vive solo en el closure del firmador: no se expone como propiedad, no se serializa y no aparece en
 * ningun error. El vector de prueba fijo (signer.test.ts) detecta cualquier divergencia con la API.
 *
 * Extension (M5-02/M6-02): si el request lleva la IP y/o el user-agent del visitante, entran como lineas finales
 * `client-ip:<ip>` y `user-agent:<ua>` (en ese orden) y viajan en `x-sp-client-ip` / `x-sp-user-agent`. Sin ellos la
 * cadena es la de siempre. La firma prueba que las mando este servidor; que sean las del visitante lo garantiza
 * `lib/visitor/request-info.ts`.
 */
export const SITE_HEADERS = {
  tenantId: "x-sp-tenant-id",
  timestamp: "x-sp-timestamp",
  nonce: "x-sp-nonce",
  signature: "x-sp-signature",
  /** Opcional: IP del visitante. Entra en la firma solo si el request la lleva. */
  clientIp: "x-sp-client-ip",
  /** Opcional: user-agent del visitante. Entra en la firma solo si el request lo lleva (despues de la IP). */
  userAgent: "x-sp-user-agent",
} as const;

export interface SignatureInput {
  method: string;
  /** Ruta con prefijo y query, exactamente como viaja (`/api/v1/public/listings?page=2`). */
  url: string;
  /** Segundos desde epoch (UTC). */
  timestamp: number;
  /** 16 a 64 caracteres url-safe, unico por request. */
  nonce: string;
  tenantId: string;
  /** Cuerpo serializado ("" si no hay). */
  body: string;
  /** IP del visitante (v4 o v6): linea final `client-ip:<ip>` de la cadena, solo si esta. */
  clientIp?: string | undefined;
  /** User-agent del visitante: linea `user-agent:<ua>` (despues de la IP), solo si esta. */
  userAgent?: string | undefined;
}

export function canonicalString(input: SignatureInput): string {
  const bodyHash = createHash("sha256").update(input.body).digest("hex");
  return [
    "SP-HMAC-V1",
    input.method.toUpperCase(),
    input.url,
    String(input.timestamp),
    input.nonce,
    input.tenantId.toLowerCase(),
    bodyHash,
    ...(input.clientIp === undefined ? [] : [`client-ip:${input.clientIp.toLowerCase()}`]),
    ...(input.userAgent === undefined ? [] : [`user-agent:${input.userAgent}`]),
  ].join("\n");
}

/** Firma (hex) de un request. Funcion pura: la usan el firmador y las pruebas. */
export function computeSignature(siteApiKey: string, input: SignatureInput): string {
  return createHmac("sha256", siteApiKey).update(canonicalString(input)).digest("hex");
}

/** Lo que firma un request concreto; el firmador agrega tenant, reloj y nonce. */
export interface RequestToSign {
  method: string;
  url: string;
  body: string;
  /** Solo `/public/leads`, `/public/events` y `/public/searches`: ver `ApiRequestOptions.visitor`. */
  clientIp?: string | undefined;
  userAgent?: string | undefined;
}

/** Devuelve los headers de autenticacion de un request. */
export interface RequestSigner {
  sign(request: RequestToSign): Record<string, string>;
}

export interface HmacSignerOptions {
  /** UUID del tenant (de `TENANT_ID`, nunca del navegador). */
  tenantId: string;
  siteApiKey: string;
  /** Reloj en milisegundos (inyectable para pruebas). */
  now?: () => number;
  /** Generador de nonce (inyectable para pruebas). */
  nonce?: () => string;
}

export function randomNonce(): string {
  return randomBytes(16).toString("base64url");
}

export function createHmacSigner(options: HmacSignerOptions): RequestSigner {
  const { tenantId, siteApiKey } = options;
  if (siteApiKey.length < 32) throw new Error("SITE_API_KEY debe tener al menos 32 caracteres");
  const now = options.now ?? Date.now;
  const nonce = options.nonce ?? randomNonce;
  return {
    sign(request) {
      const timestamp = Math.floor(now() / 1000);
      const requestNonce = nonce();
      const signature = computeSignature(siteApiKey, {
        ...request,
        timestamp,
        nonce: requestNonce,
        tenantId,
      });
      return {
        [SITE_HEADERS.tenantId]: tenantId,
        [SITE_HEADERS.timestamp]: String(timestamp),
        [SITE_HEADERS.nonce]: requestNonce,
        [SITE_HEADERS.signature]: signature,
        ...(request.clientIp === undefined ? {} : { [SITE_HEADERS.clientIp]: request.clientIp }),
        ...(request.userAgent === undefined ? {} : { [SITE_HEADERS.userAgent]: request.userAgent }),
      };
    },
  };
}
