# SmartProp — Revisión adversarial (red-team) v0.1

> Día 9 de la guía: buscar contradicciones entre diagramas, requisitos olvidados, datos expuestos, casos límite, sobreingeniería y decisiones no fundamentadas. Corregir y registrar.
> Método: la IA recorrió `decisiones.md` (D1–D18), `diagramas.md`, `modelo-datos.md`, `arquitectura.md`, `seguridad-validacion.md` y el prototipo, buscando por texto los puntos donde una decisión posterior debió modificar una anterior.
> Las correcciones directas ya se aplicaron. Las que requieren una decisión del alumno se registran como **D19** en [`decisiones.md`](decisiones.md).

## Resumen

| Tipo | Hallazgos | Corregidos | Requieren decisión |
|---|---|---|---|
| Contradicciones entre documentos | 6 | 6 | 0 |
| Requisitos olvidados | 4 | 0 | 4 |
| Datos expuestos | 2 | 0 | 2 |
| Casos límite | 4 | 0 | 4 |
| Sobreingeniería para el MVP | 3 | 0 | 3 |
| Decisiones sin fundamento suficiente | 3 | 0 | 3 (validar con pilotos) |
| **Total** | **22** | **6** | **16** |

---

## 1. Contradicciones (corregidas)

| ID | Hallazgo | Dónde | Corrección aplicada |
|---|---|---|---|
| RT-01 | D1.4 decía que las traducciones se generaban con IA, pero D5 sacó toda la IA del MVP | `decisiones.md` D1.4 | Traducción manual en el MVP; IA en el plan Full |
| RT-02 | D1 y D4 listaban las variables de entorno sin `SITE_API_KEY`, agregada después en D17 | `decisiones.md` D1, D4 | Agregada en ambos |
| RT-03 | D8 decía "MapLibre o Leaflet", pero D17 eligió Leaflet | `decisiones.md` D8 | Leaflet con proveedor comercial |
| RT-04 | El código del panel bloqueado quedó como "402 o 403" en D15, L01 y diagramas | `decisiones.md` D15, `diagramas.md` L01 | **403 con código `SUBSCRIPTION_BLOCKED`** (402 es un código reservado y poco soportado) |
| RT-05 | El diagrama del envío de un lead (L03) no mostraba la firma HMAC del sitio, agregada en D17 | `diagramas.md` L03 | Firma agregada en la secuencia y en la validación |
| RT-06 | La partición diaria de eventos y el corte del día por zona horaria del tenant (D18) usaban la misma palabra "día" sin aclarar cuál | `modelo-datos.md` E05 | La partición es por fecha **UTC**; el resumen usa la zona horaria del tenant |

---

## 2. Requisitos olvidados

| ID | Hallazgo | Gravedad | Propuesta |
|---|---|---|---|
| RT-07 | **Banner de cookies cuando el tenant activa GA4, Pixel o GTM** (D3): está decidido que aparece, pero no hay componente, ni registro del consentimiento, ni bloqueo de esos scripts hasta que el visitante acepte | Alta (legal) | Componente de consentimiento propio en la plantilla: los scripts de terceros **no se cargan** hasta aceptar; la elección se guarda en una cookie propia (técnica, necesaria) |
| RT-08 | **Política de privacidad de los sitios:** los legales los aporta cada inmobiliaria (D1.5), pero tienen que mencionar la medición propia (D3), el uso de datos agregados (D13) y el formulario de leads (D6). Si cada cliente trae los suyos, pueden omitirlo | Alta (legal) | SmartProp provee una **plantilla base de política de privacidad** con esos puntos; la inmobiliaria la completa y la revisa con su asesor |
| RT-09 | **Emails del sistema:** se definieron los avisos de leads, pero no la lista completa (invitación, recuperación de contraseña, aviso de pago vencido, bloqueo, cambio de contraseña, confirmación al visitante) ni desde qué dominio sale cada uno | Media | Emails al **visitante y a la inmobiliaria sobre sus leads** → dominio de la inmobiliaria; emails **de la cuenta y la facturación de SmartProp** → dominio de SmartProp |
| RT-10 | **Cambio de dominio de un tenant** (por ejemplo, de `.com.ar` a `.com`): no hay flujo. Se perdería el posicionamiento ganado | Media | Flujo en el backoffice: el dominio anterior queda con redirección 301 permanente, se actualiza Search Console y el remitente de emails |

---

## 3. Datos expuestos

| ID | Hallazgo | Gravedad | Propuesta |
|---|---|---|---|
| RT-11 | **Registro de errores:** los mensajes y stacks pueden incluir datos personales (por ejemplo, un error de validación que repite el email ingresado). D17 filtra el cuerpo del request, pero no el mensaje | Media | Filtro también sobre mensaje y stack (patrones de email y teléfono) antes de guardar en `ErrorLog` |
| RT-12 | **Métricas en localidades chicas:** país + provincia + dispositivo + idioma + página de un único visitante del día en una localidad pequeña podría señalar a alguien conocido por la inmobiliaria | Baja | En el panel, ocultar celdas con menos de 3 visitantes únicos al cruzar geografía con otras dimensiones |

---

## 4. Casos límite

| ID | Caso | Problema | Propuesta |
|---|---|---|---|
| RT-13 | **Un agente se cambia de inmobiliaria** | `User.email` es único global y cada usuario pertenece a un solo tenant (D2): al desactivarlo en la inmobiliaria A, su email queda tomado y B no puede invitarlo | El email es único **entre usuarios activos**; al invitar un email de un usuario desactivado en otro tenant se crea un usuario nuevo, sin acceso a nada del anterior |
| RT-14 | **La inmobiliaria cambia de zona horaria** | Los resúmenes ya calculados quedaron cortados con la zona anterior | El cambio aplica **desde el día siguiente**; los resúmenes previos no se recalculan. Solo lo puede hacer el superadmin, con aviso |
| RT-15 | **Una propiedad cambia de moneda** después de publicada | El historial de precios y los días en el mercado mezclarían monedas | El cambio de moneda queda registrado en el historial; el dataset de mercado solo agrega precios de una misma moneda |
| RT-16 | **Pocas inmobiliarias en una zona** | Con 3 pilotos, casi ninguna celda del dataset de mercado llega a ≥3 inmobiliarias y ≥10 publicaciones (D13): el informe estaría vacío | Ver RT-17 |

---

## 5. Sobreingeniería para el MVP

| ID | Hallazgo | Por qué | Propuesta |
|---|---|---|---|
| RT-17 | **Construir el dataset de mercado en el MVP-A** (L06, D13) | Con 3 pilotos sus celdas no pasan los umbrales (RT-16). Como los resúmenes diarios son permanentes, el dataset se puede **calcular hacia atrás** cuando haya masa crítica sin perder nada | Sacarlo del MVP-A; implementarlo cuando haya ≥10 inmobiliarias en una misma región. El rol `aggregator` llega con él |
| RT-18 | **Automatizar todo el onboarding desde el primer cliente** (Vercel, Cloudflare, email, Search Console) | Son 4 integraciones con APIs externas para dar de alta a 3 pilotos. La automatización tiene sentido desde el cliente 5–10 | **Automatización progresiva:** el MVP-A automatiza base de datos, Vercel y variables; DNS, email y Search Console se hacen con una checklist guiada en el backoffice y se automatizan después. El smoke test sí es automático desde el inicio |
| RT-19 | **13 dimensiones en el resumen diario** | Cada dimensión multiplica las filas del resumen. Con poco tráfico no hay problema, pero varias combinaciones (sección × campaña × país) no se van a consultar | Mantenerlas (perderlas no se puede recuperar, D3), pero medir el tamaño de `MetricSummary` con los pilotos y revisar a los 3 meses |

> Se evaluaron y **no** se consideran sobreingeniería: las 7 capas de aislamiento (requisito crítico del alumno), las 2 réplicas de la API (permiten desplegar sin cortes), el outbox (sin él se pierden leads) y el i18n completo (decisión explícita del alumno, D5).

---

## 6. Decisiones sin fundamento suficiente (validar con los pilotos)

| ID | Supuesto | Dónde se usa | Cómo validarlo |
|---|---|---|---|
| RT-20 | ~3.000 visitas/mes por inmobiliaria y 5 eventos por visita | Volumen (D3), carga (D17), costos | Medir el tráfico actual de los sitios de los pilotos (si tienen) y los primeros 30 días |
| RT-21 | Cargar una propiedad lleva < 5 minutos | Criterio del MVP (D5), diseño del formulario (P3) | Prueba con usuarios reales de las 3 inmobiliarias, cronometrada |
| RT-22 | Precios de suscripción y setup | D14 | Preguntar disposición a pagar a los pilotos antes de fijarlos |

---

## 7. Pendientes que siguen abiertos de días anteriores

- ~~D1.3: ¿la página 410 muestra propiedades similares?~~ Resuelto (Día 10): solo el aviso.
- ~~D2: dominio definitivo de SmartProp.~~ Resuelto (Día 10): `smartbusiness.ar/smartprop`.
- Verificaciones externas: límites de Vercel, Resend, MapTiler, Railway; APIs de Search Console y Georef; aviso de incidentes ante la AAIP; texto oficial de los artículos de la Ley 25.326 y del CCyC citados.
