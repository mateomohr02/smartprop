# B.1 · Cómo se trabajó con la IA

| Campo | Detalle |
|---|---|
| Herramienta | Claude Code (aplicación de escritorio, pestaña Code) |
| Modelo | Claude Opus 5.5 (`claude-opus-5-5`) |
| Período | 7 al 9 de noviembre de 2026 (días 1 a 10 de la guía) |
| Contexto aportado | Visión del proyecto, descripción comercial, especificación del panel, presentación del MVP, skills propias de backend y frontend, sitio de Smart Business, código del v2, guía de la consigna |
| No compartido | Credenciales y datos de clientes reales |
| Método | Prompt inicial estructurado ([ROL], [CONTEXTO], [OBJETIVO], [RESTRICCIONES], [FORMATO]) con la restricción explícita *"No asumas que todo lo que está planteado es la mejor forma de solucionarlo"*. Las decisiones se discutieron **una a una**; cada propuesta de la IA quedó registrada con la decisión humana, su motivo y su verificación |
| Artefactos | `docs/decisiones.md` (20 decisiones), `docs/diagramas.md` (13), `docs/modelo-datos.md` (7), `docs/arquitectura.md` (4), `docs/seguridad-validacion.md`, `docs/red-team.md`, `docs/gestion-inmobiliaria.md`, prototipo HTML, `CLAUDE.md`, y este expediente (`COWORK.md`) |

## Casos destacados

La guía pide ejemplos de propuestas aceptadas, modificadas y rechazadas. Se dieron naturalmente; estos son los más representativos (detalle en B.4).

| Resultado | Decisión | Qué propuso la IA | Qué decidió el alumno y por qué |
|---|---|---|---|
| **Rechazada** | D14 · Urgencia comercial | Propuesta con validez de 7 días o Programa Fundadores, en lugar del descuento en llamada, por riesgo de pérdida de confianza en un mercado chico | Mantiene el **descuento en llamada**; la IA agregó resguardos (precio sin descuento real, regla igual para todos, ambos precios publicados) |
| **Rechazada** | D17 · Monitoreo de errores | Sentry | **Registro de errores nativo**; la IA diseñó la alternativa y registró su limitación |
| **Rechazada** | D1.3 · Propiedad vendida | Mostrar propiedades similares en la página 410 | **Solo el aviso** de que no está disponible |
| **Modificada** | D1 · Despliegue de sitios | App única multi-tenant por dominio | **Un despliegue por cliente**; la IA lo reformuló como "plantilla única sin forks, personalización como dato", con canary |
| **Modificada** | D2 · Aplicaciones | Panel como app propia | **Panel integrado al sitio comercial** de Smart Business |
| **Modificada** | D17 · Emails y mapas | Emails desde un dominio de SmartProp; MapLibre | **Emails desde el dominio de cada inmobiliaria**, configurados en el onboarding; **Leaflet**, ya usado en el v2 |
| **Modificada** | D18 · Aislamiento y zona horaria | RLS solo en tablas con datos personales; días en hora de Argentina | **Aislamiento como requisito crítico** (RLS en todas las tablas, 7 capas); **zona horaria de cada inmobiliaria** |
| **Modificada** | D5 · Alcance | Blog y mapa en fase 2; administración de alquileres como producto aparte | Blog, mapa e i18n en el MVP; gestión inmobiliaria investigada y documentada para una etapa posterior |
| **Aceptada** | D4 · Monorepo | pnpm + Turborepo con schemas Zod compartidos | Aceptada; el alumno pidió detallar el despliegue por tandas |
| **Aceptada** | D12 · Inmueble vs publicación | Separar `Property` de `Listing` | Aceptada, integrando el flag "desactivar" del panel actual como estado `paused` |
| **Aceptada** | D19 · Revisión adversarial | 22 hallazgos, incluidas autocorrecciones de la IA | Aceptada completa |
| **Corrección del alumno a la IA** | D9 · Ubicaciones | La IA asumió que eran por inmobiliaria | El alumno aclaró que **ya eran globales**; la IA reformuló el riesgo |
| **Corrección del alumno a la IA** | D1.5 · Dominio | Sitios provisorios en subdominios de Smart Business | **Ningún despliegue sin dominio propio** |
| **La IA no sabía y lo dijo** | D3, D11, D13 | Aspectos legales (cookies, retención, uso de datos) | La IA investigó, citó fuentes, marcó qué **no pudo verificar** contra el texto oficial y recomendó revisión legal |

# B.2 · Prompts representativos (textuales)

Mensajes del alumno copiados **textualmente** de la conversación (con su ortografía original). Muestran cómo se condujo el trabajo: restricciones, pedidos de investigación, correcciones a la IA y decisiones propias.

| # | Fecha / etapa | Prompt del alumno (textual) | Qué produjo |
|---|---|---|---|
| 1 | 07/11 · Día 1 | "[ROL] Actúa como un ingeniero en sistemas senior especializado en sistemas web para inmobiliarias. [CONEXTO] Tengo en mente desarrollar un software para inmobiliarias que solucione los siguientes aspectos de negocio: facilidad del acceso a sus catálogos, centralización de métricas, gestión de propiedades, gestión de leads, etc. […] [OBJETIVO] Obtén contexto y define conmigo los aspectos técnicos y de negocio para SmartProp en base al documento con la consigna. [RESTRICCIONES] No asumas que todo lo que está planteado es la mejor forma de solucionarlo. Si crees que hay otra forma mejor para llevar a cabo cierta función me lo planteás. [FORMATO] Trabajaremos sobre dos documentos: un .docx para presentar y un .md para luego usar como guía para el desarrollo." | Relevamiento de contexto y 8 críticas al planteo original (entrada 1.1) |
| 2 | 07/11 · Día 1 | "Las discutimos una a una" | Método de trabajo: cada decisión se discutió por separado |
| 3 | 07/11 · D1 | "Quiero mantener la opción A. Creo que es un agregado al servicio que por mi parte es fácil de automatizar, no requiere que el cliente tenga que sentarse a ver cómo se modifica qué parte (se ahorra el aprendizaje y obtiene la solución). […]" | Propuesta de la IA modificada: un deploy por cliente sin forks (D1) |
| 4 | 07/11 · D1.1 | "Y si un cliente quiere desactivar una sección o cotizar una feature nueva que se haría para su plantilla?" | Secciones configurables, feature flags y slots (D1.1) |
| 5 | 08/11 · D2 | "El panel será accesible desde la página de smartprop (osea la de mi negocio). Desde el sitio de la inmobiliaria sólo habrá un link de redireccionamiento a la página de smartprop. […]" | Panel integrado al sitio comercial (D2) |
| 6 | 08/11 · D3 | "Quiero ir por la opción B para los eventos: Eventos Propios. Pero me parece imprescindible el filtrado de los bots. Averigüa si con este enfoque es necesario el banner de cookies." | Investigación legal y diseño de medición sin tocar el dispositivo (D3) |
| 7 | 09/11 · D5 | "Lo que si quiero agregar en el MVP es la gestión de propiedades: compras/ventas, alquileres, contratos, ventas, comisiones, gastos, etc. Y me parece muy importante que este aspecto sea completo. Investigá sobre sistemas de gestion de inmuebles e identifica aspectos clave […]" | Relevamiento de software de gestión y 17 módulos (D5) |
| 8 | 09/11 · Gestión | "Voy a ser sincero no tengo ni idea de la parte contable. Necesito que busques la mejor forma de solucionar todo esto." | Diseño contable de partida doble explicado para no contadores (Anexo 2) |
| 9 | 09/11 · D13 | "Bueno hagamos que puedan exportar pero yo también quiero ser propietario de estos datos, son información de la que puedo capitalizar en algún futuro: Analisis de mercado, etc. Obviamente se puede anonimizar" | Encuadre legal: licencia sobre datos agregados en lugar de propiedad (D13) |
| 10 | 09/11 · D14 | "Descuento en llamada" | Propuesta de la IA rechazada; la IA agregó resguardos (D14) |
| 11 | 09/11 · D17 | "Había implementado Leaflet en su momento, es viable esta opción para los mapas? Los mails deben ser enviados desde el dominio de la inmobiliaria. […] Analiza el balance de carga ya que es algo que debemos atacar desde el momento 0." | Leaflet, emails por dominio del tenant y análisis de escalabilidad (D17) |
| 12 | 09/11 · D18 | "Debe ser en el horario de la región de la inmobiliaria. También debe ser configuración inicial. La información por tenante debe estar bien segmentada. Es muy importante que no se pueda acceder a información de otros tenantes." | Zona horaria por tenant y aislamiento en 7 capas (D18) |
| 13 | 09/11 · Día 10 | "No se puede hacer deploy de una inmobiliaria sin su propio dominio." | Corrección a la IA: se eliminan los sitios provisorios (D1.5) |

# B.3 · Evolución de los artefactos

La guía pide mostrar el antes y el después de los artefactos relevantes. Las imágenes de los diagramas se regeneraron en su lugar (no se conservaron las versiones intermedias como archivos), por lo que la evolución se documenta por texto, con la versión vigente identificada como **v1.0 del diseño**.

| Artefacto | Antes | Después | Motivo | Registro |
|---|---|---|---|---|
| Modelo de datos | Modelo v2 (25 modelos Sequelize): `Property` mezclaba inmueble y aviso; catálogos por tenant; métricas en tablas de tipos | 14 cambios: `Property` + `Listing`, catálogos globales, `PropertyMedia`, enums en código, `AuditLog`, outbox, RLS | D12, D16, D18 | A.5 §2 (tabla "Cambios respecto del modelo v2") |
| Despliegue de sitios | Template clonado por cliente, sin reglas | Plantilla única sin forks, personalización como dato, canary | D1 | Entrada 1.2 |
| A02 · Contenedores | API en una instancia, acceso directo | API con 2 réplicas detrás de Cloudflare | D17 (balanceo) | Entrada 6.2 |
| E01 · Tenencia | `Tenant` sin zona horaria | `Tenant.timezone` | D18 | Entrada 8.2 |
| L01 · Request a la API | Panel bloqueado con código 402 o 403 | 403 `SUBSCRIPTION_BLOCKED` | RT-04 | Entrada 9.1 |
| L03 · Envío de un lead | Sin firma del sitio | Firma HMAC por tenant | RT-05 | Entrada 9.1 |
| L06 · Resumen nocturno | Cron por tenant sin zona horaria | 03:00 hora local de cada tenant | D18 | Entrada 8.2 |
| L09 · Onboarding | Deploy en un subdominio provisorio | Vista previa protegida; sin producción sin dominio propio | Corrección del alumno | Entrada 10.1 |
| Prototipo | 11 pantallas con desborde horizontal en móvil; S4 con propiedades similares | Sin desbordes; S4 solo con el aviso; URLs `smartbusiness.ar/smartprop` | Verificación y D1.3 | Entradas 7.1 y 10.1 |
| Este documento | Diagramas de secuencia ilegibles en página vertical | Páginas horizontales y diagramas altos en partes | Revisión visual | Entrada 10.2 |
| Seguridad multi-tenant | RLS en todas las tablas sin regla para el superadmin ni para los jobs que recorren tenants | D20: roles `superadmin` y `system` acotados, sin acceso a datos personales; casos SEC-11 y SEC-12 | Revisión de `CLAUDE.md` | Entrada 11.1 |

# B.4 · Registro de intercambios (expediente completo)

*A continuación se transcribe el registro llevado durante el trabajo (`COWORK.md`).*

@@COWORK@@

# B.5 · Reflexión final

> Redactada por el alumno. La IA no intervino en este texto.

**1. ¿Qué aportó la IA?**

Aportó enfoques para solucionar algunos aspectos técnicos que no había considerado previamente. Como con las métricas. También me asesoró en tema legal para lograr un equilibrio entre lo que yo quería lograr y lo que puedo recolectar según nuestro marco legal.

**2. ¿Qué verificaste y cómo?**

Verifiqué algunas formas de solucionar ciertos aspectos del desarrollo más que nada. Por ejemplo, la implementación de TipTap que es una herramienta que desconocía que simplifica parte de la solución técnica. La forma de entender qué era fue también consultando a la IA.

**3. ¿Qué limitaciones detectaste?**

No pudo asesorarme del todo en un aspecto “gris” de mi sistema de almacenamiento de métricas. Y me recomendó asesorarme con un abogado. De todas formas, como era un aspecto que quizás implemente a futuro. Lo dejé fuera del MVP.

**4. ¿Qué decisiones tomaste en contra de la recomendación de la IA y por qué las sostenés?**

Me recomendó utilizar un manejador de errores de terceros que tiene costo. Por lo que lo descarté. Prefiero manejar errores de forma nativa.

**5. ¿Qué revisarías al programar?**

Revisaré: Pagos, Webhooks, Persistencia y Auth de Sesiones. Aunque seguramente también implemente test unitarios, y end to end.

# C · Auditoría antes de entregar

Checklist de la guía (sección 08.C), revisada contra los artefactos.

| Criterio | Estado | Evidencia |
|---|---|---|
| Los diagramas coinciden con los requisitos escritos y con las pantallas | ✔ Cumple | La revisión adversarial (A.8) encontró 6 contradicciones entre documentos y diagramas y las corrigió (RT-01 a RT-06). Cada diagrama y cada pantalla del prototipo referencian las decisiones que implementan |
| Cada decisión tecnológica importante se relaciona con una necesidad concreta | ✔ Cumple | Persistencia elegida a partir de consultas y garantías necesarias (A.5 §1); tecnologías candidatas con alternativas y motivo (A.3, D17) |
| Los orígenes, destinos, permisos y ciclos de vida de los datos están explicados | ✔ Cumple | 9 fichas de flujo con el formato de la sección 03 de la guía y diccionario con sensibilidad y retención por campo (A.5 §4–5); permisos y aislamiento (A.7 §2) |
| Las excepciones principales y los fallos previsibles tienen un tratamiento pensado | ✔ Cumple | Caminos de error en los diagramas de lógica (A.4); tabla de fallos previsibles (A.7 §5); outbox, reintentos y conciliación (D15, D16) |
| Las afirmaciones externas importantes están verificadas y citadas; las hipótesis están identificadas | ◐ Parcial | Las afirmaciones sobre proveedores y normativa están citadas con fuente; las que **no se pudieron verificar contra la fuente oficial** están marcadas "a verificar" (artículos de la Ley 25.326 y del CCyC, límites de planes de Vercel, Resend, MapTiler y Railway, aviso de incidentes a la AAIP). Supuestos de negocio listados en A.8 §6 |
| Queda claro qué fue propuesto por IA, qué modificó el alumno y qué sigue pendiente | ✔ Cumple | Cada decisión registra propuesta, decisión humana y motivo (Anexo 1); prompts textuales (B.2); evolución de artefactos (B.3); expediente por día (B.4); casos destacados (B.1); pendientes en A.8 §7 |

## Verificación de la consigna

Recorrido de cada exigencia de la guía contra el paquete entregado.

| Sección de la guía | Exigencia | Dónde se cumple | Estado |
|---|---|---|---|
| 01 · Consigna | Necesidad auténtica convertida en problema delimitado | A.1 | ✔ |
| 01 · Consigna | No se entrega código | Solo diseño; `CLAUDE.md` es guía, no código | ✔ |
| 02 · Alcance | Problema, usuarios y alcance | A.1 (perfiles, objetivos, inclusiones y exclusiones) | ✔ |
| 02 · Alcance | Requisitos, casos de uso, reglas y criterios de aceptación | A.2 (21 RF, 16 casos de uso, 13 reglas, 12 RNF) y A.7 §6 (38 casos) | ✔ |
| 02 · Alcance | Lógica: flujos, estados, secuencias, errores | A.4 (13 diagramas con caminos alternativos y errores) | ✔ |
| 02 · Alcance | Arquitectura, contratos e integraciones | A.3 (contexto, contenedores, componentes, límites de confianza, API v1, 11 tecnologías con alternativas) | ✔ |
| 02 · Alcance | Datos y movimiento de información | A.5 (diccionario, mapa de datos, 9 fichas de flujo) | ✔ |
| 02 · Alcance | Persistencia justificada (SQL, NoSQL, vectorial, grafo, archivos) | A.5 §1 | ✔ |
| 02 · Alcance | Seguridad y resguardo | A.7 (datos sensibles, permisos, 16 amenazas, backups, RPO/RTO, incidentes) | ✔ |
| 02 · Alcance | Interfaz y experiencia | A.6 y carpeta `wireframes/` (19 pantallas con estados) | ✔ |
| 02 · Alcance | Calidad y validación | A.7 §6–7 (casos de prueba y riesgos) | ✔ |
| 03 · Datos | Por flujo: origen, validación, transformación, destino, protección, fallos | A.5 §5.1 (formato exacto de la guía) | ✔ |
| 05 · Plan | Día 1: pedir a la IA preguntas para descubrir ambigüedades | Entrada 1.1 y preguntas al cierre de cada decisión | ✔ |
| 05 · Plan | Día 2: al menos dos enfoques comparados | D1 (3 opciones), D2, D3 (3 opciones) | ✔ |
| 05 · Plan | Día 9: crítica adversarial | A.8 (22 hallazgos) | ✔ |
| 05 · Plan | Ritual diario (qué cambió, por qué, qué duda queda) | Día 1 escrito en el momento; Días 2–10 redactados al consolidar a partir del registro, identificados como tales (B.4) | ◐ |
| 05 · Plan | Guardar versiones de los artefactos | Evolución por texto (B.3); versión vigente v1.0. Las imágenes intermedias no se conservaron | ◐ |
| 07 · Co-work | Herramienta, modelo, fecha, objetivo y contexto | B.1 y cada entrada de B.4 | ✔ |
| 07 · Co-work | Prompts representativos y su evolución | B.2 (13 prompts textuales) | ✔ |
| 07 · Co-work | Propuestas aceptadas, modificadas y rechazadas con motivo | B.1 (casos destacados) y Anexo 1 | ✔ |
| 07 · Co-work | Antes y después de artefactos | B.3 | ✔ |
| 07 · Co-work | Limitaciones y dudas | A.8 §6–7, "a verificar" en cada documento, B.5 | ✔ |
| 08 · Entrega | A: definición completa | Parte A | ✔ |
| 08 · Entrega | B: expediente y reflexión final | Parte B (reflexión redactada por el alumno) | ✔ |
| 08 · Entrega | C: auditoría | Esta sección | ✔ |
| 08 · Formato | PDF único ordenado + archivos editables | Documento + carpetas `diagramas/`, `modelo-datos/`, `wireframes/` con fuentes `.md` y `.html` | ✔ |
| 08 · Formato | Diagramas legibles | Diagramas anchos en páginas horizontales; altos divididos en partes; PNG en alta resolución en las carpetas | ✔ |
| 07 · Importante | No compartir credenciales ni datos personales con la IA | No se compartieron | ✔ |

## Pendientes al cierre del diseño

- **Validaciones externas:** revisión legal de los términos y condiciones, la política de privacidad y el uso de datos agregados; revisión contable de la etapa de gestión; límites y precios de los proveedores; disponibilidad de las APIs de Search Console y Georef.
- **Validaciones con los pilotos:** volumen de tráfico, tiempo de carga de una propiedad, precios.
