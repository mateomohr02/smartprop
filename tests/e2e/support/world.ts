import { readFileSync } from "node:fs";

/**
 * El "mundo" de una corrida E2E: lo que `run-e2e.ts` sembro en el Postgres real y los valores
 * aleatorios de esa corrida (claves, contrasena, secreto TOTP). Se pasa a Playwright por un archivo
 * temporal (`E2E_WORLD_FILE`): ni va al repo ni queda en el entorno de los procesos hijos mas alla de lo
 * que cada app necesita.
 */
export type SeedRole = "owner" | "admin" | "agent";

export interface WorldUser {
  readonly id: string;
  readonly email: string;
  readonly role: SeedRole;
  readonly tenantId: string;
}

/** Usuarios de un tenant: los tres roles estandar mas cuentas dedicadas a pruebas puntuales. */
export interface WorldTenant {
  readonly id: string;
  readonly slug: string;
  readonly status: string;
  readonly owner: WorldUser;
  readonly admin: WorldUser | null;
  readonly agent: WorldUser | null;
  /** Cuentas con un solo fin para no contaminar a las demas pruebas (que corren en paralelo). */
  readonly extras: Readonly<Record<string, WorldUser>>;
  /** Dominio propio (host) del sitio del tenant, si tiene. */
  readonly domain: string | null;
  /** `REVALIDATE_SECRET` del sitio (L08), en claro SOLO aca: en la base esta cifrado. `null` si no tiene sitio. */
  readonly revalidateSecret: string | null;
  /** Clave HMAC del sitio (aleatoria en la corrida) de los tenants que no la traen de `test-seed` (F). */
  readonly siteApiKey?: string | null;
}

/** Superadmin con TOTP propio (sembrado como el principal, secreto aleatorio en cada corrida). */
export interface WorldSuperadmin {
  readonly id: string;
  readonly email: string;
  readonly totpSecretBase32: string;
}

export interface World {
  readonly db: { readonly appUri: string; readonly migratorUri: string };
  /** URL base de la API HTTP del Mailpit de la corrida (los emails del fake de Resend llegan ahi; ver `support/mailpit.ts`). */
  readonly mailpitUrl: string;
  readonly secrets: {
    readonly jwt: string;
    readonly encryption: string;
    readonly rateLimitSalt: string;
    readonly smartpropServer: string;
  };
  /** Contrasena comun de los usuarios sembrados en esta corrida (aleatoria). */
  readonly password: string;
  readonly superadmin: WorldSuperadmin;
  /**
   * Superadmins dedicados a E2E-08 (uno por prueba): el 2FA es monotono (cada codigo sirve una vez) y las
   * pruebas de catalogo corren en paralelo con las del superadmin principal, asi que NO comparten cuenta.
   */
  readonly catalogAdmins: Readonly<Record<string, WorldSuperadmin>>;
  readonly tenants: {
    readonly A: WorldTenant;
    readonly B: WorldTenant;
    /** Tercer tenant activo (E2E-08: el caso "Centro" con tres inmobiliarias). */
    readonly C: WorldTenant;
    /** Omega (M4-05): sitio en modo produccion con idioma secundario, tracking y features (ver `support/omega.ts`). */
    readonly F: WorldTenant;
    /**
     * Tenant dedicado a las pruebas del PANEL de metricas (M6-05/06): sin sitio, con plan completo por la fuente de
     * features inyectada. Es propio para que ninguna otra prueba (p. ej. un formulario del sitio de Omega) le agregue
     * consultas o cambie sus features mientras corre en paralelo.
     */
    readonly M: WorldTenant;
    /** Gemelo de M con el plan Base (sin features): el panel de metricas lo usa en lugar de A, que otras pruebas llenan de consultas y rechazos. */
    readonly N: WorldTenant;
    /**
     * Tenants dedicados a los cobros D43 (E2E-13): la API limita el alta y el cambio de plan a 5 por hora y por usuario (10 por
     * inmobiliaria), asi que cada recorrido que hace varios cambios usa el suyo. A y B siguen siendo el actor y el espectador.
     */
    readonly cobros1: WorldTenant;
    readonly cobros2: WorldTenant;
    readonly cobros3: WorldTenant;
    /** Inmobiliaria limpia para el recorrido de la gestion (E2E-14h, GM6-10): el resumen G1 y la tarjeta B4 con numeros escritos a mano. */
    readonly gestion1: WorldTenant;
    /** Tenants en otros estados de suscripcion (rama H de L12 / A6 de L01). */
    readonly blocked: WorldTenant;
    readonly pastDue: WorldTenant;
    readonly siteSuspended: WorldTenant;
    readonly canceled: WorldTenant;
  };
}

export const WORLD_FILE_ENV = "E2E_WORLD_FILE";

/** Lee el mundo de la corrida; falla claro si se invoco Playwright sin pasar por `pnpm test:e2e`. */
export function loadWorld(): World {
  const file = process.env[WORLD_FILE_ENV];
  if (!file) {
    throw new Error(
      `Falta ${WORLD_FILE_ENV}: el E2E necesita el Postgres real que levanta "pnpm test:e2e" ` +
        "(tests/e2e/run-e2e.ts). No ejecute 'playwright test' a mano.",
    );
  }
  return JSON.parse(readFileSync(file, "utf8")) as World;
}
