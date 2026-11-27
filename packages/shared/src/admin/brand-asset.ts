import { z } from "zod";
import { BrandAssetKindSchema } from "../enums/brand-asset-kind.enum.js";
import {
  BRAND_ASSET_MAX_BYTES,
  BRAND_ASSET_MIME_TYPES,
  CLOUDINARY_ROOT_FOLDER,
} from "../inventory/limits.js";
import { MediaSignResponseDtoSchema } from "../inventory/media.dto.js";

/**
 * Subida de recursos de marca del tenant desde el backoffice (D46.3, B2). El superadmin pide una firma a
 * `POST /admin/tenants/:id/site/brand/sign` (el tenant va en la RUTA, nunca en el body), sube directo a
 * Cloudinary y guarda el `public_id` resultante como `cloudinaryId` de `brand.logo.light|dark` o
 * `brand.favicon` del borrador (`SiteImageSchema`, sin cambios en `TenantSiteSchema`; se publica con L07).
 * La carpeta es `smartprop/<tenantId>/brand` y la arma la API: el cliente no la elige.
 */

const UUID_LOWER = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const BRAND_FOLDER_SHAPE = new RegExp(`^${CLOUDINARY_ROOT_FOLDER}/(${UUID_LOWER})/brand$`);
const BRAND_ID_SHAPE = new RegExp(
  `^${CLOUDINARY_ROOT_FOLDER}/(${UUID_LOWER})/brand/[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*$`,
);

/** Carpeta de Cloudinary de los recursos de marca de un tenant: `smartprop/<tenantId>/brand`. */
export function brandCloudinaryFolder(tenantId: string): string {
  return `${CLOUDINARY_ROOT_FOLDER}/${tenantId.toLowerCase()}/brand`;
}

/**
 * `true` si `id` es un identificador de recurso de marca. Sin `tenantId` solo valida la forma
 * (`smartprop/<uuid>/brand/<archivo>`); con `tenantId`, además, que la carpeta sea la de ESE tenant.
 * Rechaza segmentos `.` y `..` y caracteres fuera de `[A-Za-z0-9_.-]`.
 */
export function isBrandCloudinaryId(id: unknown, tenantId?: string): id is string {
  if (typeof id !== "string" || id.length > 255) return false;
  const match = BRAND_ID_SHAPE.exec(id);
  if (!match) return false;
  if (id.split("/").some((segment) => segment === "." || segment === "..")) return false;
  return tenantId === undefined || match[1] === tenantId.toLowerCase();
}

const ALL_BRAND_MIME_TYPES = [
  "image/svg+xml",
  "image/png",
  "image/webp",
  "image/jpeg",
  "image/x-icon",
  "image/vnd.microsoft.icon",
] as const;

const formatSize = (bytes: number): string =>
  bytes >= 1024 * 1024 ? `${bytes / (1024 * 1024)} MB` : `${Math.floor(bytes / 1024)} KB`;

/**
 * Pedido de firma. Logos: svg, png, webp o jpeg hasta 2 MB. Favicon: png, svg o ico hasta 512 KB.
 */
export const BrandAssetSignRequestSchema = z
  .object({
    kind: BrandAssetKindSchema,
    mimeType: z.enum(
      ALL_BRAND_MIME_TYPES,
      "Solo se admiten archivos svg, png, webp, jpg o ico según el recurso",
    ),
    bytes: z
      .number("El tamaño debe ser un número")
      .int("El tamaño debe ser un número entero")
      .positive("El archivo está vacío"),
  })
  .strict()
  .superRefine((value, ctx) => {
    const allowed: readonly string[] = BRAND_ASSET_MIME_TYPES[value.kind];
    if (!allowed.includes(value.mimeType)) {
      ctx.addIssue({
        code: "custom",
        path: ["mimeType"],
        message: "El formato del archivo no corresponde a este recurso de marca",
      });
    }
    const max = BRAND_ASSET_MAX_BYTES[value.kind];
    if (value.bytes > max) {
      ctx.addIssue({
        code: "custom",
        path: ["bytes"],
        message: `El archivo no puede superar los ${formatSize(max)}`,
      });
    }
  });
export type BrandAssetSignRequest = z.infer<typeof BrandAssetSignRequestSchema>;

/**
 * Respuesta de la firma: el mismo formato que la firma de fotos (`MediaSignResponseDto`: `cloudName`,
 * `apiKey` pública, `timestamp`, `signature`, `folder`, `allowedFormats` firmado, `uploadPreset`), con
 * `resourceType` siempre `image`, la carpeta fija de marca y el `kind` pedido. El secreto nunca sale de la API.
 */
export const BrandAssetSignResponseSchema = MediaSignResponseDtoSchema.extend({
  kind: BrandAssetKindSchema,
  folder: z.string().regex(BRAND_FOLDER_SHAPE, "La carpeta de la marca no es válida"),
  resourceType: z.literal("image"),
});
export type BrandAssetSignResponse = z.infer<typeof BrandAssetSignResponseSchema>;
