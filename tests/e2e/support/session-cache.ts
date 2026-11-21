import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { LOGIN_LEDGER_ENV } from "./login-budget";

/**
 * Access tokens compartidos entre archivos y procesos de una corrida (una carpeta por corrida: la del libro de
 * logins, que `run-e2e.ts` crea y borra). Motivo: el limitador de login de la API es el real y los archivos de
 * prueba que preparan datos por la API inician sesion con las mismas cuentas (dueno de Omega, de A, del
 * superadmin...); cada proceso de Playwright tenia su propio cache y cada archivo nuevo volvia a loguear. Ver
 * `support/login-budget.ts`.
 *
 * Reglas:
 *  - Un token se reutiliza mientras le queden mas de `MIN_REMAINING_MS` de vida (el access token dura 15 min).
 *  - Al vencer se hace un login nuevo (no se usa el refresh token: rota y un uso repetido revoca la familia, y
 *    dos procesos que renovaran a la vez se la pisarian). Un login por cuenta cada ~14 min queda muy por
 *    debajo del presupuesto.
 *  - Un candado por cuenta (creacion exclusiva de archivo) hace que, si varios procesos necesitan la sesion a la
 *    vez, solo uno inicie sesion y los demas lean su resultado. La espera es por condicion (el archivo del
 *    candado), no por tiempo fijo.
 */

const MIN_REMAINING_MS = 120_000;
const LOCK_STALE_MS = 60_000;

function dir(): string | undefined {
  const ledger = process.env[LOGIN_LEDGER_ENV];
  return ledger ? dirname(ledger) : undefined;
}

const keyOf = (email: string): string =>
  createHash("sha256").update(email).digest("hex").slice(0, 16);

/** Vencimiento (ms epoch) de un JWT, o 0 si no se puede leer. */
export function jwtExpiry(token: string): number {
  try {
    const payload = JSON.parse(
      Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"),
    ) as {
      exp?: number;
    };
    return typeof payload.exp === "number" ? payload.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

function readCached(file: string): string | undefined {
  if (!existsSync(file)) return undefined;
  try {
    const { access } = JSON.parse(readFileSync(file, "utf8")) as { access: string };
    return jwtExpiry(access) - Date.now() > MIN_REMAINING_MS ? access : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Devuelve el access token vigente de `email`; si no hay uno, ejecuta `login` (UNA vez entre todos los procesos) y
 * lo guarda. `login` debe devolver un access token de sesion completa.
 */
export async function sharedAccessToken(
  email: string,
  login: () => Promise<string>,
): Promise<string> {
  const base = dir();
  if (!base) return login(); // sin corrida de `run-e2e.ts` no hay carpeta compartida
  const file = join(base, `session-${keyOf(email)}.json`);
  const lock = `${file}.lock`;
  for (;;) {
    const hit = readCached(file);
    if (hit) return hit;
    let fd: number | undefined;
    try {
      fd = openSync(lock, "wx");
    } catch {
      // Otro proceso esta iniciando sesion: se vuelve a mirar el archivo en un instante (condicion, no tiempo fijo).
      try {
        if (existsSync(lock) && Date.now() - Number(readFileSync(lock, "utf8")) > LOCK_STALE_MS)
          rmSync(lock, { force: true });
      } catch {
        /* el candado se libero entre medio */
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
      continue;
    }
    try {
      writeFileSync(fd, String(Date.now()));
      closeSync(fd);
      fd = undefined;
      const fresh = readCached(file); // quien tenia el candado pudo haber escrito justo antes
      if (fresh) return fresh;
      const access = await login();
      const tmp = `${file}.${String(process.pid)}.tmp`;
      writeFileSync(tmp, JSON.stringify({ access }), { mode: 0o600 });
      renameSync(tmp, file);
      return access;
    } finally {
      if (fd !== undefined) closeSync(fd);
      rmSync(lock, { force: true });
    }
  }
}
