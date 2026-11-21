import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "./config.js";
import { DEMO_TENANTS, userEmail } from "./seed-db.js";
import type { DemoState } from "./state.js";

/**
 * Inicio de sesion con Google en la demo (D28). Dos modos, sin configurar nada a mano:
 *  - REAL: si `apps/api/.env.local` trae `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` y `GOOGLE_REDIRECT_URI`, la API de la
 *    demo usa Google de verdad con esas variables (el redirect URI registrado es `http://127.0.0.1:7100/api/v1/auth/google/callback`).
 *  - FALSO: sin ellas, la API usa su implementacion real contra el proveedor OIDC falso del servidor de fakes
 *    (`<fakes>/google`), con una pantalla minima de "elegir cuenta".
 *
 * Los valores del archivo se leen EN MEMORIA y van solo al entorno del proceso de la API: nunca se imprimen, se registran
 * ni se copian a otro archivo.
 */
export interface DemoGoogleReal {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export const GOOGLE_ENV_FILE = join(REPO_ROOT, "apps", "api", ".env.local");

const KEYS = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI"] as const;

/** Lee `CLAVE=valor` (con `export`, comillas y comentarios opcionales) y devuelve SOLO las claves de Google. */
export function parseGoogleVars(text: string): Partial<Record<(typeof KEYS)[number], string>> {
  const out: Partial<Record<(typeof KEYS)[number], string>> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    const name = match?.[1];
    if (!match || !name || !(KEYS as readonly string[]).includes(name)) continue;
    let value = (match[2] ?? "").trim();
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.endsWith(quote) && value.length >= 2) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "");
    }
    if (value !== "") out[name as (typeof KEYS)[number]] = value;
  }
  return out;
}

/** Credenciales reales del archivo local, o `null` si no estan las tres (modo falso). */
export function readRealGoogle(file: string = GOOGLE_ENV_FILE): DemoGoogleReal | null {
  if (!existsSync(file)) return null;
  const vars = parseGoogleVars(readFileSync(file, "utf8"));
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI } = vars;
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REDIRECT_URI) return null;
  return {
    clientId: GOOGLE_CLIENT_ID,
    clientSecret: GOOGLE_CLIENT_SECRET,
    redirectUri: GOOGLE_REDIRECT_URI,
  };
}

/** Cuentas que ofrece la pantalla "elegir cuenta" del proveedor falso: los usuarios de la demo y dos que deben ser rechazadas. */
export function demoGoogleAccounts(state: DemoState): {
  sub: string;
  email: string;
  name: string;
}[] {
  const accounts = DEMO_TENANTS.flatMap((tenant) =>
    (["owner", "admin", "agent"] as const).map((role) => ({
      sub: `demo-google-${tenant.slug}-${role}`,
      email: userEmail(tenant.slug, role),
      name: `${tenant.name} · ${role}`,
    })),
  );
  return [
    ...accounts,
    {
      sub: "demo-google-sin-usuario",
      email: "sin.usuario@example.com",
      name: "Sin usuario (se rechaza)",
    },
    {
      sub: "demo-google-superadmin",
      email: state.superadmin.email,
      name: "Superadmin (se rechaza)",
    },
  ];
}

/** Carga esas cuentas en el servidor de fakes (en memoria: se repite en cada `pnpm demo`). */
export async function offerDemoGoogleAccounts(fakesUrl: string, state: DemoState): Promise<void> {
  const response = await fetch(`${fakesUrl}/google/__control/accounts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accounts: demoGoogleAccounts(state) }),
  });
  if (!response.ok) throw new Error("No se pudieron cargar las cuentas del Google falso");
}
