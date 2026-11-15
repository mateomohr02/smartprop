import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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

/**
 * Reemplaza las features de UN tenant y conserva las de los demas (escritura atomica: la API lee el archivo en cada
 * consulta). Antes el archivo se reescribia entero con un solo tenant: dos pruebas de tenants distintos que corren en
 * paralelo (F en E2E-07/E2E-09, A en el blog) se borraban las features entre si. Leer-modificar-escribir no es atomico
 * entre procesos (una ventana de milisegundos); las pruebas que dependen de sus features las vuelven a fijar en cada test.
 */
export function writeFeatures(
  file: string,
  tenantId: string,
  features: readonly FeatureKey[],
): void {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${String(process.pid)}.tmp`;
  let current: Record<string, unknown> = {};
  if (existsSync(file)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (typeof parsed === "object" && parsed !== null)
        current = parsed as Record<string, unknown>;
    } catch {
      // Un archivo a medio escribir por otro proceso: se parte de cero para este tenant.
    }
  }
  writeFileSync(temp, JSON.stringify({ ...current, [tenantId]: features }));
  renameSync(temp, file);
}

export const setFeatures = (tenantId: string, features: readonly FeatureKey[]): void =>
  writeFeatures(featuresFile(), tenantId, features);
