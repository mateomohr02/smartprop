# Demo local del modulo de gestion

`pnpm demo:gestion` levanta, en tu PC y con datos ficticios, el modulo de gestion completo (GM1 a GM6): Postgres propio en
Docker, Mailpit, el servidor de fakes, la API, el worker y el panel (`apps/smartprop`), y lo siembra con una inmobiliaria de
ejemplo. Ningun servicio externo real: email (Resend falso, los emails se ven en Mailpit), fotos (Cloudinary falso), Mercado
Pago (no se usa) y el almacen de PDF (un servidor local de documentos, ver abajo). El recorrido guiado esta en
`docs/desarrollo/demo-gestion.md`.

| Comando                    | Que hace                                                                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm demo:gestion`        | Compila lo que falte, levanta todo, siembra y muestra las URLs                                                                                    |
| `pnpm demo:gestion:stop`   | Apaga procesos y contenedores. **Conserva** los datos: volver a correr `pnpm demo:gestion`                                                        |
| `pnpm demo:gestion:reset`  | Borra SOLO esta demo (contenedores, red y volumen del proyecto `smartprop-demo-gestion` y su estado) y la vuelve a levantar; `--no-up` solo borra |
| `pnpm demo:gestion status` | Que esta arriba                                                                                                                                   |
| `pnpm demo:gestion totp`   | Codigo 2FA de 6 digitos del superadmin (cada codigo sirve una vez; si falla, espera 30 s)                                                         |
| `pnpm demo:gestion sheets` | Reescribe `gestion/planillas/planilla-para-subir-en-vivo.csv` con fechas de hoy                                                                   |

Flags de `pnpm demo:gestion`: `--build` fuerza la compilacion; `--no-build` la omite (falla si faltan los builds).

## Que usa y que NO toca

- Compose propio: proyecto `smartprop-demo-gestion` (contenedores `smartprop-demo-gestion-postgres-1`, `-mailpit-1`, `-fakes-1`
  y el volumen `smartprop-demo-gestion_smartprop-pgdata`). No toca el Compose de pruebas, los contenedores de Testcontainers
  ni el runner `smartprop-local-1`; `reset` baja solo ese proyecto.
- Puertos: base `7400` (`DEMO_GESTION_PORT_BASE` para cambiarla). API `7400`, panel `7403`, fakes `7404`, Postgres `7410`,
  Mailpit web `7411` y SMTP `7412`, documentos `7420`. `pnpm demo` usa la base `7100`: pueden correr a la vez.
- Estado y logs en `scripts/demo/.state-gestion/` (ignorado por git). Los PDF de recibos y liquidaciones, en `.state-gestion/docs`.

## Credenciales

Estan en [`credenciales.json`](./credenciales.json): son valores de prueba generados para esta demo, solo valen contra la base
local de la demo y no existen en ningun otro entorno. Tiene los tres usuarios del panel (dueno, admin y vendedor), la contrasena
(la misma para todos), el superadmin y la clave del 2FA.

## Como se carga la informacion

1. **Base** (SQL con el rol de migraciones, como las otras demos): inmobiliaria Los Alamos con plan **Pro** (el primero que
   incluye la funcion `management`), tres usuarios y el superadmin con 2FA.
2. **Planilla** (`src/gestion-data.ts`): se importa por el **modulo de importacion real** (`POST /management/imports`, confirmar,
   y el worker la aplica): 13 personas, 6 inmuebles (uno con copropietarios 60/40 y otro 50/50), 5 contratos (cuatro en ARS y
   uno en USD), dos cuotas adeudadas, saldos de propietarios, tres depositos y cinco cajas con su saldo inicial.
3. **Movimiento** (`src/gestion-seed.ts`), todo por la API con la sesion del dueno y los crons reales del worker
   (`src/gestion-jobs-run.mjs`: las mismas funciones que programa el worker; no hay SQL contra el libro): cuotas del mes emitidas,
   cobros totales y uno parcial con recibo, un gasto pagado y otro pendiente, una liquidacion pagada, una emitida y un borrador,
   indices cargados por el superadmin, ajustes propuestos y alertas.

Las fechas se calculan desde hoy (dia local de Cordoba): la demo es coherente cuando la levantes.

## Documentos (PDF) en la demo

Fuera de produccion, la API y el worker usan un almacen de documentos **falso en memoria**, cada uno el suyo, y sus enlaces
(`https://fake-r2.test/...`) no abren en un navegador. Para la demo, `src/gestion-docs-preload.mjs` (`node --import`) redirige
SOLO esos cuatro metodos del almacen falso a una carpeta compartida (`.state-gestion/docs`) y a un servidor local
(`src/gestion-docs-server.mjs`, puerto `7420`, enlaces firmados que vencen y fuerzan la descarga). El panel exige https, asi que ese servidor usa un certificado autofirmado generado con openssl (el de Git for Windows sirve) en `.state-gestion/tls`: la primera vez hay que aceptar la advertencia del navegador en `https://127.0.0.1:7420/health`. El codigo de `apps/` no se
toca. Los emails de las liquidaciones llegan a Mailpit **sin el PDF adjunto**: el fake de Resend no reenvia adjuntos; el PDF se
baja desde la pantalla de la liquidacion.
