# Mercado Pago: entornos, claves y paso a paso (D43)

Guía para crear los entornos de cobro de SmartProp. La ejecuta **un agente con acceso a las cuentas**, con el humano presente para lo que exige su identidad: inicios de sesión, verificación de la cuenta, aceptación de términos y códigos 2FA.

Reglas para el agente:

- **Los secretos nunca se escriben en el repositorio, en el chat ni en un log.** Se cargan directamente en el gestor de variables de cada plataforma (Railway y Vercel). Si hay que trasladar un valor, se copia del panel de Mercado Pago al de Railway y no se transcribe en ningún otro lado.
- No se crean recursos de producción antes de que el humano apruebe que staging funciona (sección 6).
- Para cada paso, el agente informa qué creó y dónde, con nombres y URLs, nunca con valores secretos.

## 1. Qué entornos hay

| Entorno | Para qué | Mercado Pago | Hay que crearlo |
| --- | --- | --- | --- |
| **Local / demo** | Desarrollo, demo en esta máquina, pruebas unitarias, de integración y E2E | **Simulador** local (`scripts/demo/src/mp-server.ts`), servidor de fakes en E2E. Nada sale a internet | No |
| **Staging (test)** | Probar el cobro real contra el **sandbox** de Mercado Pago, sin cobrar | Credenciales **de prueba** y cuentas de prueba | **Sí** |
| **Producción** | Cobrar de verdad | Credenciales **productivas** | **Sí**, después de aprobar staging |

Por qué staging es obligatorio para probar con Mercado Pago:
- Mercado Pago no acepta `localhost` ni `127.0.0.1` en las URLs de retorno.
- Mercado Pago no puede llamar a un webhook que corre en tu máquina.

## 2. Infraestructura de cada entorno (staging y producción, iguales)

Se crea una vez por entorno, con nombres distintos (`-staging` o sin sufijo). El detalle de cada pieza está en `docs/desarrollo/despliegue.md`.

| Pieza | Dónde | Staging (ejemplo) | Producción (ejemplo) |
| --- | --- | --- | --- |
| Proyecto con Postgres + servicios `web` (2 réplicas en prod, 1 en staging), `worker` y `release` | Railway | `smartprop-staging` | `smartprop` |
| URL pública de la API (HTTPS) | Railway + Cloudflare | `api-staging.smartbusiness.ar` | `api.smartbusiness.ar` |
| `apps/smartprop` (comercial, panel, backoffice) | Vercel, 1 proyecto | `smartprop-app-staging` → `staging.smartbusiness.ar/smartprop` | `smartprop-app` → `smartbusiness.ar/smartprop` |
| Sitio de una inmobiliaria de prueba | Vercel (lo crea `pnpm onboard --real`) | 1 tenant de prueba | Los clientes reales |
| Aplicación de Mercado Pago | Mercado Pago Developers | Una sola aplicación, con credenciales de prueba | La misma aplicación, con credenciales productivas |
| Webhook de Mercado Pago | Mercado Pago > Tus integraciones | URL de staging, en **modo prueba** | URL de producción, en **modo productivo** |

## 3. Claves y variables de Mercado Pago

Van en las variables de entorno de Railway: servicio `web` (API) y servicio `worker`. **Nunca** van en Vercel ni con prefijo `NEXT_PUBLIC_`. SmartProp no toma datos de tarjeta, así que la *Public Key* no se usa.

| Variable | Servicio | Staging (test) | Producción |
| --- | --- | --- | --- |
| `MP_ACCESS_TOKEN` | web y worker | Access Token **de prueba** de la aplicación. Si las suscripciones lo exigen, el de la **cuenta de prueba vendedora** (ver 5.3) | Access Token **productivo** (`APP_USR-…`) |
| `MP_WEBHOOK_SECRET` | web | Clave secreta del webhook en **modo prueba** | Clave secreta del webhook en **modo productivo** (distinta) |
| `MP_WEBHOOK_SECRET_PREVIOUS` | web | Solo durante una rotación | Solo durante una rotación |
| `MP_NOTIFICATION_URL` | web | `https://api-staging.smartbusiness.ar/api/v1/webhooks/mercadopago` | `https://api.smartbusiness.ar/api/v1/webhooks/mercadopago` |
| `BILLING_BACK_URL` | web | `https://staging.smartbusiness.ar/smartprop/panel/billing` | `https://smartbusiness.ar/smartprop/panel/billing` |
| `MP_API_BASE_URL` | — | **No se define** (usa `https://api.mercadopago.com`) | **No se define** |
| `MERCADOPAGO` | — | **No se define** (`fake` está prohibido fuera de local) | **No se define** (la API no arranca con `fake`) |

Además de Mercado Pago, el entorno necesita las demás variables de `infra/railway/env-matrix.json`: base de datos, JWT, cifrado, Resend, Cloudinary, Turnstile, etc. Las arma el mismo agente según `despliegue.md`.

## 4. Datos que no son claves, pero hay que cargar antes de cobrar

- **Precios** (D14, D24.1, D43): para cada plan, el precio de cada período (mensual, trimestral, semestral y anual) y los dos precios de la configuración (lista y «en llamada»), en ARS.
  - En staging alcanza con los valores falsos del seed.
  - En producción los carga el humano. El agente no inventa precios.
- **Términos y condiciones** con las cláusulas de D11, publicados antes de cobrar.

## 5. Paso a paso para el agente

### 5.1 Cuenta y aplicación de Mercado Pago (una vez)

1. El humano inicia sesión en https://www.mercadopago.com.ar/developers con la cuenta de Mercado Pago **del negocio** (Smart Business). Es la cuenta que cobra, y debe estar verificada.
2. En **Tus integraciones**, crear una aplicación:
   - Nombre: `SmartProp`.
   - Solución: pagos online.
   - Productos: **Checkout Pro** y **Suscripciones**.
   - Sin plataforma de e-commerce.
3. Anotar solo el **número de aplicación**. Las credenciales se leen en el panel de la aplicación cuando se necesitan.

### 5.2 Staging: infraestructura

4. Crear el proyecto de Railway `smartprop-staging` con Postgres y los servicios `web`, `worker` y `release`, según `despliegue.md` sección 1. Correr el bootstrap de roles desde una máquina de confianza.
5. Publicar la API en `https://api-staging.smartbusiness.ar` (DNS en Cloudflare, proxy activo). Verificar `GET /api/v1/health` = 200.
6. Crear el proyecto de Vercel de `apps/smartprop` para staging, protegido (Vercel Authentication o contraseña), con `NEXT_PUBLIC_API_URL` y `NEXT_PUBLIC_APP_URL` de staging. Verificar que el login cargue.

### 5.3 Staging: Mercado Pago de prueba

7. En la aplicación, ir a **Cuentas de prueba** y crear dos, de Argentina:
   - una **vendedora** (`Vendedor SmartProp`);
   - una **compradora** (`Comprador SmartProp`), con saldo ficticio para pagar con dinero en cuenta.

   El humano guarda los usuarios y contraseñas de esas cuentas en su gestor de contraseñas, no en el repo.
8. **Credenciales:**
   - Tomar el **Access Token de prueba** de la aplicación (Credenciales > de prueba) y cargarlo como `MP_ACCESS_TOKEN` en `web` y `worker` de staging.
   - **Si al probar una suscripción** Mercado Pago responde que el pagador y el cobrador deben ser usuarios de prueba, cambiar ese valor por el Access Token de la **cuenta de prueba vendedora**. Para obtenerlo: iniciar sesión con ella en Mercado Pago Developers, crear la misma aplicación y copiar sus credenciales.
   - Dejar registrado cuál de las dos variantes funcionó.
9. **Webhook en modo prueba:**
   - En Tus integraciones > la aplicación > **Webhooks** > Configurar notificaciones > **Modo prueba**:
     - URL: `MP_NOTIFICATION_URL` de staging.
     - Eventos: **Pagos**, **Planes y suscripciones** (`subscription_preapproval`, `subscription_authorized_payment`).
   - Guardar.
   - Copiar la **clave secreta** que se genera y cargarla como `MP_WEBHOOK_SECRET` en `web` de staging.
10. Cargar `MP_NOTIFICATION_URL` y `BILLING_BACK_URL` de staging. Redesplegar `web` y `worker`. La API **no arranca** si falta una variable obligatoria: el log dice cuál, sin mostrar valores.
11. Usar **Simular notificación** del panel de Webhooks:
    - La API debe responder **200** sin aplicar nada: la firma es válida, pero el pago simulado no existe al consultarlo.
    - Una respuesta **401** indica que el secreto cargado no es el del modo prueba.
    - Una respuesta **503** indica que la API no llega a Mercado Pago o que el token es inválido.
    - Reportar el resultado.

### 5.4 Staging: prueba de punta a punta (la hace el humano con el agente)

12. Dar de alta una inmobiliaria de prueba desde el backoffice de staging y correr `pnpm onboard <slug> --real` (solo vista previa).
13. **Configuración:**
    1. Desde el backoffice, generar el **link de configuración** (precio de lista).
    2. Abrirlo en una ventana privada, iniciar sesión con la **cuenta compradora** y pagar con una tarjeta de prueba, con el nombre de titular `APRO`.
    3. Verificar que en el panel la configuración figure **pagada**.
14. **Pago demorado:**
    1. Generar otro link en una inmobiliaria nueva y pagarlo con **Rapipago/Pago Fácil** o con titular `CONT`.
    2. Verificar que figure «en acreditación».
    3. Con `CONT` el sandbox puede no aprobarlo nunca: verificar que al vencer el link pase a **vencido**.
15. **Suscripción:**
    1. Con la configuración pagada, contratar el plan mensual desde el panel e ir al checkout de Mercado Pago.
    2. Autorizar con la cuenta compradora.
    3. El primer cobro puede tardar hasta **1 hora** (documentado por Mercado Pago). Verificar que la suscripción quede **activa**.
16. **Rechazo:** con titular `OTHE`, verificar que el pago se registra **sin cambiar estados** (D24/SEC-03).
17. **Upgrade prorrateado:**
    1. Pasar de Base a Premium.
    2. Pagar el link de prorrateo.
    3. Verificar las features nuevas y que en Mercado Pago la suscripción tenga el **monto nuevo**.
18. **Downgrade o cambio de período:** verificar que queda **programado** para el fin del período.
19. Revisar los logs de staging: ningún token, email, monto ni id de pago en los logs (D24).
20. Si algo de las formas de la API de Mercado Pago no coincide con el código, el agente **no lo corrige en producción**: lo reporta para que se arregle en el repo y se repita staging.

### 5.5 Producción (solo con la aprobación del humano)

21. Repetir los pasos 4 a 6 con los nombres de producción (2 réplicas de `web`).
22. En la aplicación de Mercado Pago, ir a **Credenciales > Productivas > Activar credenciales**:
    - industria y sitio web `https://smartbusiness.ar/smartprop`;
    - aceptar términos (lo hace **el humano**).
23. Cargar en Railway de producción:
    - `MP_ACCESS_TOKEN`: el Access Token **productivo**;
    - `MP_NOTIFICATION_URL` y `BILLING_BACK_URL` de producción.
24. **Webhooks > Modo productivo:**
    - URL de producción y los mismos eventos.
    - Copiar la clave secreta **productiva** como `MP_WEBHOOK_SECRET`. Debe ser distinta de la de prueba.
25. El humano carga los **precios reales** (sección 4) y verifica los TyC.
26. **Prueba en vivo de bajo monto:** una configuración con precio real a una inmobiliaria propia, pagada con una tarjeta real del humano, y después **reembolsarla** desde Mercado Pago. Verificar:
    - que se registra el reembolso;
    - que **no** cambia estados (D24.5).
27. Confirmar que la conciliación diaria y el cron de pendientes corren en el `worker` (logs sin datos personales).

## 5.6 Lo aprendido en la primera configuración (2026-11-24)

- La aplicación «smartprop» de Mercado Pago tiene solo el producto Suscripciones; las preferencias de Checkout Pro funcionan igual con el token de la cuenta vendedora de prueba (`APP_USR-`).
- `mp:sandbox-check`: preferencia, búsqueda por `chg:` y vencimiento ✅. La preaprobación responde `400 User bad request` con el email armado desde el usuario de prueba; hace falta `MP_TEST_BUYER_EMAIL` con el email exacto de la cuenta compradora (Mercado Pago Developers → Cuentas de prueba). El script imprime el `message`/`cause` de Mercado Pago enmascarados.
- El DNS de `smartbusiness.ar` está en Vercel (no en Cloudflare): los registros de staging se crearon en Vercel DNS y no hay proxy de Cloudflare delante de la API (`TRUST_PROXY_HOPS=1`, medido).
- `MP_COLLECTOR_ID` (opcional): con él la API exige que el pago sea de la cuenta propia; confirmar en el sandbox los `operation_type` reales.

## 6. Criterio para dar staging por bueno

- Pasos 13 a 19 en verde, con evidencia: capturas del panel y del backoffice, y estados en la base consultados con el rol de solo lectura.
- La suite de aislamiento y los E2E en verde en el commit desplegado.
- Aprobación explícita del humano antes de la sección 5.5.

## 7. Rotación del secreto del webhook

1. Copiar el valor actual a `MP_WEBHOOK_SECRET_PREVIOUS`.
2. En Mercado Pago, **Restablecer** la clave y cargar la nueva en `MP_WEBHOOK_SECRET`.
3. Redesplegar `web`.
4. Pasadas 24 h sin notificaciones firmadas con la anterior, borrar `MP_WEBHOOK_SECRET_PREVIOUS`.
