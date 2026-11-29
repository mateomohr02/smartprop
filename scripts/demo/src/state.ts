import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STATE_DIR } from "./config.js";
import { demoPassword, encodeBase32 } from "./crypto.js";

export interface DemoTenantState {
  id: string;
  siteApiKey: string;
  revalidateSecret: string;
}

export interface DemoProc {
  pid: number;
  /** Texto que debe aparecer en la linea de comandos del proceso (para no matar un pid reciclado). */
  match: string;
  /** Huella de la configuracion con la que se lanzo (hoy, el mapa de revalidacion del worker): `worker-restart.ts`. */
  fingerprint?: string;
}

/**
 * Estado local de la demo (`scripts/demo/.state/state.json`, ignorado por git, permisos 0600). Todo valor secreto es
 * ALEATORIO y vive solo aca y en el Postgres local de la demo: nada de esto esta en el repo ni es una credencial real.
 */
export interface DemoState {
  version: 1;
  portBase: number;
  secrets: {
    pgPassword: string;
    roleMigrator: string;
    roleApp: string;
    roleReadonly: string;
    jwt: string;
    encryption: string;
    rateLimitSalt: string;
    smartpropServer: string;
    mpWebhook: string;
    mpToken: string;
  };
  /** Contrasena de TODAS las cuentas de la demo (ficticia). */
  password: string;
  /**
   * Superadmin de la demo. `email` es SIEMPRE la direccion ficticia: la real (D44.4, `DEMO_SUPERADMIN_EMAIL`) se lee de
   * `apps/api/.env.local` en cada corrida y nunca se guarda aca.
   */
  superadmin: { email: string; totpSecret: string };
  /** `real` (D30) se crea solo si `apps/api/.env.local` trae `DEMO_REAL_*`; las direcciones NUNCA se guardan aca. */
  tenants: {
    norte: DemoTenantState;
    sur: DemoTenantState;
    real?: DemoTenantState;
    /** D37: inmobiliaria de prueba «SmartProp». Opcional para leer demos instaladas antes de que existiera. */
    smartprop?: DemoTenantState;
    /** D43: inmobiliaria piloto SIN suscripcion ni configuracion pagada (muestra el link de configuracion). */
    pilot?: DemoTenantState;
    /** D44: demos publicas «Costa Norte Propiedades» (editorial) y «Altos del Valle» (essential). */
    costa?: DemoTenantState;
    altos?: DemoTenantState;
    /** Demo de gestion (`pnpm demo:gestion`): la unica inmobiliaria de esa demo, con la feature `management`. */
    gestion?: DemoTenantState;
  };
  steps: {
    roles: boolean;
    catalog: boolean;
    tenants: boolean;
    content: boolean;
    /** D30: tenant real de prueba creado, su contenido sembrado y cada invitacion ya enviada (solo banderas). */
    realTenant?: boolean;
    realContent?: boolean;
    realInviteAdmin?: boolean;
    realInviteAgent?: boolean;
    /** D37: tenant «SmartProp» creado y su contenido (logo, 10 publicaciones con fotos) sembrado. */
    smartpropTenant?: boolean;
    smartpropContent?: boolean;
    /** D43: configuracion bonificada para las inmobiliarias con suscripcion, y tenant piloto creado. */
    setupWaived?: boolean;
    pilotTenant?: boolean;
    /** D44: tenants de las demos publicas nuevas creados y su contenido (logo, 10 publicaciones, blog) sembrado. */
    costaTenant?: boolean;
    costaContent?: boolean;
    altosTenant?: boolean;
    altosContent?: boolean;
    /** Demo de gestion: cada paso de `gestion-seed.ts`, para poder reanudar. */
    gestionBase?: boolean;
    gestionImport?: boolean;
    gestionMovement?: boolean;
  };
  procs: Record<string, DemoProc>;
}

const file = (): string => join(STATE_DIR, "state.json");
export const logDir = (): string => join(STATE_DIR, "logs");

const hex = (bytes: number): string => randomBytes(bytes).toString("hex");

export const newTenantState = (): DemoTenantState => ({
  id: randomUUID(),
  siteApiKey: hex(24),
  revalidateSecret: hex(24),
});

export function newState(portBase: number): DemoState {
  const tenant = newTenantState;
  return {
    version: 1,
    portBase,
    secrets: {
      pgPassword: hex(12),
      roleMigrator: hex(18),
      roleApp: hex(18),
      roleReadonly: hex(18),
      jwt: randomBytes(48).toString("base64"),
      encryption: randomBytes(32).toString("base64"),
      rateLimitSalt: hex(24),
      smartpropServer: hex(32),
      mpWebhook: hex(24),
      mpToken: `demo-${hex(16)}`,
    },
    password: demoPassword(),
    superadmin: { email: "superadmin@demo.example.com", totpSecret: encodeBase32(randomBytes(20)) },
    tenants: {
      norte: tenant(),
      sur: tenant(),
      smartprop: tenant(),
      pilot: tenant(),
      costa: tenant(),
      altos: tenant(),
    },
    steps: { roles: false, catalog: false, tenants: false, content: false },
    procs: {},
  };
}

export function loadState(): DemoState | null {
  if (!existsSync(file())) return null;
  return JSON.parse(readFileSync(file(), "utf8")) as DemoState;
}

export function saveState(state: DemoState): void {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(file(), JSON.stringify(state, null, 2), { mode: 0o600 });
}

export function clearState(): void {
  rmSync(STATE_DIR, { recursive: true, force: true });
}

export function dbUrls(state: DemoState, pgPort: number) {
  const url = (user: string, password: string): string =>
    `postgresql://${user}:${password}@127.0.0.1:${String(pgPort)}/smartprop_demo`;
  return {
    superuser: url("smartprop", state.secrets.pgPassword),
    migrator: url("migrator", state.secrets.roleMigrator),
    app: url("app", state.secrets.roleApp),
  };
}
