/**
 * Regla unica de indexacion. Sin dependencias para poder usarla desde next.config.ts.
 * Solo `VERCEL_ENV === "production"` es indexable: si la variable falta, se asume NO produccion (falla cerrado).
 */
export function isProductionEnv(vercelEnv: string | undefined): boolean {
  return vercelEnv === "production";
}

export const NOINDEX_HEADER = { key: "X-Robots-Tag", value: "noindex, nofollow" } as const;

/** Rutas (relativas al basePath) que nunca se indexan, tampoco en produccion. */
export const ALWAYS_NOINDEX_SOURCES = [
  "/panel",
  "/panel/:path*",
  "/admin",
  "/admin/:path*",
  "/ingresar",
  "/ingresar/:path*",
  "/recuperar",
  "/restablecer",
  "/invitacion",
  "/sesion/:path*",
];

/** Header `X-Robots-Tag` para entornos que no son produccion; `null` en produccion. */
export function robotsHeaderFor(
  vercelEnv: string | undefined,
): { key: string; value: string } | null {
  return isProductionEnv(vercelEnv) ? null : { ...NOINDEX_HEADER };
}

/** Reglas de headers: todo el sitio fuera de produccion; en produccion, panel, admin y pantallas de sesion. */
export function headerRulesFor(
  vercelEnv: string | undefined,
): { source: string; headers: { key: string; value: string }[] }[] {
  const header = robotsHeaderFor(vercelEnv);
  if (header) return [{ source: "/:path*", headers: [header] }];
  return ALWAYS_NOINDEX_SOURCES.map((source) => ({ source, headers: [{ ...NOINDEX_HEADER }] }));
}
