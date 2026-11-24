# Plantillas del sitio (D44)

Cada sitio elige su variante visual con el dato `TenantSite.template` (`classic` por defecto, `editorial`,
`essential`). El código vive acá, en `apps/site`, y lo elige el dato: el código de cada cliente nunca se bifurca.

```
src/templates/
  types.ts        contrato de presentación: TemplateViews y las props de cada vista
  registry.ts     getTemplate(site) / loadTemplate(id): carga la variante con import() dinámico
  behavior.ts     comportamiento que toda variante compone (filtros, formulario, mapa, galería, tracking)
  shell-data.ts   datos de cabecera y pie (navegación, idiomas, contacto), iguales para todas
  classic/        la plantilla de D36 (referencia; NO se modifica: es la demo de SmartProp)
  editorial/      variante D44 (README.md con lo que implementa)
  essential/      variante D44 (README.md con lo que implementa)
```

## Separación de responsabilidades

- **Comportamiento** (no cambia entre variantes): las páginas de `src/app` (metadata, JSON-LD, 404/410, beacons),
  los cargadores de datos y el proxy firmado (`src/lib`), los contenedores de sección (`src/sections`), los
  contenedores del listado y de la barra rápida (`src/modules/search`, `src/modules/site-shell`), el consentimiento,
  los formularios y el mapa.
- **Presentación** (lo que cambia): las vistas de `TemplateViews`.

Cómo se arma una página: la ruta carga los datos, `getTemplate(site)` elige la variante y se renderiza
`template.<Vista>` con los datos ya cargados. Si `shared` suma un valor a `SITE_TEMPLATES`, no compila hasta que
`registry.ts` y su directorio existan; si suma un tipo de sección, cada variante debe sumar su vista.

## Pruebas

- `registry.test.ts`: resolución por dato (default `classic`) y contrato completo de cada variante.
- `variants.test.tsx`: las tres variantes emiten el mismo tracking, los mismos enlaces de filtros y los mismos campos
  de formulario en home, listado, ficha, blog, legales y estados.

Los diseñadores trabajan cada uno en su directorio (`editorial/`, `essential/`) sin tocar los mismos archivos.
