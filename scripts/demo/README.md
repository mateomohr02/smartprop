# Demo local de SmartProp

`pnpm demo` levanta todo en tu maquina con datos ficticios: Postgres, Mailpit y fakes (Docker Compose), la API, el worker,
los sitios de las inmobiliarias y `apps/smartprop` (comercial, panel y backoffice). Ningun servicio externo real: Mercado
Pago, Cloudinary, Resend y Vercel son simuladores locales. El guion de la demo esta en `docs/desarrollo/demo-final.md`.

| Comando               | Que hace                                                          |
| --------------------- | ----------------------------------------------------------------- |
| `pnpm demo`           | Levanta todo (compila lo que falte) y muestra URLs y cuentas      |
| `pnpm demo:stop`      | Detiene procesos y contenedores (conserva los datos)              |
| `pnpm demo:reset`     | Borra todo y vuelve a levantar desde cero (`--no-up`: solo borra) |
| `pnpm demo status`    | Que esta arriba y que pantallas responden                         |
| `pnpm demo requeue`   | Reencola las revalidaciones fallidas de la demo local             |
| `pnpm demo totp`      | Codigo 2FA vigente del superadmin                                 |
| `pnpm demo pay <...>` | Simula el pago de Mercado Pago (ver abajo)                        |

Puertos: base `7100` (`DEMO_PORT_BASE`). La API es `7100`, el simulador de Mercado Pago `7105`, los sitios de SmartProp, Costa
Norte y Altos del Valle `7107`, `7108` y `7109`. Una segunda demo aislada, sin pisar la que corre:
`DEMO_PORT_BASE=7300 DEMO_COMPOSE_PROJECT=smartprop-demo-d44 pnpm demo`.

## Worker y mapa de dominios

El worker revalida el sitio de cada inmobiliaria; para eso recibe, SOLO al arrancar, `DEMO_REVALIDATE_MAP` (dominio ficticio
-> sitio local), que depende de los tenants que existen. Si el worker quedo vivo de una corrida anterior a que existiera un
tenant nuevo, seguia con el mapa viejo: revalidaba a `https://<dominio ficticio>`, fallaba 5 veces (`RevalidateError
[unavailable]`) y la home quedaba sin «Destacadas».

- `pnpm demo` guarda en `.state/state.json` una huella (hash) del mapa con el que lanzo el worker. Si al volver a correr la
  huella actual difiere (o el proceso es de una version anterior, sin huella), detiene el worker (solo si `isOurs`: se
  verifica su linea de comandos) y lo relanza con el mapa correcto. Si coincide, no lo toca.
- Al terminar la siembra, `pnpm demo` reencola los jobs `revalidate` en `failed` de los tenants de la demo (solo la base
  local; staging no pasa por aca). Tambien se puede a mano: `pnpm demo requeue`. No reenvia emails fallidos.

## Demos publicas y tenants de prueba (D44)

La demo siembra **dos clases** de inmobiliarias. La marca vive en `seed-db.ts` (`publicDemo: true` en `TenantPlan`,
`DEMO_PUBLIC_TENANTS`) y son **exactamente tres**:

| Demo publica (la landing las muestra) | Plantilla (`TenantSite.template`) | Slug              | Sitio local (base `7100`)               | Variable de la landing                |
| ------------------------------------- | --------------------------------- | ----------------- | --------------------------------------- | ------------------------------------- |
| SmartProp (D37, sin cambios)          | `classic` (sin dato)              | `demo-smartprop`  | `http://smartprop.localhost:7107`       | `NEXT_PUBLIC_DEMO_SITE_URL_CLASSIC`   |
| Costa Norte Propiedades               | `editorial`                       | `costa-norte`     | `http://costa-norte.localhost:7108`     | `NEXT_PUBLIC_DEMO_SITE_URL_EDITORIAL` |
| Altos del Valle                       | `essential`                       | `altos-del-valle` | `http://altos-del-valle.localhost:7109` | `NEXT_PUBLIC_DEMO_SITE_URL_ESSENTIAL` |

`norte`, `sur`, `piloto` y `Prueba Real` siguen existiendo en la demo local (aislamiento, pagos y emails reales) pero **no son
demos publicas**: el resumen de `pnpm demo` las lista aparte, bajo «INMOBILIARIAS DE PRUEBA», y la demo nunca exporta sus URLs.
`pnpm demo` escribe las tres variables `NEXT_PUBLIC_DEMO_SITE_URL_*` en el entorno de `apps/smartprop` (`env.ts`,
`demoSiteUrlEnv`), con los nombres que ya lee la landing.

Cada demo nueva tiene: tema de cuatro colores propio (los pares pasan AA, lo prueba `public-demos.test.ts`), logo SVG simple
(`public-demos-brand.ts`) subido a `smartprop/<tenantId>/brand/logo`, las mismas secciones de `TenantSite` que SmartProp,
plan Premium (el mas completo a la venta) con suscripcion activa y configuracion `waived` (D43), dueno y agente
(`@costa-norte.example.com`, `@altos-del-valle.example.com`, contrasena de la demo), 10 publicaciones completas
(`public-demos-data.ts`), 3 notas de blog publicadas y 14 dias de metricas de ejemplo (`seedMetrics`, como SmartProp). La
plantilla la fija el seed (superadmin): el panel del tenant no la cambia.

**Fotos:** 70 fotos reales de Unsplash (Unsplash License, uso libre; ninguna se repite con las 52 de SmartProp ni entre
demos). Autor, pagina de cada foto y texto alternativo: `public-demos-photos.ts`. Se descargan a `.state/photos/` (1600 px,
menos de 600 KB cada una) y se suben por la firma de la API al Cloudinary de la demo bajo `smartprop/<tenantId>/`; `pnpm
demo:reset` las borra con el resto. Si una URL deja de responder, la demo nombra la foto y su pagina y se reemplaza ahi.

## Cuentas reales del superadmin y del dueno de SmartProp (D44.4)

Dos variables **opcionales e independientes** en `apps/api/.env.local` (el mismo archivo ignorado por git de D28 y D30):

| Variable                     | Efecto                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------- |
| `DEMO_SUPERADMIN_EMAIL`      | El superadmin de la demo usa esa direccion (2FA TOTP obligatorio, como siempre) |
| `DEMO_SMARTPROP_OWNER_EMAIL` | El dueno de la inmobiliaria SmartProp de demo usa esa direccion                 |

Se validan (formato de email, minusculas, distintas entre si) y **nunca** se guardan en `state.json`, ni se imprimen, ni van a
los logs: la consola dice `configurada` o `no configurada`, y el otpauth del 2FA sale con el nombre generico `superadmin`
(el secreto TOTP sigue en `state.json`, `pnpm demo totp`). Las cuentas **no tienen contrasena conocida** (hash aleatorio que
nadie ve): se define con «recuperar contrasena». Si Resend es real, las dos direcciones se suman automaticamente a
`EMAIL_ALLOWED_RECIPIENTS` (lista permitida de D30); si no, el email queda en Mailpit. En el Google falso (`google.ts`) el
«elegir cuenta» ofrece la direccion real del dueno, y «Ingresar con Google» funciona; la del superadmin tambien aparece, pero la
API rechaza el inicio con Google del superadmin (`google.service.ts`: solo contrasena y 2FA, D21). En una demo ya instalada,
`pnpm demo` pasa esas dos cuentas a la direccion real una sola vez (`applyRealIdentities`) sin pisar la contrasena que
despues elijas; para volver a las cuentas de ejemplo, `pnpm demo:reset`. Sin las variables, todo sigue con las cuentas
`@demo.example.com` y `@demo-smartprop.example.com`.

## Demos publicas en staging

`pnpm demo staging-seed` (con `DEMO_TARGET=staging`, ver `docs/desarrollo/staging.md`) siembra en la base de staging al
superadmin y las **tres demos publicas** (D44), sin depender del estado local de la demo (`state.json`, puertos, Compose):

| Inmobiliaria            | Slug              | Plantilla   | Escala de metricas | Dueno                                         |
| ----------------------- | ----------------- | ----------- | ------------------ | --------------------------------------------- |
| SmartProp               | `demo-smartprop`  | `classic`   | 0.7                | direccion real (`DEMO_SMARTPROP_OWNER_EMAIL`) |
| Costa Norte Propiedades | `costa-norte`     | `editorial` | 0.8                | derivado: `dueno@costa-norte.example.com`     |
| Altos del Valle         | `altos-del-valle` | `essential` | 0.6                | derivado: `dueno@altos-del-valle.example.com` |

- **Dominios en un solo lugar.** `STAGING_SITE_DOMAINS` (`src/staging.ts`) fija el host de cada sitio; `Tenant.domain` es ese
  host y `Tenant.siteUrl` es `https://<host>`. Mientras no haya DNS propio son `*.vercel.app`. Cuando lo haya
  (`<slug>.demo.smartbusiness.ar`, D44.3) se cambian las constantes y se vuelve a correr el comando: el paso **converge**
  (actualiza `domain` y `siteUrl` de los tenants que ya existen; esas columnas las protege `tenant_protect_columns`, asi que el
  UPDATE va en una transaccion con `SET LOCAL app.role = 'superadmin'`). El formato lo admite la base (sin `CHECK`; solo el
  indice unico). Ojo: el formulario del backoffice (`TenantDomainSchema`) rechaza `*.vercel.app` a proposito, asi que esos
  dominios solo se pueden fijar con este seed.
- **Mismo alta para las tres.** Plan Premium, suscripcion `active` SIN id de Mercado Pago, configuracion `waived` (D43), claves
  del sitio aleatorias y cifradas (nunca en `staging.json`). Solo `demo-smartprop` lleva la marca de bonificada (D45.6).
- **Contenido por la API**, igual que la demo local (`seedSmartpropContent` y `seedPublicDemoContent`): logo, 10 publicaciones con
  fotos y, en Costa Norte y Altos, el blog; en SmartProp, ademas, consultas. En staging no hay servidor de fakes (`fakesUrl: ""`)
  y las fotos van al Cloudinary real.
- **Contrasena temporal por inmobiliaria.** Nadie elige contrasenas: cada dueno nace con un hash aleatorio; para sembrar por la API
  recibe una temporal que vive solo en memoria y se descarta en un `finally`. La bandera (`ownerTempPending`) se guarda antes de
  ponerla y, si el proceso muere, la proxima corrida restablece ese hash antes de todo lo demas.
- **Estado (`.state/staging.json`)**: el TOTP del superadmin, los ids de Costa Norte y Altos (`demos`) y las banderas de avance
  por tenant. Un archivo de antes (solo SmartProp) se lee y se completa. Si un tenant tiene publicaciones pero su paso de
  contenido no termino, el comando se niega (revisar a mano).
- `pnpm demo staging-status` sigue dando solo conteos agregados (sin slugs ni direcciones).

Falta fuera de este comando: un sitio de Vercel por tenant con `TENANT_ID`, `SITE_API_KEY` y `REVALIDATE_SECRET` propios (las
claves salen de la base cifradas) y las variables `NEXT_PUBLIC_DEMO_SITE_URL_*` de la landing de staging apuntando a los dominios.

## Cobros con Mercado Pago (D43)

La demo trae un **simulador de Mercado Pago** (`src/mp-app.ts` + `src/mp-sim.ts`, el mismo nucleo que el servidor de fakes
del E2E). La API lo usa con su cliente HTTP real (`MP_API_BASE_URL`), asi que el flujo es el de produccion: la API crea la
preferencia o la preaprobacion, el pago se simula, el simulador manda a la API el **webhook firmado** (`x-signature`) y la API
**consulta** el pago al simulador antes de aplicarlo.

### Inmobiliarias y configuracion

| Inmobiliaria            | Estado de cobro                                                                         |
| ----------------------- | --------------------------------------------------------------------------------------- |
| Del Norte (Premium)     | Al dia. Configuracion `waived` (bonificada)                                             |
| Costa Sur (Base)        | En mora. Configuracion `waived`: puede regularizar con un checkout sin `SETUP_REQUIRED` |
| SmartProp / Prueba Real | Con suscripcion, configuracion `waived`                                                 |
| **Inmobiliaria Piloto** | **Sin suscripcion y sin configuracion pagada** (`dueno@demo-piloto.example.com`)        |

El catalogo de planes se siembra con `db:seed:plans` antes de crear las inmobiliarias, por eso la demo bonifica la
configuracion de las que ya tienen suscripcion (`waiveDemoSetup`, la misma regla que usa `db:seed:plans` con clientes
existentes). El piloto queda sin bonificar para mostrar el flujo completo del link.

### Flujo con link de configuracion (piloto)

1. Backoffice (`/admin`, superadmin con 2FA): generar el link de configuracion del piloto, plan y variante.
2. Panel del piloto (`/panel/suscripcion`): ver el link y su estado. Intentar contratar antes de pagar es `409 SETUP_REQUIRED`.
3. Pagar: `pnpm demo pay piloto setup` (aprobado), `--pending` (medio offline, queda "en acreditacion") o `--rejected`.
4. Si quedo pendiente: `pnpm demo pay piloto accredit`.
5. Panel: ahora si, "Contratar" el plan, y `pnpm demo pay piloto` paga el primer cobro de la suscripcion.

### `pnpm demo pay <norte|sur|piloto> [setup|proration|accredit|link] [--pending|--rejected]`

| Comando                                       | Efecto                                                                            |
| --------------------------------------------- | --------------------------------------------------------------------------------- |
| `pay <key>`                                   | Paga el checkout de suscripcion pendiente ("Contratar"). `--rejected`: rechazado  |
| `pay <key> setup [--pending\|--rejected]`     | Paga el cobro de configuracion pendiente (preferencia de Checkout Pro)            |
| `pay <key> proration [--pending\|--rejected]` | Paga el prorrateo de un upgrade pendiente                                         |
| `pay <key> accredit`                          | Acredita el pago `pending` mas reciente de esa inmobiliaria (aprobacion demorada) |
| `pay <key> link`                              | Muestra los links de pago pendientes, abribles en el navegador (ver abajo)        |

Cada comando imprime el pago, los webhooks emitidos y el estado resultante (inmobiliaria, suscripcion y cobros). Un pago
`--pending` simula Rapipago o Pago Facil: queda `pending` hasta `accredit`; el panel lo muestra "en acreditacion".

### Como se abre la pagina de pago (el host de Mercado Pago)

El cliente real de la API **solo acepta** links de pago con host de Mercado Pago (`MercadoPagoCheckoutUrlSchema`), asi que el
simulador devuelve `init_point` como `https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=<id>` (cobros) o
`https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=<id>` (suscripcion). Ese host es el real y **no llega
al simulador**: abrirlo desde el navegador muestra Mercado Pago de verdad, que no conoce esos ids.

La pagina de pago simulada vive en **los mismos paths bajo el host del simulador**. Para llegar a ella:

- `pnpm demo pay <key> link` imprime la URL ya traducida, por ejemplo
  `http://127.0.0.1:7105/checkout/v1/redirect?pref_id=mpdemo-prf_1`; o
- cambiar a mano `https://www.mercadopago.com.ar` por `http://127.0.0.1:7105` en el link que muestra el panel.

La pagina muestra el titulo y el monto con tres botones: pagar con tarjeta (aprobado), pagar en Rapipago o Pago Facil (queda
pendiente) y pago rechazado. Despues redirige al `back_url` que mando la API (con `payment_id`, `status` y
`external_reference` en la query). Los enlaces `http(s)` son los unicos a los que redirige.

### Control del simulador (avanzado)

El proceso del simulador expone los mismos endpoints de control que el servidor de fakes, en `http://127.0.0.1:7105`:
`/__control/mercadopago/...` (pagos, acreditacion, ajustes) y `GET /__inspect/mercadopago`. Estan documentados en
`infra/fakes/README.md`. Dos utiles en la demo:

```sh
# Que el cron `billing-pending-poll` concilie sin webhook: apagar los webhooks y pagar
curl -X POST http://127.0.0.1:7105/__control/mercadopago/settings -H 'content-type: application/json' -d '{"webhooks":false}'
# Mercado Pago da de baja la suscripcion tras 3 cuotas rechazadas
curl -X POST http://127.0.0.1:7105/__control/mercadopago/preapprovals/<id>/reject-installments
```

Solo escucha en loopback y nunca existe en la API ni en produccion.

## Archivos del simulador

- `src/mp-sim.ts`: nucleo del simulador, **identico** a `infra/fakes/src/mp-sim.ts` (cada paquete tiene su `rootDir`). Se
  edita en `infra/fakes` y se copia; una prueba falla si se desincronizan.
- `src/mp-app.ts`: servidor HTTP de la demo (API de Mercado Pago, control, pagina de pago, webhooks firmados hacia la API).
- `src/mp-server.ts`: proceso que arranca `pnpm demo`.
- `src/pay.ts`: `pnpm demo pay`.
