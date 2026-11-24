# Demo final: guion de ~20 minutos y entorno local

Todo corre en tu máquina, **sin servicios reales** por defecto (sin Mercado Pago, Cloudinary, Resend, Vercel ni Cloudflare de verdad). Los datos y las cuentas son ficticios. Opcionalmente, Google (D28), Resend y Cloudinary (D30) pueden ser **reales** con tus credenciales (sección "Cuentas reales (D30)"). Cada paso del guion lleva una marca de qué se **verificó** al preparar la demo (ver sección 4) y cómo. Los pasos nuevos de D28 a D37 llevan `[pruebas]`: están cubiertos por pruebas automáticas (matriz de trazabilidad §5.9 y §5.10) pero **no se recorrieron con clics en esta pasada**.

## 1. Preparación (antes de la demo, 5 minutos)

Requisitos: Docker Desktop corriendo, `pnpm install` hecho.

```
pnpm demo            # levanta todo y muestra URLs y credenciales
pnpm demo status     # qué corre y qué pantallas responden
pnpm demo totp       # código 2FA vigente del superadmin (cambia cada 30 s)
pnpm demo pay sur    # simula el pago aprobado del checkout pendiente de Costa Sur (--rejected: rechazado)
pnpm demo:stop       # detiene procesos y contenedores (conserva los datos)
pnpm demo:reset      # borra TODO y vuelve a levantar desde cero (--no-up: solo borra)
```

- Compila con `turbo run build --force` (sin caché: una vez la caché de Turbo sirvió un `dist` viejo de la API y los sitios dieron 500) y construye la imagen de los fakes: varios minutos. Después arranca en ~1 minuto. **Recompila solo si faltan los builds, si cambió la huella del código (commit + diff + archivos nuevos, guardada en `scripts/demo/.build-stamp`) o con `pnpm demo --build`**; `demo:reset` recompila siempre que cambió algo. Con `--no-build` avisa si el build está viejo. Al final, si alguna pantalla da 5xx o no responde, lo marca como `ERROR` con un bloque `!!!` y termina con código 1.
- **Puertos:** base `DEMO_PORT_BASE` (por defecto **7100**): API +0, sitio Del Norte +1, sitio Costa Sur +2, smartprop +3, fakes +4, Mercado Pago de la demo +5, sitio de la inmobiliaria real de prueba +6 (solo si se crea, D30), sitio de SmartProp +7 (D37), sitio de Costa Norte Propiedades +8 y de Altos del Valle +9 (D44), Postgres +10, Mailpit web +11 y SMTP +12. Si un puerto está ocupado el script lo dice (puerto y variable) antes de tocar nada: `DEMO_PORT_BASE=8350 pnpm demo`. La base queda fijada en el estado; para cambiarla, `pnpm demo:reset`. Para una segunda demo en paralelo (otra copia del repo), además de `DEMO_PORT_BASE` usá `DEMO_COMPOSE_PROJECT=<otro nombre>`: sin eso comparte los contenedores y el volumen de la primera.
- **Estado local:** `scripts/demo/.state/` (ignorado por git): secretos y contraseña **aleatorios por instalación**, pids y logs (`.state/logs/*.log`).
- **Contenedores:** proyecto de Compose `smartprop-demo` con su propio volumen; no toca tu entorno de desarrollo.
- Al final imprime una tabla de pantallas (200 = pública; 307 = existe y pide sesión; 404 = no integrada en esta rama). **No falla** si faltan.

### Qué hay sembrado

| Qué | Detalle |
| --- | --- |
| **Inmobiliaria Del Norte** (`demo-norte`) | Al día, plan **Premium**. Sitio azul `http://norte.localhost:<base+1>`. 4 publicaciones (Crespo y Paraná), 6 consultas (2 contactadas, 1 perdida por precio), 1 nota de blog publicada, 14 días de métricas. Historial del sitio con la versión 1. |
| **Costa Sur Propiedades** (`demo-sur`) | **En mora** (`past_due`, período vencido hace 5 días), plan **Base**. Sitio bordó `http://sur.localhost:<base+2>`. 2 publicaciones (Rosario), 2 consultas. |
| **Inmobiliaria Prueba Real** (`demo-real`, D30) | **Solo si** `apps/api/.env.local` trae `DEMO_REAL_ADMIN_EMAIL` y `DEMO_REAL_AGENT_EMAIL`. Plan Premium, sitio verde `http://real.localhost:<base+6>`, 2 publicaciones con foto. Owner de ejemplo `dueno@demo-real.example.com` (contraseña de la demo) y **dos invitaciones pendientes** (admin y agente) a esas direcciones. |
| **SmartProp** (`demo-smartprop`, D37) | Plan Premium, **siempre** se crea. Sitio azul de la marca (`#0046CE`, ámbar de acento, isotipo real de SmartProp (PNG, D38) subido a `smartprop/<id>/brand/`) en `http://smartprop.localhost:<base+7>` (**7107**). Dueño y agente (`dueno@` y `agente@demo-smartprop.example.com`, contraseña de la demo). **10 publicaciones** con todos los datos (departamentos, casas, PH, dúplex, local, oficina, lote y quinta en Córdoba, Santa Fe y Entre Ríos; venta y alquiler; 3 destacadas; expensas, ambientes, baños, cocheras, antigüedad, estado, amenities, coordenadas) y **52 fotos reales de Unsplash** (4 a 6 por propiedad). Orientación: el modelo no tiene el campo; cuando importa va en la descripción. |
| **Costa Norte Propiedades** (`costa-norte`, D44) | **Demo pública** con plantilla **`editorial`** (tipo revista; `TenantSite.template`). Plan Premium, suscripción activa y configuración `waived` (D43); siempre se crea. Sitio en `http://costa-norte.localhost:<base+8>` (**7108**), tema cálido (terracota `#7B2D12`, dorado arena, fondo crema, titulares en serif) y logo SVG propio subido a `smartprop/<id>/brand/logo`. Dueño y agente (`dueno@` y `agente@costa-norte.example.com`, contraseña de la demo). **10 publicaciones** completas sobre la costa del Paraná y del Uruguay (Gualeguaychú, Victoria, Concepción del Uruguay, Colón, Rosario, San José del Rincón, Santo Tomé, Roldán y Paraná; venta y alquiler, ARS y USD, 3 destacadas), **3 notas de blog** publicadas y 14 días de métricas. |
| **Altos del Valle** (`altos-del-valle`, D44) | **Demo pública** con plantilla **`essential`** (minimalista, alto contraste). Igual que la anterior: Premium, suscripción activa, configuración `waived`. Sitio en `http://altos-del-valle.localhost:<base+9>` (**7109**), tema en blanco y negro con naranja de acento (negro `#111111`, 18:1) y logo SVG propio. Dueño y agente (`@altos-del-valle.example.com`). **10 publicaciones** completas en las sierras de Córdoba (Mendiolaza, Villa General Belgrano, Cosquín, La Falda, Mina Clavero, Alta Gracia, Villa Carlos Paz, Villa Allende, Río Ceballos y Tanti), **3 notas de blog** y 14 días de métricas. |
| Demos públicas vs. de prueba (D44) | Las **tres demos públicas** (las que muestra la landing) son SmartProp (`classic`), Costa Norte (`editorial`) y Altos del Valle (`essential`); `pnpm demo` las lista aparte, con la URL de su sitio, y exporta esas URLs a `apps/smartprop` (`NEXT_PUBLIC_DEMO_SITE_URL_CLASSIC`, `_EDITORIAL` y `_ESSENTIAL`). Del Norte, Costa Sur, el piloto y Prueba Real **siguen existiendo** para mostrar aislamiento y pagos, pero no son demos públicas. |
| Usuarios | `dueno@`, `admin@`, `agente@` + `demo-norte.example.com` / `demo-sur.example.com`. |
| Superadmin | `superadmin@demo.example.com` con **2FA**: el secreto se imprime al levantar (para una app de autenticación) y `pnpm demo totp` da el código. |
| Contraseña | Una sola, **ficticia**, generada en cada instalación (`Demo-xxxxxxxx-NN`); se imprime al levantar. |
| Planes | Los 4 de D5. **Base** (ARS 1.111,00) y **Premium** (ARS 2.222,00) **a la venta**, con precios de **PRUEBA** claramente falsos (`scripts/demo/src/seed-db.ts`, `DEMO_PLAN_PRICES`). Pro y Full "Próximamente". El seed real (`db:seed:plans`) no se toca: ahí los planes nacen no vendibles (D24) y el humano carga los precios reales. |
| Errores (B3) | 3 errores de ejemplo (sin datos personales): un timeout del sitio, un límite de formulario y un error de módulo ya resuelto. |
| Emails | El worker "envía" por el fake de Resend, que reenvía a **Mailpit** (`http://127.0.0.1:<base+11>`). Con Resend real (D30), solo las direcciones de `EMAIL_ALLOWED_RECIPIENTS` salen por Resend; el resto sigue yendo a Mailpit. |

## 1.1 Cuentas reales (D30)

Por defecto la demo no usa servicios reales. Si querés probar los emails y las fotos de verdad, ponés tus credenciales en **`apps/api/.env.local`** (ignorado por git; el mismo archivo de Google, D28). `pnpm demo` las lee **en memoria**, las pasa solo a los procesos de la demo y **nunca las imprime**: al levantar dice únicamente `REAL` o `FALSO` y, si falta alguna, **el nombre** de la variable que falta. Ningún agente crea recursos en tus cuentas ni lee ese archivo.

### Variables (nombres exactos)

| Variable | Para qué | Obligatoria para el modo real |
| --- | --- | --- |
| `RESEND_API_KEY` | API key de Resend | Resend real: **las tres** |
| `EMAIL_FALLBACK_FROM_ADDRESS` | Remitente de SmartProp (D17), en un dominio verificado | Resend real: **las tres** |
| `EMAIL_ALLOWED_RECIPIENTS` | Direcciones (separadas por coma) que SÍ reciben emails reales | Resend real: **las tres** |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Cuenta de Cloudinary | Cloudinary real: **las tres** |
| `CLOUDINARY_UPLOAD_PRESET` | Preset firmado de la cuenta | Solo si tu cuenta lo exige |
| `DEMO_REAL_ADMIN_EMAIL`, `DEMO_REAL_AGENT_EMAIL` | Direcciones del admin y del agente de la inmobiliaria real | Para crearla: **las dos** (distintas) |
| `DEMO_SUPERADMIN_EMAIL` (D44.4) | Dirección real del superadmin de la demo | Opcional, independiente |
| `DEMO_SMARTPROP_OWNER_EMAIL` (D44.4) | Dirección real del dueño de la inmobiliaria SmartProp de demo | Opcional, independiente |

`EMAIL_ALLOWED_RECIPIENTS` es **independiente** de `DEMO_REAL_*`: cargá en la lista las mismas direcciones que pusiste ahí, si querés que sus emails salgan de verdad.

### Qué crear en cada cuenta (lo hacés vos)

- **Resend:** una API key con permiso de **envío** (*Sending access*) y un **dominio verificado** (registros DKIM y SPF publicados en tu DNS) desde el que sale `EMAIL_FALLBACK_FROM_ADDRESS`. Mientras una inmobiliaria no tenga su dominio verificado, sus emails salen de ese remitente de respaldo (D17).
- **Cloudinary:** *cloud name*, *API key* y *API secret* de tu cuenta (Settings > API Keys). Si tu cuenta exige un `upload_preset` firmado, crealo (modo *signed*, formatos `jpg,png,webp,mp4`) y poné su nombre en `CLOUDINARY_UPLOAD_PRESET`. Requisitos de la cuenta: `apps/api/src/modules/media/README.md`.

### Cómo se comporta

- **Resend real** (las tres variables): el worker envía por Resend **solo** a las direcciones de `EMAIL_ALLOWED_RECIPIENTS` (sin distinguir mayúsculas). Cualquier otro destinatario (`*.example.com` de las inmobiliarias de ejemplo, alertas del equipo) va al fake local y se ve en **Mailpit**: no sale a internet ni rebota contra direcciones inventadas. Un email desviado queda en el log del worker solo como contador (`[desviado]`), sin la dirección. Esta lista **solo existe fuera de producción**: en producción `EMAIL_ALLOWED_RECIPIENTS` y `EMAIL_LOCAL_BASE_URL` se rechazan al arrancar.
- **Sin ellas** (o si falta alguna): todo va a Mailpit y la consola lista **por nombre** las que faltan.
- **Cloudinary real** (las tres): la API firma las subidas con tu cuenta y las fotos del seed (propiedades y portada del blog) se suben a **`smartprop/<id de la inmobiliaria>/...`**, como en producción. Las entrega `res.cloudinary.com` y la subida del panel va a `api.cloudinary.com`: ambos orígenes ya están permitidos en la CSP del sitio y del panel (el nombre de la nube va en la ruta, se lee en runtime y no está en el repo). **`pnpm demo:reset` borra los archivos de esas carpetas (una por inmobiliaria de ESTA instalación) y nada más; solo imágenes (no `raw` ni `video`, que la demo no sube)**: nada de lo demás de tu cuenta se lista ni se toca. Si no se pudo limpiar alguna carpeta, lo dice y la revisás a mano.
- **Sin ellas:** el Cloudinary falso del servidor de fakes, como antes.
- **Inmobiliaria Prueba Real:** se crea solo con las dos direcciones `DEMO_REAL_*`. Sus dos usuarios son **invitaciones pendientes** (no hay contraseña precargada): llega el email con el enlace y vos elegís tu contraseña. Si la dirección no está en `EMAIL_ALLOWED_RECIPIENTS` (o Resend es falso), la invitación llega a Mailpit. Las direcciones **nunca** van al repositorio, a los logs, a `state.json` ni a la consola.
- **Fotos de SmartProp (D37):** son de Unsplash (Unsplash License, uso libre). Fuentes, autores y enlaces: `scripts/demo/src/smartprop-photos.ts`; los datos de las publicaciones: `scripts/demo/src/smartprop-data.ts`. La primera vez la demo las descarga a `scripts/demo/.state/photos/` (1600 px, calidad 80, menos de 600 KB cada una; ~17 MB en total, necesita internet) y las sube por la firma de la API al Cloudinary de la demo (real o falso). Si una URL dejara de responder, la demo lo dice con el id y el enlace de la foto y hay que reemplazarla en ese archivo. El logo (`apps/smartprop/public/brand/smartprop-isotipo.png`, PNG, D38; un solo logo, sin versión oscura) se sube directo a Cloudinary firmado con la misma cuenta de la demo. Cinco publicaciones llevan financiación (D32: `financingAvailable` y `financingDetail`).
- **Cuentas reales del superadmin y del dueño de SmartProp (D44.4):** con `DEMO_SUPERADMIN_EMAIL` y/o `DEMO_SMARTPROP_OWNER_EMAIL`, el superadmin y el dueño de SmartProp usan esas direcciones en lugar de las `@example.com`. Se validan (email, minúsculas, distintas entre sí) y **nunca** van a `state.json`, a la consola ni a los logs: la consola dice solo `configurada` o `no configurada`, y el otpauth del 2FA sale con el nombre genérico `superadmin`. **No tienen contraseña conocida**: la definís con «recuperar contraseña» (el email llega por Resend si la dirección está en la lista permitida, y la demo suma ahí estas dos automáticamente cuando Resend es real; si no, a Mailpit). El superadmin mantiene el **2FA obligatorio** (D21): el secreto TOTP sigue en `state.json` y `pnpm demo totp` da el código. En una demo ya instalada, `pnpm demo` pasa esas cuentas a la dirección real una sola vez (sin pisar la contraseña que después elijas); para volver a las de ejemplo, `pnpm demo:reset`. **Google:** en el modo falso, el «elegir cuenta» ofrece la dirección real del dueño de SmartProp y «Ingresar con Google» funciona; la del superadmin también aparece, pero **la API rechaza el inicio con Google del superadmin** (solo contraseña y 2FA), como hasta ahora (ver Limitaciones).
- Si ya tenías la demo corriendo, `pnpm demo:stop` y `pnpm demo` para que la API y el worker tomen las variables nuevas (los datos se conservan; la tercera y la cuarta inmobiliaria (SmartProp) se agregan solas).

## 2. Guion (≈ 20 min)

Convenciones: **Abrir** = pantalla; **Ver** = qué señalar; **Decir** = la idea. Entre corchetes, qué se verificó: `[API]` = probado contra la API real; `[HTML]` = la página servida con sesión real contiene lo esperado; `[sin verificar]`.

### Bloque 1 · Qué es SmartProp (2 min) · M10

1. **Abrir** `http://127.0.0.1:<base+3>/smartprop`, luego **Planes** y **Cómo funciona**. `[HTML]`
2. **Ver:** Base y Premium se ofrecen; Pro y Full "Próximamente" (D5). Es la parte pública e indexable de `apps/smartprop`.
3. **Contacto → "Pedí una demo":** enviar el formulario. La API recibe la consulta (201), la guarda en la bandeja del backoffice y manda el aviso `[SmartProp] Nueva consulta comercial` a `alertas@smartprop.demo.example.com` (se ve en Mailpit). `[API]` — probado con una consulta firmada igual que la manda el servidor de smartprop. **El envío desde el navegador no se verificó** (el widget de Turnstile carga un script de Cloudflare: necesita Internet).
4. **Decir:** un producto, una plantilla de sitio por inmobiliaria, un panel y un backoffice; sin cookies de analítica.

### Bloque 2 · El sitio de una inmobiliaria (3 min) · M4 + M5

1. **Abrir** Del Norte (`norte.localhost:<base+1>`) y Costa Sur (`sur.localhost:<base+2>`) en dos pestañas. `[HTML]`
2. **Ver:** misma plantilla, distinto dato: tema, titular, secciones, contacto y legales (`TenantSite`). Sin forks por cliente.
3. **Propiedades** (filtros en la URL), un detalle, y enviar el **formulario de consulta**. `[API]` — probado: el lead se crea y llegan **3 emails** a Mailpit (confirmación al visitante, aviso al dueño y al admin).
4. **Decir:** ISR bajo demanda con tags `tenant:<id>:*`; builds independientes de los datos.
5. **El sitio de SmartProp (D37)** (`smartprop.localhost:<base+7>`, **7107**): es la vitrina de la plantilla, con 10 publicaciones completas y fotos reales. `[pruebas]`
   - **Filtros nuevos (D32)** en `/propiedades`: comodidades (se exigen **todas**), baños y superficie mínimos, expensas máximas y «con financiación». Todos quedan en la URL (`comodidades=`, `banos=`, `sup=`, `expensas=`, `financiacion=si`); probá copiar la URL y abrirla en otra pestaña. No hay filtro de cocheras: es una comodidad más.
   - **Tarjetas** con expensas (aunque el precio esté oculto) y marca de financiación; **detalle** con el texto de la financiación (cinco publicaciones la tienen).
   - **Mapa:** en el celular (o con el emulador de dispositivo) un solo toque en «Mapa» cambia de vista.
   - **Diseño (D36):** hero con búsqueda rápida y tema de once colores (primario, secundario, terciario y contraste con su texto). Comparalo con Costa Sur (bordó) y con la inmobiliaria real de prueba (verde, si la creaste): misma plantilla, distinto dato.

### Bloque 3 · Login, roles y aislamiento (3 min) · M1 + M2

1. **Abrir** `/smartprop/ingresar`; entrar como **dueño de Del Norte**. `[API]`
2. **Ver:** sesión en cookies `httpOnly` (DevTools → Application), nunca en `localStorage`.
3. **Recuperar contraseña e invitar usuarios (D29):** el worker genera el token al enviar y manda el email a **Mailpit** (`http://127.0.0.1:<base+11>`): enlace de **30 minutos y un solo uso**; reenviar invalida el anterior. Panel → **Usuarios** → invitar o **Reenviar invitación**, y abrir el enlace desde el email. Los emails llevan los colores de la inmobiliaria (D31) y su versión en texto. `[pruebas]` (E2E-04 `recovery-invitation` y `usuarios`; E2E-01 `emails-mailpit`).
4. **Google (D28):** en `/smartprop/ingresar`, «Continuar con Google». Sin credenciales reales (ver 1.1) la demo usa el **proveedor OIDC falso** con una pantalla de «elegir cuenta»: elegí al dueño o al agente de una inmobiliaria. Solo entra a una cuenta que **ya existe**; el superadmin no puede entrar por esta vía. `[pruebas]` (E2E-04 `google`).
5. **Aislamiento:** entrar como dueño de **Costa Sur** y pedir una publicación de Del Norte → **404, no 403**. `[API]`
6. **Roles:** entrar como **agente**: intentar cerrar una publicación → **403**. `[API]`
7. **Decir:** RLS con `FORCE`, `tenantId` solo desde la sesión, suite de aislamiento bloqueante.

### Bloque 4 · Inventario y publicación (3 min) · M2 + M3

1. **Panel → Propiedades** (Del Norte): lista con estados; **Nueva propiedad** (wizard: tipo, ubicación del catálogo, fotos). `[HTML]` la lista; el wizard no se recorrió por navegador.
2. **Fotos:** la subida se firma con la API y va al Cloudinary falso (así se sembraron las 4 propiedades). **Las miniaturas no se ven** (ver sección 3).
3. **Publicar** → recargar el sitio: la publicación aparece (outbox → revalidación, L08). `[API]` — la revalidación del sitio se procesa en el worker.
4. **Financiación (D32):** en el paso de la publicación, marcar «Acepta financiación» y escribir el «Detalle de la financiación» (hasta 500 caracteres, texto plano). Se ve en el detalle del sitio y filtra con `financiacion=si`. `[pruebas]`
5. **Ficha de la propiedad (D34):** en la lista de propiedades de **SmartProp** (dueño `dueno@demo-smartprop.example.com`) abrir una fila: la **ficha** (`/smartprop/panel/propiedades/<id>`) muestra los datos completos, las fotos, la publicación y el estado, y el botón **Editar** que lleva al editor. `[pruebas]`

### Bloque 5 · CRM de consultas y atribución (3 min) · M5 + M6

1. **Panel → Consultas** (Del Norte): 6 consultas; abrir una: actividades, cambio de estado, motivo de pérdida, primera respuesta. `[HTML]` la lista con los nombres sembrados.
2. **Carga manual** de una consulta de WhatsApp. `[API]` (así se sembraron).
3. **Panel → Links:** armar un link con UTM (Instagram, campaña `demo-noviembre`). `[API]` — devuelve `https://<dominio del tenant>/?utm_source=instagram&utm_medium=social&utm_campaign=demo-noviembre&utm_content=bio`; el dominio es el **ficticio** del tenant, no el sitio local.
4. **Origen por campaña con un link UTM (D34):** con el link armado en el paso anterior (o a mano) abrí el sitio de SmartProp **en local** con los mismos parámetros: `http://smartprop.localhost:<base+7>/?utm_source=instagram&utm_medium=social&utm_campaign=demo-noviembre&utm_content=bio`. Navegá a `/propiedades`, abrí un detalle y volvé. En el panel de SmartProp (Métricas, y la ficha de esa propiedad) la visita aparece como **Instagram / `demo-noviembre`**, y las vistas del detalle de esa misma carga se atribuyen a la misma campaña; una **recarga** o una pestaña nueva no hereda el origen. `[pruebas]` (`e2e-07-completo` y `e2e-07-sitio-beacon`). Una sola persona con un solo navegador cuenta como un visitante único (ver sección 3).
5. **Decir:** la atribución de un lead sale de la **página de entrada** y del hash diario del visitante, sin cookies. Los sitios de la demo registran las visitas (ver sección 3), así que se puede mostrar en vivo. `[API]` el beacon llega a la API; la atribución completa en pantalla `[sin verificar]`

### Bloque 6 · Métricas (2 min) · M6

1. **Panel → Métricas** (Del Norte): 14 días de visitas, canales, WhatsApp/teléfono/contacto, búsquedas sin resultado. `[HTML]`
2. **Gating por plan:** Costa Sur (Base) no tiene las vistas segmentadas: `GET /metrics/traffic` responde **403 `FEATURE_NOT_AVAILABLE`**, mientras que Del Norte (Premium) sí las ve. `[API]` Si en el bloque 8 regularizás Costa Sur con **Premium**, pasa a verlas; con **Base** sigue sin ellas.
3. **Visitas vs páginas vistas (D33):** en Métricas aparecen **Visitas** (entradas al sitio), **Páginas vistas** (todas, con el desglose por tipo de página) y **Visitantes únicos**. Mostralo en vivo: entrá a SmartProp, andá de la home a `/propiedades` y a un detalle y volvé: suma **1 visita** y varias páginas vistas, no 3 visitas. Recargar o volver atrás no suma visitas. `[pruebas]` (`metrics-d33-d34.int`).
4. **Tiempo real:** el panel suma lo que pasa **sin esperar al cron** (al volver el foco a la pestaña del panel, o al actualizar). `[pruebas]` (E2E-07 `completo`, MET-06).
5. **Apariciones (D34):** cada página de resultados cuenta una **aparición** por publicación mostrada. En la ficha de una propiedad se ven apariciones, vistas del detalle, visitantes únicos, consultas y el desglose por canal y campaña: sirve para saber si una propiedad no se consulta porque no aparece o porque aparece y no interesa. `[pruebas]`
6. **Inicio (D35):** el bloque «Últimas consultas» (las 5 más recientes que tu rol puede ver, con su antigüedad y un enlace a Consultas) reemplazó a «Lo que buscan y no tenés»; la demanda insatisfecha sigue en Métricas («Búsquedas sin resultados»). `[HTML]` en E2E-07 (P1).
7. **Decir:** sin cookies ni IPs guardadas; regla de mínimo de 3 visitantes (RT-12). Los 14 días anteriores están **sembrados**; las visitas nuevas de los sitios de la demo se suman en el momento (sección 3).

### Bloque 7 · Blog (2 min) · M7

1. **Panel → Blog** (Del Norte): la nota publicada; abrir el **editor Tiptap** (lista blanca de nodos, idioma, SEO, publicaciones mencionadas). `[HTML]` la lista.
2. **Abrir la nota en el sitio de Del Norte.** `[API]` la nota está publicada.
3. **Ver** que el plan **Base también incluye el blog** (`GET /posts` responde 200 en Costa Sur): lo que Premium agrega es segmentación y embudo de métricas, búsquedas sin resultado completas e idiomas. `[API]`

### Bloque 8 · Suscripción, mora y regularización (3 min) · M8

1. **Panel → Suscripción** de **Del Norte**: plan Premium, estado al día. `[HTML]`
2. **Panel → Suscripción** de **Costa Sur** (entrar como su dueño): **en mora**, plan Base, período vencido el 10/11. `[API]` (P8: `GET /billing/subscription` → `past_due`).
3. **Regularizar (D24.6, con CUALQUIER plan):** elegir **Contratar** en un plan (Premium o el actual). `[API]` → devuelve el enlace de pago de Mercado Pago (la página de pago **no existe**: es el fake).
4. En la terminal: `pnpm demo pay sur --rejected` → el pago **rechazado solo se registra**: la inmobiliaria sigue `past_due` (SEC-03). Mailpit: *"No pudimos cobrar tu suscripción"*. `[API]`
5. `pnpm demo pay sur` → **pago aprobado**: la API recibe el webhook **firmado**, **consulta el pago** al Mercado Pago de la demo y recién ahí cambia el estado: vuelve a **activo**, con el plan elegido y período cubierto hasta el mes siguiente. Mailpit: *"Tu suscripción de SmartProp está al día"*. Recargar P8. `[API]` — probado de punta a punta **dos veces**, con **Premium** (plan superior: queda activa en Premium) y con **Base** (el plan actual: queda activa en Base), ambas con período cubierto hasta el mes siguiente.
6. **Decir:** montos en enteros, solo ARS; precio siempre del servidor; idempotencia; conciliación diaria.

### Bloque 9 · Backoffice (superadmin) (4 min) · M9

Entrar en `/smartprop/ingresar` como **superadmin**: contraseña y, en el segundo paso, el código de `pnpm demo totp` (cada código sirve **una vez**; si falla, esperá la ventana siguiente de 30 s).

1. **B1 · Inmobiliarias** (`/smartprop/admin`): lista (Del Norte activa, Costa Sur en mora), detalle, salud, **checklist guiada** de DNS/email/Search Console (14 ítems) y **onboarding** (`/inmobiliarias/<id>/onboarding`). `[API]` + `[HTML]`
2. **B2 · Editor de `TenantSite`** (`/inmobiliarias/<id>/sitio`): editar el titular en el **borrador** → **Vista previa** → **Publicar** (versión 2) → **Versiones** → **Rollback** a la 1 (queda como versión 3 `rolled_back`). `[API]` completo; `[HTML]` la pantalla (botones Publicar y Vista previa).
3. **Vista previa protegida:** el botón devuelve una dirección con un token de **300 s y un solo uso**. Verificado: al canjearla en el sitio se activa el *draft mode*, la home muestra el borrador (no el publicado), hay botón **Salir** y `Salir` apaga la vista previa. **Detalle de la demo:** la dirección viene con `https://` (la API lo exige) pero el sitio local es `http`: **cambiá `https` por `http` en la barra del navegador**. `[API]` — con curl; no se hizo con clics.
4. **B3 · Revisión** (`/smartprop/admin/revision`): ubicaciones propuestas por las inmobiliarias (vacía en la demo) y **listado de errores** (`ErrorLog` nativo, sin Sentry): abrir uno, **resolverlo con una nota** (la nota es obligatoria). `[API]` + `[HTML]`
5. **Exportación a pedido (D25)** (`/inmobiliarias/<id>/exportacion`): pedir la exportación de Del Norte → en ~1 s queda **lista** con **3 descargas** disponibles y vencimiento a 7 días; llegan los emails *"Tu exportación está lista"* (dueño y admin) y el aviso al equipo. `[API]` **La descarga NO se pudo completar en la demo:** exige 2FA en cada una y máximo 3, pero la API construye la URL firmada con el Cloudinary falso (`http`) y su contrato exige `https`: responde 422 sin consumir la descarga. Mostralo hasta el pedido, el estado y los emails.
6. **Onboarding por consola:** `pnpm onboard demo-ejemplo --dry-run --timezone America/Argentina/Cordoba --domain ejemplo.com.ar --site-config <archivo>` → los 8 pasos que haría; idempotente y reanudable (`docs/desarrollo/despliegue.md`). `[sin verificar en esta pasada]` (verificado en M9-03).

### Cierre (1 min)

Aislamiento entre inmobiliarias como requisito crítico (suite bloqueante en CI, RLS, guard del ORM). Pirámide de pruebas completa (en `main` `5270038`: aislamiento 545 pruebas, integración ≈ 1860 y **E2E 410 de 410**). Siguiente: gestión inmobiliaria (fuera del MVP-A).

## 3. Limitaciones y qué es simulado (lista honesta)

- **Emails:** se envían todos (D29: recuperación e invitación; consultas, cobro, exportación y alertas) y van a **Mailpit**, salvo las direcciones de `EMAIL_ALLOWED_RECIPIENTS` con Resend real. Con tus credenciales de Resend los emails de los `*.example.com` nunca salen a internet.
- **Fotos:** las de Del Norte y Costa Sur son PNG de color generados en el momento y subidos al **Cloudinary falso** (o a tu cuenta real si la configuraste, D30: ahí sí hay miniaturas). Las de **SmartProp** son fotos reales de Unsplash (D37), pero **mayormente de lugares fuera de la Argentina**; con el Cloudinary falso tampoco se ven las miniaturas. La app pide las imágenes a `res.cloudinary.com` (fijo), que en local no existe: **no hay miniaturas** (se ve el texto alternativo). La firma y la subida sí corren contra el fake.
- **Métricas: sembradas + visitas reales.** Los 14 días anteriores están escritos directo en el resumen diario. Además, los sitios de la demo **registran las visitas**: arrancan con `SITE_METRICS_BEACON=local` (`scripts/demo/src/env.ts`), una variable exclusiva de entornos locales que habilita el beacon fuera de producción. Las visitas del sitio aparecen en el panel de métricas **en el momento** (en cuanto el beacon las envía, tras ~1 s de la página visible); el día en curso se calcula en vivo desde los eventos crudos. Notas: el sitio responde 204 siempre y el evento se reenvía a la API después de responder; todas las visitas locales comparten la IP `127.0.0.1` (no hay proxy de plataforma), así que el visitante único del día se distingue solo por el user-agent (dos pestañas o ventanas del mismo navegador cuentan como uno) y rige el límite por visitante por minuto y la deduplicación de ~10 s; un navegador sin cabeza (`HeadlessChrome`) lo descarta el filtro de bots. **IP única compartida:** el formulario de consulta también usa `127.0.0.1` cuando el navegador no manda cabecera de plataforma (sin eso la API respondía 503 «no disponible»), y como todas las consultas de la demo comparten esa IP, la API de la demo sube SOLO acá el cupo por IP de visitante (`LEADS_VISITOR_IP_PER_HOUR=1000`, defecto 10) y por contacto (`LEADS_CONTACT_PER_HOUR=100`, defecto 5); honeypot, Turnstile y deduplicación siguen iguales. Al arrancar, el sitio avisa por consola que las métricas locales están activas. La vista previa protegida y el modo borrador no cuentan. En Vercel (preview, development o production) la variable no se acepta: el sitio no arranca si `VERCEL_ENV` está definido junto con ella, y en producción el beacon sigue siendo solo `VERCEL_ENV=production`.
- **Turnstile necesita Internet:** el formulario carga el script de prueba de Cloudflare (`challenges.cloudflare.com`); con la clave de prueba siempre pasa, pero sin Internet no se puede enviar desde el navegador.
- **Cobros:** no hay Mercado Pago real. La API usa su cliente HTTP real contra un **servidor local de la demo** (`scripts/demo/src/mp-server.ts`); la página de pago no existe y el "pago" lo dispara `pnpm demo pay`. La mora de Costa Sur está **sembrada en la base**, no ocurrió por un cobro rechazado. Precios de prueba. El estado del servidor vive en memoria: si lo reiniciás en medio de un checkout, repetí el checkout.
- **Exportación:** se puede pedir y ver lista, no descargar (URL `http` del Cloudinary falso vs contrato `https`).
- **Vista previa del editor:** requiere cambiar `https` por `http` en la barra (los sitios locales no tienen TLS).
- **Revalidación del sitio:** el worker real solo llama a `https://<dominio>/api/revalidate`. La demo lo arranca con una precarga (`scripts/demo/src/worker-preload.mjs`) que redirige **solo** esas llamadas a los sitios locales; no cambia el código de la API ni de la plantilla.
- **Mapa:** la demo usa las teselas públicas de OpenStreetMap (`MAP_TILES_ORIGIN`, solo para la demo local; necesita Internet). Las pruebas E2E usan un origen falso.
- **Demos públicas de D44 (Costa Norte y Altos del Valle):** las 70 fotos son de Unsplash (créditos en `scripts/demo/src/public-demos-photos.ts`) y, como las de SmartProp, **no son de la Argentina** (con el Cloudinary falso tampoco hay miniaturas). Los datos son ficticios. Las plantillas `editorial` y `essential` se ven como tales solo si `apps/site` ya trae esas variantes (D44.1): la demo escribe `TenantSite.template` en la configuración publicada y, mientras la variante no exista, el sitio se ve con la clásica. **La landing local:** la demo exporta `NEXT_PUBLIC_DEMO_SITE_URL_CLASSIC`, `_EDITORIAL` y `_ESSENTIAL` en el entorno de `apps/smartprop`, pero esas variables `NEXT_PUBLIC_*` se inlinean al compilar y `parseDemoUrl` solo acepta `http` hacia `localhost` o `127.0.0.1` fuera de producción: con `next start` (producción) y hosts `*.localhost` las cards pueden mostrar «Próximamente». Se resuelve del lado de `apps/smartprop`, no de la demo.
- **Pasos con `[pruebas]`:** D28 a D37 no se recorrieron con clics al escribir esta versión; antes de mostrarlos, probalos una vez.
- **Sitios y dominios:** `norte.localhost` y `sur.localhost` los resuelve el navegador; no hay Vercel, DNS, Cloudflare ni SSL. `next start`, no producción (`noindex`, sin canónico). Los dominios guardados (`*.demo.example.com`) son ficticios y los links UTM usan ese dominio.
- **API en `NODE_ENV=test`** (secretos explícitos y rol `app` con RLS, como el E2E) con límites de escritura elevados.
- **Cuentas y datos:** contraseñas y secretos aleatorios y ficticios; secreto 2FA de demo; personas, teléfonos y emails `@example.com` inventados.
- **Onboarding (`pnpm onboard`):** usa los fakes; no crea proyectos de Vercel.

## 4. Qué se verificó al preparar esta versión

> La lista de abajo es de la preparación anterior (M5 a M10). Lo agregado por D28 a D37 se verificó con la suite automática (CI, aislamiento, integración y E2E 410/410 en `main` `5270038`), no recorriendo la demo.

Con el entorno levantado desde cero en una base alternativa (`DEMO_PORT_BASE=8350`, porque 7100 y 7300 estaban ocupados por otra sesión):

- **Verificado contra la API real (curl/Node):** login con 2FA del superadmin; B1 (lista, detalle, salud, checklist); B2 (borrador, vista previa, publicar, versiones, rollback, canje del token en el sitio, Salir, sitio público vuelve al titular original); B3 (errores y resolverlos); exportación (pedido y estado); P8 (suscripción en mora, planes, checkout, pago rechazado sin cambios, pago aprobado → activo); consulta comercial firmada y su email; formulario de consulta del sitio y sus 3 emails; aislamiento (404) y rol agente (403); link UTM.
- **Verificado como HTML renderizado con sesión real (curl):** panel (propiedades, consultas, métricas, blog, suscripción, links), backoffice (lista, detalle, sitio, exportación, onboarding, revisión), planes y contacto.
- **No verificado con clics en un navegador:** ninguna pantalla se recorrió con el mouse (el panel del navegador de la herramienta estaba oculto); el envío del formulario comercial desde el navegador; el wizard de nueva propiedad; la descarga de exportación (no completable); atribución de leads en vivo; `pnpm onboard --dry-run` en esta pasada.

## 5. Si algo falla

- `pnpm demo status`: qué corre y qué responde. Logs en `scripts/demo/.state/logs/`.
- Puertos ocupados: `DEMO_PORT_BASE=<otra base> pnpm demo`.
- Siembra a medias o estado raro: `pnpm demo:reset`.
- Superadmin bloqueado por códigos 2FA repetidos (la API bloquea tras varios fallos): `pnpm demo:reset`, o borrar las filas de `LoginRateLimit` con el rol `migrator` (runbook de desbloqueo).
- `pnpm demo:stop` solo detiene los procesos que arrancó la demo (verifica su línea de comandos); no toca otros `node`.
