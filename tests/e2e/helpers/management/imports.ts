import { inflateRawSync } from "node:zlib";
import type { PlaywrightWorkerArgs } from "@playwright/test";
import { URLS } from "../../environment";
import type { ApiResult } from "../../support/api";
import { MANAGEMENT_BASE } from "./index";

/**
 * Ayudas de E2E-14g (importacion desde planilla, GM6-10): llamadas a `/imports` (la subida es multipart: el cliente `api` solo manda JSON)
 * y lectura de un `.xlsx` por dentro (es un zip con compresion `deflate`). Los archivos de prueba los arman `buildCsv` y `buildXlsx` de
 * `apps/api/test-utils/import-fixtures.ts`, con los VALORES escritos a mano por cada prueba.
 */

export const IMPORTS_PATH = `${MANAGEMENT_BASE}/imports`;
export const ALERTS_BASE = `${MANAGEMENT_BASE}/alerts`;
export const OVERVIEW_PATH = `${MANAGEMENT_BASE}/overview`;

export interface UploadFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

/** `POST /imports`: sube un archivo a la API (comun o con features) con el token de la persona. */
export async function apiUploadImport(
  playwright: PlaywrightWorkerArgs["playwright"],
  token: string,
  file: UploadFile,
  baseUrl: string = URLS.api,
): Promise<ApiResult> {
  const context = await playwright.request.newContext({ baseURL: baseUrl });
  try {
    const response = await context.post(IMPORTS_PATH, {
      headers: { authorization: `Bearer ${token}` },
      multipart: { file },
    });
    const text = await response.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    return { status: response.status(), body, headers: response.headers(), setCookies: {} };
  } finally {
    await context.dispose();
  }
}

export const csvFile = (name: string, buffer: Buffer): UploadFile => ({
  name,
  mimeType: "text/csv",
  buffer,
});

export const xlsxFile = (name: string, buffer: Buffer): UploadFile => ({
  name,
  mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  buffer,
});

/** Una parte de un zip: nombre y bytes ya descomprimidos. */
export type ZipParts = Record<string, Buffer>;

/**
 * Lee un zip por su directorio central (soporta `stored` y `deflate`, que es lo que escribe `fflate`). Sirve para mirar por dentro
 * el `.xlsx` de la plantilla sin evaluar nada: hojas, formulas y partes prohibidas.
 */
export function readZipParts(buffer: Buffer): ZipParts {
  const endAt = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (endAt < 0) throw new Error("no es un zip: falta el registro final");
  const count = buffer.readUInt16LE(endAt + 10);
  let offset = buffer.readUInt32LE(endAt + 16);
  const parts: ZipParts = {};
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error("directorio central invalido");
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localAt = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    const localName = buffer.readUInt16LE(localAt + 26);
    const localExtra = buffer.readUInt16LE(localAt + 28);
    const start = localAt + 30 + localName + localExtra;
    const raw = buffer.subarray(start, start + compressedSize);
    if (method === 0) parts[name] = Buffer.from(raw);
    else if (method === 8) parts[name] = inflateRawSync(raw);
    else throw new Error(`metodo de compresion no soportado: ${String(method)}`);
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return parts;
}

/** Nombres de las hojas de un `.xlsx`, en el orden del libro. */
export function xlsxSheetNames(parts: ZipParts): string[] {
  const workbook = parts["xl/workbook.xml"]?.toString("utf8") ?? "";
  return [...workbook.matchAll(/<sheet [^>]*name="([^"]+)"/g)].map((m) => m[1]!);
}
