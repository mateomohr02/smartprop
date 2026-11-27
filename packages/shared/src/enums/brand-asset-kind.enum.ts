import { z } from "zod";

/**
 * Recurso de marca de un tenant que sube el superadmin (D46.3). Se guarda en el borrador de `TenantSite`:
 * `logoLight` → `brand.logo.light`, `logoDark` → `brand.logo.dark`, `favicon` → `brand.favicon`.
 */
export const BRAND_ASSET_KINDS = ["logoLight", "logoDark", "favicon"] as const;
export const BrandAssetKindSchema = z.enum(BRAND_ASSET_KINDS, "El recurso de marca no es válido");
export type BrandAssetKind = z.infer<typeof BrandAssetKindSchema>;
