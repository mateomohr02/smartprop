import { createHash, createHmac } from "node:crypto";

/**
 * Firma AWS Signature Version 4 minima (solo lo que usa R2): pedidos con cabecera `Authorization` y URL prefirmada
 * de GET. Sin dependencias (ni el SDK de AWS). Se prueba contra los vectores oficiales de AWS (`sigv4.fixtures.ts`).
 * Nada de aca se registra: el secreto solo entra a un HMAC.
 */

export interface SigV4Credentials {
  accessKeyId: string;
  secretAccessKey: string;
}

export const SIGV4_ALGORITHM = "AWS4-HMAC-SHA256";
export const UNSIGNED_PAYLOAD = "UNSIGNED-PAYLOAD";

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key: string | Uint8Array, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

/** RFC 3986 como lo pide SigV4: solo `A-Z a-z 0-9 - _ . ~` quedan sin codificar. */
export function uriEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** Ruta canonica de S3 (se codifica una sola vez; las barras se conservan). */
export function canonicalPath(path: string): string {
  return path.split("/").map(uriEncode).join("/") || "/";
}

export function canonicalQueryString(query: ReadonlyArray<readonly [string, string]>): string {
  return query
    .map(([k, v]) => [uriEncode(k), uriEncode(v)] as const)
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
}

/** `20130524T000000Z` y `20130524`. */
export function amzDates(date: Date): { amzDate: string; dateStamp: string } {
  const amzDate = date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

export function signingKey(
  secretAccessKey: string,
  dateStamp: string,
  region: string,
  service: string,
): Buffer {
  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  return hmac(kService, "aws4_request");
}

export interface SignInput {
  method: string;
  /** Ruta SIN codificar (se codifica aca), empezando con `/`. */
  path: string;
  query?: ReadonlyArray<readonly [string, string]>;
  /** Cabeceras a firmar (todas se firman; deben incluir `host` y `x-amz-date`). */
  headers: Readonly<Record<string, string>>;
  /** Hash del cuerpo en hexa, o `UNSIGNED-PAYLOAD`. */
  payloadHash: string;
  region: string;
  service: string;
  credentials: SigV4Credentials;
  /** Instante de la firma (debe coincidir con `x-amz-date` / `X-Amz-Date`). */
  date: Date;
}

export interface SignResult {
  signature: string;
  signedHeaders: string;
  credentialScope: string;
  canonicalRequest: string;
  stringToSign: string;
}

export function sign(input: SignInput): SignResult {
  const { amzDate, dateStamp } = amzDates(input.date);
  const entries = Object.entries(input.headers)
    .map(([k, v]) => [k.toLowerCase(), v.trim().replace(/\s+/g, " ")] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const signedHeaders = entries.map(([k]) => k).join(";");
  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalPath(input.path),
    canonicalQueryString(input.query ?? []),
    entries.map(([k, v]) => `${k}:${v}\n`).join(""),
    signedHeaders,
    input.payloadHash,
  ].join("\n");
  const credentialScope = `${dateStamp}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = [
    SIGV4_ALGORITHM,
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");
  const key = signingKey(input.credentials.secretAccessKey, dateStamp, input.region, input.service);
  const signature = createHmac("sha256", key).update(stringToSign, "utf8").digest("hex");
  return { signature, signedHeaders, credentialScope, canonicalRequest, stringToSign };
}

/** Valor de la cabecera `Authorization`. */
export function authorizationHeader(input: SignInput): string {
  const { signature, signedHeaders, credentialScope } = sign(input);
  return `${SIGV4_ALGORITHM} Credential=${input.credentials.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
}

export interface PresignInput {
  method: string;
  /** Host (con puerto si no es el estandar). */
  host: string;
  path: string;
  /** Parametros propios de la URL (p. ej. `response-content-disposition`); entran a la firma. */
  query?: ReadonlyArray<readonly [string, string]>;
  expiresInSeconds: number;
  region: string;
  service: string;
  credentials: SigV4Credentials;
  date: Date;
}

/** Query completa (con `X-Amz-Signature`) de una URL prefirmada: el cuerpo no se firma y solo se firma `host`. */
export function presignQuery(input: PresignInput): string {
  const { amzDate, dateStamp } = amzDates(input.date);
  const query: Array<readonly [string, string]> = [
    ...(input.query ?? []),
    ["X-Amz-Algorithm", SIGV4_ALGORITHM],
    [
      "X-Amz-Credential",
      `${input.credentials.accessKeyId}/${dateStamp}/${input.region}/${input.service}/aws4_request`,
    ],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(input.expiresInSeconds)],
    ["X-Amz-SignedHeaders", "host"],
  ];
  const { signature } = sign({
    method: input.method,
    path: input.path,
    query,
    headers: { host: input.host },
    payloadHash: UNSIGNED_PAYLOAD,
    region: input.region,
    service: input.service,
    credentials: input.credentials,
    date: input.date,
  });
  return `${canonicalQueryString(query)}&X-Amz-Signature=${signature}`;
}
