import {
  BRAND_ASSET_MAX_BYTES,
  BRAND_ASSET_MIME_TYPES,
  BrandAssetSignRequestSchema,
  isBrandCloudinaryId,
  type BrandAssetKind,
  type SiteBrand,
} from "@smartprop/shared";
import { UploadError, uploadToCloudinary } from "@/lib/api/cloudinary-upload";
import { signBrandAssetAction } from "../actions/site.actions";
import { BRAND_MESSAGES } from "../brand-messages";
import { failureText } from "../messages";

/**
 * Recursos de marca del editor del sitio (D46.3, B2): validacion previa, subida directa a Cloudinary con la firma de
 * la API y cambios sobre `brand` del borrador. El borrador guarda solo el `cloudinaryId` (`SiteImageSchema`).
 */

export type BrandUploadResult =
  { ok: true; publicId: string; cloudName: string } | { ok: false; message: string };

const CLOUD_NAME = /^[A-Za-z0-9_-]{1,64}$/;

/** Valor del atributo `accept` del selector de archivos de cada recurso. */
export function brandAccept(kind: BrandAssetKind): string {
  const mimes: readonly string[] = BRAND_ASSET_MIME_TYPES[kind];
  return [...mimes, ...(kind === "favicon" ? [".ico"] : [])].join(",");
}

/** "Formatos: SVG, PNG, WebP o JPG, hasta 2 MB." (texto de ayuda del recurso). */
export function brandFormatsText(kind: BrandAssetKind): string {
  const max = BRAND_ASSET_MAX_BYTES[kind];
  const size = max >= 1024 * 1024 ? `${max / (1024 * 1024)} MB` : `${Math.floor(max / 1024)} KB`;
  return kind === "favicon"
    ? `Formatos: PNG, SVG o ICO, hasta ${size}.`
    : `Formatos: SVG, PNG, WebP o JPG, hasta ${size}.`;
}

/**
 * Valida el archivo en el navegador con el mismo schema que la API (tipo y tamano por recurso). Devuelve el mensaje en
 * espanol del primer problema o `null` si el archivo se puede subir.
 */
export function validateBrandFile(
  kind: BrandAssetKind,
  file: { type: string; size: number },
): string | null {
  const parsed = BrandAssetSignRequestSchema.safeParse({
    kind,
    mimeType: file.type,
    bytes: file.size,
  });
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? BRAND_MESSAGES.invalidFile);
}

/** URL de entrega para la vista previa; sin nombre de cuenta valido no hay URL (la vista muestra un marcador). */
export function brandDeliveryUrl(
  cloudName: string | null,
  cloudinaryId: string,
  kind: BrandAssetKind,
): string | null {
  if (cloudName === null || !CLOUD_NAME.test(cloudName)) return null;
  const path = cloudinaryId
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const transform = kind === "favicon" ? "c_fit,w_64,h_64" : "c_limit,w_480";
  return `https://res.cloudinary.com/${cloudName}/image/upload/${transform}/${path}`;
}

/** Nombre de cuenta de Cloudinary a partir de una variable de entorno (o `null` si no es valido). */
export function parseCloudName(value: string | undefined): string | null {
  return value !== undefined && CLOUD_NAME.test(value) ? value : null;
}

/**
 * Pide la firma a la API y sube el archivo directo a Cloudinary. Comprueba que el `public_id` devuelto sea de la carpeta
 * de marca de ESTE tenant antes de entregarlo para guardarlo en el borrador.
 */
export async function uploadBrandAsset(
  tenantId: string,
  kind: BrandAssetKind,
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<BrandUploadResult> {
  const invalid = validateBrandFile(kind, file);
  if (invalid) return { ok: false, message: invalid };
  const signed = await signBrandAssetAction(tenantId, {
    kind,
    mimeType: file.type,
    bytes: file.size,
  });
  if (!signed.ok) {
    return { ok: false, message: failureText(signed.kind, signed.code, signed.message) };
  }
  try {
    const { publicId } = await uploadToCloudinary(file, signed.data, {
      ...(onProgress ? { onProgress } : {}),
    });
    if (!isBrandCloudinaryId(publicId, tenantId)) {
      return { ok: false, message: BRAND_MESSAGES.unexpectedId };
    }
    return { ok: true, publicId, cloudName: signed.data.cloudName };
  } catch (error) {
    const rejected = error instanceof UploadError && error.kind === "rejected";
    return { ok: false, message: rejected ? BRAND_MESSAGES.rejected : BRAND_MESSAGES.network };
  }
}

type BrandAssets = Pick<SiteBrand, "logo" | "favicon">;

/**
 * Cambia un recurso de la marca sin tocar el resto (conserva el `alt` ya cargado). `cloudinaryId = null` lo quita.
 * Quitar el logo claro quita tambien el oscuro (el schema exige `light` para tener `logo`) y el oscuro solo se puede
 * cargar si ya hay claro. No muta lo recibido.
 */
export function applyBrandAsset(
  current: BrandAssets,
  kind: BrandAssetKind,
  cloudinaryId: string | null,
): BrandAssets {
  const { logo, favicon } = current;
  if (kind === "favicon") {
    return {
      ...(logo ? { logo } : {}),
      ...(cloudinaryId !== null ? { favicon: { ...favicon, cloudinaryId } } : {}),
    };
  }
  const favicon_ = favicon ? { favicon } : {};
  if (kind === "logoLight") {
    return cloudinaryId === null
      ? { ...favicon_ }
      : { logo: { ...logo, light: { ...logo?.light, cloudinaryId } }, ...favicon_ };
  }
  if (!logo) return { ...favicon_ };
  return {
    logo:
      cloudinaryId === null
        ? { light: logo.light }
        : { ...logo, dark: { ...logo.dark, cloudinaryId } },
    ...favicon_,
  };
}
