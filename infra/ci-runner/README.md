# Runner propio de CI (temporal)

Corre el CI de `.github/workflows` en esta PC cuando se agotan los minutos de GitHub Actions del repo privado. Es transitorio: se vuelve a los runners de GitHub con los pasos de [Volver a GitHub](#volver-a-github).

## Qué es

- Imagen: `smartprop-ci-runner:<versión>`, derivada de la oficial `ghcr.io/actions/actions-runner` (versión fijada en `Dockerfile` y `up.ps1`) más las librerías de sistema de Chromium. Node, pnpm y Playwright los instalan los workflows como siempre.
- Contenedores `smartprop-local-1` (y `-2` con `-Count 2`), `--restart unless-stopped`, registrados **solo** en `mateomohr02/smartprop`, label `smartprop-local` (además de los de fábrica `self-hosted`, `Linux`, `X64`).
- El socket de Docker del host está montado: Testcontainers crea los contenedores de prueba como hermanos del runner. El contenedor del runner usa `--network host`: en Docker Desktop con WSL2 eso es la red de la VM de Docker, donde están publicados los puertos de los contenedores de prueba, de modo que `127.0.0.1:<puerto>` los alcanza (`TESTCONTAINERS_HOST_OVERRIDE=127.0.0.1`). Hace falta que sea `127.0.0.1` y no `host.docker.internal`: los fakes de la API (Turnstile, medios, Mercado Pago) solo se admiten con una base de datos local. No es el ajuste «Enable host networking» de Docker Desktop (que no se toca). Como todos los runners comparten esa red, cada uno recibe su `E2E_PORT_BASE` (24100, 25100, ...).
- Volúmenes: `smartprop-ci-work-<i>` (copia de trabajo y cache de herramientas por runner) y `smartprop-ci-cache` (navegadores de Playwright).
- `--cpu-shares 4096` (cuatro veces el peso por defecto): cuando la PC está ocupada con otras tareas, el CI tiene prioridad de CPU. Hay pruebas unitarias sensibles al tiempo (límites de 5 s y de 50 ms) que fallan si el runner compite con otros procesos.
- `VITEST_MAX_WORKERS=4` en el entorno del runner (`turbo.json` lo deja pasar a las tareas, igual que `TESTCONTAINERS_HOST_OVERRIDE`) y `pnpm test --concurrency=1` en `ci.yml`: sin esos topes, las suites de Vitest de todos los paquetes compiten por los 12 núcleos y fallan por tiempo pruebas que solas pasan en 1-2 s. En los runners de GitHub no cambia nada.
- No se cambia ninguna configuración de Docker Desktop ni del sistema.

## Levantar y bajar

Requisitos: Docker Desktop andando y `gh` autenticado con permisos de administrador del repo.

```powershell
pwsh infra/ci-runner/up.ps1            # 1 runner; -Count 2 para dos
pwsh infra/ci-runner/down.ps1          # baja y desregistra; -PurgeVolumes borra también los volúmenes
```

Ambos son idempotentes. `up.ps1` no toca un runner que ya corre, arranca uno detenido y crea los que faltan con un token de registro nuevo (sale de `gh`, viaja por variable de entorno y no se imprime ni se guarda). El runner sobrevive a reinicios de Docker/Windows (`unless-stopped`); la configuración queda en el contenedor, así que `docker restart` no re-registra.

Estado: `gh api repos/mateomohr02/smartprop/actions/runners --jq '.runners[] | [.name,.status] | @tsv'`.

## Activar

```powershell
gh variable set CI_RUNNER --body smartprop-local --repo mateomohr02/smartprop
```

Todos los jobs usan `runs-on: ${{ vars.CI_RUNNER || 'ubuntu-24.04' }}`. Mientras esté puesta, corren acá.

## Qué cambia mientras se usa el runner propio

- `push` solo dispara CI en `main` (staging lo necesita: Railway espera ese CI). El resto de las ramas se cubre con el pull request.
- El job de integración ya no declara `services: postgres` ni `TEST_DATABASE_URL`: nada del repo los lee (las pruebas usan Testcontainers) y publicar el 5432 chocaba con dos runners y con un Postgres local.
- Los runners comparten el Docker y los 8 GB de la VM de WSL2 con todo lo demás que corra en la PC (incluidos los Testcontainers de otras tareas): con más de un runner, los jobs pesados (E2E, integración) compiten. Por eso el valor por defecto es 1: con `-Count 2` el E2E falló por tiempos (axe y un `ECONNRESET`) en la única corrida probada, mientras que con 1 runner pasó (453 pruebas, 8 min). Una corrida completa con 1 runner tarda unos 33 min (quality 7, aislamiento 5, integración 9-12, E2E 10, contrato 2, builds 3 en total). Usar 2 solo si la PC está libre.

## Problemas conocidos

- `down.ps1` detiene el runner de forma ordenada (`docker stop`) para que cierre su sesión en GitHub; con `docker rm -f` la sesión queda colgada unos minutos y el runner nuevo con el mismo nombre queda _offline_ con «A session for this runner already exists» hasta que expire.
- El token de registro queda en el entorno del contenedor (`docker inspect`), pero vence a la hora y solo sirve para registrar runners.
- Si GitHub no resuelve (`codeload.github.com`) en medio de un job, es un corte de red de la PC: reintentar el job.

## Volver a GitHub

Cuando se renueve el ciclo de facturación:

1. En GitHub: **Settings → Billing and licensing → Budgets and alerts**, crear un presupuesto de Actions con tope bajo (el gasto extra queda acotado).
2. Borrar la variable: `gh variable delete CI_RUNNER --repo mateomohr02/smartprop` (Settings → Secrets and variables → Actions → Variables). Desde ese momento todos los jobs vuelven a `ubuntu-24.04`.
3. Bajar y desregistrar el runner: `pwsh infra/ci-runner/down.ps1` (agregar `-PurgeVolumes` para liberar disco).
4. Si se quiere que el CI vuelva a correr en cada push de rama: en `ci.yml`, `on.push.branches: [main]` → quitar `branches` (opcional; los PR ya lo cubren).
5. Verificar con un PR chico que los jobs corren en `ubuntu-24.04`.

Para dejar la infraestructura lista y reversible no hace falta borrar `infra/ci-runner`: queda como respaldo.
