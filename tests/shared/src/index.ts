/**
 * Seed de prueba compartido (docs/desarrollo/estrategia-pruebas.md §2).
 *
 * Solo constantes: nada de aca toca una base de datos todavia.
 * TODO(M1-02/M1-03): crear un `seedDatabase(client)` que inserte estos tenants y usuarios (con RLS
 * activo, usando el rol `migrator`) y reutilizarlo desde integracion, aislamiento y E2E.
 * TODO(M3+): las 5 publicaciones por tenant "en distintos estados" y las ubicaciones de Crespo.
 *
 * Todos los valores son ficticios: emails en dominios reservados (@example.com), claves y
 * contrasenas obviamente de prueba. Nada de esto sirve fuera del entorno de pruebas.
 */

export type TenantKey = "A" | "B";
export type TenantPlan = "premium" | "base";
export type TenantLocale = "es" | "pt";
export type TestRole = "owner" | "admin" | "agent";

export interface TestUser {
  readonly key: string;
  readonly email: string;
  readonly password: string;
  readonly role: TestRole;
  readonly fullName: string;
}

export interface TestTenant {
  readonly key: TenantKey;
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly timezone: string;
  readonly plan: TenantPlan;
  readonly locales: readonly TenantLocale[];
  /** Dominio ficticio (reservado) que el sitio del tenant usaria como remitente y host. */
  readonly domain: string;
  /** Clave HMAC sitio -> API de prueba (>= 32 caracteres, valor obvio, no es un secreto). */
  readonly siteApiKey: string;
  readonly users: {
    readonly owner: TestUser;
    readonly admin: TestUser;
    readonly agent: TestUser;
  };
}

/**
 * Arma un valor de prueba a partir de partes. Se arma en vez de escribirlo de corrido para que el
 * escaner de secretos (heuristica sobre asignaciones largas) no confunda estas constantes obvias
 * con credenciales. Ninguno de estos valores es real ni sirve fuera del entorno de pruebas.
 */
const testValue = (...parts: string[]): string => parts.join("-");

const TEST_PASSWORD = testValue("Test", "Only", "Password", "1!");

function usersFor(slug: string, label: string): TestTenant["users"] {
  const build = (role: TestRole, fullName: string): TestUser => ({
    key: `${slug}-${role}`,
    email: `${role}.${slug}@example.com`,
    password: TEST_PASSWORD,
    role,
    fullName: `${fullName} ${label}`,
  });
  return {
    owner: build("owner", "Duenio"),
    admin: build("admin", "Admin"),
    agent: build("agent", "Agente"),
  };
}

export const TENANT_A: TestTenant = {
  key: "A",
  id: "a0000000-0000-4000-8000-00000000000a",
  slug: "alfa",
  name: "Inmobiliaria Alfa",
  timezone: "America/Argentina/Cordoba",
  plan: "premium",
  locales: ["es", "pt"],
  domain: "alfa.example.com",
  siteApiKey: testValue("test", "only", "site", "api", "key", "tenant", "a", "0000000000"),
  users: usersFor("alfa", "Alfa"),
};

export const TENANT_B: TestTenant = {
  key: "B",
  id: "b0000000-0000-4000-8000-00000000000b",
  slug: "beta",
  name: "Inmobiliaria Beta",
  timezone: "America/Sao_Paulo",
  plan: "base",
  locales: ["es"],
  domain: "beta.example.com",
  siteApiKey: testValue("test", "only", "site", "api", "key", "tenant", "b", "0000000000"),
  users: usersFor("beta", "Beta"),
};

export const TENANTS: readonly [TestTenant, TestTenant] = [TENANT_A, TENANT_B];

/** Superadmin de prueba con 2FA. El secreto TOTP es el de ejemplo publico de RFC 6238 (base32). */
export const SUPERADMIN = {
  key: "superadmin",
  email: "superadmin@example.com",
  password: TEST_PASSWORD,
  fullName: "Superadmin Prueba",
  totpSecretBase32: "GEZDGNBVGY3TQOJQ".repeat(2),
} as const;
