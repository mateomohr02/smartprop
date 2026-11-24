# SmartProp — Seguridad, riesgos y validación (v0.1)

> Día 8 de la guía: datos sensibles, permisos, amenazas, fallos, copias, recuperación y casos de prueba.
> Las decisiones nuevas se registran como **D18** en [`decisiones.md`](decisiones.md) (a confirmar).
> Base: límites de confianza (A04 en [`arquitectura.md`](arquitectura.md)) y diccionario de datos ([`modelo-datos.md`](modelo-datos.md) §4).

---

## 1. Inventario de información sensible

| Categoría | Datos | Dónde vive | Quién accede | Protección |
|---|---|---|---|---|
| 🔴 **Datos personales de terceros** | Nombre, email, teléfono y mensajes de leads; consentimientos | `Contact`, `Lead`, `LeadActivity`, `Consent` | Usuarios del tenant dueño; superadmin solo para soporte, con auditoría | Aislamiento por tenant; nunca en logs ni en el outbox; anonimización a 24 meses / 180 días (D6, D11) |
| 🔴 **Datos personales de usuarios** | Email, nombre, teléfono de usuarios del panel | `User` | El propio usuario; owner/admin de su tenant; superadmin | Igual que arriba |
| 🟠 **Credenciales y secretos** | Hashes de contraseña, secretos TOTP, refresh tokens, `REVALIDATE_SECRET`, `SITE_API_KEY`, claves de Vercel, Cloudflare, Mercado Pago, proveedor de email, Cloudinary | DB (cifrados o hasheados) y variables de entorno | Solo los servicios que los usan | bcrypt; cifrado AES-GCM con clave maestra en variable de entorno; nunca en respuestas, logs ni `AuditLog` |
| 🟡 **Datos comerciales del tenant** | Inventario, precios, métricas, leads como volumen, configuración del sitio | Varias | Usuarios del tenant | Aislamiento por tenant; competencia entre clientes (D13): nunca se cruzan |
| ⚪ **Públicos** | Publicaciones activas, blog, ubicaciones | Sitios | Cualquiera | Integridad (que nadie los altere) |
| — **No se guardan** | IP de visitantes, datos de tarjetas, contraseñas en claro | — | — | Por diseño (D3, D7) |

---

## 2. Permisos

Matriz de roles: D10. Reglas transversales:

1. **La autorización real vive en la API**, en cada request (L01). Ocultar un botón no es un control.
2. **El `tenantId` sale siempre de la sesión** (panel) o del secreto del sitio (público), nunca del cuerpo, la URL o un header enviado por el navegador.
3. **Recursos de otro tenant responden 404** (D15).
4. **Desactivar un usuario revoca sus sesiones** al instante (se borran sus refresh tokens; el access token vence en ≤ 15 min).
5. **Superadmin:** 2FA obligatorio, toda acción en `AuditLog`, sin acceso a contraseñas. La impersonación de tenants no está en el MVP.
6. **Usuarios de base de datos con privilegio mínimo:**

| Usuario de DB | Uso | Permisos |
|---|---|---|
| `app` | API y worker | `SELECT/INSERT/UPDATE/DELETE` en tablas de negocio; **solo `INSERT/SELECT`** en `AuditLog` (y en el ledger de la etapa de gestión); sin `DROP`, `TRUNCATE` ni `ALTER` |
| `migrator` | Migraciones en el despliegue | DDL; no lo usa la aplicación en ejecución |
| `readonly` | Consultas manuales de soporte y análisis | `SELECT` sobre vistas sin PII |
| `aggregator` | Cron del dataset de mercado (D13), que necesita leer de todos los tenants | `SELECT` solo sobre `MetricSummary`, `SearchSummary` y publicaciones; escritura solo en `market.*`. Es el **único** rol que atraviesa tenants, y solo sobre datos agregados |

### 2.1 Aislamiento entre tenants: requisito crítico

**Requisito del alumno:** la información de cada inmobiliaria debe estar bien segmentada y **no debe ser posible acceder a datos de otra**. Se resuelve con defensa en profundidad: si una capa falla por un bug, la siguiente lo frena.

| Capa | Control | Qué frena |
|---|---|---|
| 1 · Origen del tenant | El `tenantId` sale de la sesión (panel) o de la firma HMAC del sitio (público). Nunca del body, la URL ni headers del navegador | Que un usuario "elija" otro tenant |
| 2 · Guard en el ORM | Hook de Sequelize en todos los modelos de tenant: **si una consulta no incluye `tenantId`, lanza un error** (falla cerrada, no devuelve todo) | Un servicio que olvidó filtrar |
| 3 · Row-Level Security | **RLS en todas las tablas de tenant**, con `FORCE ROW LEVEL SECURITY` y el rol `app` sin privilegio para saltearla. Cada request (y cada job del worker) abre su transacción con `SET LOCAL app.tenant_id`. Las únicas lecturas previas a conocer el tenant (login, refresh, invitación, recuperación, clave del sitio) pasan por **cinco funciones `SECURITY DEFINER` de búsqueda puntual** (D20 ampliada) | Cualquier consulta que, aun pasando el guard, intente leer filas de otro tenant: la base no las devuelve |
| 4 · Respuestas | 404 ante recursos de otro tenant; IDs UUID no secuenciales | Enumeración de recursos |
| 5 · Caché y archivos | Tags de caché de Next con el `tenantId`; la API no cachea respuestas entre tenants; fotos en carpetas de Cloudinary por tenant con firma de subida restringida a esa carpeta | Fugas por caché compartida o por archivos |
| 6 · Procesos internos | Jobs del outbox y cron con contexto de tenant explícito; exportaciones y emails construidos solo con datos del tenant del job; el dataset de mercado sin `tenantId` (rol `aggregator`). Antes de conocer el tenant de un pago, el rol `system` solo hace lecturas puntuales por id: `Subscription` por `providerSubscriptionId` (D24) y `Charge` por id con `app.charge_id` (política `system_charge_lookup`, D43); son políticas RLS, no funciones `SECURITY DEFINER` | Mezcla de datos en tareas de fondo |
| 7 · Verificación continua | **Suite automática de aislamiento** (SEC-01, SEC-02, SEC-09, SEC-10, SEC-11, SEC-12, SEC-13, SEC-14) que crea dos tenants y prueba **todos** los endpoints, jobs y exportaciones en cada despliegue; si falla, no se despliega | Regresiones |

**Alternativas evaluadas.** Una base de datos o un *schema* por tenant da un aislamiento físico más fuerte, pero con N inmobiliarias multiplica migraciones, backups, conexiones y operación para una sola persona. **Esquema compartido + RLS en todas las tablas** logra un aislamiento a nivel de motor de base de datos con una sola base que operar.

---

## 3. Modelo de amenazas

Por límite de confianza (A04), con el método STRIDE resumido: **S**uplantación, **T**ampering (alteración), **R**epudio, **I**nformation disclosure (fuga), **D**enegación de servicio, **E**levación de privilegios.

| # | Amenaza | Tipo | Dónde | Control | Estado |
|---|---|---|---|---|---|
| T1 | Un usuario de la inmobiliaria A accede a datos de B cambiando un ID en la URL | I, E | API | **7 capas de aislamiento** (§2.1) | Diseñado |
| T2 | Alguien envía leads o eventos falsos haciéndose pasar por el sitio de un tenant | S, T | Sitio → API | Firma HMAC por tenant + timestamp (D17) | Diseñado |
| T3 | Spam y bots en el formulario | D, T | Navegador → sitio | Honeypot, Turnstile, rate limit, 200 simulado (D15) | Diseñado |
| T4 | Webhook de pago falsificado para desbloquear un tenant | S, E | Webhooks | Firma + consulta a la API de MP (D16) | Diseñado |
| T5 | Robo de sesión por XSS | I, E | Panel y sitios | Tokens en cookie `httpOnly`; **CSP** estricta; el blog se renderiza desde el JSON de Tiptap con una lista blanca de nodos (nunca HTML crudo); textos de `TenantSite` siempre escapados | Diseñado |
| T6 | CSRF sobre el panel | T | Navegador → SmartProp | Cookies `SameSite=Lax`; server actions de Next verifican el origen; la API se llama de servidor a servidor con el token en header | Diseñado |
| T7 | Fuerza bruta o relleno de credenciales | S | Login | Rate limit por IP y por email, bloqueo temporal, error genérico, 2FA para superadmin | Diseñado |
| T8 | Toma de cuenta por recuperación de contraseña | S | Recuperación | Token de un solo uso, hasheado, vence a los 30 min; no revela si el email existe; aviso por email al cambiar la contraseña | Diseñado |
| T9 | Subida de archivos maliciosos | T | Fotos | Subida firmada a Cloudinary con tipo y tamaño acotados por la firma; Cloudinary re-codifica las imágenes | Diseñado |
| T10 | Fuga de secretos (repositorio, logs) | I | Infraestructura | Secretos solo en variables de entorno; escaneo de secretos en CI; filtro de campos sensibles en logs y `ErrorLog` | Diseñado |
| T11 | Dependencia vulnerable | T, E | Código | Dependabot / `npm audit` en CI; actualización mensual | Diseñado |
| T12 | Caída o saturación de la API | D | API | Cloudflare (DDoS/WAF), 2 réplicas, rate limit, ISR (los sitios siguen sirviendo páginas cacheadas aunque la API caiga) | Diseñado |
| T13 | El superadmin (o su cuenta) comete un error grave | E, R | Backoffice | 2FA, auditoría, confirmaciones en acciones destructivas, versiones de la configuración del sitio | Diseñado |
| T14 | Reidentificación de un tenant en el dataset de mercado | I | Datos | Umbrales ≥3 tenants y ≥10 publicaciones por celda (D13) | Diseñado |
| T15 | Indexación de entornos de prueba o de `*.vercel.app` | I | SEO | `noindex` fuera de producción + 301 (D1.2) | Diseñado |
| T16 | Correos de la inmobiliaria marcados como spam o suplantados | S | Email | DKIM, SPF (fusionado) y DMARC en el dominio del tenant (D17) | Diseñado |

---

## 4. Registro, resguardo y recuperación

| Tema | Decisión |
|---|---|
| **Auditoría** | `AuditLog` (quién, qué, cuándo, antes/después) para inmuebles, publicaciones, leads, usuarios, configuración y toda acción de superadmin. Solo inserción. Retención 2 años |
| **Logs** | Estructurados (`pino`), sin PII ni secretos, con `requestId` para seguir una request entre servicios. Retención según Railway |
| **Errores** | Registro nativo (D17), retención 90 días |
| **Backups** | Backups de Railway + `pg_dump` nocturno **cifrado** a almacenamiento externo, retención 30 días (D17) |
| **Objetivos** | **RPO 24 h** (pérdida máxima aceptable de datos) · **RTO 4 h** (tiempo máximo hasta volver a funcionar) |
| **Prueba de restauración** | Mensual: restaurar el último backup en una base aparte y verificar conteos y una consulta de negocio |
| **Medios** | Cloudinary conserva los originales; si se pierde la base, las URLs se reconstruyen desde los `cloudinaryId` del backup |
| **Plan ante incidentes** | 1) contener (rotar secretos, bloquear acceso) · 2) evaluar alcance con `AuditLog` y logs · 3) avisar a las inmobiliarias afectadas · 4) evaluar aviso a la AAIP (a verificar si es obligatorio) · 5) registrar la causa y la corrección |
| **Rotación de secretos** | `SITE_API_KEY` y `REVALIDATE_SECRET` rotables por tenant desde el backoffice (el script actualiza Vercel y la DB); clave maestra de cifrado rotable con re-cifrado |

---

## 5. Fallos previsibles y su tratamiento

| Fallo | Efecto visible | Tratamiento |
|---|---|---|
| API caída | Los sitios siguen mostrando páginas cacheadas; el formulario ofrece WhatsApp/teléfono; el panel muestra un error | 2 réplicas, monitor de disponibilidad, alerta |
| Base de datos caída | API devuelve 503 | Restauración desde backup (RTO 4 h) |
| Proveedor de email caído | Avisos de leads demorados, nunca perdidos | Outbox con reintentos (D15) |
| Sitio no responde a la revalidación | La página tarda en reflejar un cambio | Reintentos; alerta en backoffice tras N fallos |
| Falla el cron nocturno | Resúmenes desactualizados | No se borra el crudo sin resumen; reintento al día siguiente (D15) |
| Webhook de Mercado Pago perdido | Un pago no se registra | Conciliación diaria (D16) |
| Dominio de email del tenant sin verificar | — | Envío desde dominio de SmartProp como respaldo (D17) |
| Onboarding falla a mitad | Tenant en `provisioning` | Script re-ejecutable (D15) |
| Despliegue roto | Sitios con error | Canary en pilotos + instant rollback (D4) |

---

## 6. Casos de prueba y criterios de aceptación

Formato: **Dado / Cuando / Entonces**. Prioridad: 🔴 bloqueante para lanzar · 🟠 importante · 🟡 deseable.

### 6.1 Aislamiento y seguridad

| ID | Prioridad | Caso |
|---|---|---|
| SEC-01 | 🔴 | **Dado** un usuario del tenant A, **cuando** pide cualquier recurso del tenant B por ID (leads, publicaciones, contactos, posts, usuarios), **entonces** recibe 404 y no se filtra ningún dato. *Automatizado para todos los endpoints del panel.* |
| SEC-02 | 🔴 | **Dado** un request público firmado con la clave del tenant A, **cuando** declara `TENANT_ID` del tenant B, **entonces** la API lo rechaza (401). |
| SEC-03 | 🔴 | **Dado** un webhook de Mercado Pago con firma inválida o con un pago que la API de MP reporta como rechazado, **cuando** llega, **entonces** no cambia el estado de ninguna suscripción. |
| SEC-04 | 🔴 | **Dado** un agente, **cuando** intenta eliminar una publicación o invitar usuarios, **entonces** recibe 403. |
| SEC-05 | 🔴 | **Dado** un usuario desactivado, **cuando** usa su refresh token, **entonces** se rechaza y debe volver a iniciar sesión (que también falla). |
| SEC-06 | 🟠 | **Dado** un post con un nodo no permitido o un `<script>` inyectado en el JSON, **cuando** se renderiza, **entonces** no se ejecuta código. |
| SEC-07 | 🟠 | 10 intentos de login fallidos en 15 minutos → bloqueo temporal; el mensaje no revela si el email existe. |
| SEC-09 | 🔴 | **Dado** un job del worker o del cron para el tenant A, **cuando** se ejecuta, **entonces** solo lee y escribe filas del tenant A (verificado con RLS activo y un segundo tenant con datos). |
| SEC-10 | 🔴 | **Dado** el rol `app` conectado sin `app.tenant_id` fijado, **cuando** consulta cualquier tabla de tenant, **entonces** obtiene 0 filas (RLS falla cerrado). |
| SEC-11 | 🔴 | **Dado** un superadmin autenticado con 2FA, **cuando** intenta leer leads, contactos, actividades o consentimientos de cualquier tenant (por endpoint o consulta directa con `app.role = 'superadmin'`), **entonces** no obtiene filas (D20). |
| SEC-12 | 🔴 | **Dado** un job con `app.role = 'system'` que recorre tenants, **cuando** procesa el tenant A, **entonces** solo lee y escribe filas de A dentro de su transacción (D20). |
| SEC-13 | 🔴 | **Dado** el catálogo de Postgres, **cuando** se listan las funciones `SECURITY DEFINER`, **entonces** solo existen las cinco de D20 ampliada, ninguna es ejecutable por `PUBLIC`, y cada una con clave inexistente, comodín (`%`) o vacía devuelve 0 filas y nunca más de 1. |
| SEC-14 | 🔴 | **Dado** un refresh token, una invitación o un token de recuperación del tenant A, **cuando** se usan, **entonces** no permiten leer ni modificar nada del tenant B; **y** el login con un email inexistente devuelve el mismo mensaje que con contraseña incorrecta y ejecuta la comparación de hash igual (D20 ampliada). |
| SEC-15 | 🔴 | **Dado** un superadmin autenticado con 2FA, con o sin contexto de auditoría de un tenant, **cuando** consulta `User`, `RefreshToken`, `Invitation` o `PasswordResetToken` (o la PII de cualquier tenant), **entonces** solo obtiene sus propias filas sin tenant y nunca filas de un tenant; y no puede insertar ni modificar filas de tenant fuera de `AuditLog` (segunda ampliación de D20). |
| SEC-08 | 🟠 | Ningún log, `ErrorLog`, `AuditLog` ni `OutboxJob` contiene contraseñas, tokens, emails ni teléfonos completos. *Verificación automatizada con datos de prueba marcados.* |
| SEC-16 | 🔴 | **Dado** la tabla `ListingImpressionDay` (apariciones por publicación, D34), **cuando** se consulta el catálogo de Postgres, **entonces** tiene RLS `ENABLE` + `FORCE` y una sola política (`tenant_isolation`: ni `superadmin` ni `system`); **y** un usuario del tenant A no lee, inserta, modifica ni borra filas del tenant B (el rol `app` no tiene `DELETE`); **y** el guard del ORM lanza si la consulta no lleva `tenantId` o lleva el de otro tenant; **y** un lote de eventos firmado por A con ids de publicaciones de B se descarta sin error (204) y no cambia nada de B. |
| SEC-17 | 🔴 | **Dado** un usuario del tenant A, **cuando** pide `GET /metrics/listings/:id` (métricas de una publicación, D34) con una publicación de B, **entonces** recibe el mismo 404 que con un id inexistente, sin datos de B (incluido en la prueba generada de SEC-01 para todas las rutas del panel). |
| SEC-18 | 🔴 | **Dado** el sitio de A, **cuando** usa los filtros nuevos del listado y del mapa (comodidades, baños, superficie, expensas, financiación) o `GET /public/amenities` (D32), **entonces** nunca recibe publicaciones ni comodidades que solo usan publicaciones de B (aunque B las cumpla todas y A ninguna), un `tenantId` en la query no cambia el tenant, y las comodidades de borradores, pausadas o cerradas no se listan. |

**Notas de SEC-14 sobre el inicio de sesión con Google (D28).**

- **Mismo resultado, no mismo tiempo.** Los rechazos de Google (cuenta inexistente, desactivada, superadmin, tenant `blocked`/`purged`, `sub` distinto, email sin verificar) son idénticos en lo observable: la misma redirección de fallo y las mismas cookies; el intercambio del ticket da el mismo 401 que un login inválido. **No están igualados en tiempo**: una cuenta existente hace una consulta más (la transacción del tenant) que una inexistente. No habilita una enumeración útil porque la persona no elige el email: sale del `id_token` firmado por Google (`email_verified = true`), y para llegar a esa búsqueda tiene que tener una cuenta de Google propia con ese email verificado, es decir, ser su dueña. Quien no lo es no puede probar emails ajenos.
- **Sin contador por email de D21.3.** El inicio de sesión con Google no pasa por el contador por email del login con contraseña (no hay contraseña que adivinar): solo tiene límite por IP en `start`, `callback` e `exchange`.
- **El ticket está atado al navegador (anti login CSRF).** El botón apunta a `/smartprop/sesion/google/inicio`, que guarda un `binding` aleatorio en la cookie httpOnly `sp_google_bind` y manda a la API solo su hash (`bh`). La API lo guarda dentro del ticket firmado y el canje exige el `binding` original, comparado con `timingSafeEqual` **antes** de consumir el nonce: un ticket robado no sirve en otro navegador ni quema el de la víctima.
- **Tenant `blocked`.** Por D28 punto 3, Google rechaza a un usuario de un tenant `blocked`; con contraseña sí entra, para poder pagar.

### 6.2 Funcionales críticos

| ID | Prioridad | Caso |
|---|---|---|
| FUN-01 | 🔴 | Un lead enviado desde el sitio aparece en el panel y genera el email a la inmobiliaria en **< 1 minuto**. |
| FUN-02 | 🔴 | Con el proveedor de email caído, el lead se guarda y el email se envía cuando el proveedor vuelve, **una sola vez**. |
| FUN-03 | 🔴 | La misma persona (mismo email) consulta dos veces por la misma publicación → un contacto, un lead, dos actividades. |
| FUN-04 | 🔴 | Mismo email en dos tenants distintos → dos contactos independientes. |
| FUN-05 | 🔴 | Publicación pausada → 404 y fuera del sitemap; cerrada → 410 y fuera del sitemap; no puede volver a `published`. |
| FUN-06 | 🔴 | Un cambio de precio en el panel se ve en el sitio en < 1 minuto (revalidación). |
| FUN-07 | 🟠 | Una publicación sin traducción aprobada no aparece en el listado ni en el sitemap del idioma secundario. |
| FUN-08 | 🟠 | Una ubicación nueva creada por un tenant se puede usar de inmediato y llega al backoffice para revisión; al fusionarla, las publicaciones pasan a la ubicación correcta. |
| FUN-09 | 🟠 | Una búsqueda sin resultados aparece en la sección «Búsquedas sin resultados» de Métricas (la demanda insatisfecha; desde D35 ya no está en el Inicio, donde van las «Últimas consultas»). |
| FUN-10 | 🟠 | Ciclo de suscripción (L11) con fechas simuladas: día 7 panel bloqueado con pantalla de pago; día 15 sitio en 503; día 30 proyecto eliminado; pago en cualquier momento antes → vuelve a `active`. |
| FUN-11 | 🟠 | Alta de una propiedad completa por un usuario nuevo en **< 5 minutos** (prueba con usuarios de las inmobiliarias piloto). |
| FUN-12 | 🟡 | El script `onboard` interrumpido a mitad y vuelto a ejecutar no duplica proyecto, usuarios ni registros DNS. |
| FUN-13 | 🟠 | Filtros del sitio (D32): las comodidades se exigen **todas** (no basta con una); baños y superficie son mínimos; las expensas son un máximo y una publicación sin expensas cargadas no cumple; «con financiación» solo trae las que la tienen; no existe filtro de cocheras; los filtros se combinan con Y y quedan en la URL. |
| FUN-14 | 🟠 | Financiación (D32): un panel anterior que no manda los campos no apaga una financiación cargada; apagarla borra el detalle; más de 500 caracteres da 422; editar la financiación de una publicada revalida el sitio; el detalle se muestra como texto plano. |
| FUN-15 | 🟠 | El Inicio del panel muestra las 5 consultas más recientes que el rol puede ver, con su antigüedad y un enlace a Consultas (D35); la ficha de la propiedad (`/smartprop/panel/propiedades/[id]`) muestra sus datos y sus métricas (D34). |

### 6.3 Métricas

| ID | Prioridad | Caso |
|---|---|---|
| MET-01 | 🔴 | Un user-agent de bot conocido no genera eventos; se cuenta en `MetricRejection`. |
| MET-02 | 🔴 | Recargar la página 5 veces en 10 segundos cuenta una sola vista. |
| MET-03 | 🔴 | Visitas desde un link generado con UTM de "Bio de Instagram" se clasifican `organic_social / instagram`. |
| MET-04 | 🟠 | Visita con `utm_source=chatgpt.com` → `ai_assistant / chatgpt`; con referrer `perplexity.ai` → `ai_assistant / perplexity`. |
| MET-05 | 🔴 | **Dado** un tenant con zona horaria `America/Argentina/Cordoba` y otro con `America/Sao_Paulo`, **cuando** cada uno recibe un evento a las 23:30 de su hora local, **entonces** se cuenta en ese día y no en el siguiente (D18). |
| MET-06 | 🟠 | Recalcular el resumen de un día dos veces da el mismo resultado; **y** el número en vivo del día en curso es igual al que da su resumen después, también con el reloj cruzando el corte de día de `Tenant.timezone` (paridad vivo == resumen). |
| MET-07 | 🟠 | Con el cron caído 3 días, no se borra ningún evento crudo sin su resumen. |
| MET-08 | 🟠 | Ninguna celda del dataset de mercado tiene menos de 3 tenants o 10 publicaciones. |
| MET-09 | 🟠 | Topes de `search_impression` (D34): un lote cuenta como máximo 3 eventos de apariciones (el resto se rechaza como `visitor_rate_exceeded` sin sumar) y un visitante, como máximo 10 por minuto entre pedidos (`metrics.config.ts`); la misma página repetida en un lote cuenta una vez; el contador no guarda hash, IP ni dispositivo y el día es el de `Tenant.timezone` (23:30 en Córdoba cuenta para ese día). |
| MET-10 | 🟠 | Visitas y páginas vistas (D33): ir de la home a `/propiedades` y volver cuenta 1 visita y 3 páginas vistas; recargar o volver atrás no es una visita; los resúmenes anteriores a D33 siguen mostrando `visits = pageViews`; las páginas vistas por tipo de página suman exactamente el total. |
| MET-11 | 🟠 | Atribución (D34): una vista del detalle con las señales de la entrada se atribuye a su canal y campaña; sin señales queda «sin atribución»; las apariciones (`search_impression`) no se atribuyen; una recarga o una pestaña nueva no hereda el origen. |

### 6.4 No funcionales

| ID | Prioridad | Criterio |
|---|---|---|
| NF-01 | 🔴 | Carga: 50 req/s sostenidas 10 min, p95 < 300 ms, 0% errores; 20 eventos/s sin pérdida (k6) |
| NF-02 | 🔴 | Core Web Vitals en mobile: LCP < 2,5 s, INP < 200 ms, CLS < 0,1 en home y detalle (D8) |
| NF-03 | 🟠 | Lighthouse ≥ 90 en Performance, SEO y Accesibilidad en home y detalle |
| NF-04 | 🔴 | Restauración de backup en una base nueva en < 4 h, con conteos verificados (RTO) |
| NF-05 | 🟠 | Navegación completa del panel con teclado; contraste AA en el sitio con los colores de cada tenant (validación al guardar la configuración) |
| NF-06 | 🟠 | Smoke test de onboarding verde (D1.5) para cada tenant nuevo |

---

## 7. Riesgos priorizados

Probabilidad (P) e impacto (I) de 1 a 3. Prioridad = P × I.

| # | Riesgo | P | I | Prioridad | Mitigación |
|---|---|---|---|---|---|
| R1 | Fuga de datos entre tenants por un bug | 2 | 3 | **6** | 7 capas de aislamiento (§2.1): guard que falla cerrado, RLS en todas las tablas de tenant, suite de aislamiento bloqueante en cada despliegue |
| R2 | El alcance supera la capacidad de una persona sola | 3 | 2 | **6** | MVP-A acotado (D5); gestión en etapa posterior; medir avance semanal |
| R3 | Perder la base de datos | 1 | 3 | 3 | Backups dobles, prueba de restauración mensual |
| R4 | Emails de las inmobiliarias en spam | 2 | 2 | 4 | DKIM/SPF/DMARC; monitoreo de rebotes; respaldo de dominio |
| R5 | Cambios legales (DNU de alquileres, reforma de datos personales) | 2 | 2 | 4 | Revisión legal antes de lanzar; diseño configurable (índices libres, retenciones parametrizables) |
| R6 | Costos de proveedores que crecen con N tenants (dominios de email, builds de Vercel, Cloudinary) | 2 | 2 | 4 | Verificar planes antes de lanzar; alertas de consumo; alternativas documentadas (SES, Protomaps) |
| R7 | Los pilotos no adoptan la carga manual de leads → métricas incompletas | 3 | 1 | 3 | Alta rápida mínima; medir uso |
| R8 | Métricas sesgadas por bots no detectados o por tráfico "directo" mal atribuido | 2 | 1 | 2 | 6 capas anti-bots, conteo de rechazos, generador de UTM |
| R9 | Error humano del superadmin | 2 | 2 | 4 | 2FA, confirmaciones, versiones, auditoría |
| R10 | Dependencia de un proveedor que cambia condiciones (Vercel, Railway, Mercado Pago) | 1 | 3 | 3 | Contenedores estándar (Node, Postgres), sin funcionalidades propietarias críticas |

---

## 8. Supuestos y pendientes

- **Aviso de incidentes:** verificar si la AAIP exige notificar brechas y en qué plazo.
- **RLS:** su costo en Sequelize (fijar `app.tenant_id` en cada transacción, mediante una transacción por request) se valida al implementar; el diseño lo asume como obligatorio.
- **Contraste AA con colores del tenant:** la validación al guardar puede obligar a ajustar colores de marca; se acuerda con el cliente en el onboarding.
