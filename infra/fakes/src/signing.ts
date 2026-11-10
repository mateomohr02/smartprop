import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Manifiesto firmado de Mercado Pago:
 * `id:<data.id>;request-id:<x-request-id>;ts:<ts>;` con HMAC-SHA256 y la clave secreta del webhook.
 */
export function mercadoPagoManifest(dataId: string, requestId: string, ts: string): string {
  return `id:${dataId};request-id:${requestId};ts:${ts};`;
}

function mercadoPagoDigest(secret: string, dataId: string, requestId: string, ts: string): string {
  return createHmac("sha256", secret)
    .update(mercadoPagoManifest(dataId, requestId, ts))
    .digest("hex");
}

/** Valor del header `x-signature`: `ts=<ts>,v1=<hmac>`. */
export function signMercadoPagoWebhook(
  secret: string,
  dataId: string,
  requestId: string,
  ts: string,
): string {
  return `ts=${ts},v1=${mercadoPagoDigest(secret, dataId, requestId, ts)}`;
}

export function verifyMercadoPagoSignature(
  secret: string,
  header: string,
  dataId: string,
  requestId: string,
): boolean {
  const parts = Object.fromEntries(
    header.split(",").map((p) => {
      const [k, ...rest] = p.trim().split("=");
      return [k ?? "", rest.join("=")];
    }),
  );
  const ts = parts["ts"];
  const v1 = parts["v1"];
  if (!ts || !v1) return false;
  const a = Buffer.from(v1);
  const b = Buffer.from(mercadoPagoDigest(secret, dataId, requestId, ts));
  return a.length === b.length && timingSafeEqual(a, b);
}

const CLOUDINARY_EXCLUDED = new Set([
  "file",
  "cloud_name",
  "resource_type",
  "api_key",
  "signature",
]);

/** Firma de Cloudinary: sha1 de `k=v&k=v` (claves ordenadas, sin las excluidas) + api_secret. */
export function signCloudinaryParams(params: Record<string, string>, apiSecret: string): string {
  const toSign = Object.entries(params)
    .filter(([k, v]) => !CLOUDINARY_EXCLUDED.has(k) && v !== "")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  return createHash("sha1")
    .update(toSign + apiSecret)
    .digest("hex");
}
