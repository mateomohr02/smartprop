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
| 🔴 **Datos personales y financieros de terceros** | Nombre, DNI/CUIT, domicilio, email, teléfono, **CBU** de propietarios, inquilinos, garantes y proveedores | `Person`, `ImportRow.data`, `Document.fileName` | Usuarios del tenant (el CBU y los documentos de identidad, solo `owner` y `admin`). **El superadmin no** (D47.5) | RLS con `FORCE`; sin acceso de superadmin ni de `system`; CBU enmascarado; nunca en logs, `AuditLog` ni outbox |
| 🔴 **Documentos privados** | Contratos, DNI, comprobantes en PDF, JPEG o PNG | Cloudflare R2 (bucket privado) y `Document` | Usuarios del tenant con permiso | Sin acceso público; URL firmada de 5 minutos emitida tras verificar tenant y rol; clave por tenant; verificación por contenido |
| 🟡 **Dinero de terceros** | Libro de partida doble, cobros, liquidaciones, saldos | `Ledger*`, `LeasePayment`, `OwnerSettlement`… | Usuarios del tenant con permiso | Append-only reforzado en 4 capas; reversas en lugar de ediciones; idempotencia; cobertura de terceros |
| 🟠 **Secreto nuevo** | Credenciales de R2 (`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`) | Variables de entorno de la API y el worker | Solo el proceso | Token limitado al bucket de documentos; fuera del repo; rotable |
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
| `app` | API y worker | `SELECT/INSERT/UPDATE/DELETE` en tablas de negocio; **solo `INSERT/SELECT`** en `AuditLog` y, con la gestión (D47), en `LedgerTransaction`, `LedgerEntry` y `PaymentAllocation` (además de los triggers de inmutabilidad, §6.5); sin `DROP`, `TRUNCATE` ni `ALTER` |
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
| 7 · Verificación continua | **Suite automática de aislamiento** (SEC-01, SEC-02, SEC-09, SEC-10, SEC-11, SEC-12, SEC-13, SEC-14 y, con la feature `management`, SEC-19, SEC-20, SEC-21, SEC-25, SEC-33, SEC-34 y SEC-35) que crea dos tenants y prueba **todos** los endpoints, jobs y exportaciones en cada despliegue; si falla, no se despliega | Regresiones |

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
| T17 | Un usuario de A lee o escribe contratos, cobros o documentos de B | I, E | API, base | Las 7 capas de §2.1 aplicadas a cada tabla nueva; FK compuestas; suite de aislamiento (SEC-20, SEC-21, SEC-25) | Diseñado |
| T18 | El superadmin (o su sesión) lee datos personales o financieros de las inmobiliarias | I | Backoffice | Sin política de lectura en tablas de gestión; solo `ManagementStats` (SEC-19) | Diseñado |
| T19 | Alteración del libro (un asiento editado o borrado para ocultar un faltante) | T, R | Base | Sin `UPDATE`/`DELETE` para `app`, triggers, reversas; `AuditLog` (SEC-22, SEC-37) | Diseñado |
| T20 | Un cobro se registra dos veces (doble clic, reintento de red) | T | API | `Idempotency-Key`, clave del asiento, bloqueo de cuotas (SEC-27) | Diseñado |
| T21 | Se usa plata de terceros para pagar gastos propios, o se retira de más | T, E | API | Custodia por tipo de caja, cobertura de terceros, solo `owner` retira (SEC-40) | Diseñado |
| T22 | Archivo malicioso subido como «contrato» | T | Documentos | Solo PDF, JPEG y PNG verificados por contenido; descarga forzada; sin antivirus en la v1 (decisión abierta O-13) | Parcial |
| T23 | Inyección de fórmulas en un CSV (`=CMD(...)`) o importación hostil | T, E | Exportación, importación | Prefijo de comilla, entrecomillado, límites de tamaño, sin evaluar fórmulas (SEC-31, SEC-32) | Diseñado |
| T24 | Un valor de índice falso o equivocado cambia los alquileres | T | Índices | Índices globales que solo escriben el job `system` y el superadmin con auditoría; vista previa y confirmación humana antes de aplicar; el ajuste conserva una copia de lo usado (SEC-33) | Diseñado |
| T25 | Filtración de datos personales por el outbox, los logs o las alertas | I | Infraestructura | Lista blanca del outbox, `Alert.data` estricto, filtros de logs (SEC-30) | Diseñado |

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
| Cloudflare R2 caído (gestión) | No se suben ni descargan documentos ni PDF; cobros, asientos y liquidaciones siguen funcionando | El PDF se genera al reintentar; el email de la liquidación se reintenta por outbox; respuesta 503 clara en la pantalla |
| Proveedor de índices caído o sin el valor del mes (gestión) | Un ajuste queda `pending_index` y su cuota no se emite | Carga manual del superadmin; alerta crítica; nunca se inventa un valor (D47.4) |
| El job de cuotas estuvo caído (gestión) | Faltan las cuotas del mes | La próxima corrida genera las que faltan, en orden, sin duplicar |
| Falla una importación a la mitad (gestión) | — | Transacción única: no queda nada a medias; el trabajo queda `failed` y se puede reintentar |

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

### 6.5 Gestión inmobiliaria (D47): aislamiento y seguridad

Los casos de esta sección y de §6.6 valen **solo para el módulo de gestión** (feature `management`). Los marcados 🔴 son bloqueantes: sin ellos verdes, `feat/gestion` no entra a `main` (D47.8). Los de aislamiento se **suman a la suite** del punto 7 de §2.1 (la suite enumera las rutas del registro y las tablas del `MODEL_REGISTRY`, de modo que una tabla o ruta nueva sin caso falla el CI). Tablas: [`modelo-datos.md`](modelo-datos.md) §8; endpoints: [`arquitectura.md`](arquitectura.md) «Gestión».

#### Aislamiento y acceso fuera de un tenant

| ID | Prioridad | Caso |
|---|---|---|
| SEC-19 | 🔴 | **Dado** un superadmin autenticado con 2FA, **cuando** intenta leer cualquier tabla de gestión (`Person`, `PropertyOwner`, `LeaseContract` y sus hijos, `Installment`, `InstallmentLine`, `LeasePayment`, `PaymentAllocation`, `PaymentOwnerShare`, `Receipt`, `OwnerSettlement`, `SettlementLine`, `Expense`, `ExpenseOwnerShare`, `CashAccount`, `CashTransfer`, `LedgerAccount`, `LedgerTransaction`, `LedgerEntry`, `Document`, `Alert`, `ImportJob`, `ImportRow`, `ManagementSettings`), por endpoint o por consulta directa con `app.role = 'superadmin'` (con o sin `app.audit_tenant_id`), **entonces** obtiene 0 filas y ninguna escritura; **y** la única tabla de gestión que lee es `ManagementStats`, que solo tiene conteos (D47.5, ampliación de D20). El endpoint `GET /admin/tenants/:id/management` no devuelve nada más que conteos. |
| SEC-20 | 🔴 | **Dado** cada tabla de gestión, **cuando** se consulta el catálogo de Postgres, **entonces** tiene `tenantId NOT NULL`, RLS `ENABLE` + `FORCE`, una única política `tenant_isolation` (ni `superadmin` ni `system`, salvo `ManagementStats` e `IndexValue`), los privilegios exactos de `appPrivileges` y está en el `MODEL_REGISTRY`; **y** con el rol `app` sin `app.tenant_id`, o con `app.role = 'system'`, devuelve 0 filas (SEC-10, SEC-12); **y** el guard del ORM lanza si una consulta no lleva `tenantId` o lleva el de otro tenant. |
| SEC-21 | 🔴 | **Dado** un usuario del tenant A, **cuando** crea cualquier recurso de gestión referenciando por UUID un recurso del tenant B (persona, inmueble, contrato, cuenta de caja, cuenta del libro, proveedor, documento, liquidación, gasto, cuota), por API o por SQL directo con RLS activo, **entonces** la API responde 404 y la base rechaza con `23503` (FK compuesta `(id, tenantId)`): **un asiento nunca puede usar una cuenta de otro tenant**, ni un cobro una caja de otro tenant. |
| SEC-33 | 🔴 | **Dado** `IndexValue` (global, sin tenant), **cuando** un contexto de tenant intenta `INSERT`, `UPDATE` o `DELETE`, **entonces** falla (`42501`); **y** solo `superadmin` y `system` escriben; **y** todo alta o corrección manual deja `AuditLog` con el valor anterior y el nuevo; **y** el rol `app` no tiene `DELETE`. |
| SEC-34 | 🔴 | **Dado** un job de gestión (`installments-generate`, `adjustments-prepare`, `management-alerts`, `management-stats`, `management-sweep`, el handler de importación o de email) para el tenant A, **cuando** corre con un segundo tenant con datos, **entonces** solo lee y escribe filas de A y un fallo en B no afecta a A (extiende SEC-09 y SEC-12); **y** un job sobre un tenant sin la feature `management`, `suspended` o `canceled` no hace nada. |
| SEC-35 | 🔴 | **Dado** un tenant **sin** la feature `management`, **cuando** pide cualquier ruta de `/management/*`, **entonces** recibe 403 `FEATURE_NOT_AVAILABLE`; **y** la suite enumera las rutas del registro y falla si alguna ruta de gestión no pasa por `requireFeature('management')`. |

#### Inmutabilidad y consistencia del libro

| ID | Prioridad | Caso |
|---|---|---|
| SEC-22 | 🔴 | **Dado** el libro con datos, **cuando** se intenta `UPDATE`, `DELETE` o `TRUNCATE` sobre `LedgerTransaction`, `LedgerEntry` o `PaymentAllocation` con el rol `app`, **entonces** falla con `42501`; **y** con `migrator` fallan los triggers de inmutabilidad; **y** `SettlementLine` de una liquidación emitida no se puede modificar ni borrar; **y** no existe ningún endpoint que cree, edite o borre asientos. |
| SEC-23 | 🔴 | **Dado** una transacción cuyos movimientos no balancean **en alguna moneda** (aunque la suma total en pesos y dólares dé cero), tiene un solo movimiento, un monto ≤ 0 o un movimiento cuya moneda no es la de su cuenta, **cuando** se intenta confirmar, **entonces** la base la rechaza (trigger diferido) y el servicio la rechaza antes de insertar; **y** no se pueden agregar movimientos a una transacción ya confirmada (aunque queden balanceados). |
| SEC-36 | 🔴 | **Dado** una secuencia aleatoria de operaciones (cuotas, cobros totales y parciales, reversas, gastos, liquidaciones, retiros, depósitos, ajustes), **cuando** termina, **entonces** se cumplen los invariantes INV-01 a INV-13 de `modelo-datos.md` §8.9 (balance por moneda, saldos = suma de movimientos, `1.4` = `2.2` sin cobros, cobertura de terceros, honorarios acumulados iguales en uno o varios pagos, `paidAmount` coherente), con muchas semillas (pruebas basadas en propiedades). |
| SEC-37 | 🔴 | **Dado** una transacción ya revertida, **cuando** se intenta revertir de nuevo (misma o distinta clave), revertir una reversa, o revertir un cobro con partes en una liquidación emitida, **entonces** se rechaza con 409 (`ALREADY_REVERSED`, `REVERSAL_NOT_ALLOWED`, `IN_ISSUED_SETTLEMENT`); **y** una reversa válida deja el saldo neto de esa transacción en cero y conserva ambas (L22). |

#### Idempotencia

| ID | Prioridad | Caso |
|---|---|---|
| SEC-27 | 🔴 | **Dado** un cobro con una `Idempotency-Key`, **cuando** se envía dos veces, o dos veces **en paralelo**, **entonces** hay un solo `LeasePayment`, un solo asiento, un solo recibo y un solo número consumido; la segunda respuesta es 200 con el mismo cobro; con la misma clave y otro cuerpo, 409 `IDEMPOTENCY_CONFLICT`. Lo mismo para pagos de liquidación, gastos, traspasos y depósitos. La clave de un tenant no choca con la de otro. |
| SEC-28 | 🔴 | **Dado** el job `installments-generate`, **cuando** corre dos veces, desde dos réplicas a la vez, o tras una caída de varios meses, **entonces** no hay cuotas ni asientos duplicados; con `FakeClock`, la cuota de un mes se emite al empezar ese mes en la zona horaria del tenant (Córdoba y São Paulo), nunca antes. |

#### Permisos por rol

| ID | Prioridad | Caso |
|---|---|---|
| SEC-29 | 🔴 | **Dado** cada rol, **cuando** pide cada ruta de gestión, **entonces** se cumple la matriz de «Permisos por rol» de `arquitectura.md`: un `agent` no activa contratos, no revierte, no emite ni paga liquidaciones, no ve el libro ni la cuenta del propietario, no ve el CBU ni los documentos de identidad, y **solo cobra si `agentsCanCollect = true`**; un `admin` no retira honorarios ni revierte el pago de una liquidación ni cambia la configuración; solo el `owner` hace esas tres cosas. Se verifica por ruta y rol (matriz generada). |
| SEC-38 | 🟠 | **Dado** un `agent`, **cuando** pide una persona o una lista de personas, **entonces** el CBU y el alias no viajan; para `owner` y `admin` la lista los devuelve enmascarados y el detalle completos; nunca aparecen en logs, `AuditLog` ni outbox. **Residuo aceptado (O-25):** el `agent` distingue un 409 de un 201 al dar de alta (revela que un documento existe, sin saber de quién); queda acotado por el tope de 30 altas por hora y por usuario. |

#### Documentos privados (R2)

| ID | Prioridad | Caso |
|---|---|---|
| SEC-24 | 🔴 | **Dado** un documento, **cuando** se pide su enlace, **entonces** la API emite una URL firmada que vence a los **5 minutos**; usada pasado el vencimiento (con `FakeClock` y la firma de prueba) o con la firma alterada, es rechazada; no existe ninguna URL pública estable del archivo; el enlace fuerza descarga (`Content-Disposition: attachment`) y emitirlo deja `AuditLog` con el id del documento. |
| SEC-25 | 🔴 | **Dado** un usuario del tenant A, **cuando** pide el enlace o el contenido de un documento del tenant B (por id, o pasando como `ownerId` un contrato de B), **entonces** recibe 404; **y** ninguna ruta acepta una `storageKey` del cliente; **y** la base rechaza un `Document` cuya clave no sea `tenants/<su tenantId>/documents/<id>` (`CHECK`); **y** el worker, al adjuntar un PDF, solo lee claves del tenant del job. |
| SEC-26 | 🔴 | **Dado** una subida, **cuando** el archivo no es PDF, JPEG o PNG según sus **primeros bytes** (aunque la extensión o el tipo declarado digan otra cosa), supera los 10 MB, o el nombre contiene `../`, barras o caracteres de control, **entonces** se rechaza (422 `DOCUMENT_TYPE_NOT_ALLOWED` o 413 `DOCUMENT_TOO_LARGE`) o el nombre se sanea, y no queda ningún objeto en R2 ni `Document` `available`. |
| SEC-39 | 🟠 | **Dado** el bucket de documentos, **cuando** se revisa la configuración y el código, **entonces** no hay acceso público, ni dominio personalizado, ni `r2.dev`, y ninguna respuesta de la API incluye la URL base del bucket ni una clave de objeto. |

#### Datos personales, exportación e importación

| ID | Prioridad | Caso |
|---|---|---|
| SEC-30 | 🔴 | **Dado** datos de prueba marcados (nombres, DNI, CUIT, CBU, emails, teléfonos, domicilios y nombres de archivo), **cuando** se ejecutan todos los flujos de gestión (alta, cobro, reversa, liquidación con email, importación, error forzado), **entonces** ningún `LedgerTransaction`/`LedgerEntry`, `OutboxJob`, `AuditLog`, `ErrorLog`, `Alert.data` ni línea de log contiene esos valores; el outbox solo guarda IDs y una etiqueta (la validación del outbox rechaza las claves que sugieren datos personales); las ediciones de `Person` auditan solo los **nombres de los campos** cambiados. Extiende SEC-08. |
| SEC-31 | 🟠 | **Dado** una importación, **cuando** el archivo supera 5 MB o 5.000 filas, es un `.xlsx` con fórmulas, macros, vínculos externos o un zip que se expande de más (*zip bomb*), o una hoja desconocida, **entonces** se rechaza (413 o 422) sin evaluar nada; las filas con error guardan solo códigos, no valores; el mismo archivo no se importa dos veces; y los datos de las filas se vacían a los 7 días. |
| SEC-32 | 🔴 | **Dado** una exportación CSV (libro, morosidad, contratos vigentes), **cuando** una celda de texto (nombre de persona, descripción de línea, referencia) empieza con `=`, `+`, `-`, `@`, tabulación o retorno de carro, **entonces** se exporta con una comilla simple delante y los campos con comas, comillas o saltos de línea van entrecomillados; **y** abrir el archivo en una planilla no ejecuta nada; **y** la exportación respeta el tope de 5 por hora y deja `AuditLog` con el rango y la cantidad de filas, sin datos personales. |

#### Dinero de terceros

| ID | Prioridad | Caso |
|---|---|---|
| SEC-40 | 🔴 | **Dado** una operación que mueve efectivo o banco de terceros (retiro de fondos propios, pago de un gasto, pago de una liquidación, traspaso), **cuando** dejaría los saldos positivos de `2.1`, `2.3`, `2.4` y `2.7` sin cobertura, **entonces** se rechaza con 409 `INSUFFICIENT_THIRD_PARTY_FUNDS` y no cambia nada; **y** un gasto de la inmobiliaria no se paga con una caja de terceros (422 `EXPENSE_CUSTODY_MISMATCH`); **y** un cobro de alquiler no entra a una caja propia (422 `CASH_ACCOUNT_CUSTODY_INVALID`); **y** una reversa que rompe la cobertura levanta `coverage_deficit`. |
| SEC-41 | 🔴 | **Dado** un cobro, una liquidación o un gasto, **cuando** cambia la moneda, **entonces** un contrato en USD no recibe un cobro en una caja de ARS (422 `CURRENCY_MISMATCH`) y ningún asiento mezcla monedas en una cuenta; un tenant con ARS y USD recibe liquidaciones separadas por moneda. |

### 6.6 Gestión inmobiliaria (D47): casos funcionales y no funcionales

| ID | Prioridad | Caso |
|---|---|---|
| FUN-16 | 🔴 | **Generación de cuotas (L15).** Con `FakeClock`, el día 1 a las 00:00 del `Tenant.timezone` se emite la cuota del mes (alquiler vigente + cargos − descuentos, asiento A); un minuto antes no. Línea variable o período parcial → borrador sin asiento. Caída de varios meses → genera los faltantes. Contrato `terminated` → no se generan cuotas posteriores. |
| FUN-17 | 🔴 | **Ajuste por índice (L16).** ICL anual (Ley 27.551) e IPC trimestral (DNU 70/2023): el nuevo monto es `redondeo(alquiler × nivel final / nivel inicial)`; **tres meses de 2 % dan 6,1208 %, no 6 %**; los ajustes se encadenan sobre el alquiler vigente; el cálculo de los casos de oro CO-01 y CO-02 coincide al centavo; un mes de 28 días no cambia la ventana. |
| FUN-18 | 🔴 | **Índice faltante.** Sin uno de los valores de la ventana el ajuste queda `pending_index` **sin monto**, la cuota del período no se genera y se alerta; al cargar el valor (manual o del proveedor) el ajuste pasa a `proposed` y se confirma; un valor `manual` no lo pisa el proveedor; si el índice cambia entre la vista previa y la confirmación, 409 `INDEX_CHANGED`. |
| FUN-19 | 🔴 | **Cobro e imputación (L17).** Cobro total, parcial, que cubre varias cuotas: se imputa a las cuotas más viejas primero, y dentro de cada una, el punitorio primero y luego las líneas por posición; Σ imputaciones = monto; `paidAmount` y estado de cada cuota correctos; deuda cero → 409 `NOTHING_TO_ALLOCATE`; exceso → 422 `PAYMENT_EXCEEDS_DEBT`. |
| FUN-20 | 🔴 | **Punitorios.** Tasa diaria en bp sobre el saldo vencido, simple, por días desde `interestFromDate`; con cobros parciales los días corren sobre el saldo restante; destino a la inmobiliaria (`4.4`) o al propietario (`2.1`); sin honorarios sobre punitorios; un cobro menor que los punitorios deja `lateFeeUnpaid`. Caso de oro CO-03. |
| FUN-21 | 🔴 | **Recibos.** Numeración correlativa por tenant sin saltos aun con cobros simultáneos y con reintentos; un cobro cuya transacción se revierte no consume número; un recibo anulado conserva su número y se imprime «ANULADO»; el PDF lleva la leyenda de comprobante interno y los importes coinciden al centavo con el cobro. |
| FUN-22 | 🔴 | **Liquidación (L18).** Cobrado − honorarios − gastos ± arrastre = neto, por propietario y moneda, con copropietarios (60/40) y un contrato por propietario o varios; borrador → emitida → pagada; los ítems no entran en dos liquidaciones; el PDF coincide al centavo; casos de oro CO-04 y CO-06. |
| FUN-23 | 🔴 | **Email de la liquidación.** Al emitir se encola **un** `OutboxJob` con solo el id; con el proveedor caído se envía cuando vuelve, **una sola vez**, con el PDF adjunto; sin email del propietario no hay envío y la pantalla avisa; «reenviar» crea otro job. Extiende FUN-02. |
| FUN-24 | 🔴 | **Honorarios y fondos propios (asiento E).** Los honorarios quedan en `2.7` y se reconocen como ingreso (`4.1`) recién al retirarlos; no se puede retirar más que `2.7` más los fondos propios en la caja, ni dejar sin cobertura a los terceros; solo el `owner` retira. |
| FUN-25 | 🟠 | **Gastos (L19).** A cargo del propietario (reparto por porcentaje), del inquilino (con cargo de reintegro en la próxima cuota) y de la inmobiliaria (`5.2`); el pago sale de la caja con la custodia correcta; entra a la liquidación como línea negativa. |
| FUN-26 | 🔴 | **Contrato en USD y depósito.** Cuotas, cobros, honorarios y liquidación en USD con cuentas en USD; el depósito entra a `2.3` en su moneda sin actualizarse (D47.6) y se devuelve (con parte al propietario por daños) con el asiento inverso; caso de oro CO-05. |
| FUN-27 | 🟠 | **Importación (L20).** Plantilla → vista previa con errores por fila → confirmación atómica; saldos iniciales como asientos de apertura que balancean con `3.1`; dos pasadas del mismo archivo no duplican; una falla a la mitad no deja nada. |
| FUN-28 | 🟠 | **Alertas (L21).** Mora, ajuste pendiente o propuesto, fin de contrato, propietario sin liquidar, borrador de cuota y cobertura; correr dos veces no duplica; se resuelven solas al cumplirse; el resumen por email es uno por día local y no lleva nombres. |
| FUN-29 | 🔴 | **Corrección por reversa (L22).** Cargar un cobro de 50.000 en vez de 500.000 → revertir y volver a cargar deja el historial completo, las cuotas y el recibo correctos y los saldos del propietario y de `2.7` sin diferencias; revertir un cobro ya liquidado crea una parte negativa para la próxima liquidación. |
| FUN-30 | 🔴 | **Casos de oro.** Los seis casos de [`gestion-casos-de-oro.md`](gestion-casos-de-oro.md) se ejecutan de punta a punta (API, worker y PDF) y coinciden **al centavo** con los saldos esperados; **validados por el contador antes de liberar** (D47.8b). |
| FUN-31 | 🟠 | **Reportes y exportación.** Morosidad y contratos vigentes coinciden con el libro; el CSV del libro diario suma débitos = créditos por moneda y se puede reconstruir el balance de comprobación. |
| FUN-32 | 🟠 | **Cuenta corriente.** El saldo de `1.4` por contrato y de `2.1` por propietario coincide con la suma de sus movimientos y con la deuda y el saldo a pagar de la interfaz. |
| FUN-33 | 🟠 | **Contratos.** Solo uno activo por inmueble y fechas (409 `CONTRACT_OVERLAP`); propietarios al firmar inmutables tras activar; el régimen condiciona índice y periodicidad; un borrador se puede borrar y uno activado no. |
| NF-07 | 🟠 | **Rendimiento de gestión.** Un tenant de 500 contratos y 5 años de historia: generación mensual en < 30 s, saldo de una cuenta y cuenta corriente con p95 < 300 ms, liquidación y su PDF en < 2 s, exportación del libro de un año por *streaming* sin cargar todo en memoria, importación de 5.000 filas en < 60 s. |
| NF-08 | 🟠 | **Accesibilidad de gestión.** Las pantallas G1 a G15 se recorren con teclado, con contraste AA y verificadas con axe; los importes se leen con formato local (`$ 1.234.567,89`, `US$ 800,00`). |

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
| R11 | Un error contable (supuesto mal tomado) rompe la confianza de una inmobiliaria | 2 | 3 | **6** | Libro inmutable, invariantes con pruebas de propiedades, casos de oro validados por contador, entorno de validación separado de staging (D47.8) |
| R12 | Fuga de datos personales sensibles (DNI, CBU, contratos) | 2 | 3 | **6** | RLS, sin acceso del superadmin, R2 privado, sin PII en outbox ni logs, revisión de seguridad con el circuito estricto de pagos |
| R13 | La fuente de índices cambia o se cae | 2 | 2 | 4 | Interfaz con fake, carga manual de respaldo, alerta si falta el valor, el ajuste nunca inventa un valor |
| R14 | Los pilotos no migran desde su planilla | 2 | 2 | 4 | Importador con vista previa (I15) y migración asistida en GM6 |
| R15 | Cambia la ley de alquileres | 2 | 2 | 4 | Régimen como dato del contrato; reglas por régimen en un solo lugar de `packages/shared` |
| R16 | Concurrencia: dos cobros o liquidaciones simultáneas sobre lo mismo | 2 | 3 | **6** | Bloqueo de filas, claves idempotentes, ítems de liquidación con una sola pertenencia (INV-12), pruebas con transacciones concurrentes |

---

## 8. Supuestos y pendientes

- **Aviso de incidentes:** verificar si la AAIP exige notificar brechas y en qué plazo.
- **RLS:** su costo en Sequelize (fijar `app.tenant_id` en cada transacción, mediante una transacción por request) se valida al implementar; el diseño lo asume como obligatorio.
- **Contraste AA con colores del tenant:** la validación al guardar puede obligar a ajustar colores de marca; se acuerda con el cliente en el onboarding.
- **Gestión (D47):** la validación contable (D47.6) y la fuente de índices son provisionales; el antivirus de documentos, el cierre de período y la retención de datos de gestión tras la baja (D11) son decisiones abiertas de `desarrollo/plan-gestion.md`.
