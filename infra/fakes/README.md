# Servidor de fakes

Fakes HTTP de las integraciones externas (Mercado Pago, Vercel, Cloudinary, Resend, Georef, IBGE y el OIDC de Google). Solo
desarrollo y pruebas: nunca se despliega ni existe en la API. Las pruebas llaman siempre a estos fakes o a los falsos en
memoria de la API; jamas a un servicio real.

Rutas de cada servicio: `/mercadopago`, `/vercel`, `/cloudinary`, `/resend`, `/georef`, `/ibge`, `/google`. Control e
inspeccion: `/__control/*` y `/__inspect/*`.

## Mercado Pago (D43)

Nucleo sin servidor en `src/mp-sim.ts` (`MercadoPagoSimulator`), conectado a Express en `src/routes/mercadopago.ts` y
`src/routes/control.ts`. La demo local usa **el mismo archivo** (`scripts/demo/src/mp-sim.ts` es una copia idéntica; una prueba
de la demo falla si se desincronizan: se edita aca y se copia).

### API que llama el cliente de la API (`Authorization: Bearer <cualquier valor>`)

| Metodo y ruta                               | Notas                                                                                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `POST /mercadopago/checkout/preferences`    | Exige `items[0].unit_price > 0` y `external_reference`. Devuelve `id`, `init_point`, `sandbox_init_point`    |
| `GET /mercadopago/checkout/preferences/:id` | La preferencia tal cual se creo (incluye `notification_url`, `back_urls`, `date_of_expiration`...)           |
| `PUT /mercadopago/checkout/preferences/:id` | Actualiza `expires`, `expiration_date_to`, `expiration_date_from`, `date_of_expiration` (vencer el link)     |
| `POST /mercadopago/preapproval`             | `payer_email` y `auto_recurring.transaction_amount` obligatorios; `frequency` 1/3/6/12 con `months` o 400    |
| `GET /mercadopago/preapproval/:id`          | Incluye `auto_recurring`, `next_payment_date` (al autorizarse), `notification_url`                           |
| `PUT /mercadopago/preapproval/:id`          | `status` (`authorized`/`paused`/`cancelled`/`pending`) y `auto_recurring.transaction_amount`. Cancelada: 400 |
| `GET /mercadopago/v1/payments/:id`          | 404 si no existe                                                                                             |
| `GET /mercadopago/v1/payments/search`       | Filtra por `external_reference` (`chg:` o `sub:`), `begin_date`, `status`; `criteria=asc\|desc`              |
| `GET /mercadopago/authorized_payments/:id`  | Cobro recurrente; `payment.status` sale del pago real que lo respalda                                        |

Los `init_point` llevan host `www.mercadopago.com.ar` (el cliente real de la API rechaza otro); el `sandbox_init_point` lleva
`sandbox.mercadopago.com.ar` a proposito: la API no debe usarlo. Los montos de la API de Mercado Pago son decimales en pesos
(`transaction_amount`); los endpoints de control aceptan `amountMinor` (centavos enteros) o `transactionAmount` (decimal).

### Control (solo en el fake): `/__control/mercadopago/*`

Los cuerpos son JSON. `webhook: false` en cualquier cuerpo omite los webhooks de esa llamada. Las respuestas de los
endpoints nuevos llevan `webhooks`: una entrada por cada webhook que el simulador quiso emitir
(`{ type, action, dataId, skipped, delivered, status, error, at }`).

| Metodo y ruta                                    | Cuerpo                                               | Efecto                                                                                                                                                 |
| ------------------------------------------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /preferences/:id/pay`                      | `{ outcome?, method?, amountMinor? }`                | Crea un pago de la preferencia (`chg:`). 409 `preference_expired` si el link venció                                                                    |
| `POST /preapprovals/:id/pay`                     | `{ outcome?, method?, amountMinor? }`                | Cobro recurrente (cobro autorizado + pago). Aprobado autoriza una preaprobacion `pending`                                                              |
| `POST /payments/:id/approve` (o `/accredit`)     | `{ statusDetail? }`                                  | `pending`/`in_process` -> `approved`. Emite `payment.updated`                                                                                          |
| `POST /payments/:id/reject`                      | `{ statusDetail? }`                                  | `pending`/`in_process` -> `rejected`                                                                                                                   |
| `POST /payments/:id/cancel`                      | `{}`                                                 | `pending`/`in_process` -> `cancelled` (el ticket vencio)                                                                                               |
| `POST /payments/:id/refund`                      | `{}`                                                 | `approved` -> `refunded`                                                                                                                               |
| `POST /payments/:id/amount`                      | `{ amountMinor }` o `{ transactionAmount }`          | Cambia el monto del pago SIN webhook (con `webhook: true` emite `payment.updated`)                                                                     |
| `POST /preapprovals/:id/status`                  | `{ status }`                                         | Cambia el estado y emite `subscription_preapproval`                                                                                                    |
| `POST /preapprovals/:id/cancel-by-provider`      | `{}`                                                 | Mercado Pago cancela la preaprobacion                                                                                                                  |
| `POST /preapprovals/:id/reject-installments`     | `{ count? }` (3 por defecto)                         | `count` cobros rechazados y luego la cancelacion (D43.7: 3 cuotas rechazadas)                                                                          |
| `GET /payments`, `/preferences`, `/preapprovals` | query `status`, `externalReference`                  | Lista lo que tiene el simulador (`{ payments: [...] }`...)                                                                                             |
| `GET /settings`, `POST /settings`                | `{ webhooks?: boolean, webhookUrl?: string\|null }`  | `webhooks: false` apaga todos los webhooks (el cron `billing-pending-poll` concilia solo); `webhookUrl` reemplaza la `notification_url` de cada objeto |
| `POST /payments` (primera version)               | `{ preapprovalId, status, amount }`                  | Pago de una preaprobacion con el monto tal cual, sin webhook. Se mantiene por compatibilidad                                                           |
| `POST /webhook`                                  | `{ type, dataId, url?, action?, invalidSignature? }` | Emite un webhook a medida (sin `url` solo devuelve headers y cuerpo firmados)                                                                          |

- `outcome`: `approved` (por defecto), `rejected`, `pending` o `in_process`. `method`: `card` o `ticket`; por defecto `ticket`
  (Rapipago, `payment_type_id: "ticket"`) si el resultado es `pending` y `card` en otro caso.
- Estados: un pago solo sale de `pending`/`in_process` (a `approved`, `rejected` o `cancelled`) y de `approved` a `refunded`;
  cualquier otro cambio es 409 `invalid_transition`.
- El monto que cobra el pago de una preferencia es la suma de sus `items`; `amountMinor` lo reemplaza (para probar que la API
  rechaza montos que no coinciden).

### Webhooks

Cada cambio emite una notificacion firmada con `x-signature` (`ts=<ms>,v1=<HMAC-SHA256>`, clave de prueba
`TEST_KEYS.mercadopagoWebhookSecret`) y `x-request-id`, hacia la `notification_url` del objeto, con `?data.id=<id>&type=<tipo>` en
la query. Tipos: `payment` (`payment.created`/`payment.updated`), `subscription_authorized_payment` y
`subscription_preapproval`. Solo se entrega a hosts permitidos (loopback y servicios del Compose); sin `notification_url`
valida el webhook queda registrado como no entregado. El log de entregas esta en `GET /__inspect/mercadopago` (`webhooks` y
`events`).

### Inspeccion

| Ruta                                             | Devuelve                                                                                                                |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `GET /__inspect/mercadopago`                     | `preferences`, `preapprovals`, `payments`, `authorizedPayments`, `preapprovalUpdates`, `events`, `settings`, `webhooks` |
| `GET /__inspect/mercadopago/preapproval-updates` | Lo recibido por `PUT /preapproval/{id}`: `{ updates: [{ at, preapprovalId, body }] }`; `?preapprovalId=` filtra         |
| `GET /__control/state`                           | Conteos (`mpPreferences`, `mpPreapprovals`, `mpPayments`...)                                                            |

`POST /__control/reset` deja todo como recien arrancado (ids incluidos: `mp_prf_1`, `mp_pre_1`, `mp_pay_1`, `mp_apy_1`).
