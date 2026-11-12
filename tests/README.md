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

`pnpm test:e2e` compila las apps y ejecuta `tests/e2e/run-e2e.ts`, que:

1. exige Docker (si no responde, **falla** con un mensaje claro: sin base real no hay E2E);
2. levanta un Postgres 16 real y efímero (Testcontainers), crea los roles, migra y siembra el mundo de la corrida (`support/provision.ts`): tenants A y B con owner/admin/agent, un usuario desactivado, cuentas dedicadas a pruebas puntuales, cuatro tenants en otros estados de suscripción (`blocked`, `past_due`, `site_suspended`, `canceled`) y un superadmin con TOTP (secreto cifrado con AAD = su id, como exige la API). Claves, contraseña y secreto TOTP son **aleatorios en cada corrida**;
3. escribe ese mundo en un archivo temporal (`E2E_WORLD_FILE`, se borra al terminar) y ejecuta Playwright, que levanta con `webServer` las 4 piezas desde el build, en puertos fijos (`tests/e2e/environment.ts`);
4. baja el Postgres pase lo que pase. Argumentos extra van a Playwright: `pnpm test:e2e -- specs/e2e-04-login.spec.ts`.

| Pieza                                    | Puerto | Entorno propio                                                                        |
| ---------------------------------------- | ------ | ------------------------------------------------------------------------------------- |
| `apps/api` (`node dist/server.js`)       | 4100   | `NODE_ENV=test`, `DATABASE_URL` del rol `app` (RLS activo), secretos aleatorios       |
| `apps/site` con el tenant A              | 4201   | `TENANT_ID` y `SITE_API_KEY` de A                                                     |
| `apps/site` con el tenant B              | 4202   | `TENANT_ID` y `SITE_API_KEY` de B                                                     |
| `apps/smartprop` (basePath `/smartprop`) | 4300   | `NEXT_PUBLIC_API_URL` (con `/api/v1`) y el MISMO `SMARTPROP_SERVER_SECRET` que la API |

`reuseExistingServer` está en `false`: un puerto ocupado falla en voz alta. No se ejecuta `playwright test` a mano: sin el mundo de la corrida no hay base y la config falla con un mensaje que lo dice.

Reglas de las pruebas de `tests/e2e/specs`:

- **Sin esperas fijas**: nada de `waitForTimeout`. Se espera por condición (`expect(...)`, `waitForURL`, `waitForResponse` de la Server Action) y, antes de escribir en un formulario, a la hidratación de React (`waitForHydration`), porque un clic previo dispara el submit nativo.
- **Reloj**: la API corre con el reloj del sistema (el endpoint de reloj llega con M1-06). Los códigos TOTP se calculan con el secreto sembrado; los plazos (token vencido) se siembran ya vencidos; los límites con ventana fija alineada al reloj se prueban con un bucle que acepta un cruce de ventana.
- **Dos tenants**: toda prueba verifica que B no cambió (`TestDb.fingerprint`). Como las pruebas corren en paralelo, A no se compara entero: solo lo que la prueba escribió.
- **IP del visitante**: cada prueba manda una `X-Forwarded-For` propia; el servidor de SmartProp la firma y la API la usa en el rate limit (la prueba comprueba el hash de esa IP en `LoginRateLimit`).
- **Atajo documentado**: el email de invitación/recuperación no se envía hasta M5 y el outbox solo guarda IDs; el token se emite con `support/tokens.ts` (solo el hash en la base, como el servicio). Cuando exista el handler, se lee el enlace de Mailpit.
- **Bugs conocidos**: una prueba escrita según el diseño que falla por un bug de la app se deja con `test.fail(true, "BUG-QA-n: ...")` (no se relaja ni se borra); cuando se corrige, Playwright avisa que hay que quitar la marca.

Para depurar: `pnpm test:e2e -- --ui`.

### Entorno completo de pruebas (Compose)

Para casos que necesiten Mailpit, los fakes o un Postgres persistente durante la sesión:

```
docker compose -f docker-compose.test.yml up -d --wait   # Postgres 5433, Mailpit 1026/8026, fakes 4011
docker compose -f docker-compose.test.yml down
```

El E2E de M1 no usa este Compose: levanta su propio Postgres con Testcontainers. Cuando lleguen los emails (M5) y los fakes, el `webServer` de la API se conectará a este Compose.

## Seed de prueba

`tests/shared` (paquete `@smartprop/test-seed`) exporta `TENANT_A`, `TENANT_B`, `TENANTS` y `SUPERADMIN`: IDs, slugs, zona horaria, plan, idiomas, claves de sitio y un owner/admin/agent por tenant (emails `@example.com`). Son solo constantes.

## Pendientes que dejó este arnés (enganches documentados, no inventados)

- **Worker y reloj (M1-06):** fixture `worker` en `tests/e2e/fixtures.ts`; hoy `runOnce()` falla con un mensaje claro. Sin endpoint de reloj no se puede probar por E2E el bloqueo de 1 h del 2FA ni la reutilización de un refresh fuera de la ventana de gracia (están en integración).
- **Qué tenant sirve cada sitio (M4):** el sitio todavía no expone su tenant (la home es estática). Hoy el E2E verifica que cada instancia recibe SU `TENANT_ID`/clave por configuración y que el HTML no filtra claves. Cuando el sitio haga su primer request firmado a la API, el E2E debe verificar que la API recibió el tenant correcto.
- **Resend → Mailpit (M5):** el fake de Resend todavía no reenvía a Mailpit.
- **Calidad (Lighthouse, axe), k6:** fuera del alcance del arnés de M0.
