---
version: 1
slug: "src-app-locale"
primary_target: "src/app/[locale]"
related_targets: []
---

Scope: la plantilla del sitio de cada inmobiliaria (apps/site): portada, listado con filtros y mapa, detalle de propiedad, blog, páginas de sección, 404 y error. Modo Persuade. La marca no es SmartProp: es la de cada inmobiliaria (logo, colores y tipografía de TenantSite).

Audience/job: una persona que busca casa desde el celular. Tiene que encontrar propiedades en segundos y consultar por WhatsApp o por el formulario. Éxito, según el humano: «buscar es inmediato» y «genera consultas».

Constraints:

- No cambian los contratos, las rutas, los filtros existentes (el humano: «respetá cómo se maneja actualmente»), el i18n, ISR ni las secciones configurables de TenantSite.
- Server Components, sin Redux ni framer-motion, y Lighthouse ≥ 90 en el celular.
- Todo color sale del tema del tenant (`--color-primary`, `--color-on-primary`, etc.).

## Direction contract

THESIS: el sitio de una inmobiliaria seria del barrio. El color de la marca de la inmobiliaria es el chasis (encabezado, banda de destacadas y pie) y las fotos de las propiedades son las protagonistas. Rechaza el portal genérico gris y la landing de plantilla con tarjetas iguales.
OWN-WORLD:

- Encabezado y pie en el color primario del tenant, con texto `on-primary`.
- Logo de la inmobiliaria sobre una placa blanca.
- Lienzo blanco y una banda de color primario detrás de «Propiedades destacadas».
- Tarjetas de propiedad blancas: foto 4:3 grande, precio en negrita, dirección y tres datos con íconos de trazo (ambientes, dormitorios, m²).
- Botones con el radio del tema. La acción de búsqueda es oscura y sólida.
- Íconos de trazo uniforme. Sin emojis, sin degradés y sin etiquetas chicas sobre los títulos.
  STORY: abre el sitio, en la primera pantalla elige Comprar o Alquilar, el tipo y el barrio y toca Buscar. Si no busca, ve las destacadas y toca una. En el detalle, WhatsApp siempre a mano.
  FIRST VIEWPORT:
- A 390 px: encabezado de color con el logo en placa blanca a la izquierda y el menú hamburguesa a la derecha.
- Debajo, una barra blanca fija con dos acciones partidas al medio: «Ver mapa» y «Filtrar», «Ver mapa» lleva al listado en vista mapa (con indicador de carga pendiente) y «Filtrar» abre en la propia portada el panel completo de filtros (D41); al aplicar, navega al listado con los filtros en la URL.
- Luego, una foto de portada a todo el ancho con el título centrado en blanco («Encontrá tu hogar en {Inmobiliaria}» o el título configurado en TenantSite).
- Sobre el borde inferior de la foto, una tarjeta blanca de búsqueda: Comprar/Alquilar segmentado, el select del tipo de propiedad, «Ingresá una ciudad o barrio» y Buscar, a todo el ancho.
- Debajo asoma la banda de color con «Propiedades destacadas».
- En escritorio, el menú va en línea en el encabezado y la búsqueda es una barra horizontal sobre la foto.
  FORM: dirección fijada por el humano con sus wireframes; seed: none (pinned): «Inspo para el template en imágenes» (wireframes 5–11 y 13–24: encabezado rojo con logo, «Ver mapa / Filtrar», hero con «Encontrá tu Hogar en Inmobiliaria [Nombre]», tarjeta Comprar/Alquilar + tipo + barrio + Buscar, destacadas, servicios, blog, pie de color) + «estilo moderno pero profesional. No sobrecargues las interfaces» + «Debe sentirse como lo que es un sitio web profesional para inmobiliarias. Todo debe ser Mobile First».
  FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
