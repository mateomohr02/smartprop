import {
  BRAND_ASSET_MAX_BYTES,
  BRAND_ASSET_MIME_TYPES,
  BrandAssetSignResponseSchema,
  brandCloudinaryFolder,
  isBrandCloudinaryId,
  type BrandAssetKind,
  type BrandAssetSignRequest,
  type BrandAssetSignResponse,
  type SiteImage,
  type TenantSite,
} from "@smartprop/shared";
import { MediaStorageError, type MediaStorage } from "../../integrations/cloudinary/index.js";
import { CodedError } from "../../shared/http/errors.js";

/**
 * Recursos de marca del tenant (D46.3): firma de subida y validacion de los ids del borrador. La carpeta SIEMPRE la
 * arma la API con `brandCloudinaryFolder(tenantId)`; el cliente nunca la elige.
 */

/** Formato de Cloudinary (`allowed_formats`, firmado) por tipo MIME. Un solo formato por firma: la mas estrecha posible. */
export const BRAND_ALLOWED_FORMATS: Record<BrandAssetSignRequest["mimeType"], readonly string[]> = {
  "image/svg+xml": ["svg"],
  "image/png": ["png"],
  "image/webp": ["webp"],
  "image/jpeg": ["jpg"],
  "image/x-icon": ["ico"],
  "image/vnd.microsoft.icon": ["ico"],
};

export function signBrandUpload(input: {
  storage: MediaStorage;
  tenantId: string;
  request: BrandAssetSignRequest;
  timestamp: number;
}): BrandAssetSignResponse {
  const signed = input.storage.signUpload({
    folder: brandCloudinaryFolder(input.tenantId),
    resourceType: "image",
    timestamp: input.timestamp,
    // Firmado: el `resource_type` viaja en la URL sin firmar; esta restriccion es la que impide reusar la firma.
    allowedFormats: BRAND_ALLOWED_FORMATS[input.request.mimeType],
  });
  return BrandAssetSignResponseSchema.parse({
    cloudName: signed.cloudName,
    apiKey: signed.apiKey,
    timestamp: signed.timestamp,
    signature: signed.signature,
    folder: signed.folder,
    resourceType: signed.resourceType,
    ...(signed.allowedFormats ? { allowedFormats: signed.allowedFormats } : {}),
    ...(signed.uploadPreset ? { uploadPreset: signed.uploadPreset } : {}),
    kind: input.request.kind,
  });
}

interface BrandImageRef {
  kind: BrandAssetKind;
  field: string;
  image: SiteImage | undefined;
}

function brandImages(config: unknown): BrandImageRef[] {
  const brand = (config as Partial<TenantSite> | null | undefined)?.brand;
  return [
    { kind: "logoLight", field: "config.brand.logo.light.cloudinaryId", image: brand?.logo?.light },
    { kind: "logoDark", field: "config.brand.logo.dark.cloudinaryId", image: brand?.logo?.dark },
    { kind: "favicon", field: "config.brand.favicon.cloudinaryId", image: brand?.favicon },
  ];
}

export interface BrandIssue {
  field: string;
  message: string;
}

/** Recursos de marca NUEVOS o CAMBIADOS respecto de lo guardado (mover un id de un campo a otro cuenta como cambio). */
function changedBrandImages(next: unknown, stored: unknown): Array<BrandImageRef & { id: string }> {
  const before = new Map(brandImages(stored).map((ref) => [ref.kind, ref.image?.cloudinaryId]));
  const changed: Array<BrandImageRef & { id: string }> = [];
  for (const ref of brandImages(next)) {
    const id = ref.image?.cloudinaryId;
    if (id !== undefined && id !== before.get(ref.kind)) changed.push({ ...ref, id });
  }
  return changed;
}

/**
 * Errores por campo de los logos y el favicon del borrador. Un id NUEVO o CAMBIADO debe ser de la carpeta de marca de
 * ESTE tenant (`isBrandCloudinaryId(id, tenantId)`); uno que ya estaba guardado y no cambio se conserva tal cual (los
 * sitios sembrados pueden traer ids anteriores a D46). Quitar el recurso siempre se puede.
 */
export function brandImageIssues(next: unknown, stored: unknown, tenantId: string): BrandIssue[] {
  return changedBrandImages(next, stored)
    .filter((ref) => !isBrandCloudinaryId(ref.id, tenantId))
    .map((ref) => ({
      field: ref.field,
      message: "El archivo no corresponde a la carpeta de marca de esta inmobiliaria",
    }));
}

/** Formatos que Cloudinary puede informar para un recurso de marca (`jpeg` se normaliza a `jpg`). */
function allowedFormatsOf(kind: BrandAssetKind): Set<string> {
  return new Set(BRAND_ASSET_MIME_TYPES[kind].flatMap((mime) => [...BRAND_ALLOWED_FORMATS[mime]]));
}

/**
 * Verifica contra el proveedor (no contra lo que declara el cliente) cada recurso de marca nuevo o cambiado: que exista,
 * que su formato sea el de ese recurso y que no supere el tamano maximo. Si no cumple, 422 por campo y borrado
 * best-effort del archivo (el id ya paso `brandImageIssues`: es de la carpeta de marca de este tenant). Un fallo del
 * proveedor es 503. Los ids heredados que no cambian no se verifican.
 */
export async function verifyBrandUploads(
  storage: MediaStorage | undefined,
  next: unknown,
  stored: unknown,
): Promise<void> {
  const changed = changedBrandImages(next, stored);
  if (changed.length === 0) return;
  const unavailable = (): CodedError =>
    new CodedError("Servicio no disponible", 503, "SERVICE_UNAVAILABLE");
  if (!storage) throw unavailable();
  const issues: BrandIssue[] = [];
  for (const ref of changed) {
    let resource;
    try {
      resource = await storage.verifyUploaded(ref.id, "image");
    } catch (error) {
      if (error instanceof MediaStorageError) throw unavailable();
      throw error;
    }
    if (!resource) {
      issues.push({
        field: ref.field,
        message: "No encontramos el archivo subido. Subilo de nuevo.",
      });
      continue;
    }
    const format = resource.format === "jpeg" ? "jpg" : resource.format;
    if (!allowedFormatsOf(ref.kind).has(format)) {
      issues.push({
        field: ref.field,
        message: "El formato del archivo no corresponde a este recurso de marca",
      });
    } else if (resource.bytes > BRAND_ASSET_MAX_BYTES[ref.kind]) {
      issues.push({
        field: ref.field,
        message: "El archivo supera el tamaño máximo de este recurso de marca",
      });
    } else {
      continue;
    }
    storage.destroy(ref.id, "image").catch(() => undefined);
  }
  if (issues.length > 0) throw new CodedError("Datos invalidos", 422, "VALIDATION_ERROR", issues);
}
