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
| `pnpm demo totp`      | Codigo 2FA vigente del superadmin                                 |
| `pnpm demo pay <...>` | Simula el pago de Mercado Pago (ver abajo)                        |

Puertos: base `7100` (`DEMO_PORT_BASE`). La API es `7100`, el simulador de Mercado Pago `7105`.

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
