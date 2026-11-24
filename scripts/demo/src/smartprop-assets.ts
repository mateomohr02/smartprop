import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DemoAccounts } from "./accounts.js";
import { CLOUDINARY_REAL_API_ORIGIN } from "./cloudinary.js";
import { DemoError, STATE_DIR } from "./config.js";
import { fakesCloudinary } from "./env.js";
import { logoPublicId } from "./sitecfg.js";
import { PHOTO_MAX_BYTES, photoUrl, type DemoPhoto } from "./smartprop-photos.js";

/**
 * D37 · Archivos de la inmobiliaria «SmartProp»: fotos de Unsplash (cache local) y logo (PNG del isotipo de SmartProp, D38).
 * Nada de lo que se lee de `apps/api/.env.local` se imprime: los errores nombran la foto o el archivo, no la cuenta.
 */
export const PHOTOS_DIR = join(STATE_DIR, "photos");

const BRAND_DIR = fileURLToPath(new URL("../../../apps/smartprop/public/brand/", import.meta.url));
/** D38: isotipo real de SmartProp (PNG 256 px con transparencia). Un solo logo: el azul no se ve sobre el primario del tema. */
export const LOGO_FILE = join(BRAND_DIR, "smartprop-isotipo.png");

/** JPEG de verdad (bytes magicos): evita guardar en el cache una pagina de error o un WebP. */
export const isJpeg = (bytes: Uint8Array): boolean =>
  bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

export interface CachedPhoto {
  path: string;
  bytes: number;
}

/** Intentos de mas a menos calidad: la primera descarga que entre en el tope de tamano se queda (1600 px, q80 al inicio). */
const ATTEMPTS = [
  { width: 1600, quality: 80 },
  { width: 1600, quality: 72 },
  { width: 1600, quality: 64 },
  { width: 1400, quality: 64 },
  { width: 1200, quality: 64 },
] as const;

/**
 * Descarga una foto a `dir` (si no esta ya) y devuelve su ruta. Respeta el tope de 600 KB bajando la calidad; si ni asi
 * entra, o la URL no responde con un JPEG, falla con el id de la foto (hay que reemplazarla en `smartprop-photos.ts`).
 */
export async function cachePhoto(
  photo: DemoPhoto,
  dir: string = PHOTOS_DIR,
  fetchImpl: typeof fetch = fetch,
): Promise<CachedPhoto> {
  const path = join(dir, `${photo.id}.jpg`);
  if (existsSync(path)) {
    const bytes = readFileSync(path).length;
    if (bytes > 0 && bytes <= PHOTO_MAX_BYTES) return { path, bytes };
  }
  mkdirSync(dir, { recursive: true });
  for (const { width, quality } of ATTEMPTS) {
    let body: Uint8Array;
    try {
      const response = await fetchImpl(photoUrl(photo, width, quality), {
        redirect: "follow",
        signal: AbortSignal.timeout(60_000),
      });
      if (response.status !== 200) {
        throw new DemoError(
          `La foto ${photo.id} (${photo.page}) respondio HTTP ${String(response.status)}: reemplazala en smartprop-photos.ts.`,
        );
      }
      body = new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      if (error instanceof DemoError) throw error;
      throw new DemoError(`No se pudo descargar la foto ${photo.id} (${photo.page}).`);
    }
    if (!isJpeg(body)) throw new DemoError(`La foto ${photo.id} no llego como JPEG.`);
    if (body.length <= PHOTO_MAX_BYTES) {
      writeFileSync(path, body);
      return { path, bytes: body.length };
    }
  }
  throw new DemoError(
    `La foto ${photo.id} supera ${String(PHOTO_MAX_BYTES)} bytes aun con la calidad y el ancho minimos.`,
  );
}

/** Destino de una subida directa a Cloudinary: la cuenta real (D30) o el servidor de fakes con sus claves publicas de prueba. */
export interface UploadTarget {
  base: string;
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  uploadPreset?: string;
}

export function uploadTargetFor(accounts: DemoAccounts, fakesUrl: string): UploadTarget {
  const real = accounts.cloudinary;
  if (real) {
    return {
      base: CLOUDINARY_REAL_API_ORIGIN,
      cloudName: real.cloudName,
      apiKey: real.apiKey,
      apiSecret: real.apiSecret,
      ...(real.uploadPreset ? { uploadPreset: real.uploadPreset } : {}),
    };
  }
  return { base: `${fakesUrl}/cloudinary`, ...fakesCloudinary() };
}

/** Firma de Cloudinary: SHA-1 de los parametros ordenados (`k=v&k=v`) + el secreto (sin `file`, `api_key` ni `resource_type`). */
export function signUpload(params: Record<string, string>, apiSecret: string): string {
  const text = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key] as string}`)
    .join("&");
  return createHash("sha1").update(`${text}${apiSecret}`).digest("hex");
}

/**
 * Sube el logo a `smartprop/<tenantId>/brand/logo-isotipo` (mismo prefijo que las fotos: `pnpm demo:reset`
 * lo borra con el resto). No hay endpoint de la API para el logo del sitio, asi que se firma aca con la cuenta de la demo.
 * Idempotente: sobrescribe el mismo id. Devuelve el `public_id` informado por Cloudinary.
 */
export async function uploadLogo(
  target: UploadTarget,
  tenantId: string,
  fetchImpl: typeof fetch = fetch,
  /** D44: otro logo (las demos nuevas suben un SVG propio). Por defecto, el isotipo PNG de SmartProp. */
  asset?: { publicId: string; bytes: Uint8Array; contentType: string; filename: string },
): Promise<string> {
  const publicId = asset?.publicId ?? logoPublicId(tenantId);
  const params: Record<string, string> = {
    overwrite: "true",
    public_id: publicId,
    timestamp: String(Math.floor(Date.now() / 1000)),
    ...(target.uploadPreset ? { upload_preset: target.uploadPreset } : {}),
  };
  const form = new FormData();
  for (const [key, value] of Object.entries(params)) form.set(key, value);
  form.set("api_key", target.apiKey);
  form.set("signature", signUpload(params, target.apiSecret));
  form.set(
    "file",
    new Blob([asset?.bytes ?? new Uint8Array(readFileSync(LOGO_FILE))], {
      type: asset?.contentType ?? "image/png",
    }),
    asset?.filename ?? "logo-isotipo.png",
  );
  const response = await fetchImpl(
    `${target.base}/v1_1/${encodeURIComponent(target.cloudName)}/image/upload`,
    { method: "POST", body: form, signal: AbortSignal.timeout(60_000) },
  );
  const body = (await response.json().catch(() => ({}))) as { public_id?: string };
  if (response.status !== 200 || body.public_id !== publicId) {
    throw new DemoError(`Cloudinary rechazo el logo (HTTP ${String(response.status)}).`);
  }
  return publicId;
}
