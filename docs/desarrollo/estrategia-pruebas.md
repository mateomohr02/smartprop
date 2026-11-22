# SmartProp — Estrategia de pruebas y verificación de flujos

> Qué se prueba, con qué herramienta, en qué entorno y cómo se demuestra que cada flujo del diseño funciona.
> Casos de aceptación de origen: `docs/seguridad-validacion.md` §6 (SEC, FUN, MET, NF). Flujos: `docs/diagramas.md` (L01–L13). Casos de uso: `docs/entrega/A1-A2-definicion.md` (UC-01–UC-16).

---

## 1. Pirámide

| Nivel | Herramienta | Qué cubre | Dónde vive | Cuándo corre |
|---|---|---|---|---|
| **Unitarias** | Vitest | Lógica pura de servicios y utilidades, schemas Zod (válido e inválido), máquinas de estado, clasificadores | Junto al código (`*.test.ts`) | Cada push |
| **Integración** | Vitest + Supertest + Testcontainers (Postgres 16 real, **RLS activo**, roles de DB reales) | Cada endpoint: caso feliz y cada error de L01; restricciones de DB; atomicidad del outbox; jobs | `apps/api/src/**/__tests__/*.int.test.ts` | Antes de integrar |
| **Contrato** | Vitest | Toda respuesta de la API se valida contra su DTO de `packages/shared`; el sitio y el panel compilan contra los mismos tipos | `apps/api/src/**/__tests__/*.contract.test.ts` | Antes de integrar |
| **Aislamiento** | Vitest + Supertest, generada | Acceso cruzado entre tenants por **todas** las rutas, jobs, exportaciones, superadmin y RLS sin contexto | `apps/api/test/isolation/` | Antes de integrar (**bloqueante**) |
| **E2E** | Playwright | Casos de uso completos atravesando sitio, API, worker y panel, con 2 tenants | `tests/e2e/` | Antes de integrar (los del hito) · nocturno (todos) |
| **Carga** | k6 | NF-01 | `tests/load/` | Nocturno (humo) · M11 (completo) |
| **Calidad web** | Lighthouse CI + axe (dentro de Playwright) | NF-02, NF-03, NF-05 | `tests/e2e/quality/` | Cierre de hito |
| **Recuperación** | Script | NF-04: restaurar el último backup en una base nueva y verificar conteos | `scripts/restore-drill.sh` | Mensual y en M11 |

---

## 2. Entorno de pruebas

**Docker Compose de pruebas** (lo arma platform-engineer en M0):

| Servicio | Para qué |
|---|---|
| `postgres` | Postgres 16 con `unaccent` y `pg_trgm`; roles `app`, `migrator`, `readonly` |
| `api` + `worker` | Mismo código, dos procesos |
| `site-a` / `site-b` | Dos instancias de `apps/site` con `TENANT_ID` distintos (puertos 3001 y 3002) |
| `smartprop` | Panel, backoffice y sitio comercial (puerto 3000) |
| `mailpit` | Recibe los emails (SMTP) para que las pruebas los lean |
| `fakes` | Servidor de fakes: Mercado Pago (suscripciones y webhooks firmados), Vercel API, Cloudinary (firma y subida), Georef (snapshot), Resend |

**Reglas**
- Ninguna prueba llama a un servicio real. Cada integración tiene su interfaz con implementación real y falsa.
- **Turnstile** usa las claves de prueba públicas de Cloudflare (una que siempre pasa y otra que siempre falla).
- **Reloj:** toda lógica que dependa de la hora usa `Clock`. En el entorno de pruebas la API acepta mover el reloj por un endpoint interno **habilitado solo con `NODE_ENV=test`** (nunca en otro entorno). Así se prueban cortes de día por zona horaria, plazos de suscripción (días 7, 15, 30, 180) y retenciones.
- **Worker controlable:** en pruebas el worker corre "una pasada" a pedido (`runOnce`) para que los E2E no dependan de tiempos de espera.
- **Seed de prueba** (siempre el mismo):
  - Tenant **A** · "Inmobiliaria Alfa" · `America/Argentina/Cordoba` · plan **Premium** · idiomas ES + PT.
  - Tenant **B** · "Inmobiliaria Beta" · `America/Sao_Paulo` · plan **Base** · solo ES.
  - Por tenant: un owner, un admin, un agente; 5 publicaciones en distintos estados; ubicaciones de Crespo.
  - Un superadmin con 2FA (secreto TOTP de prueba).
- Los datos de prueba con información personal usan dominios reservados (`@example.com`) y teléfonos ficticios.

---

## 3. Cobertura mínima

| Área | Mínimo |
|---|---|
| Servicios de la API | 80 % de líneas |
| Máquinas de estado (publicación L02, lead L04, suscripción L11), clasificador de canal, filtros anti-bots, corte de día por zona horaria, deduplicación de contactos, verificación HMAC y de webhooks | **100 % de ramas** |
| Schemas de `packages/shared` | Un caso válido y uno inválido por regla |

La cobertura no reemplaza a la matriz: una rama del diagrama sin prueba E2E es un hueco aunque la cobertura sea alta.

---

## 4. Unitarias obligatorias

| Módulo | Qué probar |
|---|---|
| Publicación | Todas las transiciones válidas de L02 y el rechazo de las inválidas (cerrada → publicada) |
| Lead | Transiciones de L04; `lost` exige motivo; `firstResponseAt` se fija una sola vez |
| Suscripción | Estado según días de atraso (0, 7, 15, 30, 180) y vuelta a `active` al pagar |
| Contactos | Normalización de email y teléfono (E.164); deduplicación por tenant |
| Métricas | Clasificador canal/plataforma/campaña (UTM, `gclid`, `ttclid`, referrers de IA, sin señal → `direct`); `visitorDayHash` cambia con la sal diaria; corte de día por zona horaria; rangos de búsqueda |
| Anti-bots | Cada una de las 6 capas por separado |
| Seguridad | Firma y verificación HMAC con timestamp vencido; verificación de firma de Mercado Pago; filtro de datos personales en `ErrorLog` |
| Plan | `requireFeature` con `featuresSnapshot` y add-ons |
| Dinero | Enteros en unidad mínima; formato por moneda |
| Onboarding | Fusión de SPF existente con el `include` nuevo; progreso idempotente por paso |
| Sitio | Contraste AA de los colores del tema; slugs por idioma |

---

## 5. Suite de aislamiento (bloqueante)

Detalle de implementación en la skill `smartprop-aislamiento`. Resumen:

| ID | Prueba |
|---|---|
| SEC-01 | Para **cada ruta registrada** del panel con un recurso: un usuario de A pide un recurso de B → 404, sin datos de B en el cuerpo. Las rutas de listado nunca devuelven filas de B. La suite **se genera** a partir del registro de rutas: una ruta nueva sin caso de aislamiento hace fallar la suite |
| SEC-02 | Request público firmado con la clave de A declarando `TENANT_ID` de B → 401 |
| SEC-09 | Cada job del worker para A solo lee y escribe filas de A |
| SEC-10 | Con el rol `app` y sin `app.tenant_id`, toda tabla de tenant devuelve 0 filas |
| SEC-11 | El superadmin no obtiene filas de `Contact`, `Lead`, `LeadActivity`, `Visit`, `Consent` |
| SEC-12 | Un job `system` que recorre tenants solo toca el tenant de cada transacción |
| SEC-13 | Solo existen las cinco funciones `SECURITY DEFINER` de D20 ampliada; no ejecutables por `PUBLIC`; con clave inexistente, comodín o vacía devuelven 0 filas y nunca más de 1 |
| SEC-14 | Tokens de refresh, invitación y recuperación de A no tocan B; login con email inexistente indistinguible de contraseña incorrecta |
| — | Cada tabla nueva de tenant tiene política RLS: una prueba consulta el catálogo de Postgres y falla si una tabla con `tenantId` no tiene RLS con `FORCE` |

---

## 6. Catálogo E2E

Cada prueba E2E indica los casos de uso y las ramas de diagrama que recorre. **Una rama sin prueba es un hueco** (ver §7).

| ID | Flujo | UC | Diagramas y ramas |
|---|---|---|---|
| **E2E-01** | Visitante busca en el sitio de A → detalle → envía consulta → ve la confirmación → el lead aparece en el panel de A, no en el de B → Mailpit recibe el aviso a la inmobiliaria (remitente del dominio de A) y la confirmación al visitante en **< 1 minuto** | UC-01, UC-02 | L03 (válido, contacto nuevo); L05 (`property_view`, `lead_submit`) |
| E2E-01b | Mismo email consulta dos veces la misma publicación → un contacto, un lead, dos actividades | UC-02 | L03 (contacto existente) |
| E2E-01c | Formulario con honeypot completo → respuesta 200 simulada, ningún lead creado, rechazo contado | UC-02 | L03 (sospecha de bot) |
| E2E-01d | API caída al enviar → el sitio muestra WhatsApp y teléfono | UC-02 | L03 (fallo) |
| E2E-01e | Proveedor de email caído → lead guardado; al volver, un solo email | UC-02 | L03 (falla el proveedor) |
| **E2E-02** | Agente carga propiedad → publica → aparece en el listado, el mapa y el sitemap de A tras la revalidación → la pausa (404, fuera del sitemap) → la reactiva → la marca vendida (410, fuera del sitemap) → intentar reabrirla falla | UC-05, UC-06 | L02 (todas las transiciones); L08 |
| E2E-02b | Publicar con datos faltantes → errores por campo, no se publica | UC-05 | L02 (validación) |
| **E2E-03** | Lead: contactar → agendar visita → visitado → negociando → perdido con motivo → reabrir → ganado; carga manual de una consulta de WhatsApp | UC-07, UC-08 | L04 (todas las transiciones) |
| **E2E-04** | Login: credenciales inválidas (mensaje genérico) · bloqueo tras intentos · superadmin con 2FA → `/admin` · agente → `/panel` · usuario desactivado → sin acceso · agente intenta eliminar una publicación → 403 | UC-04 | L12 (todas las ramas); L01 (401, 403) |
| **E2E-05** | Superadmin edita el borrador de A → vista previa → publica → el sitio de A cambia, el de B no → vuelve a la versión anterior | UC-14 | L07 |
| **E2E-06** | Ciclo de suscripción con reloj: falla el cobro → día 7 panel solo con pantalla de pago (sitio online, leads por email) → día 15 sitio en 503 → pago → todo vuelve a `active`; webhook con firma inválida → sin cambios; webhook perdido → la conciliación diaria lo corrige | UC-12 | L11; L01 (`SUBSCRIPTION_BLOCKED`) |
| **E2E-07** | Navegación en el sitio de A con UTM de Instagram y con referrer de ChatGPT → user-agent de bot no cuenta → recargas repetidas cuentan una vez → evento a las 23:30 hora local de A y de B cae en el día correcto de cada uno → pasada del job nocturno → el panel de A muestra visitas, canal, plataforma y demanda insatisfecha; el de B no ve nada de A | UC-01, UC-09 | L05 (todas las ramas); L06 |
| **E2E-08** | Agente crea un barrio nuevo → lo usa al instante → el superadmin lo fusiona → la publicación queda en el barrio correcto y la búsqueda por el nombre viejo sigue funcionando | UC-05, UC-15 | L13 |
| **E2E-09** | Sitio de A en portugués: una publicación sin traducción aprobada no aparece en el listado ni en el sitemap PT; aprobada, sí | UC-01 | D1.4 |
| **E2E-10** | Plan Base (B): métricas segmentadas bloqueadas, top 5 de búsquedas visible · Plan Premium (A): todo visible · blog: nota publicada, lectura y compartido contados; un nodo no permitido no se renderiza | UC-09, UC-03 | L01 (`requireFeature`) |
| **E2E-11** | Sitio comercial: planes con ambos precios de setup · login desde el link del sitio de la inmobiliaria | UC-04 | — |
| **E2E-12** | Onboarding contra los fakes: alta del tenant → vista previa protegida → interrupción a mitad y re-ejecución sin duplicados → dominio → smoke test verde → `active` | UC-13 | L09 |
| **E2E-13** | Liberación: pilotos en `main`, resto en `release`; smoke test fallido → rollback (contra el fake de Vercel) | UC-16 | L10 |
| **E2E-14** | Navegación por la UI intentando IDs del otro tenant (URL editada) → 404 en el panel | — | SEC-01 desde la interfaz |
| **E2E-Q** | Calidad: viewport móvil sin desborde horizontal, axe sin errores graves en S1–S3, P1–P4, B2; Lighthouse ≥ 90 en S1 y S3 | — | NF-02, 03, 05 |

---

## 7. Cómo se verifica cada flujo

1. **Mapa de ramas:** para cada diagrama L01–L13, `matriz-trazabilidad.md` lista sus ramas (cada flecha con condición, cada estado y cada transición, cada `alt` de las secuencias) y la prueba que la recorre.
2. **Regla de cierre:** un hito no se cierra si alguna rama de los diagramas de su alcance no tiene prueba verde.
3. **Errores primero:** de cada diagrama se prueban también los caminos de error y de reintento (outbox, webhook, revalidación, onboarding interrumpido), no solo el feliz.
4. **Dos tenants siempre:** todo E2E corre con A y B activos y verifica, además de lo esperado en A, que **B no cambió**.
5. **Verificación visual:** las pantallas implementadas se comparan con `docs/prototipo/index.html` (mismas secciones, estados y textos clave). Las diferencias se reportan; no se "arreglan" cambiando el prototipo.
6. **Verificación manual guiada:** en cada demo de hito, el humano recorre los casos de uso del hito con el guion del orquestador.

### Aserciones de latencia de las métricas en tiempo real (`pnpm test:perf`)

Las lecturas del panel que agregan el día en curso en vivo (`overview`, `traffic`, embudo, demanda insatisfecha, `GET /listings` con «Visitas 30d» y `GET /metrics/posts`) tienen aserciones de **p95 < 300 ms** en `apps/api/test/perf/metrics-realtime-latency.perf.test.ts`, incluido el **peor caso** (cron caído, ningún marcador y rango de 366 días: el tope de 7 días abiertos acota el costo). Dentro de `pnpm test:integration` corren decenas de bases en paralelo y el tiempo de pared no es confiable (y el reporter estricto prohíbe pruebas saltadas), así que esas aserciones viven en su propio gate, `pnpm test:perf` (`vitest.perf.config.ts`, una base a la vez), y **se ejecutan en el gate de carga de M11 (k6)**, no en el de integración ni en el CI de cada push. El `EXPLAIN` del plan (particiones podadas, índice por tenant), que es determinista, corre siempre en `test/integration/metrics-realtime-perf.int.test.ts`. Referencia medida (1.500 eventos/día en el tenant, 50.000/día en otro): lecturas normales p95 de 35 a 100 ms; peor caso de 366 días p95 de 40 a 220 ms.

---

## 8. Reglas para los agentes

- Una prueba que falla **no se borra, no se saltea ni se relaja**. Si el agente cree que la prueba está mal, lo reporta con evidencia y el orquestador decide.
- No se mockea la base de datos en las pruebas de integración ni de aislamiento: Postgres real con RLS.
- Toda prueba E2E nueva se agrega a la matriz en la misma tarea.
- Las pruebas no dependen del orden ni de esperas fijas: usan `runOnce` del worker y el reloj de prueba.
- **`test.fail` (D21):** solo con un bug reportado. Cada uso lleva un comentario con el **ID del bug y la fecha**, y la fila de `matriz-trazabilidad.md` queda en 🟥. **Prohibido** en `apps/api/test/isolation/**` y en cualquier caso SEC bloqueante. **Ningún hito se cierra con un `test.fail` presente**: `pnpm check:test-fail` (también en CI) falla si encuentra uno sin ID y fecha, en un lugar prohibido, o con la opción de cierre de hito. Cuando el bug se corrige se quita la marca (Playwright avisa si la prueba empieza a pasar).
