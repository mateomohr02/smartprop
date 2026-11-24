# Staging de SmartProp (estado y pasos pendientes)

Fecha de armado: 2026-11-24. Guía de origen: `despliegue.md` y `mercadopago-entornos.md` §5.2 (en la rama
`feat/d43-backend`, commit 8869f3f). Este documento no contiene secretos: solo nombres e ids.

## Estado resumido

| Pieza | Estado |
| --- | --- |
| Proyecto Railway `smartprop-staging`, entorno `staging` | Creado |
| Postgres 16.16 (imagen `postgres-ssl:16`, volumen 5 GB), servicio `Postgres-CQCv` | Creado y corriendo (verificado en el log) |
| Servicios `web`, `worker`, `release` | Creados, configurados y con variables; **sin código desplegado** |
| Dominio `api-staging.smartbusiness.ar` en `web` | Alta en Railway y DNS en Vercel DNS hechos; certificado en validación |
| Roles de base (`migrator`, `app`, `readonly`) | **Pendiente** (bootstrap) |
| Código de la API, migraciones, seed de planes | **Pendiente**: falta la CLI de Railway con sesión (ver bloqueo) |
| Vercel `smartprop-app-staging` (`apps/smartprop`) | **Desplegado** en `https://staging.smartbusiness.ar/smartprop` (landing e ingreso cargan; API aún no) |
| Cloudflare | No aplica: la zona no está ahí |
| Mercado Pago (token, secreto del webhook) | **Pendiente** |
| Cloudinary, Resend | **Pendiente**: sin credenciales |

## Bloqueo principal: no hay forma de subir código desde esta máquina

- No hay `railway` ni `vercel` instalados ni sesiones; el repositorio no tiene remoto Git (sin push, sin GitHub).
- El MCP de Railway solo despliega desde un repo de GitHub o una imagen **pública** de Docker.
- Por eso el humano tiene que hacer `railway login` (paso 1). No se pidieron ni usaron credenciales de sesión.
- Vercel y Cloudflare (navegador de Playwright) piden inicio de sesión; no se ingresó nada.

## Recursos creados (ids no secretos)

- Workspace "Smart's Projects": `0c237e34-6d85-4cc0-a097-978988785528`.
- Proyecto `smartprop-staging`: `70dd62b4-3d5b-424b-8779-05a9ee0d9eaf`; entorno `staging`: `a9773a82-d834-4baf-826b-106da4d0cdaa`.
- Servicios: `web` `92cde97e-aa52-42e3-82b8-3d5349266969`, `worker` `5b55b0c0-452b-4ae4-90f9-4df1e8e390dd`,
  `release` `8ef46170-cba5-40b0-a1f6-0f8a1330365b`, `Postgres-CQCv` `877d1e46-91c1-4f1f-b0ee-caf95880d5f3` (volumen `480aff35-4209-4e6e-bc09-766091dbc97f`). Reemplaza al primer Postgres (versión 18), que se borró junto con su volumen vacío por decisión del orquestador. Las variables de conexión de `web`, `worker` y `release` apuntan a `Postgres-CQCv`.
- Dominio de Railway de `web`: `web-staging-fd79995d.up.railway.app` (puerto 3001; hoy responde 404: no hay despliegue).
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

- **web**: `NODE_ENV=production`, `PORT`, `LOG_LEVEL`, `TRUST_PROXY_HOPS=2` (a medir, paso 9), `CORS_ORIGINS`, `APP_BASE_URL`,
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

1. **Emails en staging.** Con `NODE_ENV=production` el worker exige `RESEND_API_KEY` real y **rechaza** `EMAIL_ALLOWED_RECIPIENTS`
   (D30 solo vale con base local). Un staging en producción enviaría emails reales a cualquier destinatario. Hace falta decidir:
   un modo de staging con lista de permitidos fuera de loopback, o no cargar Resend (y entonces el worker no arranca). No se cargó Resend.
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
  `web` de Railway). Falta `MAP_TILES_ORIGIN` (sin él la ficha del panel no dibuja el mapa).
- **Se despliega como Preview, no como Production, a propósito.** Un deploy `--prod` falla en el build por `assertReadyToPublish`
  (`apps/smartprop/src/modules/commercial/content/readiness.ts`): con `VERCEL_ENV=production` el sitio comercial exige precios
  reales y textos sin `[A COMPLETAR]`. Como Preview, `VERCEL_ENV=preview` (no se indexa y la guarda no aplica). Hobby no tiene
  entornos personalizados. Consecuencia: cada redeploy son dos pasos, `vercel deploy` y luego reasignar el alias.
- Alias `staging.smartbusiness.ar` asignado al deployment `smartprop-app-staging-3zjxmufjx-mateomohr02s-projects.vercel.app`
  (`vercel alias set`; el DNS usa el comodín ya existente de la zona; no se creó ningún registro nuevo para este nombre).
- Protegido por **Vercel Authentication** (los deploys Preview la traen): sin sesión de Vercel del equipo, `curl` responde 302 al SSO.
  Ojo: el retorno de Mercado Pago y cualquier prueba externa también exigirán esa sesión (o desactivar la protección o usar un
  bypass de automatización, decisión del humano).
- Evidencia (2026-11-24, navegador con sesión de Vercel): `/smartprop` carga con título "SmartProp, el sitio y el panel para tu
  inmobiliaria"; `/smartprop/ingresar` carga "Ingresar a SmartProp" con campos de email y contraseña (la ruta de ingreso es
  `/ingresar`, no `/login`). Un error de consola es la CSP bloqueando `vercel.live` (feedback de Preview), irrelevante.
- `smart-client` no se tocó.
- Redeploy de la app: desde la raíz del repo (vinculado con `vercel link`, carpeta `.vercel/` ignorada por git):
  `vercel deploy --yes --scope mateomohr02s-projects`, y luego `vercel alias set <url-del-deployment> staging.smartbusiness.ar --scope mateomohr02s-projects`.

## Pasos pendientes para el humano (en orden)

1. **Railway CLI**: `npm i -g @railway/cli`, `railway login`, `railway link` (proyecto `smartprop-staging`, entorno `staging`).
2. **Bootstrap de roles** (una vez, desde esta máquina). Habilitar el TCP proxy público de `Postgres-CQCv` (Settings > Networking).
   En `apps/api`, con `BOOTSTRAP_DATABASE_URL` = la `DATABASE_PUBLIC_URL` del servicio Postgres y `MIGRATOR_DB_PASSWORD`,
   `APP_DB_PASSWORD`, `READONLY_DB_PASSWORD` = las variables compartidas del entorno con esos nombres (verlas con `railway variables`):
   `pnpm --filter @smartprop/api run db:bootstrap`. Quitar el TCP proxy después.
3. **Cloudinary**: cargar las tres variables en `web` y `worker`.
4. **Mercado Pago**: cargar `MP_ACCESS_TOKEN` (credencial de prueba de la cuenta vendedora, que está en el archivo `.env.sandbox.local`
   de `apps/api`) en `web` y `worker`, copiando del archivo al panel de Railway (Raw Editor). Un hook de seguridad impide que el
   agente lea ese archivo; es lo correcto.
5. **Código**, desde la raíz del repo y el commit a probar: `railway up --service release` (esperar exit 0 y revisar logs: migraciones
   y particiones); después `railway up --service web` y `railway up --service worker`.
6. **DNS de la API (hecho en Vercel DNS).** Observación: `CLAUDE.md` y la guía suponen Cloudflare delante de la API, pero
   `smartbusiness.ar` **no está en Cloudflare**: sus servidores de nombres son `ns1.vercel-dns.com` y `ns2.vercel-dns.com`, y la cuenta de
   Cloudflare del navegador no tiene dominios. Por decisión del orquestador, en staging no hay Cloudflare delante de la API. El
   2026-11-24 se crearon **solo** estos dos registros en Vercel DNS (zona `smartbusiness.ar`, sin tocar NS ni otros registros):
   `CNAME api-staging` -> `vrpwbdsa.up.railway.app` (id `rec_bb1d2169d36e8ffdf33da1a5`) y `TXT _railway-verify.api-staging`
   (id `rec_5307d339b7b8f2d029170d65`). `nslookup` resuelve ambos. Railway aún marca el dominio como no verificado (certificado en
   validación) y `curl https://api-staging.smartbusiness.ar/health` falla (sin certificado ni despliegue). Re-verificar tras desplegar.
   `TRUST_PROXY_HOPS` quedó en **1** (solo el borde de Railway); **no medido**: medirlo con un `X-Forwarded-For` conocido tras el
   primer despliegue. La zona tiene un registro comodín `*` (ALIAS a Vercel): los subdominios sin registro propio caen en el sitio viejo.
7. **Seed de planes** (rol migrator, precios de prueba, sin tenants `norte`/`sur`):
   `railway run --service release -- pnpm --filter @smartprop/api run db:seed:plans --allow-production`
   (el script exige `--allow-production` con `NODE_ENV=production`; correcto en staging). Cualquier otro seed (demos D44) sigue el
   mismo patrón con `MIGRATOR_DATABASE_URL`: `railway run --service release -- pnpm --filter @smartprop/api run <script>`. `railway run`
   ejecuta localmente con las variables inyectadas: la base debe ser alcanzable (TCP proxy, y usar la URL pública en
   `MIGRATOR_DATABASE_URL`).
8. **Vercel**: hecho (ver sección anterior). Falta `MAP_TILES_ORIGIN` y decidir la protección de acceso (Mercado Pago debe poder volver
   a `BILLING_BACK_URL`).
9. **`TRUST_PROXY_HOPS`**: medir con un pedido con `X-Forwarded-For` conocido y ajustar (hoy 1, sin Cloudflare).
10. **Webhook de Mercado Pago, modo prueba** (paso 9 y 11 de la guía): URL
    `https://api-staging.smartbusiness.ar/api/v1/webhooks/mercadopago`, eventos Pagos y Planes y suscripciones; copiar la clave secreta a
    `MP_WEBHOOK_SECRET` en `web` y usar "Simular notificación" (esperado: 200).
11. Decidir Resend (Dudas 1) y subir `web` a 2 réplicas si el plan lo permite.

## Redeploy

`railway up --service release` (esperar exit 0), luego `web` y `worker`; Vercel con `vercel deploy --prod`. Siempre desde el checkout
local del commit a probar, sin push.

## Costos

Un proyecto de Railway con 4 servicios y un volumen de 5 GB; se factura por uso según el plan de la cuenta. No se activó ningún plan
de pago ni se tocó Vercel ni Cloudflare.
