# A.6 · Experiencia e interfaz

El prototipo navegable está en `docs/prototipo/index.html` (se abre directamente en el navegador). Tiene **19 pantallas** con un menú lateral para recorrerlas y botones para ver los **estados** de cada una: vacío, error, confirmación, cargando, bloqueado por plan.

| Superficie | Pantallas |
|---|---|
| Sitio de la inmobiliaria | S1 Home · S2 Listado y mapa · S3 Detalle y consulta · S4 Propiedad no disponible · S5 Nota del blog |
| SmartProp | M1 Planes y precios · P0 Login |
| Panel | P1 Inicio · P2 Propiedades · P3 Alta de propiedad · P4 Leads · P5 Detalle de lead · P6 Métricas · P7 Links con UTM · P8 Pantalla de pago |
| Backoffice | B1 Inmobiliarias · B2 Editor del sitio · B3 Revisión y errores |

**Criterios aplicados:** cada pantalla indica las decisiones que implementa; el sitio del tenant usa variables de color que representan el tema configurable; todos los campos tienen etiqueta; foco visible; diálogos y alertas con roles accesibles; tema claro y oscuro; sin desborde horizontal en 335 px de ancho (verificado con un script sobre las 19 pantallas).

A continuación, una selección de pantallas en el estado más representativo.

![S1 · Home del sitio de una inmobiliaria](P-S1-home.png)

![S2 · Listado sin resultados: la búsqueda se registra como demanda insatisfecha](P-S2-listado-sin-resultados.png)

![S3 · Detalle con la API caída: el formulario ofrece WhatsApp y teléfono para no perder la consulta](P-S3-detalle-api-caida.png)

![P1 · Inicio del panel](P-P1-inicio-panel.png)

![P3 · Alta de propiedad con una ubicación que no existe](P-P3-alta-ubicacion-nueva.png)

![P4 · Bandeja de leads](P-P4-bandeja-leads.png)

![P6 · Métricas en plan Base: las secciones de Premium aparecen bloqueadas](P-P6-metricas-plan-base.png)

![P8 · Panel bloqueado por falta de pago: la única acción es pagar](P-P8-pantalla-de-pago.png)

![B2 · Editor de la configuración del sitio (backoffice)](P-B2-editor-del-sitio.png)
