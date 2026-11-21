import { appendFileSync, existsSync, readFileSync } from "node:fs";

/**
 * Libro y presupuesto de logins con contrasena (proteccion contra el 429 del limitador de login de la API).
 *
 * CAUSA QUE ESTO PREVIENE (confirmada midiendo una corrida completa). `POST /auth/login` tiene dos contadores:
 *   - por EMAIL (`LOGIN_RATE_LIMIT_MAX=10` en 15 min): un login correcto lo pone en cero, asi que los logins que
 *     salen bien no lo agotan (el dueno de A hizo 64 logins en una corrida sin un solo 429);
 *   - por IP (`loginIpMaxAttempts=100` en 15 min): NO se pone en cero. El servidor de SmartProp firma la IP del visitante
 *     (`X-SP-Client-*`) y la API la usa; una llamada SIN esa firma cae a `req.ip` = 127.0.0.1. El cliente `api` de las
 *     pruebas llama de servidor a servidor sin firma, asi que TODOS sus logins de la corrida (de cualquier cuenta y de
 *     todos los archivos) compartian un unico contador de 100: una corrida mas rapida (mas logins dentro de la misma
 *     ventana) lo pasaba y el 429 aparecia en una preparacion cualquiera, dejando decenas de pruebas "did not run".
 *
 * El limite real de la API NO se sube (`e2e-04-login` y `e2e-04-superadmin` prueban el bloqueo con el valor real). Se evita asi:
 *   1. `api.login` firma una IP de visitante distinta en cada llamada, como hace el servidor de SmartProp (ver `support/api.ts`):
 *      ya no hay un contador de IP compartido por toda la suite.
 *   2. Las sesiones de las cuentas compartidas se reutilizan entre archivos y procesos (`support/session-cache.ts`).
 *   3. Cada login por la API se anota en un libro de la corrida y `assertLoginBudget` falla con un mensaje claro si una
 *      cuenta supera `LOGIN_BUDGET` logins en 15 min (el limite real por email es 10): si alguien vuelve a loguear en cada
 *      archivo en vez de usar `loginAs`, se entera ahi y no con un 429 lejano. Los logins del formulario (`submitLogin`)
 *      solo se anotan para el informe de `run-e2e.ts`.
 */

/** Maximo de logins por la API por cuenta dentro de la ventana (el limite real de la API es 10). */
export const LOGIN_BUDGET = 8;
/** Ventana del limitador real (`LOGIN_RATE_LIMIT_WINDOW_MS`, 15 min). */
export const LOGIN_BUDGET_WINDOW_MS = 15 * 60 * 1000;

/** Variable con la ruta del libro; la fija `run-e2e.ts` (una por corrida, en la carpeta temporal del mundo). */
export const LOGIN_LEDGER_ENV = "E2E_LOGIN_LEDGER";

export type LoginVia = "api" | "ui";

export interface LoginEntry {
  readonly at: number;
  readonly email: string;
  readonly via: LoginVia;
  /** Estado HTTP si se conoce (la API); el formulario no lo expone. */
  readonly status?: number;
}

function ledgerFile(): string | undefined {
  return process.env[LOGIN_LEDGER_ENV];
}

export function readLedger(file: string | undefined = ledgerFile()): LoginEntry[] {
  if (!file || !existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as LoginEntry);
}

/** Logins por la API de `email` dentro de la ventana que termina en `now`. */
export function apiLoginsInWindow(
  entries: readonly LoginEntry[],
  email: string,
  now: number,
): number {
  const since = now - LOGIN_BUDGET_WINDOW_MS;
  return entries.filter((e) => e.email === email && e.via === "api" && e.at > since).length;
}

/** Anota un login con contrasena (una linea por llamada: `appendFileSync` con O_APPEND no mezcla procesos). */
export function recordLogin(entry: Omit<LoginEntry, "at">): void {
  const file = ledgerFile();
  if (!file) return;
  appendFileSync(file, `${JSON.stringify({ at: Date.now(), ...entry })}\n`);
}

/** Falla si un login mas por la API de `email` superaria el presupuesto. Se llama ANTES de cada login por la API. */
export function assertLoginBudget(email: string): void {
  const used = apiLoginsInWindow(readLedger(), email, Date.now());
  if (used >= LOGIN_BUDGET) {
    throw new Error(
      `Presupuesto de logins agotado para ${email}: ${String(used)} logins por la API en los ultimos ` +
        `${String(LOGIN_BUDGET_WINDOW_MS / 60_000)} min (maximo ${String(LOGIN_BUDGET)}; el limite real de la API es 10 por ` +
        "email y no se sube). Reutilice la sesion con `loginAs` / `adminLogin` (support/catalog.ts, que comparte el token " +
        "entre archivos) o use una cuenta propia de la prueba. Ver la cabecera de support/login-budget.ts.",
    );
  }
}

/** Resumen por cuenta del libro (lo imprime `run-e2e.ts` al final): logins por la API y por el formulario, y el pico. */
export function summarize(entries: readonly LoginEntry[]): string[] {
  const emails = [...new Set(entries.map((entry) => entry.email))];
  return emails
    .map((email) => {
      const own = entries.filter((entry) => entry.email === email);
      const api = own.filter((entry) => entry.via === "api");
      const peak = Math.max(0, ...api.map((entry) => apiLoginsInWindow(entries, email, entry.at)));
      const line = `${email}: api ${String(api.length)} (pico ${String(peak)} en 15 min) / formulario ${String(own.length - api.length)}`;
      return { line, peak, total: own.length };
    })
    .sort((a, b) => b.peak - a.peak || b.total - a.total)
    .map((row) => row.line);
}
