# Despliegue, liberación y onboarding (M9-03)

Fuente: D1.5, D4, D15 (punto 6), D17, D23; L09 y L10; RT-18; FUN-12 y NF-06 (`docs/seguridad-validacion.md`).
Todo lo de este documento está como **archivos** y como el script `pnpm onboard`. **Nada se ejecutó contra servicios reales**: las cuentas de Railway y Vercel las crea una persona (checklist de la sección 7).

## 1. Qué se despliega dónde

| Pieza                         | Plataforma           | Cantidad              | Configuración                                                                                   |
| ----------------------------- | -------------------- | --------------------- | ----------------------------------------------------------------------------------------------- |
| API (`apps/api`)              | Railway, servicio `web`    | **2 réplicas**        | `infra/railway/api-web.railway.json`                                                      |
| Worker (mismo código)         | Railway, servicio `worker` | 1                     | `infra/railway/api-worker.railway.json`                                                   |
| Release (mismo código)        | Railway, servicio `release` | 1, una vez por despliegue | `infra/railway/api-release.railway.json` (`pnpm db:deploy`)                          |
| Sitio de cada inmobiliaria    | Vercel, 1 proyecto por tenant | N              | `infra/vercel/project.template.json` (lo aplica `pnpm onboard`)                                 |
| `apps/smartprop` (comercial, panel, admin) | Vercel, 1 proyecto | 1            | Manual (fuera del script; Root Directory `apps/smartprop`)                                       |

### Railway: tres servicios del mismo repositorio

- En cada servicio se fija **Config as code path** al archivo de la tabla. Los tres compilan `@smartprop/api` y sus dependencias; `watchPatterns` evita redesplegar la API cuando solo cambian `apps/site` o `apps/smartprop`.
- **Variables por servicio** (solo nombres; los valores se cargan en Railway): `infra/railway/env-matrix.json`, y comentadas en `.env.example`. La prueba `scripts/onboard/src/deploy-config.test.ts` verifica que cada nombre exista en `apps/api/src/config/env.ts`.
- **El comando de release es `pnpm db:deploy`** (migraciones + `db:ensure-partitions`, D23). Corre en un **servicio aparte** (`release`) porque necesita `MIGRATOR_DATABASE_URL`, la **única credencial con DDL**, que por diseño **no está en la API ni en el worker** (`docs/seguridad-validacion.md`; comentario de `ensure-partitions.ts`). Un `preDeployCommand` del servicio `web` obligaría a poner esa credencial en el entorno de la API: **no se usa**.
- `release` tiene `restartPolicyType: NEVER`: si falla, no reintenta solo; se corrige y se vuelve a lanzar (es idempotente).
- `TRUST_PROXY_HOPS` es obligatoria y ≥ 1; el valor exacto (Cloudflare + borde de Railway) se mide en el primer despliegue con un pedido con `X-Forwarded-For` conocido.
- Bootstrap de roles y extensiones (una sola vez por base, **antes del primer `release`**): `pnpm --filter @smartprop/api run db:bootstrap` con `BOOTSTRAP_DATABASE_URL` y las tres contraseñas, **desde una máquina de confianza, nunca en Railway**. Además de los roles, instala las extensiones `unaccent` y `pg_trgm` (`CREATE EXTENSION IF NOT EXISTS`, con el usuario del bootstrap; son extensiones de confianza desde PostgreSQL 13) que exige la migración `013-catalog`, y `btree_gist`, que exigirá la migración `063` de la gestión inmobiliaria (D47). Es idempotente: en una base ya bootstrapeada, volver a correrlo agrega `btree_gist`; en staging se hace recién antes de integrar la gestión a `main` (GM7), nunca antes.
- **Variables de la gestión (D47)**: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_DOCUMENTS_BUCKET`, `INDEX_ICL_SOURCE_URL` e `INDEX_IPC_SOURCE_URL` (plantilla en `apps/api/.env.example`) son de la gestión y **no se cargan en staging hasta GM7**; sin ellas la API arranca igual (la validación en `env.ts` llega con GM2-03 y GM3-03).
- **Emails: `EMAIL_DELIVERY_MODE`** (solo `worker`). `live` es el valor por defecto (también sin declarar) y no cambia nada: Resend real a quien corresponda; es el de producción real. `allowlist` es el de staging: Resend real, pero solo a las direcciones de `EMAIL_ALLOWLIST` (coma, se pasan a minúsculas, máx. 50); las demás se **descartan** (el job termina `done`) y el log lleva el id y el tipo del job y «destinatario fuera de la lista», nunca la dirección. `allowlist` exige `RESEND_API_KEY` y una lista no vacía, y la lista sin el modo falla al arrancar. A diferencia de D30 (`EMAIL_ALLOWED_RECIPIENTS`, solo base local) funciona con `NODE_ENV=production` y base remota.

### Orden de cada despliegue de la API

1. Merge de la pull request a `main` (nunca push directo). Railway reconstruye los servicios cuyo `watchPatterns` cambió, recién cuando terminan los workflows de GitHub Actions del commit (Wait for CI activo en los tres servicios).
2. **Primero `release`** (migraciones *expand*), esperar exit 0. Después `web` y `worker`. Si `release` falla, no se despliega nada más.
3. Los cambios de contrato son *expand/contract* (CLAUDE.md): durante la liberación conviven dos versiones del sitio con una sola API, y durante el despliegue conviven la API vieja y la nueva con el esquema nuevo. **No se corren migraciones `down` en producción.**
4. Rollback de la API: *Redeploy* de la versión anterior en Railway (el esquema *expand* es compatible hacia atrás).

## 2. Vercel: un proyecto por tenant

`pnpm onboard` crea (o converge) el proyecto `smartprop-<slug>` con la plantilla `infra/vercel/project.template.json`, que es la misma que ejecuta el código (`scripts/onboard/src/vercel-template.ts`; una prueba las compara):

| Parámetro               | Valor                                                                                   |
| ----------------------- | --------------------------------------------------------------------------------------- |
| Root Directory          | `apps/site`                                                                             |
| Production Branch       | `main` (tanda 0, pilotos) · `release` (tanda 1, resto)                                  |
| Ignored Build Step      | `npx turbo-ignore @smartprop/site`                                                      |
| Variables (plain)       | `TENANT_ID`, `API_URL`, `NEXT_PUBLIC_SITE_URL` (solo `production`, `https://<dominio>`) |
| Variables (sensitive)   | `REVALIDATE_SECRET`, `SITE_API_KEY` (generadas por `onboard`, guardadas cifradas)       |

Reglas: los secretos **solo** viajan como variables de entorno del proyecto, nunca en archivos ni con prefijo `NEXT_PUBLIC_`; la vista previa va protegida con contraseña (`PREVIEW_PASSWORD`) y `noindex`; **no hay despliegue de producción sin el dominio propio** (el script solo despliega vistas previas).

## 3. Liberación de la plantilla: dos ramas (D4, L10, UC-16)

El script **registra** y **decide**; el `git push` y el rollback los hace una persona (no hay GitHub Actions por tandas en el MVP-A).

```
pnpm release record --version <commit> --wave 0     # 1. pilotos (siguen main)
# ... Vercel despliega los pilotos desde main; correr el smoke test de cada piloto:
pnpm onboard:smoke <slug-piloto> --profile release --version <commit> --listing <ruta de una propiedad>
pnpm release update --version <commit> --tenant <slug-piloto> --status deploying   # luego verifying y succeeded|failed
pnpm release gate --version <commit>                # 2. dice si se puede promover
git push origin main:release                        # 3. solo con gate = ready_to_promote
pnpm release record --version <commit> --wave 1     # 4. el resto (siguen release)
... update de cada sitio ...
pnpm release gate --version <commit>                # promoted | rest_failed
```

- Estados y transiciones: `DEPLOYMENT_TRANSITIONS` de `@smartprop/shared` (`pending → deploying → verifying → succeeded|failed → rolled_back`). Un smoke en rojo no puede dejar un despliegue en `succeeded`.
- `gate` sale con **exit 3** si fallaron los pilotos (`pilots_failed`: no se promueve; rollback de los pilotos) o el resto (`rest_failed`: rollback solo de los sitios que fallaron) y **imprime a quién** hacerle el rollback.
- **Rollback**: *Instant Rollback* de Vercel en cada proyecto indicado por `gate`; después `pnpm release update --version <commit> --tenant <slug> --status rolled_back --rolled-back-to <commit anterior>`.
- Solo se registran tenants `active` con proyecto de Vercel. `Deployment` se escribe **con el rol de migraciones** (`MIGRATOR_DATABASE_URL`), sin endpoints de CI.
- Smoke `release` (`SMOKE_PROFILES`): home 200, una propiedad 200, sitemap con el dominio real, robots de producción, ruta del beacon y `x-smartprop-version` = commit liberado.

## 4. Onboarding de un tenant (`pnpm onboard <slug>`)

```
pnpm onboard inmobiliaria-ejemplo \
  --timezone America/Argentina/Cordoba --domain inmobiliaria-ejemplo.com.ar --wave 1 \
  --site-config ./site.json --assets ./imagenes \
  --owner-email dueno@ejemplo.com --owner-name "Nombre del dueño"
```

- `pnpm onboard <slug> --help` lista las opciones. **`--dry-run`** muestra qué haría cada paso sin ejecutar ni escribir nada. Sin `--real` usa el **servidor de fakes local** (`infra/fakes`, `FAKES_URL`, solo en esta máquina); con `--real` usa Vercel, Cloudinary y Resend de verdad y **exige todas las credenciales** (si falta una, termina con exit 2 sin conectarse a nada).
- Si el backoffice ya dio de alta el tenant (`buildOnboardCommand` muestra `pnpm onboard <slug>`), el script lo reanuda y no pide `--timezone` ni `--domain`; si el tenant no existe, los crea.
- **8 pasos** (`ONBOARDING_STEPS`), con el progreso **persistido en `OnboardingRun`** antes de pasar al siguiente: `create_tenant` · `create_site` (borrador validado con `TenantSiteSchema`; nunca publica ni pisa un borrador distinto) · `generate_secrets` (AES-256-GCM, mismo formato que la API; nunca regenera uno existente) · `upload_assets` (`smartprop/<tenantId>/site/<nombre>`, sin pisar) · `invite_owner` (invitación + email **por outbox** con la clave `onboardStepIdempotencyKey`) · `create_vercel_project` · `set_env_vars` · `deploy_preview` (solo vista previa, protegida).
- **Idempotencia (FUN-12)**: un paso exitoso se saltea; un fallo guarda su código (`VERCEL_UNAVAILABLE`…) y corta; volver a ejecutar el **mismo comando** retoma desde ese paso; un proceso que murió a mitad de un paso lo retoma sin duplicar proyecto, invitación ni recursos. Un candado de Postgres impide dos corridas simultáneas del mismo slug.
- **El email del dueño** solo viaja como argumento: se guarda donde ya lo guarda la API (la fila de `Invitation`, normalizado) y **no** en `OnboardingRun` ni en la salida. Si el paso `invite_owner` ya terminó, los argumentos del dueño no se piden de nuevo.
- Códigos de salida: **0** completo (o dry-run) · **1** un paso falló o error inesperado (reintentable) · **2** uso o entorno inválido (no se ejecutó nada) · **3** otro onboard de ese slug en curso · **4** el tenant no está en `provisioning` (la reactivación desde `canceled` queda para L11).
- La salida nunca imprime secretos, la URL de la base ni datos personales; los errores de integraciones llevan solo servicio, operación y estado HTTP.

### Checklist guiada que sigue (RT-18; el script no la automatiza)

El script cierra imprimiendo estos pasos y leyendo (sin escribir) el estado del dominio de email en Resend:

1. **DNS (Cloudflare)**: registros del sitio, dominio agregado en Vercel, SSL activo, redirect canónico.
2. **Email**: registrar el dominio en el proveedor, DKIM, SPF (fusionado con el existente), DMARC, verificar, email de prueba. Mientras no esté verificado se usa el respaldo de SmartProp (D17).
3. **Search Console**: propiedad por TXT y sitemap.
4. El cliente aprueba la vista previa protegida.
5. **Smoke test de onboarding (NF-06)**: `pnpm onboard:smoke <slug> --attest lead_test_received,email_test_sent` (sección 5).
6. Activar el tenant desde el backoffice (exige dominio de email verificado o ítem "no aplica" con nota).

## 5. Smoke test (`pnpm onboard:smoke <slug>`)

Solo hace `GET` (y un `POST` vacío al beacon); lee el dominio del tenant con el rol de migraciones o recibe `--base-url`. Perfil `onboarding`: home 200, sitemap con el dominio real, robots de producción, 301 desde `*.vercel.app` al dominio propio, lead de prueba recibido y email de prueba enviado. **Los dos últimos no se automatizan** (ensuciarían el CRM del cliente y enviarían un email real): quien opera los hace a mano y los confirma con `--attest`; el resultado lo deja escrito en `detail`. Exit 0 verde, 1 rojo, 2 uso inválido.

## 6. Esquema que el script espera de M9-02 (pedido de contrato)

`OnboardingRun` y `Deployment` los crea la migración 028+ de M9-02. El script los usa así (`scripts/onboard/src/store.pg.ts`, `release.pg.ts`):

- `"OnboardingRun" ("id" uuid PK, "tenantId" uuid UNIQUE FK, "steps" jsonb, "runs" int ≥ 1, "startedAt", "finishedAt" NULL, "updatedAt")`. **Sin columna `status`**: se deduce de `steps` (`summarizeOnboarding`).
- `"Deployment" ("id" uuid PK, "tenantId" FK, "version" text, "wave" int 0|1, "status", "startedAt", "finishedAt" NULL, "smoke" jsonb NULL, "rolledBackTo" text NULL)` con `UNIQUE ("tenantId", "version")`.
- `"Invitation"."role"` debe admitir `'owner'` (hoy la CHECK solo admite `admin` y `agent`) y el flujo de aceptar la invitación debe crear al titular.
- El handler del email `user_invitation` ya existe como punto de extensión (`issueInvitationToken`); el script solo encola `{ template: "user_invitation", invitationId }`.

La prueba de integración crea ese mismo DDL con `IF NOT EXISTS` mientras M9-02 no entre; al entrar, verifica el esquema real.

## 7. Checklist de la primera puesta en producción (la hace una persona)

- [ ] Railway: crear el proyecto, el Postgres 16 (con `unaccent` y `pg_trgm`) y los tres servicios con su *Config as code path*.
- [ ] Bootstrap de roles (sección 1) y cargar las variables de cada servicio según `env-matrix.json`. Generar secretos **distintos entre sí** (la API lo valida).
- [ ] Correr `release` y verificar `/health` de `web` (2 réplicas) y el arranque del `worker` (en producción no arranca con < 3 días de particiones).
- [ ] Cloudflare delante de la API y `TRUST_PROXY_HOPS` medido.
- [ ] Vercel: crear el equipo y el token (`VERCEL_TOKEN`, `VERCEL_TEAM_ID`), conectar el repositorio de GitHub y definir `VERCEL_GIT_REPO`.
- [ ] **Verificar contra la API real de Vercel** (el cliente HTTP se escribió contra la documentación y solo se probó contra el fake): campos de `POST /v10/projects` (`rootDirectory`, `commandForIgnoringBuildStep`, rama de producción), `passwordProtection`, y el cuerpo de `POST /v13/deployments` (`gitSource`). Hacerlo con un tenant de prueba y `--real`.
- [ ] Primer piloto: `pnpm onboard <slug> --wave 0 ...` (con `--dry-run` antes) y seguir la checklist guiada.
- [ ] Mercado Pago, Turnstile y Resend: cargar sus credenciales en el servicio que corresponda (M8 agrega las de MP a `env-matrix.json`).
- [ ] **Invitaciones pendientes de antes de D29** (migración 051): no tienen enlace vigente (el token de 30 min se emite al enviar el email). Listarlas desde el backoffice o la DB y **reenviarlas**; si no, el invitado recibe "enlace vencido". En una base nueva no aplica.
- [ ] **Login con Google (D28)**: en el cliente OAuth de producción, registrar `https://<api>/api/v1/auth/google/callback` como URI de redirección y cargar `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` y `GOOGLE_REDIRECT_URI` en `web` (nunca `GOOGLE_OIDC_BASE_URL`: la API la rechaza en producción). Antes de pasar la app de "Prueba" a "En producción" en Google, publicar la política de privacidad (`/smartprop/privacidad`, con los datos de la empresa completos) y cargarla en la pantalla de consentimiento.

## 8. Decisiones tomadas en esta tarea (a aprobar con el hito)

- **Servicio `release` aparte** para `db:deploy` (en vez de `preDeployCommand` del `web`), para no poner `MIGRATOR_DATABASE_URL` en el entorno de la API (D23 y `seguridad-validacion.md`). Es una decisión de infraestructura **no escrita en el diseño**: se documenta acá y se reporta.
- El script va en el paquete `@smartprop/onboard` (`scripts/onboard`) y se invoca desde la raíz (`pnpm onboard`, `pnpm onboard:smoke`, `pnpm release`, `pnpm db:deploy`).
- Cloudflare y Search Console tienen interfaz y fake, y una implementación "manual" (RT-18): el script no toca esas cuentas. Resend: el cliente real solo **lee** el estado del dominio.
- `Deployment` se registra por tanda: primero `--wave 0`; la tanda 1 se registra tras `git push origin main:release` (si no, `gate` ya vería el resto y no marcaría `ready_to_promote`).

## 9. CI en un runner propio (temporal) y vuelta a GitHub

Si se agotan los minutos de GitHub Actions del repo privado, el CI corre en un runner propio en la PC del desarrollador (`infra/ci-runner/`, label `smartprop-local`). Se activa con la variable de repo `CI_RUNNER`; los workflows usan `runs-on: ${{ vars.CI_RUNNER || 'ubuntu-24.04' }}`, así que **sin la variable todo vuelve a los runners de GitHub**. Es infraestructura de CI, no cambia el diseño ni el despliegue (staging y producción siguen igual: Railway espera al CI del commit de `main`).

- Levantar: `pwsh infra/ci-runner/up.ps1` y `gh variable set CI_RUNNER --body smartprop-local`. Detalle, alcance y límites en `infra/ci-runner/README.md`.
- Mientras tanto, `push` solo dispara CI en `main`; las demás ramas se validan con su pull request.
- **Volver a GitHub**: (1) poner un tope de gasto bajo en Billing → Budgets and alerts; (2) `gh variable delete CI_RUNNER`; (3) `pwsh infra/ci-runner/down.ps1`; (4) comprobar con un PR chico que los jobs corren en `ubuntu-24.04`.

