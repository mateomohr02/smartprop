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

Objetivo (D44.3): las tres demos publicas en el staging de SmartProp, en `<slug>.demo.smartbusiness.ar` con `noindex`, con
su propio Cloudinary y su propia API. **Hoy el seed solo funciona contra la demo local**; no hay comando para staging todavia.
Que se reutiliza tal cual y que falta:

Se reutiliza sin cambios:

- Los datos (`public-demos-data.ts`, `smartprop-data.ts`), las fotos y creditos (`public-demos-photos.ts`,
  `smartprop-photos.ts`), los logos y los temas (`public-demos-brand.ts`, `sitecfg.ts`).
- La siembra de contenido **por la API** (`seedPublicDemoContent`, `seedSmartpropContent` en `seed-api.ts`): recibe `apiUrl`, el
  `tenantId` y el Cloudinary real (`accounts.cloudinary`, de `apps/api/.env.local`), asi que apunta a una API remota con su
  propia cuenta de Cloudinary.

Falta (no implementado):

1. **Un comando para staging** (por ejemplo `pnpm demo seed-staging`) que no dependa del estado local (`state.json`, puertos
   base, Compose): hoy los secretos, los ids de tenant y las URLs salen de ese estado.
2. **Crear los tenants en la base remota.** `seedTenantRows` (`seed-db.ts`) inserta por SQL con el rol de migraciones, cifra las
   claves del sitio con la `DATA_ENCRYPTION_KEY` de la demo y pone dominio y `siteUrl` ficticios (`*.demo.example.com`,
   `https://<slug>.localhost`). En staging hay que usar la clave de cifrado real de `web` y los dominios
   `<slug>.demo.smartbusiness.ar`; lo natural es el script `onboard`, y falta confirmar que fije `template`, el dominio de
   demo (D44.3) y `noindex`.
3. **Plan, suscripcion y configuracion.** La demo local escribe `providerSubscriptionId = mpdemo-sub-*` (simulador de Mercado
   Pago) y `makePlansSellable` pone precios de prueba: ninguna de las dos cosas debe correr en staging (la conciliacion diaria
   consultaria a Mercado Pago un id que no existe). Hace falta decidir como queda la suscripcion de una demo (D43: configuracion
   `waived` por backoffice; suscripcion `active` sin cobro real) y quien la crea.
4. **Dueno real y contrasena.** La siembra por API inicia sesion con la contrasena de la demo, que en staging no existe: los
   duenos reales de D44.4 se invitan y definen su contrasena con «recuperar contrasena». Falta una via para sembrar contenido
   sin esa contrasena (sesion del superadmin con 2FA, o una contrasena temporal que se rota).
5. **Metricas de ejemplo.** `seedMetrics` escribe por SQL en la base: en staging requiere el mismo acceso con el rol de
   migraciones (TCP proxy temporal, `docs/desarrollo/staging.md`) o se omite.
6. **Un sitio de Vercel por tenant** con `TENANT_ID`, `SITE_API_KEY` y `REVALIDATE_SECRET` propios, y las variables
   `NEXT_PUBLIC_DEMO_SITE_URL_*` de la landing de staging apuntando a esos dominios.

Pasos propuestos cuando se implemente: (1) tener Cloudinary de staging y la API de staging; (2) crear los tres tenants con
`onboard` (plantilla `classic`, `editorial`, `essential`; dominios de demo); (3) cargar las claves de sitio en Vercel; (4)
correr la siembra de contenido contra la API de staging; (5) fijar la configuracion `waived` desde el backoffice; (6)
cargar las URLs en la landing y verificar que los tres sitios cargan.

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
