import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { expect } from "@playwright/test";

/**
 * Libro de revalidaciones de los sitios de la corrida y espera de «sin segunda invalidacion pendiente».
 *
 * CAUSA QUE ESTO PREVIENE. Cada `POST /api/revalidate` (el worker, `invalidateSite`, `invalidatePosts`) agenda en el sitio una SEGUNDA
 * invalidacion `REVALIDATE_FOLLOW_UP_MS` despues (4 s en la corrida). Las pruebas que afirman «hasta que corra el worker el sitio sigue
 * sirviendo la pagina vieja» (E2E-02 FUN-06, E2E-05 editor del sitio, E2E-10 flujo del blog) fallan si esa segunda invalidacion de un
 * pedido ANTERIOR (de la prueba de antes, de otro proceso de Playwright) cae despues de su cambio en la base: el sitio muestra el dato
 * nuevo sin que el worker lo haya pedido. Se vio en CI al ejecutarse FUN-06 en cuanto termino el proyecto anterior.
 *
 * Cada llamada se anota (una linea por pedido: `appendFileSync` con O_APPEND no mezcla procesos; el archivo lo fija `run-e2e.ts`) y
 * `waitForQuietSite` espera, por CONDICION (la ultima anotada mas el plazo del follow-up), a que no quede ninguna pendiente. La
 * prueba la llama antes de hacer el cambio cuyo efecto tiene que NO verse todavia.
 */

/** Plazo de la segunda invalidacion del sitio en la corrida (`REVALIDATE_FOLLOW_UP_MS` de `environment.ts`). */
export const REVALIDATE_FOLLOW_UP_MS = 4_000;
/** Margen sobre el plazo: el pedido tarda en llegar y el temporizador del sitio corre despues de responder. */
const SETTLE_MARGIN_MS = 1_500;

export const REVALIDATION_LEDGER_ENV = "E2E_REVALIDATION_LEDGER";

interface Entry {
  readonly at: number;
  readonly origin: string;
}

function ledgerFile(): string | undefined {
  return process.env[REVALIDATION_LEDGER_ENV];
}

/** Anota un `POST /api/revalidate` ya respondido al sitio de `origin` (`http://127.0.0.1:<puerto>`). */
export function recordRevalidation(origin: string): void {
  const file = ledgerFile();
  if (!file) return;
  appendFileSync(file, `${JSON.stringify({ at: Date.now(), origin } satisfies Entry)}\n`);
}

/** Instante de la ultima revalidacion anotada de ese sitio (`null` si ninguna). */
export function lastRevalidationAt(origin: string): number | null {
  const file = ledgerFile();
  if (!file || !existsSync(file)) return null;
  let last: number | null = null;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (line === "") continue;
    const entry = JSON.parse(line) as Entry;
    if (entry.origin === origin && (last === null || entry.at > last)) last = entry.at;
  }
  return last;
}

/** Espera a que ninguna segunda invalidacion de `origin` siga pendiente (la ultima revalidacion anotada ya cumplio su plazo). */
export async function waitForQuietSite(origin: string): Promise<void> {
  await expect
    .poll(
      () => {
        const last = lastRevalidationAt(origin);
        return last === null || Date.now() - last >= REVALIDATE_FOLLOW_UP_MS + SETTLE_MARGIN_MS;
      },
      { message: `sin segunda invalidacion pendiente en ${origin}`, intervals: [250, 500, 1_000] },
    )
    .toBe(true);
}
