import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { FeatureKey } from "@smartprop/shared";

/**
 * Features por tenant de la SEGUNDA API de la corrida (`api-features`, puerto 4101): hasta M8
 * (`Subscription`/`TenantFeature`) la API real falla cerrado, asi que el segundo idioma y las secciones por plan no
 * existen. Esa API corre el mismo `dist/server.js` con la fuente de features reemplazada por un archivo JSON
 * (`support/features-loader`), que las pruebas escriben con `setFeatures`. Solo el tenant F (Omega) se sirve por
 * ella; A y B siguen en la API real, sin features.
 */
export const FEATURES_FILE_ENV = "E2E_FEATURES_FILE";

export function featuresFile(): string {
  const file = process.env[FEATURES_FILE_ENV];
  if (!file) throw new Error(`Falta ${FEATURES_FILE_ENV}: ver tests/e2e/run-e2e.ts`);
  return file;
}

/** Reemplaza las features de un tenant (escritura atomica: la API lee el archivo en cada consulta). */
export function writeFeatures(
  file: string,
  tenantId: string,
  features: readonly FeatureKey[],
): void {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${String(process.pid)}.tmp`;
  writeFileSync(temp, JSON.stringify({ [tenantId]: features }));
  renameSync(temp, file);
}

export const setFeatures = (tenantId: string, features: readonly FeatureKey[]): void =>
  writeFeatures(featuresFile(), tenantId, features);
