# Demo final: guion de ~20 minutos y entorno local

Todo corre en tu máquina, **sin servicios reales** (sin Mercado Pago, Cloudinary, Resend, Vercel ni Cloudflare de verdad). Los datos y las cuentas son ficticios.

## 1. Preparación (antes de la demo, 5 minutos)

Requisitos: Docker Desktop corriendo, `pnpm install` hecho.

```
pnpm demo            # levanta todo y muestra URLs y credenciales
pnpm demo status     # qué corre y qué pantallas responden
pnpm demo totp       # código 2FA vigente del superadmin
pnpm demo:stop       # detiene procesos y contenedores (conserva los datos)
pnpm demo:reset      # borra TODO y vuelve a levantar desde cero (--no-up: solo borra)
```

- La primera vez compila (`turbo`, con caché) y construye la imagen de los fakes: varios minutos. Después arranca en ~1 minuto. `--build` fuerza recompilar (hacelo si cambiaste de rama).
- **Puertos:** base `DEMO_PORT_BASE` (por defecto **7100**): API +0, sitio Del Norte +1, sitio Costa Sur +2, smartprop +3, fakes +4, Postgres +10, Mailpit web +11 y SMTP +12. Si algún puerto está ocupado el script lo dice (puerto y variable) antes de tocar nada; usá otra base (`DEMO_PORT_BASE=8350 pnpm demo`). La base queda fijada en el estado: para cambiarla, `pnpm demo:reset`.
- **Estado local:** `scripts/demo/.state/` (ignorado por git): secretos y contraseña **aleatorios por instalación**, pids y logs (`.state/logs/*.log`). Nada de esto está en el repo.
- **Contenedores:** proyecto de Compose `smartprop-demo` con su propio volumen; no toca tu entorno de desarrollo.
- El script imprime al final una tabla de pantallas (200 = disponible, 404 = pendiente de integrar en esta rama). **No falla** si faltan.

### Qué hay sembrado

| Qué | Detalle |
| --- | --- |
| **Inmobiliaria Del Norte** (`demo-norte`) | Al día. Plan Premium (blog, métricas completas). Sitio azul `http://norte.localhost:<base+1>`. 4 publicaciones en Crespo y Paraná, 6 consultas (2 contactadas, 1 perdida por precio), 1 nota publicada del blog, 14 días de métricas. |
| **Costa Sur Propiedades** (`demo-sur`) | **En mora** (`past_due`, período vencido hace 5 días). Plan Base. Sitio bordó `http://sur.localhost:<base+2>`. 2 publicaciones en Rosario, 2 consultas, métricas más bajas. Para mostrar P8. |
| Usuarios de cada una | `dueno@`, `admin@`, `agente@` + `demo-norte.example.com` / `demo-sur.example.com`. |
| Superadmin | `superadmin@demo.example.com` con **2FA**: el secreto se imprime (y se agrega a una app de autenticación) o se pide `pnpm demo totp`. |
| Contraseña | Una sola, **ficticia**, generada en cada instalación (`Demo-xxxxxx-NN`); se imprime al levantar. |
| Catálogo | Ubicaciones de Argentina (snapshot), tipos de inmueble, 4 planes con precios de **prueba** claramente falsos (111.100, 222.200...). |
| Emails | El worker "envía" por el fake de Resend, que los reenvía a **Mailpit** (`http://127.0.0.1:<base+11>`). |

## 2. Guion (≈ 20 min)

Convenciones: **Abrir** = qué pantalla; **Mostrar** = qué señalar; **Decir** = la idea; **Hito** = qué decisión o hito demuestra. Los pasos con *(pendiente de integrar)* dependen de ramas que pueden no estar en esta rama: mirá `pnpm demo status`; si la pantalla da 404, saltá el paso o contalo con el prototipo (`docs/prototipo/index.html`).

### Bloque 1 · Qué es SmartProp (2 min) · M10

1. **Abrir** `http://127.0.0.1:<base+3>/smartprop` (sitio comercial), luego **Planes** y **Cómo funciona**.
2. **Mostrar:** Base y Premium se ofrecen; Pro y Full aparecen como "Próximamente" (D5). Precios de prueba. Es la única parte indexable de `apps/smartprop`.
3. **Contacto:** completar el formulario comercial. Debería encolar el aviso a `alertas@smartprop.demo.example.com` (outbox → worker → fake de Resend → **Mailpit**). *No se verificó automáticamente en la preparación*; el widget de Turnstile carga el script de prueba de Cloudflare, así que este paso necesita Internet.
4. **Decir:** un solo producto, una plantilla de sitio por inmobiliaria, panel y backoffice. Sin cookies de analítica.

### Bloque 2 · El sitio de una inmobiliaria (3 min) · M4 + M5

1. **Abrir** el sitio **Del Norte** (`norte.localhost`) y, en otra pestaña, **Costa Sur**.
2. **Mostrar:** misma plantilla, distinto dato: tema, titulares, secciones, contacto, legales (`TenantSite`). **Sin forks por cliente.**
3. Entrar a **Propiedades** (filtros en la URL, compartibles) y a un detalle.
4. En el detalle, enviar una **consulta** por el formulario (estados: enviando, ok, error, límite). Mostrar el fallback de WhatsApp.
5. **Mailpit:** llegan 3 emails (verificado en la preparación): la confirmación al visitante y el aviso al dueño y al admin de la inmobiliaria, desde el remitente de respaldo.
6. **Decir:** ISR bajo demanda con tags `tenant:<id>:*`; builds independientes de los datos.

### Bloque 3 · Login, roles y aislamiento (3 min) · M1 + M2

1. **Abrir** `/smartprop/ingresar`. Entrar como **dueño de Del Norte** (`dueno@demo-norte.example.com`).
2. **Mostrar:** sesión en cookie `httpOnly` (DevTools → Application), nunca en `localStorage`.
3. **Recuperar contraseña:** la pantalla y la API funcionan (`/smartprop/recuperar`), pero **el email de recuperación (y el de invitación) todavía no se envía**: el worker de esta rama solo tiene el handler de emails de consultas (L03) y alertas; el job queda reintentando. *(pendiente de integrar)*: mostrarlo solo como flujo, no el mail.
4. En otra ventana privada, entrar como **dueño de Costa Sur**: ve solo lo suyo.
5. **Aislamiento (L02/SEC):** copiar de la URL el id de una propiedad de Norte y abrirla logueado en Sur → **404, no 403**. Mencionar RLS con `FORCE` y `tenantId` solo desde la sesión.
6. **Roles:** entrar como **agente**: ve menos acciones (no cierra ni elimina publicaciones).

### Bloque 4 · Inventario y publicación (3 min) · M2 + M3

1. **Panel → Propiedades** (Norte): lista con estados y conteos.
2. **Nueva propiedad** (wizard paso a paso): tipo, ubicación del catálogo (Crespo, barrio), ambientes, fotos.
3. **Fotos:** subir una imagen; va firmada al **Cloudinary falso**.
4. **Publicar** → volver al sitio de Norte: aparece en segundos (outbox → revalidación del sitio, L08).
5. **Decir:** inmueble ≠ publicación; una publicación cerrada no se reabre; auditoría de cada cambio.

### Bloque 5 · CRM de consultas (3 min) · M5

1. **Panel → Consultas (leads)** (Norte): 6 consultas en distintos estados.
2. Abrir una: **actividad**, cambio de estado (contactada → ...), **motivo de pérdida**, tiempo de primera respuesta.
3. **Carga manual** de una consulta de WhatsApp.
4. **Decir:** deduplicación de contactos; el outbox no guarda datos personales (solo ids); consentimientos.

### Bloque 6 · Métricas (2 min) · M6

1. **Panel → Métricas** (Norte): 14 días de visitas, canales, embudo, tiempo de respuesta, búsquedas sin resultados.
2. **Mostrar el gating por plan:** entrar con **Costa Sur** (plan Base): sin las vistas del plan completo.
3. **Decir:** sin cookies ni IPs guardadas; visitante = hash diario con sal; regla de mínimo de 3 visitantes (RT-12). *Las cifras de la demo están sembradas* (ver sección 3).

### Bloque 7 · Blog (2 min) · M7

1. **Panel → Blog** (Norte): la nota publicada; abrir el editor (Tiptap con lista blanca de nodos), idioma, SEO, publicaciones mencionadas.
2. **Abrir** la nota en el sitio de Norte. Sin Premium (Costa Sur) la sección no existe.

### Bloque 8 · Suscripción y mora (2 min) · M8

1. **Panel → Suscripción** (Norte): plan Premium, próximo vencimiento, estado al día.
2. **Panel → Suscripción** (Sur): **en mora** (`past_due`): aviso, período vencido, qué pasa a los 7, 15 y 30 días (L11/D11). *(pendiente de integrar si la pantalla P8 no responde en tu rama.)*
3. **Decir:** Mercado Pago detrás de interfaz con fake; webhooks con firma y consulta del pago; conciliación diaria. **En la demo no hay cobro real.**

### Bloque 9 · Backoffice y onboarding (2 min) · M9

1. **Abrir** `/smartprop/admin` e ingresar como **superadmin** con contraseña + código 2FA (`pnpm demo totp`). *(B1 inmobiliarias, B2 editor del sitio, B3 ubicaciones y errores: pendiente de integrar; verificalo en `pnpm demo status`.)*
2. **Editor de `TenantSite` con borrador, vista previa y rollback** *(pendiente de integrar)*.
3. **Mostrar el onboarding por consola** (esto sí funciona hoy): `pnpm onboard demo-ejemplo --dry-run --timezone America/Argentina/Cordoba --domain ejemplo.com.ar --site-config <archivo>` → los 8 pasos que haría; idempotente y reanudable (ver `docs/desarrollo/despliegue.md`).
4. **Decir:** la checklist guiada de DNS/email/Search Console es manual en el MVP-A (RT-18); el smoke test (`pnpm onboard:smoke`) y la liberación en dos ramas (`pnpm release`).

### Cierre (1 min)

Aislamiento entre inmobiliarias como requisito crítico: suite bloqueante en CI, RLS, guard del ORM. Pirámide de pruebas (unitarias, integración con Postgres real, contrato, aislamiento, E2E). Siguiente: gestión inmobiliaria (fuera del MVP-A).

## 3. Qué es simulado (lista honesta)

- **Cobros y suscripciones:** no hay Mercado Pago. La API usa su cliente falso en memoria; la mora de Costa Sur y el período vencido **están sembrados en la base**, no ocurrieron por un pago rechazado. Los precios de los planes son de prueba.
- **Fotos:** las imágenes son PNG de color generados en el momento y subidos al **Cloudinary falso** (registra los metadatos). Los sitios y el panel piden las imágenes a `res.cloudinary.com` (fijo en la app), que desde una demo local **no existe**: **las miniaturas no se ven** (se ve el texto alternativo). Es una limitación conocida; la subida y la firma sí corren de verdad contra el fake.
- **Revalidación del sitio:** el worker real solo llama a `https://<dominio>/api/revalidate` (https, sin IP ni puerto). Para la demo se lo arranca con una precarga (`scripts/demo/src/worker-preload.mjs`) que redirige **solo** esas llamadas a los sitios locales; el código de la API y de la plantilla no cambian.
- **Turnstile en el navegador:** el formulario carga el script de prueba de Cloudflare (`challenges.cloudflare.com`): con la clave de prueba siempre pasa, pero sin Internet no se puede enviar el formulario desde el navegador.
- **Emails de recuperación e invitación:** no se envían en esta rama (falta su handler); ver Bloque 3.
- **Emails:** Resend es un fake que reenvía a Mailpit; nada sale a Internet. El remitente es el de respaldo (no hay dominio verificado por inmobiliaria).
- **Turnstile:** clave de prueba de Cloudflare y verificador falso: el captcha siempre pasa.
- **Mapa:** el proveedor de teselas es `tiles.example.test`: el mapa no carga teselas.
- **Métricas:** los 14 días están **sembrados directamente en el resumen diario**. El beacon del sitio solo cuenta en producción (`VERCEL_ENV=production`) y los sitios de la demo no lo son: navegar no mueve los números.
- **Sitios y dominios:** `norte.localhost` y `sur.localhost` son dominios locales (los resuelve el navegador). No hay Vercel, DNS, Cloudflare ni SSL. Los sitios corren con `next start` y **no son de producción** (`noindex`, sin redirect canónico). Los dominios guardados en la base son ficticios (`*.demo.example.com`).
- **Modo de la API:** `NODE_ENV=test` (con los secretos explícitos y el rol `app` con RLS activo, como en el E2E), límites de escritura elevados para sembrar rápido.
- **Cuentas:** contraseñas y secretos aleatorios y ficticios; el secreto 2FA del superadmin es de demo. Los datos de personas (nombres, teléfonos, emails `@example.com`) son inventados.
- **Onboarding:** `pnpm onboard` en modo por defecto usa los fakes; no crea proyectos de Vercel ni sube nada real.
- **Contenido del blog y publicaciones:** textos redactados para la demo, no contenido comercial.

## 4. Si algo falla

- `pnpm demo status`: qué corre y qué responde. Logs en `scripts/demo/.state/logs/`.
- Puertos ocupados: `DEMO_PORT_BASE=<otra base> pnpm demo` (o `pnpm demo:reset` si ya había una demo con otra base).
- Quedó a medias (por ejemplo un fallo durante la siembra): `pnpm demo:reset`.
- Docker apagado: iniciar Docker Desktop y repetir.
- `pnpm demo:stop` solo detiene los procesos que arrancó la demo (verifica su línea de comandos); no toca otros `node`.
