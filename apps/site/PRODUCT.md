# Producto: plantilla del sitio de cada inmobiliaria (`apps/site`)

## Qué es

Una sola plantilla Next.js para todas las inmobiliarias de SmartProp. Cada inmobiliaria (tenant) la ve con su dominio, su logo, sus colores, su tipografía y sus textos: todo eso es dato (`TenantSite`), nunca código. Lo exclusivo de un cliente va detrás de un feature flag o en `custom/<slug>/`.

## Para quién

- **Visitante** (comprador, inquilino, propietario que mira la web de su inmobiliaria): entra casi siempre desde el celular, a veces desde un enlace de WhatsApp o un portal. Quiere encontrar una propiedad, ver fotos y precio, y contactar rápido.
- **Inmobiliaria** (chica o regional): quiere un sitio que parezca profesional sin diseñarlo. Su marca aparece por variables de tema.

## Modo de diseño

**Persuade**: el visitante decide y actúa (consultar por una propiedad). Mobile first (390 px primero, luego 768 y 1440).

## Tono

Sobrio, claro e inmobiliario. Fotos grandes de las propiedades reales, mucho aire, titulares cortos, un solo botón primario por pantalla, WhatsApp siempre al alcance. Nada cargado ni "tecnológico".

## Principios

1. La foto de la propiedad manda; la interfaz la enmarca y no compite.
2. Cuatro colores del tema con roles fijos (primario, secundario, terciario y contraste, cada uno con su texto encima); el resto es neutro derivado del tema (ver `DESIGN.md`).
3. Todo color, radio y tipografía sale de variables CSS del tema. La plantilla no fija una marca. El tema por defecto es neutro (blanco, grises, acento azul `#004E98`).
4. Rendimiento como parte del diseño: sin imágenes sin dimensiones, sin fuentes bloqueantes, estados de carga con la forma final (sin saltos de layout).
5. Accesibilidad: contraste AA, foco visible, objetivos táctiles de 44 px, `prefers-reduced-motion`.
6. Los filtros viven en la URL; el panel de filtros en mobile es a pantalla completa con "Limpiar / Aplicar" fijos abajo.

## Fuera de alcance de este rediseño

Contratos, rutas, datos, textos funcionales y comportamiento. Solo cambia la apariencia.
