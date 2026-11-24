import { existsSync, readFileSync } from "node:fs";
import { LOCAL_ENV_FILE, parseEnvVars } from "./env-file.js";
import { NO_ACCOUNTS, type DemoAccounts } from "./accounts.js";
import {
  DEMO_ALTOS_TENANT,
  DEMO_COSTA_TENANT,
  DEMO_REAL_TENANT,
  DEMO_SMARTPROP_TENANT,
  DEMO_TENANTS,
  userEmail,
} from "./seed-db.js";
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

export const GOOGLE_ENV_FILE = LOCAL_ENV_FILE;

const KEYS = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI"] as const;

/** Lee `CLAVE=valor` (con `export`, comillas y comentarios opcionales) y devuelve SOLO las claves de Google. */
export function parseGoogleVars(text: string): Partial<Record<(typeof KEYS)[number], string>> {
  return parseEnvVars(text, KEYS);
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
export function demoGoogleAccounts(
  state: DemoState,
  /** D44.4: con las direcciones reales configuradas, el fake las ofrece (en lugar de las ficticias). */
  accounts: DemoAccounts = NO_ACCOUNTS,
): {
  sub: string;
  email: string;
  name: string;
}[] {
  const offered = DEMO_TENANTS.flatMap((tenant) =>
    (["owner", "admin", "agent"] as const).map((role) => ({
      sub: `demo-google-${tenant.slug}-${role}`,
      email: userEmail(tenant.slug, role),
      name: `${tenant.name} · ${role}`,
    })),
  );
  // D30: la inmobiliaria real de prueba solo tiene un owner de ejemplo; sus dos usuarios son invitaciones pendientes.
  if (state.tenants.real) {
    offered.push({
      sub: `demo-google-${DEMO_REAL_TENANT.slug}-owner`,
      email: userEmail(DEMO_REAL_TENANT.slug, "owner"),
      name: `${DEMO_REAL_TENANT.name} · owner`,
    });
  }
  // D37: «SmartProp» tiene un owner y un agente. D44.4: el owner puede ser la direccion real configurada.
  if (state.tenants.smartprop) {
    for (const role of ["owner", "agent"] as const) {
      offered.push({
        sub: `demo-google-${DEMO_SMARTPROP_TENANT.slug}-${role}`,
        email:
          role === "owner" && accounts.identities.smartpropOwnerEmail
            ? accounts.identities.smartpropOwnerEmail
            : userEmail(DEMO_SMARTPROP_TENANT.slug, role),
        name: `${DEMO_SMARTPROP_TENANT.name} · ${role}`,
      });
    }
  }
  // D44: las dos demos publicas nuevas tienen un owner y un agente.
  for (const [key, tenant] of [
    ["costa", DEMO_COSTA_TENANT],
    ["altos", DEMO_ALTOS_TENANT],
  ] as const) {
    if (!state.tenants[key]) continue;
    for (const role of ["owner", "agent"] as const) {
      offered.push({
        sub: `demo-google-${tenant.slug}-${role}`,
        email: userEmail(tenant.slug, role),
        name: `${tenant.name} · ${role}`,
      });
    }
  }
  return [
    ...offered,
    {
      sub: "demo-google-sin-usuario",
      email: "sin.usuario@example.com",
      name: "Sin usuario (se rechaza)",
    },
    {
      sub: "demo-google-superadmin",
      // La API rechaza el inicio con Google del superadmin (entra con contrasena y 2FA, D21): se ofrece para verlo.
      email: accounts.identities.superadminEmail ?? state.superadmin.email,
      name: "Superadmin (se rechaza)",
    },
  ];
}

/** Carga esas cuentas en el servidor de fakes (en memoria: se repite en cada `pnpm demo`). */
export async function offerDemoGoogleAccounts(
  fakesUrl: string,
  state: DemoState,
  accounts: DemoAccounts = NO_ACCOUNTS,
): Promise<void> {
  const response = await fetch(`${fakesUrl}/google/__control/accounts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accounts: demoGoogleAccounts(state, accounts) }),
  });
  if (!response.ok) throw new Error("No se pudieron cargar las cuentas del Google falso");
}
