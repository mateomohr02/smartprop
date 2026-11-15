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
3. escribe ese mundo en un archivo temporal (`E2E_WORLD_FILE`, se borra al terminar) y ejecuta Playwright, que levanta con `webServer` las 4 piezas desde el build, en puertos derivados de `E2E_PORT_BASE` (`tests/e2e/environment.ts`, tabla de abajo);
4. baja el Postgres pase lo que pase. Argumentos extra van a Playwright **si se llama a `run-e2e.ts` directo** (`cd tests/e2e && pnpm exec tsx run-e2e.ts specs/e2e-04-login.spec.ts`, con el build hecho); `pnpm test:e2e` (Turborepo) no los reenvía.

| Pieza                                    | Puerto (base 4100) | Desplazamiento | Entorno propio                                                                        |
| ---------------------------------------- | ------------------ | -------------- | ------------------------------------------------------------------------------------- |
| `apps/api` (`node dist/server.js`)       | 4100               | +0             | `NODE_ENV=test`, `DATABASE_URL` del rol `app` (RLS activo), secretos aleatorios       |
| `apps/api` con features (M4-05)          | 4101               | +1             | El mismo `dist/server.js`, con la fuente de features leída de un archivo (ver abajo)  |
| `apps/site` con el tenant A              | 4201               | +101           | `TENANT_ID` y `SITE_API_KEY` de A                                                     |
| `apps/site` con el tenant B              | 4202               | +102           | `TENANT_ID` y `SITE_API_KEY` de B                                                     |
| `apps/site` de Omega, tenant F (M4-05)   | 4203               | +103           | **Build de producción propio** (`VERCEL_ENV=production`), habla con la API de +1      |
| `apps/smartprop` (basePath `/smartprop`) | 4300               | +200           | `NEXT_PUBLIC_API_URL` (con `/api/v1`) y el MISMO `SMARTPROP_SERVER_SECRET` que la API |
| `fakes` (`infra/fakes`)                  | 4400               | +300           | Cloudinary falso por HTTP                                                             |
| Chrome de Lighthouse (`test:lighthouse`) | 9341               | +5241          | Puerto de depuración remota                                                           |

**Puertos de varias corridas a la vez (`E2E_PORT_BASE`).** Todos los puertos del arnés salen de una sola base: `E2E_PORT_BASE` (por defecto **4100**, así que sin la variable nada cambia). El código está en `tests/e2e/support/ports.ts`; `environment.ts` los reexporta como `PORTS`/`URLS` y los specs **nunca** escriben un puerto: usan `PORTS`/`URLS`. Cada corrida reserva **301 puertos consecutivos** desde la base (+ el de Chrome en base+5241): dos corridas simultáneas necesitan bases separadas por al menos 301, por ejemplo `E2E_PORT_BASE=4100` (defecto) y `E2E_PORT_BASE=5400`. La base debe estar entre 1024 y 60294.

- **Colisión**: `run-e2e.ts` prueba todos los puertos **antes** de levantar Postgres y, si alguno está ocupado, falla con el puerto, el servicio y qué variable cambiar (y propone una base libre). Una base inválida falla con el mismo cuidado. Playwright sigue con `reuseExistingServer: false` como segunda red.
- **Carpetas de build**: con una base distinta de la por defecto, las copias del sitio llevan el sufijo de la base (`.next-a-5400`), así dos corridas desde el mismo checkout no se pisan la caché de ISR; lo mismo con la carpeta de resultados de Playwright (`test-results-5400`), que Playwright borra al empezar. Entre checkouts distintos (worktrees) no hace falta nada más.
- **Postgres**: Testcontainers publica en un puerto efímero (no usa 5432/5433), y el resto de las suites con servidores (`apps/api` integración y aislamiento, humo de `apps/site`, `@smartprop/onboard`) piden puertos libres al sistema: no necesitan la variable. El Compose de pruebas se configura con `TEST_POSTGRES_PORT`, `TEST_MAILPIT_*_PORT` y `TEST_FAKES_PORT`.
- Ejemplo: `E2E_PORT_BASE=5400 pnpm test:e2e` (y `pnpm test:lighthouse`).

**Entorno de M4-05 (sitio público).** Hasta M8 la API real falla cerrado (sin `Subscription`/`TenantFeature` no hay segundo idioma ni planes) y A y B corren fuera de producción. Para probar de punta a punta lo que eso impide, sin tocar la app: el tenant **F «Omega»** (`support/omega.ts`: idioma pt, GA4 + Pixel + GTM, una sección que exige `blog`) y una **segunda API** cuya fuente de features reemplaza un enlazador de módulos (`support/features-loader`) leyendo un archivo JSON que las pruebas escriben con `setFeatures` (`support/features.ts`): es el punto donde M8 conectará `TenantFeature`. El sitio de Omega se **compila** con `VERCEL_ENV=production` (`robots.txt`, cabeceras y origen canónico se fijan en el build) y su origen canónico es su propia URL. Cada instancia del sitio corre desde su copia del build (`.next-a`, `.next-b`, `.next-f`, con sufijo de base si no es la por defecto): `support/clone-build.mjs` la entrega sin las páginas de ISR ni la caché de datos que otro `next start` dejó en disco (si no, el sitio de B serviría la home de A de una corrida anterior). `support/site-api.ts` firma pedidos a las rutas públicas de la API como lo hace el sitio (SEC-02 y privacidad contra el JSON real).

**Proyectos de Playwright** (`playwright.config.ts`): `chromium` (todo lo que no escribe inventario de B), después `catalogo` (E2E-08 y las pruebas de inventario y del sitio, que escriben en B y siembran fotos en el fake compartido) y al final `aislado` (FUN-11, que compara la huella GLOBAL de B y no tolera ninguna otra escritura). Un archivo suelto: `cd tests/e2e && pnpm exec tsx run-e2e.ts --no-deps specs/e2e-09-i18n.spec.ts` (`pnpm test:e2e -- ...` no reenvía argumentos).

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
- **k6:** fuera del alcance del arnés de M0 (M11).

## Calidad web: axe y Lighthouse (M4-05)

- **axe** (contraste real, 375 px y escritorio, sin desborde horizontal): dentro del E2E, `specs/e2e-02-sitio-axe.spec.ts`.
- **Lighthouse** (NF-02, NF-03): `pnpm test:lighthouse` (fuera de `pnpm test:e2e`: es lento). Mide el sitio de **producción** de Omega en mobile (4G lenta y CPU 4x simuladas), home y detalle, tres corridas cada una y toma la mediana. Usa Lighthouse **12.8.2** (versión fija en `tools/lighthouse/package.json`), que se instala con `npm install` la primera vez (necesita red) en `tests/e2e/tools/lighthouse`, **fuera del workspace de pnpm** a propósito: su árbol (`puppeteer-core` → `extract-zip`, `basic-ftp`, `zod`) trae avisos de severidad alta, uno sin versión corregida, que harían fallar `pnpm audit:deps` (parte de `pnpm run ci`). Corre en un proceso aparte y asíncrono: con uno síncrono Playwright, también conectado a ese Chrome, no atiende la pestaña nueva de Lighthouse y esta se cierra. `LIGHTHOUSE_DIAG=1` imprime el desglose del LCP. Mientras BUG-M4-05-1 siga abierto (LCP de laboratorio > 2,5 s), el script falla en NF-02 a propósito.
