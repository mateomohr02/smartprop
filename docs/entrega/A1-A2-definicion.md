# A.1 · Problema, usuarios y alcance

## Problema

Las inmobiliarias chicas y regionales tienen un problema concreto para **mostrar sus propiedades**: dependen de portales de terceros o de sitios genéricos que no controlan, y eso se traduce en muchas consultas poco calificadas, agendas de visitas y conversaciones largas con prospectos que finalmente no compran ni alquilan. A la vez, **no tienen información para decidir**: no saben qué propiedades interesan, de dónde llegan sus consultas, qué buscan los visitantes que no encuentran ni cuánto tardan en responder.

**Consecuencias:** tiempo perdido en consultas sin intención real, inversión en publicidad sin saber si rinde, propiedades que tardan en venderse sin entender por qué, y dependencia de herramientas que no son propias.

## Propuesta

**SmartProp** es un producto SaaS de Smart Business que le da a cada inmobiliaria:
1. **Un sitio web propio**, en su dominio, profesional, rápido y optimizado para buscadores, configurado por Smart Business (la inmobiliaria no aprende a configurar nada).
2. **Un panel** para cargar propiedades, gestionar las consultas (CRM de leads), publicar en un blog y ver **métricas** propias: visitas, origen del tráfico (incluidos asistentes de IA), embudo por propiedad, búsquedas sin resultados, tiempo de respuesta y días en el mercado.

El modelo de negocio es una **suscripción mensual en pesos**, sin comisiones por operación y sin límites de uso; los planes se diferencian por funcionalidades y por el nivel de acceso a la información.

## Usuarios

| Perfil | Contexto | Qué necesita |
|---|---|---|
| **Visitante** | Busca casa, departamento o terreno, mayormente desde el celular; puede llegar desde Google, Instagram, TikTok, WhatsApp o un asistente de IA | Encontrar rápido, ver fotos y ubicación, consultar por WhatsApp o formulario sin registrarse |
| **Dueño de la inmobiliaria** (`owner`) | Corredor matriculado, maneja una cartera chica o mediana, poco tiempo | Ver de un vistazo qué funciona, no perder consultas, controlar a su equipo y su suscripción |
| **Administrador** (`admin`) | Persona de confianza del dueño | Lo mismo que el dueño salvo transferir la cuenta |
| **Agente** (`agent`) | Atiende consultas y visitas | Cargar propiedades rápido, ver y mover los leads |
| **Superadmin** (Smart Business) | Una sola persona que desarrolla, vende y da soporte | Dar de alta inmobiliarias, configurar sus sitios, revisar ubicaciones y errores |
| **Prospecto** | Inmobiliaria que evalúa contratar | Entender el producto, ver planes y precios, agendar una llamada |

## Objetivos

| Tipo | Objetivo | Cómo se mide |
|---|---|---|
| Negocio | Onboarding de **3 inmobiliarias** en producción al terminar el MVP | Tenants en estado `active` |
| Producto | Una inmobiliaria online en **≤ 7 días** desde que entrega el formulario de onboarding | Fecha del formulario vs fecha de `active` |
| Producto | Cada consulta notificada a la inmobiliaria en **< 1 minuto** | Caso de prueba FUN-01 |
| Producto | Cargar una propiedad completa en **< 5 minutos** | Caso FUN-11 con usuarios reales |
| Producto | El piloto puede responder "¿de dónde vienen mis consultas?" solo con el panel | Revisión con los pilotos |

## Alcance del MVP (MVP-A) y exclusiones

| Incluido | Excluido (etapas posteriores o fuera del producto) |
|---|---|
| Sitio por inmobiliaria con secciones configurables, listado con filtros, **vista de mapa**, detalle, **blog**, páginas legales, SEO técnico, **i18n completo** | Gestión inmobiliaria (alquileres, contratos, liquidaciones, comisiones) — diseñada en el Anexo, para el plan 2 o 3 |
| Panel: propiedades, CRM de leads (incluida carga manual), métricas, links con UTM, usuarios, suscripción | **Toda integración con IA** (plan Full) |
| Backoffice: inmobiliarias, editor de configuración del sitio, revisión de ubicaciones, errores | Cobro en USD, facturación electrónica (ARCA) |
| Sitio comercial de SmartProp con planes (se venden Base y Premium) | Dataset de mercado e informes (D13), Search Console, portales, Ads, alertas para visitantes |
| Onboarding con automatización progresiva | Liberación por tandas con GitHub Actions, impersonación de tenants |

## Supuestos principales

- Las inmobiliarias objetivo tienen volúmenes manejables (cartera de decenas de propiedades) y cargan sus propiedades a mano (D1.6).
- ~3.000 visitas por mes por inmobiliaria (a validar con los pilotos, RT-20).
- Cada inmobiliaria tiene o registra su propio dominio; no hay sitios en producción sin él.
- El marco legal vigente (Ley 25.326, DNU 70/2023) se mantiene; las afirmaciones legales deben validarse con un profesional antes de lanzar.

# A.2 · Requisitos, reglas y prioridades

Prioridad MoSCoW: **Must** (sin esto no se lanza) · **Should** (entra si da el tiempo) · **Could** (deseable). La columna "Origen" remite al registro de decisiones (Anexo 1) o a los diagramas.

## Requisitos funcionales

| ID | Requisito | Prioridad | Origen |
|---|---|---|---|
| RF-01 | El visitante busca propiedades por operación, tipo, ubicación, precio (por moneda, sin conversión) y dormitorios, y las afina por comodidades, baños, superficie, expensas máximas y financiación; los filtros quedan en la URL | Must | D7, D8, D9, D32 |
| RF-02 | El visitante ve las propiedades en lista o en mapa; las que no muestran ubicación exacta aparecen como un área aproximada | Must | D5, D9, D17 |
| RF-03 | El visitante consulta por formulario (con consentimiento), WhatsApp o teléfono desde el detalle | Must | D6 |
| RF-04 | Una publicación pausada responde 404; vendida o alquilada responde 410 con un aviso de no disponible | Must | D1.3, D12 |
| RF-05 | El sitio se muestra en el idioma principal y, si el plan lo incluye, en un segundo idioma con traducciones aprobadas | Must | D1.4, D5 |
| RF-06 | La inmobiliaria publica notas de blog y ve sus visualizaciones, interacciones y compartidos | Must | D5 |
| RF-07 | El usuario carga un inmueble y su publicación (borrador, publicar, pausar, cerrar, duplicar, ordenar fotos) | Must | D1.6, D12 |
| RF-08 | El usuario elige una ubicación existente o crea una nueva que queda en revisión del superadmin | Must | D9 |
| RF-09 | Cada consulta crea o reutiliza un contacto, crea un lead asignado al agente de la publicación y avisa por email a la inmobiliaria y al visitante | Must | D6 |
| RF-10 | El usuario carga a mano consultas de WhatsApp, teléfono u oficina | Must | D6 |
| RF-11 | El usuario mueve un lead por el pipeline; perderlo exige un motivo; puede agendar visitas | Must | D6, L04 |
| RF-12 | El panel muestra métricas generales (visitas, páginas vistas y visitantes únicos, D33) y las de cada propiedad (D34); el plan Premium agrega segmentación por canal, plataforma, campaña, geografía y sección, embudo por propiedad y búsquedas sin resultados completas | Must | D3, D5, D33, D34 |
| RF-13 | El usuario genera links con UTM para redes y WhatsApp | Must | D3 |
| RF-14 | El dueño o administrador invita y desactiva usuarios y ve su suscripción | Must | D10 |
| RF-15 | La suscripción se cobra en ARS por Mercado Pago; ante falta de pago se bloquea el panel (día 7), el sitio (día 15) y se da de baja (día 30) | Must | D7, D11 |
| RF-16 | El superadmin da de alta inmobiliarias, edita la configuración del sitio en borrador, la previsualiza, la publica y puede volver a una versión anterior | Must | D1, D1.5, L07 |
| RF-17 | El superadmin revisa ubicaciones nuevas (aprobar, corregir, fusionar), errores y envíos fallidos | Must | D9, D15, D17 |
| RF-18 | El prospecto ve planes y precios (con y sin llamada) y agenda una llamada | Must | D5, D14 |
| RF-19 | Las secciones del sitio se activan, desactivan y reordenan por configuración, dentro de lo que permite el plan | Must | D1.1 |
| RF-20 | El cliente puede exportar sus datos durante los 180 días posteriores a la baja | Should | D11 |
| RF-21 | Plantilla base de política de privacidad y consentimiento de cookies si el tenant activa GA4/Pixel/GTM | Must | RT-07, RT-08 |

## Reglas de negocio

| ID | Regla | Origen |
|---|---|---|
| RN-01 | La configuración del sitio la edita solo el superadmin; los cambios posteriores pedidos por el cliente se cotizan | D1.7 |
| RN-02 | No hay código específico por cliente: lo exclusivo va detrás de un feature flag o en un slot aislado | D1, D1.1 |
| RN-03 | Ningún sitio se publica en producción sin el dominio propio de la inmobiliaria | D1.5 |
| RN-04 | Los textos del sitio son únicos por inmobiliaria | D1.2 |
| RN-05 | Una publicación cerrada no se reabre; si el inmueble vuelve al mercado, se crea una nueva | D15 |
| RN-06 | El precio es obligatorio aunque se muestre "Consultar precio" | D16 |
| RN-07 | Todos los usuarios de una inmobiliaria ven todos sus leads; un usuario pertenece a una sola inmobiliaria | D2, D6 |
| RN-08 | Los leads perdidos o inactivos se anonimizan a los 24 meses | D6 |
| RN-09 | Un plan habilita funcionalidades; el tenant decide si las muestra; un downgrade oculta sin borrar | D1.1, D5 |
| RN-10 | Los días de las métricas se cortan en la zona horaria de cada inmobiliaria | D18 |
| RN-11 | Los datos de la inmobiliaria se conservan 180 días tras la baja; luego los datos personales se anonimizan | D11 |
| RN-12 | Smart Business puede explotar solo datos agregados y anonimizados, con umbrales mínimos por celda | D13 |
| RN-13 | El setup tiene un precio con descuento si se contrata en la llamada y otro sin llamada, ambos publicados y con regla igual para todos | D14 |

## Casos de uso

Cada caso remite al diagrama de lógica que detalla su flujo principal, sus caminos alternativos y sus errores (sección A.4).

| ID | Actor | Caso de uso | Flujo principal | Alternativos y excepciones | Diagrama |
|---|---|---|---|---|---|
| UC-01 | Visitante | Buscar propiedades | Filtra por operación, tipo, ubicación, precio y dormitorios, y por comodidades, baños, superficie, expensas y financiación; ve lista o mapa | Sin resultados → la búsqueda se registra como demanda insatisfecha y se ofrece WhatsApp | L05 |
| UC-02 | Visitante | Consultar por una propiedad | Completa el formulario y acepta el consentimiento; recibe confirmación por email | Datos inválidos; bot detectado (200 simulado); API caída → WhatsApp/teléfono | L03 |
| UC-03 | Visitante | Ver una propiedad que ya no está | Abre un link viejo y ve el aviso de no disponible | Pausada → 404 | L02 |
| UC-04 | Usuario del panel / superadmin | Iniciar sesión | Email y contraseña, o con Google si la cuenta ya existe (D28); superadmin con 2FA y sin Google; redirección por rol | Credenciales inválidas; bloqueo temporal; tenant bloqueado → pantalla de pago | L12 |
| UC-05 | Agente | Cargar una propiedad | Inmueble + publicación + fotos; guarda borrador y publica | Faltan datos obligatorios; ubicación inexistente → la crea en revisión | L02, L13 |
| UC-06 | Agente / admin | Cambiar el estado de una publicación | Pausar y reactivar (agente y admin); marcar vendida o alquilada (solo owner y admin, D22) | Cerrar exige confirmación; una cerrada no se reabre; agente no puede cerrar ni eliminar | L02, L08 |
| UC-07 | Agente | Gestionar un lead | Lo ve, lo contacta, agenda visita, negocia, lo gana o lo pierde con motivo | Lead duplicado → se suma a la línea de tiempo; reabrir un perdido | L04 |
| UC-08 | Agente | Cargar una consulta manual | Registra nombre, teléfono, origen y publicación | — | L04 |
| UC-09 | Dueño / admin / agente | Ver métricas | Panel general; segmentado según plan | Plan Base → secciones de Premium bloqueadas; sin datos → estado vacío | L06 |
| UC-10 | Agente | Generar un link con UTM | Elige destino y canal; copia el link | — | — |
| UC-11 | Dueño / admin | Invitar o desactivar usuarios | Invita por email; desactiva y revoca sesiones | Email ya activo en otra inmobiliaria | — |
| UC-12 | Dueño / admin | Regularizar la suscripción | Paga con Mercado Pago desde la pantalla de pago | Webhook perdido → conciliación diaria | L11 |
| UC-13 | Superadmin | Dar de alta una inmobiliaria | Formulario de onboarding, script, vista previa protegida, dominio, smoke test | Falla un paso → script re-ejecutable; sin dominio propio → no se publica | L09 |
| UC-14 | Superadmin | Editar y publicar la configuración del sitio | Edita borrador, previsualiza, publica; puede volver a una versión anterior | Sección no incluida en el plan; el sitio no responde a la revalidación → reintentos | L07 |
| UC-15 | Superadmin | Revisar ubicaciones nuevas | Aprueba, corrige o fusiona | — | L13 |
| UC-16 | Superadmin | Liberar una versión de la plantilla | Pilotos primero, luego el resto | Falla el smoke test → rollback | L10 |

## Requisitos no funcionales

| ID | Requisito | Criterio | Origen |
|---|---|---|---|
| RNF-01 | **Aislamiento entre inmobiliarias** | 7 capas; suite de aislamiento bloqueante | D18 |
| RNF-02 | Rendimiento del sitio | Core Web Vitals "bueno" en mobile; Lighthouse ≥ 90 | D8 |
| RNF-03 | Carga de la API | 50 req/s 10 min, p95 < 300 ms, 0% errores | D17 |
| RNF-04 | Disponibilidad | API con 2 réplicas; los sitios siguen sirviendo páginas cacheadas si la API cae | D17 |
| RNF-05 | Recuperación | RPO 24 h, RTO 4 h, prueba de restauración mensual | D17, D18 |
| RNF-06 | Privacidad | Sin cookies de analítica, sin IP guardada, sin datos personales en logs | D3, D18 |
| RNF-07 | Seguridad de sesión | Tokens en cookies `httpOnly`; 2FA para superadmin | D2, D18 |
| RNF-08 | SEO | Sitemap, robots, canónicos, datos estructurados por tenant; bots de entrenamiento de IA bloqueados | D1.2 |
| RNF-09 | Accesibilidad | Navegación por teclado; contraste AA validado con los colores de cada inmobiliaria | D18 |
| RNF-10 | Mantenibilidad | Monorepo con contratos compartidos; sin forks por cliente; liberación canary con rollback | D4 |
| RNF-11 | Observabilidad | Registro de errores nativo con alertas; monitor de disponibilidad externo | D17 |
| RNF-12 | Escalabilidad | API sin estado; ninguna pieza impide escalar horizontalmente | D17 |

Los criterios de aceptación detallados (38 casos Dado/Cuando/Entonces) están en la sección A.7.
