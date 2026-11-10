/**
 * Regla unica de indexacion. Sin dependencias para poder usarla desde next.config.ts.
 * Solo `VERCEL_ENV === "production"` es indexable: si la variable falta, se asume NO produccion (falla cerrado).
 */
export function isProductionEnv(vercelEnv: string | undefined): boolean {
  return vercelEnv === "production";
}

/** Header `X-Robots-Tag` para entornos que no son produccion; `null` en produccion. */
export function robotsHeaderFor(
  vercelEnv: string | undefined,
): { key: string; value: string } | null {
  return isProductionEnv(vercelEnv) ? null : { key: "X-Robots-Tag", value: "noindex, nofollow" };
}
