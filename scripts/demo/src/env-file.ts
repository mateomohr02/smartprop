import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "./config.js";

/**
 * Archivo local con las cuentas REALES de la demo (D28 Google, D30 Resend y Cloudinary): `apps/api/.env.local`, ignorado
 * por git. Los valores se leen EN MEMORIA y van solo al entorno de los procesos de la demo: nunca se imprimen, se
 * registran ni se copian a otro archivo (ni a `state.json`).
 */
export const LOCAL_ENV_FILE = join(REPO_ROOT, "apps", "api", ".env.local");

/** Lee `CLAVE=valor` (con `export`, comillas y comentarios opcionales) y devuelve SOLO las claves pedidas y con valor. */
export function parseEnvVars<K extends string>(
  text: string,
  keys: readonly K[],
): Partial<Record<K, string>> {
  const out: Partial<Record<K, string>> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    const name = match?.[1];
    if (!match || !name || !(keys as readonly string[]).includes(name)) continue;
    let value = (match[2] ?? "").trim();
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.endsWith(quote) && value.length >= 2) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "");
    }
    if (value !== "") out[name as K] = value;
  }
  return out;
}

/** Variables pedidas del archivo local; `{}` si el archivo no existe. */
export function readEnvVars<K extends string>(
  keys: readonly K[],
  file: string = LOCAL_ENV_FILE,
): Partial<Record<K, string>> {
  if (!existsSync(file)) return {};
  return parseEnvVars(readFileSync(file, "utf8"), keys);
}
