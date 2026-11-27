# Staging de SmartProp (estado y pasos pendientes)

Fecha de armado: 2026-11-24. Guía de origen: `despliegue.md` y `mercadopago-entornos.md` §5.2 (en la rama
`feat/d43-backend`, commit 8869f3f). Este documento no contiene secretos: solo nombres e ids.

## Estado resumido

| Pieza | Estado |
| --- | --- |
| Proyecto Railway `smartprop-staging`, entorno `staging` | Creado |
| Postgres 16.16 (imagen `postgres-ssl:16`, volumen 5 GB), servicio `Postgres-CQCv` | Creado y corriendo (verificado en el log) |
| Roles de base `migrator`, `app`, `readonly` | Creados (bootstrap); extensiones `unaccent` y `pg_trgm` instaladas a mano (ver "Hallazgos") |
| `release` (migraciones) | **OK**: 32 migraciones aplicadas, exit 0 |
| Seed de planes | **OK**: `base`, `premium`, `pro`, `full` con precios de prueba; sin tenants `norte`/`sur` |
| `web` (API) | **Corriendo, 1 réplica**: `/health` = 200 en el dominio de Railway y en `api-staging.smartbusiness.ar` (verificado) |
| `worker` | **Corriendo** desde el 2026-11-24 16:26 UTC ("worker started", 10 tareas; emails en modo allowlist con 2 direcciones) |
| Dominio `api-staging.smartbusiness.ar` | Resuelve y responde 200 con certificado |
| Vercel `smartprop-app-staging` (`apps/smartprop`) | **Desplegado** en `https://staging.smartbusiness.ar/smartprop`; el ingreso llega a la API (401 con credenciales falsas) |
| Cloudflare | No aplica: la zona no está ahí |
| Cuentas y demo SmartProp (D44.4) | **Sembradas** (2026-11-24): superadmin real, inmobiliaria `demo-smartprop` (plantilla `classic`) con su dueño real, 10 publicaciones, 5 consultas y métricas; Google habilitado en `web` (ver "Cuentas de demo y Google") |
| Ingreso del superadmin | **Verificado** (2026-11-24): el humano definió su contraseña con `staging-set-password` (queda en `AuditLog`), cargó el 2FA en su app de autenticación y entró al backoffice; el TCP proxy temporal se borró |
| Mercado Pago, Cloudinary, Resend | Cargadas en `web` y `worker`; webhook de prueba configurado y `MP_WEBHOOK_SECRET` real en `web` |

## Despliegue de D45 (2026-11-24, main `d187d49`)

Migración `062-tenant-complimentary` aplicada (`release`, «Migraciones aplicadas: 1»); `web` y `worker` desplegados (`GET /api/v1/billing/overview`
sin sesión = 401, `/health` = 200); panel Preview `smartprop-app-staging-qqcaia5ne` con el alias `staging.smartbusiness.ar`. El humano marcó
`demo-smartprop` como bonificada desde el backoffice: P8 del dueño muestra «Plan Premium · sin cargo» (verificado 2026-11-24).

## Redeploy del panel (2026-11-24, main `a474585`)

Solo `apps/smartprop` (la API no cambió desde `05a091c`): deployment Preview `dpl_FYnNXCVdGgoSyWRX7cinW1CbGv5r` con el alias
`staging.smartbusiness.ar`. Trae la atribución «© OpenStreetMap contributors». Antes, E2E completa sobre main con builds limpios: 433 de 433.

## Último despliegue: main `05a091c` (2026-11-24)

- `release`: 8 migraciones nuevas aplicadas (054 a 061), 40 en total (32 + 8). El árbol tiene 40 archivos de migración: la numeración llega a
  061 pero hay saltos (012 y 031 a 039), así que "61" no es el conteo. Particiones de `MetricEvent`: 367 ya existían. Exit 0.
- `web` y `worker` redesplegados con `railway up`; `/health` = 200 en `api-staging.smartbusiness.ar` y login a la API = 401 (credenciales falsas).
- Vercel `smartprop-app-staging`: deployment Preview `smartprop-app-staging-pdhf289zg-mateomohr02s-projects.vercel.app`, alias
  `staging.smartbusiness.ar` reasignado. La landing muestra la sección "Mirá cómo queda el sitio de una inmobiliaria" con tres cards
  (Clásica, Editorial, Esencial), las tres «Próximamente» (no hay URLs de demo en staging).
- **`worker` sigue caído.** Variables que lo bloquean hoy (mismas que antes): `RESEND_API_KEY`, `EMAIL_FALLBACK_FROM_ADDRESS`,
  `MP_ACCESS_TOKEN`, `CLOUDINARY_API_SECRET` (y con él `CLOUDINARY_CLOUD_NAME` y `CLOUDINARY_API_KEY`, que van juntas). Las nuevas
  opcionales (`EMAIL_DELIVERY_MODE`, `EMAIL_ALLOWLIST`, `MP_COLLECTOR_ID`) no se cargaron: no hay valores que corresponda inventar.

## Carga de claves (2026-11-24, tras `79d0359`)

- Cargadas con la CLI de Railway (`--skip-deploys`, valor por stdin, sin imprimirlo): `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` y
  `CLOUDINARY_API_SECRET` en `web` y `worker`; `RESEND_API_KEY`, `EMAIL_FALLBACK_FROM_ADDRESS` y `EMAIL_DELIVERY_MODE=allowlist` en `worker`.
  `web` no se redesplegó: sigue con las anteriores hasta el próximo deploy.
- **Siguen faltando**: `MP_ACCESS_TOKEN` (token de la vendedora de prueba, en el archivo de sandbox local; en `web` y `worker`) y
  `EMAIL_ALLOWLIST` (`apps/api/.env.local` no tiene `DEMO_SUPERADMIN_EMAIL` ni `DEMO_SMARTPROP_OWNER_EMAIL`). Con `EMAIL_DELIVERY_MODE=allowlist`
  y sin lista, el worker no pasa la validación.
- `worker` sigue caído y no se redesplegó: sin `MP_ACCESS_TOKEN` el schema (`WorkerEnvSchema`, producción) lo rechaza igual.
- `mp:sandbox-check` repetido: preferencia, búsqueda y vencimiento OK; la preaprobación sigue en 400 "User bad request" con las cuatro
  variantes de email. El comprador de prueba no se creó (el MCP de Mercado Pago requiere autorización con /mcp).

## Worker en marcha (2026-11-24 16:26 UTC)

- `EMAIL_ALLOWLIST` cargada en `worker` (las dos direcciones del humano). `MP_ACCESS_TOKEN` cargado en `web` y `worker` con el Access Token
  de la cuenta de prueba que el humano copió del panel de Mercado Pago (credencial de prueba, nunca en el repo).
- Redeploy de los dos: `worker` loguea "worker started" con sus 10 tareas; `web` SUCCESS y `/health` = 200.
- Webhook (modo de prueba) configurado por el humano en la aplicación smartprop: URL `https://api-staging.smartbusiness.ar/api/v1/webhooks/mercadopago`,
  eventos Planes y suscripciones y Pagos (legacy). Su clave secreta cargada en `MP_WEBHOOK_SECRET` de `web`; redeploy SUCCESS, `/health` = 200.
- Prueba con "Simular notificación" (`subscription_preapproval`, id ficticio) el 2026-11-24 16:34 UTC: `POST /api/v1/webhooks/mercadopago` = 200
  (el verificador de firma corre antes del handler, así que la firma con el secreto cargado es válida).

## Cuentas de demo y Google (2026-11-24)

Comando: `node scripts/demo/staging-run.mjs <host:puerto-del-proxy> <comando>` (usa la CLI de Railway; arma la URL del rol `migrator`
desde `release` con el host del proxy y toma la clave de cifrado, la sal de límites de intentos y Cloudinary de `web`). Comandos de la demo para
staging (todos exigen `DEMO_TARGET=staging`, que el runner pone; sin esa variable se niegan, y la API solo puede ser `api-staging.smartbusiness.ar`):

| Comando | Qué hace |
| --- | --- |
| `staging-seed` | Crea el superadmin y `demo-smartprop` (`classic`, Premium, suscripción activa **sin id de Mercado Pago** y vencimiento a 365 días, configuración `waived`), dueño real y agente de ejemplo, 10 publicaciones con fotos (Cloudinary de staging), 5 consultas y 14 días de métricas. Idempotente por pasos (`scripts/demo/.state/staging.json`). |
| `staging-status` | Solo lectura y **solo conteos agregados** (usuarios por rol, inmobiliarias por estado, sitios por plantilla, suscripciones por estado, totales de publicaciones, consultas y métricas). No lista slugs, emails ni nombres. |
| `staging-set-password` | El superadmin escribe SU contraseña en su terminal (sin eco); solo se guarda el hash. En la misma transacción cierra todas sus sesiones y reinicia sus contadores de intentos y de bloqueo (ver abajo). |
| `api db:seed:geo` | Catálogo de ubicaciones, tipos, comodidades y ambientes (script de la API). |
| `totp --staging [--setup]` | `pnpm demo totp --staging` da el código vigente; con `--setup` imprime la clave para cargar en la app de autenticación. |

Las direcciones reales van por entorno (`DEMO_SUPERADMIN_EMAIL`, `DEMO_SMARTPROP_OWNER_EMAIL`), nunca al repo ni a `staging.json`.

**Guardas del destino (hallazgos de la revisión de seguridad).**

- **Host del proxy.** El runner exige `<host>:<puerto>` con el host terminado en `.proxy.rlwy.net` (con al menos una etiqueta antes), y el comando
  vuelve a exigirlo sobre `STAGING_DATABASE_URL`. Cualquier otro host (otra base, `localhost`, una IP, `*.railway.internal`) se rechaza con un
  mensaje que nombra la variable, nunca el valor.
- **Marcador.** El runner pasa `STAGING_DB_MARKER=<id del proyecto Railway de staging>:<nombre de la base>` (el nombre sale de la URL del migrator del
  servicio `release` del proyecto `70dd62b4-...`, entorno `staging`). No se define a mano. Ya conectado, antes de leer o escribir nada, el comando
  comprueba `current_user = 'migrator'`, `current_database()` igual a la del marcador y que exista la tabla `"Tenant"`; si algo no coincide, se
  niega. Límite honesto: la protección fuerte sigue siendo que las credenciales son las del `migrator` de staging; el marcador evita que un proxy
  equivocado o una URL cambiada a mano (aun con host de Railway) llegue a escribir en otra base.
- **Lista cerrada de comandos.** El runner solo acepta `staging-seed`, `staging-status`, `staging-set-password` y `api db:seed:geo`, sin argumentos
  extra. Lanza `railway` **sin shell**; solo en Windows, si `railway` es un atajo `.cmd` de npm (Node no puede lanzarlo sin shell), reintenta con
  shell, y es seguro porque todos los argumentos son constantes (la URL y el marcador viajan por entorno).
- **Rol `migrator`.** `db:bootstrap` lo crea `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS` (`apps/api/src/db/roles.ts`):
  **tiene `BYPASSRLS`** (las tablas tienen `FORCE ROW LEVEL SECURITY`, y sin ese atributo ni el dueño las leería). Por eso `staging-seed`,
  `staging-status` y `staging-set-password` ven todos los tenants. Su uso queda limitado a provisionar y verificar staging (migraciones, seeds de
  demo). Excepción consciente: `staging-status` lee conteos agregados de tablas de tenant (sin PII) solo para verificar el aprovisionamiento;
  nunca contenido. La aplicación (`app`, `NOBYPASSRLS`) y el superadmin de la API siguen sin leer contactos ni leads (D20).

**`scripts/demo/.state/staging.json` equivale a un secreto.** Guarda el TOTP del superadmin (con la contraseña, da acceso al backoffice) y banderas
de avance. Ya **no** guarda `siteApiKey` ni `revalidateSecret` (un archivo viejo se limpia solo en la próxima corrida).

- Está ignorado por git y se escribe con permisos 0600 (en Windows, sin ACL propias: queda con los permisos de la carpeta del usuario).
- **Va fuera de backups y de carpetas sincronizadas** (OneDrive, Dropbox, Drive, copias de seguridad del equipo) y no se comparte ni se pega en chats.
- **Cifrado opcional:** si `DEMO_STATE_KEY` está definida (32 bytes en base64, por ejemplo
  `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`), el archivo se guarda cifrado (AES-256-GCM) y los comandos la
  necesitan para leerlo; un archivo en claro anterior se lee y se vuelve a guardar cifrado. Sin esa variable la demo local y el flujo de siempre no
  cambian (el archivo queda en claro, 0600). La clave se guarda en el gestor de contraseñas, no junto al archivo; si se pierde, el archivo no se
  recupera y hay que reconfigurar el 2FA como en el caso de filtración.
- **Si se filtra o se pierde:** reconfigurar el 2FA del superadmin (generar otro secreto TOTP y reemplazar `totpSecretEnc` del usuario, cifrado con
  la clave de la API y AAD = su id), cambiar su contraseña con `staging-set-password` (cierra todas las sesiones) y borrar el archivo.

**Claves del sitio (`SITE_API_KEY`, `REVALIDATE_SECRET`).** El seed las genera al azar, las inserta cifradas en `Tenant` (`siteApiKeyEnc`,
`revalidateSecretEnc`, AAD = id del tenant) y no las guarda en ningún archivo. El onboarding (`scripts/onboard`, pasos `generate_secrets` y
`set_env_vars`) **no las regenera si ya existen**: las lee de la base y las carga en el proyecto de Vercel del sitio. O sea, hoy el flujo
no las necesita en `staging.json`. Para **rotarlas** al crear el proyecto de Vercel: dejar ambas columnas en `NULL` (el trigger de `Tenant` exige
`app.role = 'superadmin'`) y correr de nuevo `generate_secrets` y `set_env_vars`. Esa rotación no está probada contra staging (queda como paso del
alta del sitio).

- **Contraseñas.** Dueño y agente nacen con un hash aleatorio que nadie conoce. Para sembrar por la API el dueño tuvo unos minutos una
  contraseña aleatoria solo en memoria, y al terminar volvió a un hash aleatorio nuevo. **Si el proceso muere con la temporal puesta**, el estado
  tiene la bandera `ownerTempPending` (se guarda antes de poner la temporal): la próxima corrida de `staging-seed` la ve y restablece el hash
  aleatorio antes de hacer cualquier otra cosa. El dueño define la suya con «Olvidé mi contraseña» (email por Resend, lista permitida).
  **El superadmin NO se recupera por ese flujo** (`requestPasswordReset` solo atiende usuarios de un tenant, y responde 200 sin hacer nada), por
  eso existe `staging-set-password`. Es una contradicción de D44.4 con el código: ver Dudas.
- **`staging-set-password`, en una transacción:** guarda el hash; revoca todas las `RefreshToken` vigentes del usuario (`revokedAt`, lo mismo que
  `revokeAllSessions` de la API, que invalida también los access tokens vivos por su `sid`); y borra de `LoginRateLimit` los contadores del
  usuario (intentos de contraseña por email, fallos de 2FA, contador acumulado y bloqueo del 2FA; claves HMAC con `RATE_LIMIT_HASH_SALT`, que el
  runner toma de `web`). Sin esa sal, cambia el hash y cierra sesiones pero avisa que los bloqueos temporales siguen hasta vencer. En la misma
  transacción deja `AuditLog` con `auth.superadmin_password_set` (entidad `User`, `tenantId` nulo, `after` con `via`, sesiones revocadas y si
  reinició contadores; sin PII). Decidido por el humano el 2026-11-24 (D44).
- **Catálogo.** Staging no tenía el catálogo de ubicaciones, tipos, comodidades y ambientes: se corrió `db:seed:geo` (idempotente, sin guarda de
  producción): 1.225 localidades y los 3 catálogos.
- **Google.** Cargadas en `web` (sin redeploy automático): `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` y
  `GOOGLE_REDIRECT_URI=https://api-staging.smartbusiness.ar/api/v1/auth/google/callback` (la ruta del callback está en `auth.routes.ts`).
  `apps/smartprop` no necesita variables nuevas: el botón sale de `GET .../auth/providers` contra `NEXT_PUBLIC_API_URL`. Tras redeployar `web`,
  `GET /api/v1/auth/google/start` dejó de dar 404 y el botón «Continuar con Google» aparece en `/smartprop/ingresar`.
- **Google Cloud (lo hace el humano).** En el cliente OAuth de ese `GOOGLE_CLIENT_ID`: URI de redirección autorizada
  `https://api-staging.smartbusiness.ar/api/v1/auth/google/callback`; si la app está en modo de prueba, sumar la cuenta del dueño de la demo
  como usuario de prueba. El superadmin no entra por Google (D28.1, D44.4).
- **Sitios servidos (2026-11-25).** Las tres demos tienen sitio en Vercel en `<slug>.demo.smartbusiness.ar` (ver "Sitios de demo en Vercel"); el
  seed converge `domain` y `siteUrl` a las constantes `STAGING_SITE_DOMAINS` de `scripts/demo/src/staging.ts`.

## Cómo se despliega el código (desde GitHub, 2026-11-26)

El monorepo está en `github.com/mateomohr02/smartprop` (privado, remoto `origin`). Staging se despliega **al mergear una pull request a `main`** (nunca push directo: el CI completo, con la suite de aislamiento, solo corre en la PR; GitHub Free no permite proteger `main` en un repo privado, así que es regla de trabajo):

- **Railway** (`release`, `web`, `worker`): fuente `mateomohr02/smartprop`, rama `main`. Rutas vigiladas: `/apps/api/**`,
  `/packages/shared/**`, `/packages/config/**`, `/pnpm-lock.yaml`; un push que no las toca queda `SKIPPED`. Los tres servicios despliegan a la
  vez: si un cambio trae una migración que `web` necesita, desplegar `release` primero (`railway up --service release --ci` o redeploy desde
  el panel) y después los otros dos. **Wait for CI** (`checkSuites`) está activo en los tres: el deploy queda en `WAITING` hasta que terminan los
  workflows de GitHub Actions del commit, y no se despliega si fallan.
- **Vercel** (`smartprop-app-staging` y los tres `site-staging-*`): conectados al mismo repo. La **rama de producción es `production`**
  (existe solo para eso) y el paso de ignorar build saltea todo deploy de producción, así un push nunca publica algo indexable. `main` genera
  deploys **preview** (variables de staging, noindex). El paso de ignorar también saltea el build si desde el último deploy de la rama
  (`VERCEL_GIT_PREVIOUS_SHA`) no cambió la app, `packages/shared`, `packages/config` ni el lockfile.
- Los dominios de staging (`staging.smartbusiness.ar` y `<slug>.demo.smartbusiness.ar`) están asignados a la rama `main` del proyecto: siguen
  solos al último preview de `main`. `smartbusiness-root` (redirección de smartbusiness.ar) no está conectado: se despliega a mano.
- GitHub Actions corre el CI en cada push (y el nightly a las 06:00 UTC).

Además existen copias separadas, solo de lectura, con el historial de cada carpeta: `smartprop-backend` (apps/api), `smartprop-frontend`
(apps/smartprop), `smartprop-site` (apps/site), `smartprop-shared` (packages/shared) y `smartprop-docs-and-testing` (el resto, con Actions
apagado). No compilan solas (dependen del workspace) y no se sincronizan con `smartprop`.

## Hallazgos del primer despliegue

1. **Extensiones.** La migración `013-catalog` exige `unaccent` y `pg_trgm`. `db:bootstrap` ahora las instala solo (con el usuario del bootstrap,
   antes del primer `release`; ver `despliegue.md`; desde GM0-03 también `btree_gist`, que necesita la gestión: en staging se corre recién antes de integrar la gestión a `main`, en GM7), así que ya no hay paso manual. **En este staging ya se hizo a mano** con el superusuario de
   Postgres por el TCP proxy; volver a correr el bootstrap es idempotente.
2. **Placeholders en `web`.** Para que `web` arranque se cargaron valores marcados `REEMPLAZAR-...` en `CLOUDINARY_CLOUD_NAME`,
   `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `MP_ACCESS_TOKEN` y `MP_WEBHOOK_SECRET`. No son credenciales: Cloudinary y Mercado
   Pago fallarán hasta que el humano los reemplace por los reales. **Riesgo:** si se olvida, la API parece sana y los medios y cobros fallan.
3. **`TRUST_PROXY_HOPS = 1` confirmado.** Con 13 intentos de login al mismo email y `X-Forwarded-For` distinto en cada uno, los 10 primeros
   dieron 401 y desde el 11 dio 429: la API usa la IP que agrega el borde de Railway y el `X-Forwarded-For` del cliente no sirve para
   esquivar el límite. Si el valor fuera 2 se tomaría la IP falsificada y nunca habría 429.

## Bloqueos del worker (exactos)

Fallo de arranque: `RESEND_API_KEY`, `EMAIL_FALLBACK_FROM_ADDRESS`, `MP_ACCESS_TOKEN`, `CLOUDINARY_API_SECRET` (y, juntas,
`CLOUDINARY_CLOUD_NAME` y `CLOUDINARY_API_KEY`) son obligatorias en producción. No se cargaron placeholders en el worker porque Resend queda
sin cargar por decisión (emails en modo lista permitida, lo implementa otro agente). Railway lo reintenta hasta 5 veces y queda caído.

## Recursos creados (ids no secretos)

- Workspace "Smart's Projects": `0c237e34-6d85-4cc0-a097-978988785528`.
- Proyecto `smartprop-staging`: `70dd62b4-3d5b-424b-8779-05a9ee0d9eaf`; entorno `staging`: `a9773a82-d834-4baf-826b-106da4d0cdaa`.
- Servicios: `web` `92cde97e-aa52-42e3-82b8-3d5349266969`, `worker` `5b55b0c0-452b-4ae4-90f9-4df1e8e390dd`,
  `release` `8ef46170-cba5-40b0-a1f6-0f8a1330365b`, `Postgres-CQCv` `877d1e46-91c1-4f1f-b0ee-caf95880d5f3` (volumen `480aff35-4209-4e6e-bc09-766091dbc97f`). Reemplaza al primer Postgres (versión 18), que se borró junto con su volumen vacío por decisión del orquestador. Las variables de conexión de `web`, `worker` y `release` apuntan a `Postgres-CQCv`.
- Dominio de Railway de `web`: `web-staging-fd79995d.up.railway.app` (puerto 3001).
- Dominio propio de `web`: `api-staging.smartbusiness.ar` (id `779ac7fa-74f1-4e0b-8d74-0e443999d72c`).
- Región `us-east4-eqdc4a`. Réplicas de `web`: **1** (la guía admite 1 en staging; subir a 2 tras el primer despliegue si el plan lo permite).
- Los servicios usan comandos directos (el MCP no permite *Config as code* en servicios nuevos) con los mismos valores que
  `infra/railway/*.railway.json`: build `pnpm install --frozen-lockfile && pnpm turbo run build --filter=@smartprop/api...`;
  `web` start `pnpm --filter @smartprop/api start` con healthcheck `/health`; `worker` start
  `pnpm --filter @smartprop/api run start:worker`; `release` start `pnpm db:deploy` con restart `NEVER`.
  No se cambió ningún archivo de configuración del repo.

## Variables por servicio (solo nombres)

Compartidas del entorno (aleatorias, generadas para staging): `DATA_ENCRYPTION_KEY`, `APP_DB_PASSWORD`,
`MIGRATOR_DB_PASSWORD`, `READONLY_DB_PASSWORD`.

- **web**: `NODE_ENV=production`, `PORT`, `LOG_LEVEL`, `TRUST_PROXY_HOPS=1` (medido), `CORS_ORIGINS`, `APP_BASE_URL`,
  `DATABASE_URL` (rol `app`, red privada), `JWT_ACCESS_SECRET`, `DATA_ENCRYPTION_KEY`, `SMARTPROP_SERVER_SECRET`,
  `PUBLIC_LOCATION_SECRET`, `SITE_PREVIEW_SECRET`, `RATE_LIMIT_HASH_SALT`, `TURNSTILE_SECRET_KEY` (clave de prueba pública de
  Cloudflare, siempre aprueba: cambiarla si staging se abre al público), `MP_NOTIFICATION_URL`, `BILLING_BACK_URL`.
- **worker**: `NODE_ENV`, `LOG_LEVEL`, `APP_BASE_URL`, `DATABASE_URL`, `DATA_ENCRYPTION_KEY`, `ADMIN_ALERT_EMAIL` (el email del
  titular de la cuenta de Railway; no se envía nada mientras falte Resend).
- **release**: `NODE_ENV`, `MIGRATOR_DATABASE_URL` (rol `migrator`).
- **Faltan**: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` (web y worker); `RESEND_API_KEY`,
  `EMAIL_FALLBACK_FROM_ADDRESS` (worker); `MP_ACCESS_TOKEN` (web y worker); `MP_WEBHOOK_SECRET` (web). Sin ellas la API y el worker
  **no arrancan** (NODE_ENV=production, `apps/api/src/config/env.ts`).
- `SMARTPROP_SERVER_SECRET` de Vercel debe ser el mismo valor que el de `web`: copiarlo del panel de Railway al de Vercel.
- Los valores secretos pasaron por la sesión del agente que armó el entorno (el MCP de Railway no ofrece otra vía y no genera
  valores del lado servidor fuera de plantillas). Es staging; para higiene total, rotarlos en Railway antes de cargar datos reales.

## Dudas de diseño que hay que decidir

1. **Emails en staging (resuelta: «solo lista permitida»).** Con `NODE_ENV=production` el worker exige `RESEND_API_KEY` real y D30
   (`EMAIL_ALLOWED_RECIPIENTS`) solo vale con base local. Se agregó `EMAIL_DELIVERY_MODE=allowlist` + `EMAIL_ALLOWLIST`: Resend real solo a esas
   direcciones; el resto se descarta y se registra sin la dirección. En el worker de staging: `EMAIL_DELIVERY_MODE=allowlist`,
   `EMAIL_ALLOWLIST=<direcciones del humano, separadas por coma>`, `RESEND_API_KEY`, `EMAIL_FALLBACK_FROM_ADDRESS`. Todavía no se cargaron.
2. **Cloudinary y Turnstile falsos** solo se admiten con base de loopback: en Railway hace falta una cuenta real de Cloudinary
   (carpetas fijas, subida raw desactivada; ver `apps/api/src/modules/media/README.md`) y Turnstile (hoy, la clave de prueba).

## Vercel: estado y proyecto `smart-client` (sitio viejo, en producción)

Sesión de Vercel activa en el navegador de Playwright (equipo `mateomohr02s-projects`, `team_mDcJOMTkhpXx8Jem8SDmQHYG`). Proyectos:
`marion-client`, `football-central` y `smart-client`. Inspección solo de lectura de `smart-client` (`prj_jZGkjbBcd2Ky1EEwdkvXY8EogctF`):
Create React App, Node 22, sin Root Directory, GitHub `smart-client`, variable `REACT_APP_API_URL`. **Sirve en producción
`smartbusiness.ar` (redirige 308 a `www.smartbusiness.ar`) y `www.smartbusiness.ar`**, además de `smart-client.vercel.app`. Por eso **no se
desplegó ni se cambió nada en él**: un deploy de staging reemplazaría el sitio público. Falta confirmación explícita del humano; la
alternativa es crear `smartprop-app-staging` como proyecto nuevo. Nota a futuro: la producción de SmartProp
(`smartbusiness.ar/smartprop`) comparte el apex con este sitio.

**Decisión del humano:** `smart-client` no se toca. Staging va a un proyecto **nuevo** `smartprop-app-staging` en
`staging.smartbusiness.ar`. La CLI de Vercel 66.6.0 quedó instalada globalmente (`npm i -g vercel`) y se lanzó `vercel login`
(device flow); el humano aprobó el código y la CLI quedó logueada. Emails de staging: modo "solo lista permitida" (lo implementa otro agente); las variables de Resend siguen sin cargar.

## Vercel: `smartprop-app-staging` (hecho)

- Proyecto `smartprop-app-staging` (`prj_N7FDsGL3q3dTSAANowZEaIHezfvN`, equipo `mateomohr02s-projects`, plan **Hobby**). Root Directory
  `apps/smartprop`, Next.js, Node 22, archivos fuera del root habilitados, install `pnpm install --frozen-lockfile`, build
  `pnpm --filter @smartprop/shared run build && pnpm --filter @smartprop/smartprop run build`.
- Variables (production y preview): `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_APP_URL`, `SMARTPROP_SERVER_SECRET` (sensible, mismo valor que
  `web` de Railway). `MAP_TILES_ORIGIN=https://tile.openstreetmap.org` cargada solo en **Preview** (2026-11-24, ver "Mapa").
- **Se despliega como Preview, no como Production, a propósito.** Un deploy `--prod` falla en el build por `assertReadyToPublish`
  (`apps/smartprop/src/modules/commercial/content/readiness.ts`): con `VERCEL_ENV=production` el sitio comercial exige precios
  reales y textos sin `[A COMPLETAR]`. Como Preview, `VERCEL_ENV=preview` (no se indexa y la guarda no aplica). Hobby no tiene
  entornos personalizados. Consecuencia: cada redeploy son dos pasos, `vercel deploy` y luego reasignar el alias.
- Alias `staging.smartbusiness.ar` asignado al deployment `smartprop-app-staging-3zjxmufjx-mateomohr02s-projects.vercel.app`
  (`vercel alias set`; el DNS usa el comodín ya existente de la zona; no se creó ningún registro nuevo para este nombre).
- (Hasta 2026-11-25; hoy es público, ver "smartbusiness.ar apunta a la app nueva".) Protegido por **Vercel Authentication** (los deploys Preview la traen): sin sesión de Vercel del equipo, `curl` responde 302 al SSO.
  Ojo: el retorno de Mercado Pago y cualquier prueba externa también exigirán esa sesión (o desactivar la protección o usar un
  bypass de automatización, decisión del humano).
- Evidencia (2026-11-24, navegador con sesión de Vercel): `/smartprop` carga con título "SmartProp, el sitio y el panel para tu
  inmobiliaria"; `/smartprop/ingresar` carga "Ingresar a SmartProp" con campos de email y contraseña (la ruta de ingreso es
  `/ingresar`, no `/login`). Un error de consola es la CSP bloqueando `vercel.live` (feedback de Preview), irrelevante.
- `smart-client` no se tocó.
- Redeploy de la app: desde la raíz del repo (vinculado con `vercel link`, carpeta `.vercel/` ignorada por git):
  `vercel deploy --yes --scope mateomohr02s-projects`, y luego `vercel alias set <url-del-deployment> staging.smartbusiness.ar --scope mateomohr02s-projects`.

## Mapa: fuente de teselas (2026-11-24)

- `MAP_TILES_ORIGIN=https://tile.openstreetmap.org` en `smartprop-app-staging`, entorno Preview (el que sirve `staging.smartbusiness.ar`), la misma
  fuente que la demo local (`DEMO_MAP_TILES_ORIGIN`, `scripts/demo/src/env.ts`). La CSP del panel la toma **al compilar**
  (`apps/smartprop/next.config.ts`): cambiarla exige un deploy nuevo. Deployment `smartprop-app-staging-ngdocp11j-mateomohr02s-projects.vercel.app`,
  alias `staging.smartbusiness.ar` reasignado. Evidencia: `img-src 'self' data: blob: https://res.cloudinary.com https://tile.openstreetmap.org`
  en la cabecera de `/smartprop/ingresar` (leída con `vercel curl`, que saltea la protección del deployment).
- **Sitios de las inmobiliarias (`apps/site`):** cada proyecto de sitio lleva `MAP_TILES_ORIGIN=https://tile.openstreetmap.org` (ver
  "Sitios de demo en Vercel").
- **Política de uso de OpenStreetMap.** Las teselas de `tile.openstreetmap.org` se usan **solo en demo y staging**: bajo volumen, con la atribución
  visible en el mapa (© OpenStreetMap contributors) y sin uso intensivo (nada de pruebas de carga, precarga masiva ni scraping de teselas).
- **Producción** necesita el proveedor comercial de teselas que pide CLAUDE.md (URL configurable por `MAP_TILES_ORIGIN`); no debe salir con OSM.

## Sitios de demo en Vercel (2026-11-25)

| Inmobiliaria (slug)                 | Plantilla | Proyecto de Vercel             | Dirección                                      |
| ----------------------------------- | --------- | ------------------------------ | ---------------------------------------------- |
| SmartProp (`demo-smartprop`)        | classic   | `site-staging-smartprop`       | `https://smartprop.demo.smartbusiness.ar`       |
| Costa Norte (`costa-norte`)         | editorial | `site-staging-costa-norte`     | `https://costa-norte.demo.smartbusiness.ar`     |
| Altos del Valle (`altos-del-valle`) | essential | `site-staging-altos-del-valle` | `https://altos-del-valle.demo.smartbusiness.ar` |

- **DNS.** La zona `smartbusiness.ar` la sirve Vercel DNS (`ns1/ns2.vercel-dns.com`; DonWeb es solo el registrador). Los tres dominios
  (D44.3) se agregaron a sus proyectos con `vercel domains add` y Vercel los verificó solo (`configured_correctly`), sin registros a mano.
  Aprobado por el humano el 2026-11-25. Las direcciones `*-demo.vercel.app` (`smartprop-demo-inmobiliaria`, `costa-norte-demo`,
  `altos-del-valle-demo`) siguen apuntando al mismo deploy.
- **Seed:** `pnpm demo staging-seed` (vía `staging-run.mjs` y el TCP proxy temporal) siembra las tres: Costa Norte y Altos del Valle con plan
  premium, suscripción activa sin id de MP, 10 publicaciones con fotos, blog y métricas; dueño y agente con emails derivados y sin contraseña
  conocida. Solo `demo-smartprop` queda bonificada (D45.6). Los dominios salen de `STAGING_SITE_DOMAINS` y el seed los converge.
- **Proyectos:** Root Directory `apps/site`, Next.js, Node 22, archivos fuera del root, install `pnpm install --frozen-lockfile`, build
  `pnpm --filter @smartprop/shared run build && pnpm --filter @smartprop/site run build`. Variables (preview y production): `API_URL`,
  `NEXT_PUBLIC_SITE_URL` (el dominio de la tabla), `MAP_TILES_ORIGIN`, `CLOUDINARY_CLOUD_NAME`, `TURNSTILE_SITE_KEY` (clave de prueba
  pública), `TENANT_ID` y, como sensibles, `SITE_API_KEY` y `REVALIDATE_SECRET` (descifradas de `Tenant` y cargadas sin imprimirse).
- **Públicos por decisión del humano (2026-11-25):** sin Vercel Authentication (`ssoProtection: null`), para verlos sin sesión y para que el
  worker pueda revalidarlos. Se despliegan como **Preview** (`VERCEL_ENV=preview`): noindex y sin redirección canónica. Datos ficticios.
- **Deploy:** desde un `git archive HEAD` con `.vercel/project.json` del proyecto: `vercel deploy --yes --target preview --scope
  mateomohr02s-projects` (sin `--target preview` el primer deploy de un proyecto sale como producción) y `vercel alias set <url> <dominio>`
  para el dominio de la tabla y su `*-demo.vercel.app`. Quedaron 3 deploys de producción del primer intento (redirigen al canónico); la CLI
  pide aprobación humana para borrarlos.
- **La landing de staging** (`smartprop-app-staging`) tiene `NEXT_PUBLIC_DEMO_SITE_URL_CLASSIC`, `_EDITORIAL` y `_ESSENTIAL` con esos
  dominios (se leen al compilar: cambiarlas exige redeploy).

## smartbusiness.ar apunta a la app nueva (2026-11-25)

Pedido del humano: que el sitio viejo deje de verse y solo se acceda al nuevo, que hoy es staging.

- `smartbusiness.ar` y `www.smartbusiness.ar` se **movieron** de `smart-client` al proyecto nuevo `smartbusiness-root`
  (`prj_V1ltFC6666fNHSnY2Adh6q3iz5uw`): un deploy estático con `vercel.json` que responde **307** a `https://staging.smartbusiness.ar/smartprop`
  (y `/smartprop/<ruta>` a la misma ruta en staging). Temporal (307) porque el lanzamiento real irá en ese dominio.
- Por qué redirección y no la app servida en el dominio: `apps/smartprop` tiene `basePath: /smartprop` y `NEXT_PUBLIC_APP_URL`, CORS de la API,
  Google y el retorno de Mercado Pago están configurados para `staging.smartbusiness.ar`; servirla en otro host los rompería.
- `smartprop-app-staging` quedó **público** (`ssoProtection: null`), por decisión del humano. Sigue siendo Preview (noindex).
- `smart-client` **no se borró**: conserva `smart-client.vercel.app` (sigue respondiendo). Pausarlo (`vercel project pause smart-client`)
  exige confirmación interactiva del humano. Para revertir: mover los dos dominios de vuelta a `smart-client`
  (`POST /v1/projects/smartbusiness-root/domains/<dominio>/move` con su `projectId`) y poner `smartbusiness.ar` → redirect a `www`.

## Pasos pendientes para el humano (en orden)

Hechos (2026-11-24): Cloudinary, `MP_ACCESS_TOKEN` en `web` y `worker`, webhook de prueba con `MP_WEBHOOK_SECRET` (simulación 200),
Resend en modo allowlist, contraseña y 2FA del superadmin (ingreso verificado), URI de Google de staging en el cliente OAuth (el dueño entró con
Google en `/smartprop/ingresar`).

1. **Comprador de prueba de Mercado Pago**: autorizar el MCP de Mercado Pago (`/mcp`) para crearlo y cargar `MP_TEST_BUYER_EMAIL`.
2. (`MAP_TILES_ORIGIN` ya cargada, ver "Mapa".) Decidir la protección de acceso de staging (Mercado Pago debe poder volver a `BILLING_BACK_URL`).
3. Subir `web` a 2 réplicas si el plan lo permite (hoy 1).
4. Opcional: rotar los secretos de Railway (pasaron por la sesión del agente).
5. **Marcar `demo-smartprop` como bonificada (D45)** para que P8 muestre «Sin cargo». Staging ya está sembrado, así que alcanza con **una** de estas dos vías (las dos son idempotentes y no pisan nada más):
   - Desde el backoffice (B2) o por la API del superadmin: `PUT /api/v1/admin/tenants/<id de demo-smartprop>/complimentary` con `{"reason": "Demo de SmartBusiness"}` (la migración `062-tenant-complimentary` tiene que estar aplicada: se aplica sola en el arranque de `web`).
   - Volver a correr el paso de la inmobiliaria de `staging-seed`: ahora termina con `markComplimentary` (marca solo si todavía no tiene marca; una marca puesta a mano con otro motivo no se toca). El resto del paso es `ON CONFLICT DO NOTHING`.
   Hasta que se marque, P8 sigue mostrando «Contratar un plan» (sin la marca nunca se muestra «sin cargo»).

## Cómo correr un seed o comando de base en staging

La base no tiene acceso público. Para un comando de un solo uso: crear un TCP proxy de `Postgres-CQCv` (puerto 5432; MCP `create-tcp-proxy` o
panel), correr el comando con `railway run --service Postgres-CQCv -- <comando>` (inyecta `PGUSER`, `PGPASSWORD`, `PGDATABASE`) armando
`MIGRATOR_DATABASE_URL=postgresql://migrator:<MIGRATOR_DB_PASSWORD>@<host-del-proxy>:<puerto>/$PGDATABASE` y `NODE_ENV=production`, y
**borrar el proxy** al terminar. Seed de planes (idempotente):
`pnpm --filter @smartprop/api run db:seed:plans --allow-production`. Los seeds de demos (D44) siguen el mismo patrón. Requiere
`pnpm install` y `pnpm --filter @smartprop/shared run build` previos en el checkout. La clave `MIGRATOR_DB_PASSWORD` es la variable
compartida del entorno de Railway con ese nombre.

## Redeploy

Lo normal es `git push origin main` (ver «Cómo se despliega el código»). A mano, desde la raíz del checkout a probar, sin push:
1. `railway up --service release --ci` (esperar exit 0; los logs dicen "Migraciones aplicadas: N").
2. `railway up --service web --detach` y `railway up --service worker --detach`.
3. App: `vercel deploy --yes --scope mateomohr02s-projects` (si el árbol de trabajo tiene worktrees de agentes en `.claude/worktrees/`, la subida
   puede fallar con ENOENT: desplegar desde un `git archive HEAD` en una carpeta temporal con el `.vercel/project.json` copiado) y luego `vercel alias set <url-del-deployment> staging.smartbusiness.ar --scope mateomohr02s-projects`.

## Dudas de diseño abiertas (cuentas de demo)

1. **Superadmin sin contraseña.** D44.4 dice que la define con «recuperar contraseña», pero la API no recupera superadmins (a propósito: el token lleva
   `tenantId`). Se resolvió con `staging-set-password` (la persona escribe la suya). Decidir si D44.4 se corrige o si la recuperación del superadmin entra al diseño.
   Lo mismo vale para la demo local con `DEMO_SUPERADMIN_EMAIL`.
2. **Suscripción de la demo sin proveedor.** Se dejó `providerSubscriptionId = NULL` y 365 días de período para que la conciliación no consulte un id inexistente
   y el ciclo de vida no la pase a mora. Consecuencia: P8 (`/panel/suscripcion`) responde 404 para esta inmobiliaria. Falta decidir cómo se modela una demo bonificada (D43).
3. **Auditoría de `staging-set-password`.** Resuelta: deja `AuditLog` con `auth.superadmin_password_set` (D44, 2026-11-24).
4. **Demo local con dueño real.** `seedSmartpropContent` entraba siempre como `dueno@demo-smartprop.example.com`; con `DEMO_SMARTPROP_OWNER_EMAIL` en una instalación
   nueva el dueño real tiene contraseña desconocida y la siembra fallaba. Se agregó `ownerEmail`, pero la demo local aún no lo usa (en una instalación nueva con la variable, usar `pnpm demo:reset` sin ella y configurarla después).

## Costos

Proyecto de Railway con 4 servicios y un volumen de 5 GB, facturado por uso según el plan de la cuenta; Vercel en plan Hobby. No se activó
ningún plan de pago. El TCP proxy público de Postgres se creó solo para el bootstrap y el seed, y se eliminó.

## Deuda registrada del seed de staging (re-revisión de seguridad, 2026-11-24)

- N1 corregido: la URL de la base se rechaza con query o fragmento (`pg` lee `host`/`port` de la query) y el runner los descarta.
- N2: el marcador no liga la conexión al proyecto (las bases de Railway se llaman `railway`); la defensa real es el runner
  (`staging-run.mjs`) y la credencial del migrator de staging. Mejora futura: comparar con un dato que solo exista en staging.
- N3: la prueba "espejo de la API" compara texto fuente; si se puede, importar `hashRateLimitKey` y los scopes de la API.
- N4: en Windows `mode: 0o600` no aplica; usar `DEMO_STATE_KEY` para cifrar `staging.json`.
- N5: si se borra `staging.json` con `ownerTempPending` activo, el hash temporal no se restablece; volver a correr el seed con
  estado o restablecer por email del dueño.
- Resuelto: fijar la contraseña del superadmin deja `AuditLog` (`auth.superadmin_password_set`, sin PII), D44.
