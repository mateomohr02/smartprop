import {
  BrandAssetSignResponseSchema,
  brandCloudinaryFolder,
  isBrandCloudinaryId,
  type BrandAssetKind,
  type BrandAssetSignRequest,
  type BrandAssetSignResponse,
  type SiteImage,
  type TenantSite,
} from "@smartprop/shared";
import type { MediaStorage } from "../../integrations/cloudinary/index.js";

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

/**
 * Errores por campo de los logos y el favicon del borrador. Un id NUEVO o CAMBIADO debe ser de la carpeta de marca de
 * ESTE tenant (`isBrandCloudinaryId(id, tenantId)`); uno que ya estaba guardado y no cambio se conserva tal cual (los
 * sitios sembrados pueden traer ids anteriores a D46). Quitar el recurso siempre se puede.
 */
export function brandImageIssues(
  next: unknown,
  stored: unknown,
  tenantId: string,
): Array<{ field: string; message: string }> {
  const before = new Map(brandImages(stored).map((ref) => [ref.kind, ref.image?.cloudinaryId]));
  const issues: Array<{ field: string; message: string }> = [];
  for (const ref of brandImages(next)) {
    const id = ref.image?.cloudinaryId;
    if (id === undefined || id === before.get(ref.kind)) continue;
    if (!isBrandCloudinaryId(id, tenantId)) {
      issues.push({
        field: ref.field,
        message: "El archivo no corresponde a la carpeta de marca de esta inmobiliaria",
      });
    }
  }
  return issues;
}
