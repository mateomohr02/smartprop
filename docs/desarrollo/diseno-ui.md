# Dirección de diseño UI (rediseño visual, 2026-11-16)

El humano rechazó el diseño visual anterior. Este documento es el brief de **solo apariencia**: no cambia contratos, rutas, datos, textos funcionales ni comportamiento. Todas las pruebas (unitarias, E2E, axe) siguen verdes; si un selector de prueba depende de una clase o un texto que cambia, se reporta, no se debilita la prueba.

## Skills obligatorias

Cargar con la herramienta Skill antes de tocar UI: `impeccable` (modo **Operate** en el panel y el backoffice; **Persuade** en el sitio comercial y la plantilla del sitio) y `design-taste-frontend` (solo sitio comercial y plantilla del sitio; en el panel manda impeccable). Ejecutar `impeccable context` desde la carpeta de la app y crear `PRODUCT.md` / `DESIGN.md` de la app con lo de abajo. Respetar `craft-floor.md` y pasar el detector antes de dar algo por terminado.

## Pedido del humano (literal, resumido)

- Estética **no cargada**, fácil de entender para el usuario, que se sienta un **sitio profesional de inmobiliaria**.
- **Mobile first en todo** (diseñar a 390 px primero; después 768 y 1440).
- **Skeleton loaders** en el dashboard y en todas las pantallas del panel mientras cargan datos (`loading.tsx` / Suspense con skeletons que respeten la forma final; sin saltos de layout; respetar `prefers-reduced-motion`).
- Guiarse por el wireframe de `D:\00 Documentos\SmartBusiness v2` (`web/index.html`, `web/css/styles.css`, `contexto/`) para el panel y para smartbusiness.ar.

## Referencias visuales (leerlas con Read)

Carpeta `C:\Users\mohrm\AppData\Local\Temp\claude\bfc568d0512d54fe\f96305e8-b57b-42c6-a3cb-cc9925aa63e4\images\`:

- `2.png`: detalle de propiedad en el panel (ficha a la izquierda, foto + switches Estado/Promocionado + contadores a la derecha, gráfico de barras "Interacciones por semana" abajo).
- `3.png`: listado de propiedades (tabla con switches Estado/Promocionado, interacciones, visualizaciones, compartido; botón "+ Agregar Nueva Propiedad").
- `4.png`: dashboard (tarjetas: Propiedades activas 25/29, Visitas última semana, Consultas recibidas; barras de visitas mensuales; "Consultas recientes" con "Ver todo").
- `5.png` a `10.png`: plantilla del sitio en mobile (header con logo + menú hamburguesa, buscador con filtros en la portada, "Propiedades destacadas", "Nuestros servicios" en tarjetas, "Publicaciones de nuestro blog", pie con contacto).
- `11.png`: panel de filtros mobile (lugar, operación, inmueble, precio, expensas, ambientes, dormitorios, baños, garage, tipos de ambientes, comodidades, características; "Limpiar" / "Aplicar filtros" fijos abajo).
- `12.png`: (sin uso específico).
- Figma "Project Management Dashboard" (Promage): `C:\Users\mohrm\.claude\projects\C--Users-mohrm-Desktop-Claude-Projects-smartprop\f96305e8-b57b-42c6-a3cb-cc9925aa63e4\tool-results\mcp-63109c76-2ac0-411d-9ae1-c2556132b056-blob-1794874459581-mul8gn.png`: sidebar oscura con ítem activo en píldora blanca, lienzo cálido claro, tarjetas KPI blancas con icono en círculo tintado, tabla limpia con estados en píldoras suaves, medidor de progreso, filtros tipo "chip" con desplegable.
- Dribbble "Shopeers" (dashboard B2B de analítica): no se pudo leer; el humano lo cita por: tarjetas KPI con variación %, gráficos limpios, mucho aire.

Los wireframes del humano (2 a 4) fijan la **estructura** (qué pantallas, qué datos, dónde); las referencias de Promage/Shopeers fijan el **acabado**.

## Sistema visual

**Paleta de marca** (`Paleta de Colores.PNG` del humano): Polynesian blue `#004E98` (acción primaria), Bice blue `#3A6EA5` (secundario, gráficos), Outer space `#474747` (texto secundario), Black `#070707`, Anti-flash white `#EBEBEB` (fondos). Prohibido el violeta. Sin degradés decorativos ni brillos azules (el v2 los tenía: se quitan). Un solo acento.

**Panel y backoffice (Operate):**
- Sidebar oscura (`#070707`/casi negro) en escritorio, ítem activo en píldora clara; en mobile, barra superior con menú (cajón) y navegación inferior para las 4 secciones principales. Lienzo gris claro cálido, tarjetas blancas, radio 12–16 px, sombras casi nulas (borde de 1 px). Tipografía sans con cifras tabulares para los números.
- KPIs grandes con variación respecto del período anterior; gráficos de barras/línea simples en azul de marca con una sola serie destacada (usar la skill `dataviz` si está disponible); estados como píldoras suaves; switches para Estado/Promocionado como en el wireframe.
- Tablas que en mobile pasan a **tarjetas apiladas**, no a scroll horizontal.
- Skeletons en cada pantalla; estados vacíos con una acción clara; estados de error legibles.
- Superadmin: mismo sistema, con una marca visible de "Backoffice" para no confundirlo con el panel.

**Sitio comercial smartbusiness.ar/smartprop (Persuade):** claro, mucho aire, una idea por pantalla, titulares cortos y concretos, producto real (capturas/UI viva del panel) en vez de tarjetas vacías, un solo botón primario por pantalla. Basarse en la estructura de `web/index.html` del wireframe (producto, por qué existimos, planes, contacto) y en la paleta anterior, sin degradés.

**Plantilla del sitio de cada inmobiliaria (`apps/site`):** mobile first siguiendo `5.png`–`11.png`; sobrio e inmobiliario: fotos grandes, tarjetas de propiedad limpias (foto, precio, dirección, 3 datos), buscador simple en la portada y panel de filtros a pantalla completa en mobile con "Limpiar / Aplicar filtros" fijos abajo, WhatsApp visible. **Todo color, tipografía y radio sale de variables CSS del tema del tenant** (`TenantSite`): la plantilla no fija una marca. Tema por defecto neutro (blanco, grises, un acento azul de marca) que se ve bien sin personalizar.

## Reglas de ejecución

- Solo los archivos de la app propia de cada agente; nada de `packages/shared`, `apps/api` ni `tests/` salvo ajustar un selector estrictamente necesario (reportarlo).
- Respetar las reglas del proyecto: sin `any` nuevos, Server Components en `apps/site`, sin Redux ni framer-motion en el sitio, shadcn solo para primitivos interactivos, accesibilidad (contraste AA, foco visible, objetivos táctiles ≥ 44 px, `prefers-reduced-motion`).
- Verificar mirando el resultado renderizado a 390, 768 y 1440 (demo local: `pnpm demo`), y correr `pnpm turbo run lint typecheck test build` del paquete tocado y las pruebas E2E / axe relacionadas.
- Commits convencionales en la rama del agente; sin push.
