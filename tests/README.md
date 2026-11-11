# Pruebas de SmartProp: cómo correr cada capa

Estrategia completa: `docs/desarrollo/estrategia-pruebas.md`. Trazabilidad: `docs/desarrollo/matriz-trazabilidad.md`.

## Requisitos

- Node 22 y pnpm (ver `.nvmrc` y `packageManager`), `pnpm install` en la raíz.
- **Docker Desktop andando** para la integración (Testcontainers). En Windows, si `docker` no está en el PATH: `C:\Program Files\Docker\Docker\resources\bin`.
- Chromium de Playwright, una sola vez: `pnpm --filter @smartprop/e2e exec playwright install chromium`.

## Capas

| Capa                | Comando                 | Dónde viven las pruebas                            | Necesita                                          |
| ------------------- | ----------------------- | -------------------------------------------------- | ------------------------------------------------- |
| Unitarias           | `pnpm test`             | junto al código (`*.test.ts`) y `tests/shared/src` | nada                                              |
| Integración         | `pnpm test:integration` | `apps/api/test/integration/*.int.test.ts`          | Docker (Testcontainers levanta Postgres 16)       |
| Aislamiento (M1-09) | `pnpm test:isolation`   | `apps/api/test/isolation/` (aún no existe)         | Docker                                            |
| E2E                 | `pnpm test:e2e`         | `tests/e2e/specs/*.spec.ts`                        | Chromium; compila las apps antes (turbo `^build`) |

Todos los comandos pasan por `scripts/run-gate.mjs`: cada workspace que define el script (`test:integration`, `test:e2e`, ...) lo ejecuta.

### Integración (Postgres real)

`apps/api/test-utils/postgres.ts` exporta `startPostgres()`: `postgres:16` efímero (datos en tmpfs) con `unaccent` y `pg_trgm`, creadas con el mismo script que usa el Compose (`infra/postgres/init/01-extensions.sql`). Ryuk elimina el contenedor aunque el proceso muera. El primer pull de la imagen puede tardar; los timeouts de `vitest.integration.config.ts` lo contemplan.

```ts
let pg: TestPostgres;
beforeAll(async () => {
  pg = await startPostgres();
});
afterAll(async () => {
  await pg.stop();
});
```

Las pruebas viven fuera de `src/` a propósito: `pnpm test` (unitarias) no debe necesitar Docker.

Un solo archivo: `pnpm --filter @smartprop/api exec vitest run --config vitest.integration.config.ts postgres`.

### E2E (Playwright)

`pnpm test:e2e` compila las apps, y `tests/e2e/playwright.config.ts` levanta con `webServer` las 4 piezas desde el build, en puertos fijos (definidos en `tests/e2e/environment.ts`):

| Pieza                                    | Puerto | Entorno propio                    |
| ---------------------------------------- | ------ | --------------------------------- |
| `apps/api` (`node dist/server.js`)       | 4100   | `NODE_ENV=test`                   |
| `apps/site` con el tenant A              | 4201   | `TENANT_ID` y `SITE_API_KEY` de A |
| `apps/site` con el tenant B              | 4202   | `TENANT_ID` y `SITE_API_KEY` de B |
| `apps/smartprop` (basePath `/smartprop`) | 4300   | —                                 |

Los secretos de prueba son valores obvios de `tests/shared/src/index.ts` y solo existen en el entorno de los procesos del test. `reuseExistingServer` está en `false`: un puerto ocupado falla en voz alta.

Sin esperas fijas: nada de `waitForTimeout`; se espera con `expect(...)` (reintento por condición). El reloj de prueba y `worker.runOnce()` se enganchan en `tests/e2e/fixtures.ts` cuando existan (M1-06).

Para depurar: `pnpm --filter @smartprop/e2e exec playwright test --ui` (con las apps ya compiladas).

### Entorno completo de pruebas (Compose)

Para casos que necesiten Mailpit, los fakes o un Postgres persistente durante la sesión:

```
docker compose -f docker-compose.test.yml up -d --wait   # Postgres 5433, Mailpit 1026/8026, fakes 4011
docker compose -f docker-compose.test.yml down
```

El E2E de M0 no lo necesita (la api todavía no usa base ni servicios externos). Cuando llegue la DB (M1-02/03) y los emails (M5), el `webServer` de la api se conecta a este Compose.

## Seed de prueba

`tests/shared` (paquete `@smartprop/test-seed`) exporta `TENANT_A`, `TENANT_B`, `TENANTS` y `SUPERADMIN`: IDs, slugs, zona horaria, plan, idiomas, claves de sitio y un owner/admin/agent por tenant (emails `@example.com`). Son solo constantes.

## Pendientes que dejó este arnés (enganches documentados, no inventados)

- **Worker y reloj (M1-06):** fixture `worker` en `tests/e2e/fixtures.ts`; hoy `runOnce()` falla con un mensaje claro.
- **Seed en la DB (M1-02/03):** `seedDatabase()` sobre `@smartprop/test-seed`, con RLS activo. `startPostgres().connect()` necesita aceptar un rol (`app`, `migrator`, `readonly`).
- **Qué tenant sirve cada sitio (M4):** el sitio todavía no expone su tenant (la home es estática). Hoy el E2E verifica que cada instancia recibe SU `TENANT_ID`/clave por configuración y que el HTML no filtra claves. Cuando el sitio haga su primer request firmado a la API, el E2E debe verificar que la API recibió el tenant correcto.
- **Resend → Mailpit (M5):** el fake de Resend todavía no reenvía a Mailpit.
- **Calidad (Lighthouse, axe), k6:** fuera del alcance del arnés de M0.
